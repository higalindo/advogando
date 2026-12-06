import "server-only";
import { randomUUID } from "node:crypto";
import type { createAdminClient } from "@/lib/supabase/server";
import {
  createSubscription, cancelSubscription, getSubscription, getInvoice, getPaymentIntent, payInvoice, invoiceOutcome, latestInvoiceId,
  invoicePaymentIntentId, voidInvoice, cancelPaymentIntent, StripeError,
} from "@/lib/stripe";
import { onInvoice } from "@/lib/stripe-eventos";
import { allowsExtraOabs, normalizePlan, planTotalCents, type PlanCode, type BillingCycle } from "@/lib/plans";

/**
 * Assinatura cobrada na hora no cartão salvo (checkout sem teste, fim do teste por OAB já testada).
 * Ordem que evita cobrança sem registro e registro sem cobrança:
 *  1. cria a assinatura na Stripe com a 1ª fatura em aberto (nada é cobrado ainda);
 *  2. grava a nossa linha "pending" (sem período);
 *  3. só então cobra a fatura;
 *  4. lê o resultado: paga → ativa na hora (mesmo efeito do webhook, idempotente); 3DS → devolve o client_secret
 *     para o navegador confirmar; recusada → cancela a tentativa (nada foi cobrado, nada muda no escritório).
 */

type SB = ReturnType<typeof createAdminClient>;

export type ResultadoCobrancaAgora =
  | { kind: "paid"; subId: string }
  | { kind: "action"; subId: string; clientSecret: string }
  | { kind: "processing"; subId: string }
  | { kind: "declined"; message: string }
  | { kind: "busy" }                       // já existe outra cobrança com cartão em andamento neste escritório
  | { kind: "error"; status: number };     // falha de rede/configuração antes de cobrar (nada foi cobrado)

/**
 * createSubscription com chave de idempotência (por minuto ou por tentativa: protege do clique duplo). Se a chave
 * já foi usada por uma assinatura que depois foi desfeita (a gravação no banco falhou e ela foi cancelada na
 * Stripe), a Stripe devolveria a MESMA assinatura, já cancelada. Nesse caso cria outra com chave nova.
 * manterSeGravada: se a encerrada tem linha nossa (tentativa de cobrança recusada e encerrada), devolve a mesma e
 * quem chamou trata (assinarECobrarAgora). Sem resposta na conferência: segue com a devolvida (caso normal: acabou
 * de nascer). Lança como createSubscription (nada foi criado quando lança na 1ª chamada).
 */
export async function criarAssinaturaNaoDesfeita(sb: SB, p: Parameters<typeof createSubscription>[0], opts: { manterSeGravada?: boolean } = {}) {
  const st = await createSubscription(p);
  try {
    const atual = await getSubscription(st.id);
    if (atual.status !== "canceled" && atual.status !== "incomplete_expired") return st;
  } catch (e) {
    console.error("cobrança: conferir assinatura criada", st.id, (e as Error).message);
    return st;
  }
  if (opts.manterSeGravada) {
    const { data: nossa, error } = await sb.from("subscriptions").select("id").eq("stripe_subscription_id", st.id).maybeSingle();
    if (error) throw new Error(`subscriptions.byStripe: ${error.message}`);
    if (nossa) return st;
  }
  console.error("cobrança: chave de idempotência devolveu assinatura já desfeita; criando outra", st.id);
  return createSubscription({ ...p, idempotencyKey: `${p.idempotencyKey}-${randomUUID().slice(0, 8)}` });
}

/** Tentativa pending/future criada há mais tempo que isto é considerada abandonada (pode ser encerrada). */
export const TENTATIVA_VELHA_MS = 3 * 60_000;

/**
 * Encerra na Stripe uma tentativa que nunca foi paga, sem deixar pagamento possível para trás:
 *  1. fatura já paga → nada é cancelado ({ paga: id da fatura }; quem chamou ativa);
 *  2. fatura em aberto → anulada (o 3DS pendente não conclui mais) e o pagamento que aguardava autenticação
 *     é cancelado;
 *  3. só então a assinatura é cancelada.
 * Lança se a Stripe não responder (nada é marcado no banco por aqui).
 */
export async function encerrarTentativaNaStripe(stripeSubId: string): Promise<{ paga: string | null }> {
  let invoiceId: string | null = null;
  try { invoiceId = latestInvoiceId(await getSubscription(stripeSubId)); }
  catch (e) { if (!(e instanceof StripeError && e.status === 404)) throw e; }
  if (invoiceId) {
    const inv = await getInvoice(invoiceId);
    if (inv.status === "paid") return { paga: inv.id };
    if (inv.status === "open") {
      const piId = invoicePaymentIntentId(inv);
      // Anular a fatura também cancela o pagamento dela na Stripe; o cancelamento direto abaixo é a segunda garantia.
      const depois = await voidInvoice(inv.id);
      if (depois === "paid") return { paga: inv.id };
      if (piId) {
        const pi = await getPaymentIntent(piId).catch(() => null);
        if (pi?.status === "succeeded") return { paga: inv.id };
        if (pi && ["requires_action", "requires_confirmation", "requires_payment_method"].includes(pi.status)) await cancelPaymentIntent(piId);
      }
    }
  }
  await cancelSubscription(stripeSubId);
  return { paga: null };
}

/**
 * Encerra uma tentativa que não foi paga: anula a fatura e cancela na Stripe, e marca cancelada no banco.
 * Se a fatura já estava paga (corrida com o 3DS ou com o aviso), ativa em vez de cancelar e devolve "paga".
 */
export async function abandonarTentativa(sb: SB, localId: string, stripeSubId: string | null): Promise<"paga" | "encerrada"> {
  if (stripeSubId) {
    try {
      const r = await encerrarTentativaNaStripe(stripeSubId);
      if (r.paga) {
        try { await onInvoice(sb, r.paga, "paid"); }
        catch (e) { console.error("cobrança: ativar tentativa paga (o webhook repete)", r.paga, (e as Error).message); }
        return "paga";
      }
    } catch (e) {
      // Sem resposta da Stripe: a linha sai mesmo assim (sem período). Se a fatura ainda for paga, o aviso estorna.
      console.error("cobrança: cancelar tentativa", stripeSubId, (e as Error).message);
    }
  }
  const t = new Date().toISOString();
  await sb.from("subscriptions").update({ status: "canceled", canceled_at: t, updated_at: t, current_period_end: null })
    .eq("id", localId).in("status", ["pending", "future"]);
  return "encerrada";
}

/**
 * Tentativas pending/future do escritório: as criadas há mais de 3 minutos são encerradas (abandonarTentativa).
 * recentes: ainda há tentativa recente (pode estar sendo paga em outra aba). pagas: alguma velha já estava paga
 * (foi ativada em vez de cancelada). Lança se a consulta falhar.
 */
export async function encerrarTentativasVelhas(sb: SB, officeId: string, now = Date.now()): Promise<{ recentes: boolean; pagas: boolean; encerradas: number }> {
  const { data, error } = await sb.from("subscriptions").select("id, stripe_subscription_id, created_at")
    .eq("office_id", officeId).in("status", ["pending", "future"]);
  if (error) throw new Error(`subscriptions: ${error.message}`);
  let recentes = false, pagas = false, encerradas = 0;
  for (const s of (data ?? []) as { id: string; stripe_subscription_id: string | null; created_at: string }[]) {
    if (now - Date.parse(s.created_at) < TENTATIVA_VELHA_MS) { recentes = true; continue; }
    if ((await abandonarTentativa(sb, s.id, s.stripe_subscription_id)) === "paga") pagas = true;
    else encerradas++;
  }
  return { recentes, pagas, encerradas };
}

/** Lê o resultado da fatura e aplica: paga ativa; recusada encerra a tentativa. */
async function aplicarResultado(sb: SB, localId: string, stripeSubId: string, invoiceId: string): Promise<ResultadoCobrancaAgora> {
  let out: Awaited<ReturnType<typeof invoiceOutcome>>;
  try { out = await invoiceOutcome(invoiceId); }
  catch (e) {
    // Sem resposta agora: a tentativa fica pendente e o webhook resolve (paga ativa; recusada cancela).
    console.error("cobrança: ler resultado", invoiceId, (e as Error).message);
    return { kind: "processing", subId: localId };
  }
  if (out.kind === "paid") {
    try { await onInvoice(sb, invoiceId, "paid"); }
    catch (e) { console.error("cobrança: ativar após pagamento (o webhook repete)", invoiceId, (e as Error).message); }
    return { kind: "paid", subId: localId };
  }
  if (out.kind === "action") return { kind: "action", subId: localId, clientSecret: out.clientSecret };
  if (out.kind === "processing") return { kind: "processing", subId: localId };
  if ((await abandonarTentativa(sb, localId, stripeSubId)) === "paga") return { kind: "paid", subId: localId };
  return { kind: "declined", message: out.message };
}

export async function assinarECobrarAgora(sb: SB, p: {
  officeId: string; customerId: string; paymentMethodId: string; plan: PlanCode; extraOabs: number; cycle: BillingCycle;
  card: { brand: string | null; last4: string | null }; attemptKey: string; kind: string;
  metadata?: Record<string, string>;
}): Promise<ResultadoCobrancaAgora> {
  const plan = normalizePlan(p.plan);
  const extra = allowsExtraOabs(plan) ? p.extraOabs : 0;
  let st: Awaited<ReturnType<typeof createSubscription>>;
  try {
    st = await criarAssinaturaNaoDesfeita(sb, {
      customerId: p.customerId, paymentMethodId: p.paymentMethodId, plan, extraOabs: extra, officeId: p.officeId,
      cycle: p.cycle, trialEnd: null, idempotencyKey: `${p.kind}-${p.attemptKey}`, kind: p.kind, metadata: p.metadata,
    }, { manterSeGravada: true });
  } catch (e) {
    console.error("cobrança: criar assinatura", p.officeId, (e as Error).message);
    return { kind: "error", status: e instanceof StripeError ? e.status : -1 };
  }
  const invoiceId = latestInvoiceId(st);
  const inserir = () => sb.from("subscriptions").insert({
    office_id: p.officeId, stripe_customer_id: p.customerId, stripe_subscription_id: st.id, stripe_payment_method_id: p.paymentMethodId,
    plan, extra_oabs: extra, amount_cents: planTotalCents(plan, extra, p.cycle), billing_cycle: p.cycle, payment_method: "credit_card",
    status: "pending", current_period_end: null,
    card_brand: p.card.brand, card_last4: p.card.last4 && /^\d{4}$/.test(p.card.last4) ? p.card.last4 : null,
  }).select("id").single();
  let { data: row, error: insErr } = await inserir();
  if (insErr?.code === "23505") {
    // Mesma chave de idempotência (clique duplo, ou nova tentativa com o mesmo cartão salvo): a linha já é desta assinatura.
    const { data: mesma } = await sb.from("subscriptions").select("id, status").eq("stripe_subscription_id", st.id).maybeSingle();
    if (mesma) {
      if (mesma.status === "active") return { kind: "paid", subId: mesma.id as string };
      if (mesma.status === "pending" && invoiceId) return aplicarResultado(sb, mesma.id as string, st.id, invoiceId);
      // Esta tentativa (mesmo cartão salvo, mesma chave) já foi recusada e encerrada: a Stripe devolveria a mesma
      // assinatura cancelada. Não é "outro pagamento em andamento".
      if (mesma.status === "canceled") {
        return { kind: "declined", message: "Esta tentativa de pagamento já foi recusada e encerrada. Digite os dados do cartão de novo ou use outro cartão." };
      }
      return { kind: "busy" };
    }
    // Outra tentativa de cartão (pending/future) do escritório. Criada há mais de 3 minutos: é encerrada (fatura
    // anulada) e esta segue, uma vez. Recente ou já paga: desfaz esta, que ainda não cobrou nada.
    const limpeza = await encerrarTentativasVelhas(sb, p.officeId).catch((e) => {
      console.error("cobrança: encerrar tentativas velhas", p.officeId, (e as Error).message);
      return null;
    });
    if (limpeza && !limpeza.recentes && !limpeza.pagas && limpeza.encerradas > 0) ({ data: row, error: insErr } = await inserir());
    if (insErr || !row) {
      await cancelSubscription(st.id).catch((e) => console.error("cobrança: desfazer duplicada", st.id, (e as Error).message));
      return { kind: "busy" };
    }
  }
  if (insErr || !row) {
    console.error("cobrança: gravar assinatura", insErr?.message);
    await cancelSubscription(st.id).catch((e) => console.error("cobrança: desfazer assinatura", st.id, (e as Error).message));
    return { kind: "error", status: 500 };
  }
  const localId = row.id as string;
  if (!invoiceId) {
    await abandonarTentativa(sb, localId, st.id);
    return { kind: "error", status: 502 };
  }
  try {
    await payInvoice(invoiceId, p.paymentMethodId, p.attemptKey);
  } catch (e) {
    // Rede: a cobrança pode ou não ter sido feita. O resultado é lido abaixo; sem leitura, fica pendente (webhook).
    console.error("cobrança: cobrar fatura", invoiceId, (e as Error).message);
  }
  return aplicarResultado(sb, localId, st.id, invoiceId);
}

/**
 * Depois do 3DS no navegador: confere de novo a fatura da tentativa pendente deste escritório.
 * Devolve null se a tentativa não existe (ou não é deste escritório).
 */
export async function concluirTentativa(sb: SB, officeId: string, localId: string): Promise<ResultadoCobrancaAgora | null> {
  const { data: s } = await sb.from("subscriptions").select("id, status, stripe_subscription_id")
    .eq("id", localId).eq("office_id", officeId).maybeSingle();
  if (!s || !s.stripe_subscription_id) return null;
  if (s.status === "active") return { kind: "paid", subId: s.id as string };
  if (s.status !== "pending") return { kind: "declined", message: "tentativa encerrada" };
  let invoiceId: string | null = null;
  try {
    const st = await getSubscription(s.stripe_subscription_id as string);
    // Encerrada na Stripe (3DS recusado e a assinatura expirou, ou cancelada): a tentativa sai.
    if (st.status === "canceled" || st.status === "incomplete_expired") {
      await abandonarTentativa(sb, localId, null);
      return { kind: "declined", message: "tentativa encerrada" };
    }
    invoiceId = latestInvoiceId(st);
  }
  catch (e) { console.error("cobrança: consultar tentativa", localId, (e as Error).message); return { kind: "processing", subId: localId }; }
  if (!invoiceId) return { kind: "processing", subId: localId };
  // Depois do 3DS recusado ou fechado, o pagamento volta para requires_payment_method (ou é cancelado): invoiceOutcome
  // devolve "declined" e aplicarResultado encerra a tentativa (cancela na Stripe e no banco). Nada foi cobrado.
  return aplicarResultado(sb, localId, s.stripe_subscription_id as string, invoiceId);
}
