import { rotuloOab } from "@/lib/oab-formato";
import "server-only";
import type { createAdminClient } from "@/lib/supabase/server";
import { assinarECobrarAgora, abandonarTentativa } from "@/lib/cobrar-agora";
import { PLANS, allowsExtraOabs, brl, normalizePlan, planTotalCents, parseCycle, cycleSuffix, type PlanCode, type BillingCycle } from "@/lib/plans";

/** "a mensalidade" ou "a anuidade" do ciclo. */
const cobrancaDo = (c: BillingCycle) => (c === "annual" ? "a anuidade" : "a mensalidade");
import { oabTrialKeys } from "@/lib/oab-chaves";
import { comTravaCobranca, TRAVA_OCUPADA_MSG } from "@/lib/trava-cobranca";

/**
 * Teste grátis por OAB: cada inscrição tem um teste de 7 dias, uma vez.
 * Se uma OAB que já teve o teste em outro escritório entra num escritório que ainda está em teste,
 * a pessoa confirma e o teste deste escritório termina: a mensalidade é cobrada na hora no cartão.
 * Escritório que já paga (ou que nunca teve teste) inclui a OAB normalmente.
 */

type SB = ReturnType<typeof createAdminClient>;

/** Código devolvido pelas rotas quando falta a pessoa concordar com a cobrança imediata. */
export const OAB_TESTE_USADO = "oab_teste_usado";

type OfficeLite = { id: string; status: string; trial_ends_at: string | null; plan: string; extra_oabs?: number | null };

/** O escritório ainda está no teste grátis (reservado no cadastro, sem cartão, ou com os 7 dias correndo). */
export function officeEmTeste(o: Pick<OfficeLite, "status" | "trial_ends_at">, now = Date.now()) {
  if (o.status !== "trialing") return false;
  const fim = o.trial_ends_at ? Date.parse(o.trial_ends_at) : NaN;
  return !Number.isFinite(fim) || fim > now;
}

/** A OAB já teve o teste grátis em OUTRO escritório? (officeId null: em qualquer escritório). Lança se a consulta falhar. */
export async function oabTesteUsadoEmOutro(sb: SB, uf: string, numero: string, officeId: string | null): Promise<boolean> {
  const k = oabTrialKeys(uf, numero);
  if (!k) return false;
  const { data, error } = await sb.from("trial_registry").select("key, office_id").in("key", k.check);
  if (error) throw new Error(`trial_registry: ${error.message}`);
  return ((data ?? []) as { key: string; office_id: string | null }[]).some((r) => !officeId || r.office_id !== officeId);
}

/**
 * Registra que a OAB teve o teste neste escritório (chamar só com o teste correndo, ANTES de incluir a OAB).
 * "ok": a OAB ficou com este escritório (ou já era dele); inserida diz se foi esta chamada (para desfazer se a
 * inclusão falhar). "outro": outro escritório já tinha (corrida). Lança se o banco falhar.
 */
export async function reservarTesteOab(sb: SB, uf: string, numero: string, officeId: string): Promise<{ r: "ok"; inserida: boolean } | { r: "outro" }> {
  const k = oabTrialKeys(uf, numero);
  if (!k) return { r: "ok", inserida: false };
  if (await oabTesteUsadoEmOutro(sb, uf, numero, officeId)) return { r: "outro" };
  const { data, error } = await sb.from("trial_registry").upsert([{ key: k.claim, office_id: officeId }], { onConflict: "key", ignoreDuplicates: true }).select("key");
  if (error) throw new Error(`trial_registry: ${error.message}`);
  const inserida = !!data?.length;
  if (await oabTesteUsadoEmOutro(sb, uf, numero, officeId)) {
    if (inserida) await liberarTesteOab(sb, uf, numero, officeId);
    return { r: "outro" };
  }
  return { r: "ok", inserida };
}

/** Desfaz a reserva da OAB feita por este escritório (a inclusão não aconteceu). */
export async function liberarTesteOab(sb: SB, uf: string, numero: string, officeId: string) {
  const k = oabTrialKeys(uf, numero);
  if (!k) return;
  const { error } = await sb.from("trial_registry").delete().eq("key", k.claim).eq("office_id", officeId);
  if (error) console.error("teste-oab: liberar reserva", error.message);
}

/** Mensagem quando outra conta registrou o teste da OAB entre a conferência e a inclusão. */
export const OAB_CORRIDA_MSG = "Esta OAB acabou de ter o teste grátis registrado em outra conta. Tente incluir de novo para ver as opções.";

type SubTeste = {
  id: string; plan: string; extra_oabs: number; billing_cycle: string | null; stripe_subscription_id: string | null; stripe_customer_id: string | null;
  stripe_payment_method_id: string | null; card_brand: string | null; card_last4: string | null;
};

async function assinaturaDoTeste(sb: SB, officeId: string): Promise<SubTeste | null> {
  const { data, error } = await sb.from("subscriptions")
    .select("id, plan, extra_oabs, billing_cycle, stripe_subscription_id, stripe_customer_id, stripe_payment_method_id, card_brand, card_last4")
    .eq("office_id", officeId).eq("status", "trialing").order("created_at", { ascending: false }).limit(1);
  if (error) throw new Error(`subscriptions: ${error.message}`);
  return ((data ?? []) as SubTeste[])[0] ?? null;
}

const temCartao = (s: SubTeste | null): s is SubTeste & { stripe_subscription_id: string; stripe_customer_id: string; stripe_payment_method_id: string } =>
  !!s?.stripe_subscription_id && !!s.stripe_customer_id && !!s.stripe_payment_method_id;

const nomeOab = (uf: string, numero: string) => rotuloOab(uf, numero);

/** Texto do cadastro (ainda sem escritório): a assinatura começa sem teste, com a cobrança na hora. */
export function avisoCadastroOabTestada(uf: string, numero: string, plan: PlanCode, extra: number, cycle: BillingCycle = "monthly") {
  const p = normalizePlan(plan);
  const valor = `${brl(planTotalCents(p, allowsExtraOabs(p) ? extra : 0, cycle))}${cycleSuffix(cycle)}`;
  return `A ${nomeOab(uf, numero)} já teve o teste grátis de 7 dias em outra conta do Advogando. Cada OAB tem um teste só. `
    + `Para cadastrá-la, a assinatura começa sem teste grátis: ${cobrancaDo(cycle)} do plano ${PLANS[p].name} (${valor}) é cobrada na hora, no cartão de crédito, quando você cadastrar o cartão.`;
}

export type DecisaoInclusao =
  | { tipo: "livre"; reservar: boolean }            // inclui normalmente (reservar: registrar o teste desta OAB)
  | { tipo: "confirmar"; mensagem: string }         // falta a pessoa concordar com a cobrança na hora
  | { tipo: "sem-permissao"; mensagem: string }     // só quem gerencia o plano pode concordar
  | { tipo: "cobrar" };                              // concordou: incluir e encerrar o teste com cobrança

/**
 * O que fazer ao incluir uma OAB neste escritório.
 * podeCobrar: a pessoa é sócio(a) e gerencia o plano (é ela quem pode concordar com a cobrança).
 */
export async function decidirInclusaoOab(sb: SB, office: OfficeLite, uf: string, numero: string, opts: { confirmou: boolean; podeCobrar: boolean }): Promise<DecisaoInclusao> {
  if (!officeEmTeste(office)) return { tipo: "livre", reservar: false };
  // Teste só reservado no cadastro (sem cartão): a OAB é registrada quando o teste começar (no checkout).
  if (!(await oabTesteUsadoEmOutro(sb, uf, numero, office.id))) return { tipo: "livre", reservar: !!office.trial_ends_at };
  const sub = await assinaturaDoTeste(sb, office.id);
  const p = normalizePlan(sub?.plan ?? office.plan);
  const extra = allowsExtraOabs(p) ? (sub?.extra_oabs ?? office.extra_oabs ?? 0) : 0;
  const ciclo = parseCycle(sub?.billing_cycle);
  const valor = `${brl(planTotalCents(p, extra, ciclo))}${cycleSuffix(ciclo)}`;
  const base = `A ${nomeOab(uf, numero)} já teve o teste grátis de 7 dias em outra conta do Advogando. Cada OAB tem um teste só.`;
  if (!opts.podeCobrar) {
    return { tipo: "sem-permissao", mensagem: `${base} Para incluí-la, o teste deste escritório termina e a assinatura passa a ser cobrada na hora. Peça a um(a) sócio(a) que gerencia o plano para incluir esta OAB.` };
  }
  if (!opts.confirmou) {
    const como = temCartao(sub)
      ? `${cobrancaDo(ciclo)} do plano ${PLANS[p].name} (${valor}) é cobrada agora no cartão de crédito${sub.card_last4 ? ` final ${sub.card_last4}` : ""}`
      : `a assinatura do plano ${PLANS[p].name} (${valor}) passa a ser cobrada na hora, no cartão de crédito, em Escritório › Plano`;
    return { tipo: "confirmar", mensagem: `${base} Se incluir mesmo assim, o teste grátis deste escritório termina e ${como}.` };
  }
  return { tipo: "cobrar" };
}

export type ResultadoCobranca =
  | { ok: true; modo: "cobrado"; mensagem: string }      // pago: o escritório já está ativo
  | { ok: true; modo: "processando"; mensagem: string }  // pagamento em processamento (o aviso da Stripe ativa)
  | { ok: true; modo: "assinar"; mensagem: string }      // teste sem cartão: a assinatura (sem teste) é feita em Plano
  // nada foi cobrado e nada mudou: não incluir a OAB. motivo "action" (o banco pediu 3DS) ou "declined" (recusado):
  // a pessoa pode assinar pelo formulário do cartão na tela (o 3DS acontece lá; ver /api/onboarding).
  | { ok: false; error: string; motivo?: "action" | "declined" };

/**
 * Cobra a assinatura (mensal ou anual, como escolhida no teste) agora, no cartão do teste, e encerra o teste quando o pagamento é confirmado.
 *  - Com cartão (os 7 dias correndo): cria uma assinatura nova, no mesmo cartão, e cobra na hora. Pago: o escritório
 *    fica ativo e a assinatura do teste é cancelada (mesmo efeito do aviso de pagamento). Recusado, pedido de
 *    autenticação do banco ou falha: nada é cobrado, a tentativa sai e o teste continua como estava.
 *  - Sem cartão (teste só reservado no cadastro): nada a cobrar agora. A OAB entra e, como ela já teve o teste, a
 *    assinatura deste escritório começa sem teste: a mensalidade é cobrada na hora ao cadastrar o cartão em Plano.
 * O escritório nunca sai do teste antes de o pagamento ser confirmado.
 */
export async function encerrarTesteECobrarAgora(sb: SB, officeId: string): Promise<ResultadoCobranca> {
  // Uma operação de pagamento por escritório de cada vez (abas, checkout ou cortesia ao mesmo tempo).
  return comTravaCobranca(sb, officeId, (): ResultadoCobranca => ({ ok: false, error: `${TRAVA_OCUPADA_MSG} Nada foi cobrado e a OAB não foi incluída.` }),
    () => encerrarTesteECobrar(sb, officeId));
}

async function encerrarTesteECobrar(sb: SB, officeId: string): Promise<ResultadoCobranca> {
  const { data: off, error: offErr } = await sb.from("offices").select("id, status, trial_ends_at, plan, extra_oabs").eq("id", officeId).maybeSingle();
  if (offErr || !off) return { ok: false, error: "Não foi possível conferir o escritório agora. Nada foi cobrado. Tente de novo." };
  if (!officeEmTeste(off as OfficeLite)) return { ok: true, modo: "assinar", mensagem: "OAB incluída." };
  let sub: SubTeste | null;
  try { sub = await assinaturaDoTeste(sb, officeId); } catch { return { ok: false, error: "Não foi possível conferir a assinatura agora. Nada foi cobrado. Tente de novo." }; }

  if (!temCartao(sub)) {
    return {
      ok: true, modo: "assinar",
      mensagem: "OAB incluída. Como ela já teve o teste grátis, a assinatura deste escritório começa sem teste: a cobrança é feita na hora quando você cadastrar o cartão em Escritório › Plano.",
    };
  }

  const plan = normalizePlan(sub.plan);
  const extra = allowsExtraOabs(plan) ? sub.extra_oabs : 0;
  const cycle = parseCycle(sub.billing_cycle);
  const amount = planTotalCents(plan, extra, cycle);
  const oQue = cobrancaDo(cycle);
  const final = sub.card_last4 ? ` final ${sub.card_last4}` : "";
  // Uma tentativa por minuto: clique duplo reaproveita a mesma; nova tentativa depois de uma recusa cria outra.
  const r = await assinarECobrarAgora(sb, {
    officeId, customerId: sub.stripe_customer_id, paymentMethodId: sub.stripe_payment_method_id, plan, extraOabs: extra, cycle,
    card: { brand: sub.card_brand, last4: sub.card_last4 }, attemptKey: `${sub.id}-${new Date().toISOString().slice(0, 16)}`, kind: "fim-teste-oab",
  });
  switch (r.kind) {
    case "paid":
      return { ok: true, modo: "cobrado", mensagem: `OAB incluída. O teste terminou e ${oQue} de ${brl(amount)} foi cobrada no cartão${final}.` };
    case "processing":
      return { ok: true, modo: "processando", mensagem: `OAB incluída. ${oQue[0].toUpperCase()}${oQue.slice(1)} de ${brl(amount)} está sendo cobrada no cartão${final}; o teste termina assim que o pagamento for confirmado.` };
    case "action": {
      // Sem a pessoa na tela de pagamento não dá para fazer o 3DS: desfaz (nada foi cobrado).
      const { data: s } = await sb.from("subscriptions").select("stripe_subscription_id").eq("id", r.subId).maybeSingle();
      // (A fatura é anulada antes: o 3DS não pode mais ser concluído depois. Se já tinha sido pago, vale o pagamento.)
      if ((await abandonarTentativa(sb, r.subId, (s?.stripe_subscription_id as string | null) ?? null)) === "paga") {
        return { ok: true, modo: "cobrado", mensagem: `OAB incluída. O teste terminou e ${oQue} de ${brl(amount)} foi cobrada no cartão${final}.` };
      }
      return { ok: false, motivo: "action", error: `O banco pediu uma confirmação extra do cartão${final}. Nada foi cobrado e a OAB não foi incluída. Para assinar já, vá em Escritório › Plano, abra "Trocar cartão ou plano" e use "Assinar agora, sem teste (cobrança hoje)": o banco confirma o cartão na própria tela. Depois inclua a OAB.` };
    }
    case "declined":
      return { ok: false, motivo: "declined", error: `O cartão${final} foi recusado. Nada foi cobrado, a OAB não foi incluída e o teste continua. Troque o cartão em Escritório › Plano e tente de novo.` };
    case "busy":
      return { ok: false, error: "Já existe um pagamento com cartão em processamento. Aguarde alguns minutos e tente de novo." };
    default:
      return { ok: false, error: "O sistema de pagamento não respondeu agora. Nada foi cobrado e a OAB não foi incluída. Tente de novo em instantes." };
  }
}
