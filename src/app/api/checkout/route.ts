import { after } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { logActivity } from "@/lib/auth";
import { rateLimitKey } from "@/lib/security";
import { enforceOabLimit, recordBillingIssue } from "@/lib/billing";
import {
  getSetupIntent, createSubscription, cancelSubscription, preauthorizeCard, cardPreauthEnabled, cardTrialKey,
  updateSubscriptionPaymentMethod, setDefaultPaymentMethod, type StPaymentMethod,
} from "@/lib/stripe";
import { assinarECobrarAgora, criarAssinaturaNaoDesfeita, encerrarTentativaNaStripe } from "@/lib/cobrar-agora";
import { onInvoice } from "@/lib/stripe-eventos";
import { comTravaCobranca, TRAVA_OCUPADA_MSG } from "@/lib/trava-cobranca";
import { idsComCreditoUsado, idsComCreditoPendente, CREDITO_PENDENTE_MSG } from "@/lib/indicacao-credito";
import {
  abrirCheckout, chavesDoTeste, falhaStripe, json, liberarChaves, planoSchema, reservarChaves, testeDisponivel, usadasEmOutro,
  type CheckoutCtx,
} from "@/lib/checkout";
import {
  planTotalCents, subscriptionGrantsAccess, LIVE_SUB_STATUSES, normalizePlan, allowsExtraOabs,
  trialEndsAtFrom, reactivationStart, subscriptionStartDate, ddmm, brl, PLANS,
} from "@/lib/plans";

export const runtime = "nodejs";
// O início do teste busca as publicações dos últimos dias (backfill_days) em segundo plano (after).
export const maxDuration = 300;

const schema = z.object({
  ...planoSchema,
  setupIntentId: z.string({ required_error: "Cartão não informado." }).regex(/^seti_[A-Za-z0-9]{6,100}$/, "Cartão inválido. Digite os dados de novo."),
}, { invalid_type_error: "Dados inválidos." });

type SubRow = {
  id: string; status: string; plan: string; extra_oabs: number; billing_cycle: string | null; stripe_subscription_id: string | null;
  stripe_customer_id: string | null; stripe_payment_method_id: string | null;
  payment_method: string | null; current_period_end: string | null; created_at: string; trial_ends_at: string | null;
};
type SB = ReturnType<typeof createAdminClient>;

/** Assinatura paga no cartão (a cortesia do admin não tem forma de pagamento e não é cobrada). */
const isPaga = (s: SubRow) => s.payment_method === "credit_card";
/** Cortesia do admin (linha sem forma de pagamento e sem assinatura na Stripe). */
const isCortesia = (s: SubRow) => !s.payment_method && !s.stripe_subscription_id;
/**
 * Cortesia ainda vigente: fim no futuro. Conta também a "canceled" com fim no futuro (o cancelamento pelo painel
 * encerrava a cortesia por engano; ela continua valendo até o fim).
 */
const isCortesiaVigente = (s: SubRow, now: number) =>
  isCortesia(s) && (s.status === "active" || s.status === "canceled") && !!s.current_period_end && Date.parse(s.current_period_end) > now;

/** Tentativa de cobrança (pending/future) criada há menos de 3 minutos: pode estar sendo paga agora em outra aba. */
const TENTATIVA_RECENTE_MS = 3 * 60_000;
const EM_PROCESSAMENTO = "Já existe um pagamento em processamento. Aguarde alguns minutos e atualize a página.";
const tentativaRecente = (subs: SubRow[], now = Date.now()) =>
  subs.some((s) => (s.status === "pending" || s.status === "future") && now - Date.parse(s.created_at) < TENTATIVA_RECENTE_MS);
/** Agendar a menos de 2 minutos do agora não funciona (a Stripe ignora trial_end tão perto): cobra na hora. */
const AGENDA_MINIMA_MS = 2 * 60_000;

/**
 * Encerra as tentativas de cobrança em aberto (pending/future, nunca pagas) que esta nova assinatura substitui:
 * a fatura em aberto é anulada e o pagamento que aguardava 3DS é cancelado ANTES de cancelar a assinatura na
 * Stripe (encerrarTentativaNaStripe). Devolve uma resposta de erro se alguma não puder ser encerrada (para não
 * cobrar em dobro), se alguma acabou de ser criada (outra aba pode estar pagando) ou se alguma já estava paga.
 */
async function cancelOpenAttempts(sb: SB, subs: SubRow[]) {
  const statuses = ["pending", "future"];
  const alvo = subs.filter((x) => statuses.includes(x.status));
  if (tentativaRecente(alvo)) return json({ error: EM_PROCESSAMENTO }, 409);
  for (const s of alvo) {
    if (s.stripe_subscription_id) {
      let r: Awaited<ReturnType<typeof encerrarTentativaNaStripe>>;
      try { r = await encerrarTentativaNaStripe(s.stripe_subscription_id); }
      catch (e) {
        console.error("checkout: cancelar tentativa anterior", s.id, (e as Error).message);
        return json({ error: "Não foi possível cancelar a tentativa de pagamento anterior. Tente de novo em instantes." }, 502);
      }
      if (r.paga) {
        // A tentativa anterior foi paga (3DS concluído agora há pouco): ativa e não cria outra.
        await onInvoice(sb, r.paga, "paid").catch((e) => console.error("checkout: ativar tentativa paga (o webhook repete)", r.paga, (e as Error).message));
        return json({ error: "Um pagamento anterior deste escritório acabou de ser confirmado. Atualize a página para ver o plano antes de trocar." }, 409);
      }
    }
    const t = new Date().toISOString();
    // Tentativa nunca paga: sem período, para a cancelada não contar como acesso pago.
    await sb.from("subscriptions").update({ status: "canceled", canceled_at: t, updated_at: t, current_period_end: null }).eq("id", s.id).in("status", statuses);
  }
  return null;
}

/**
 * Desfaz na Stripe uma assinatura que acabou de ser criada e não pode ficar. Falhou: registra a pendência para o
 * admin cancelar no painel (cancelamento_pendente) e devolve false (quem chamou NÃO marca a linha como cancelada).
 */
async function desfazerNaStripe(sb: SB, stSubId: string, p: { officeId: string; subscriptionId?: string | null; motivo: string }) {
  try {
    await cancelSubscription(stSubId);
    return true;
  } catch (e) {
    console.error("checkout: desfazer assinatura na Stripe", stSubId, (e as Error).message);
    await recordBillingIssue(sb, {
      kind: "cancelamento_pendente", ref: stSubId, officeId: p.officeId, subscriptionId: p.subscriptionId ?? null,
      detail: `${p.motivo} A assinatura ${stSubId} não foi cancelada na Stripe (sem resposta). Cancelar no painel da Stripe para não cobrar em dobro.`,
    });
    return false;
  }
}

const cardInfo = (pm: StPaymentMethod) => ({
  brand: pm.card?.brand ?? null,
  last4: /^\d{4}$/.test(String(pm.card?.last4 ?? "")) ? (pm.card!.last4 as string) : null,
});

/**
 * Troca só o cartão da assinatura existente (mesmo plano, extras e ciclo): sem nova assinatura e sem cobrança.
 * As próximas faturas dela (e do cliente) passam a usar o cartão novo.
 */
async function trocarCartao(sb: SB, alvo: SubRow, p: {
  customerId: string; pm: StPaymentMethod; card: { brand: string | null; last4: string | null }; officeId: string; userId: string;
}) {
  if (!alvo.stripe_subscription_id || (alvo.stripe_customer_id && alvo.stripe_customer_id !== p.customerId)) {
    return json({ error: "Não foi possível trocar o cartão desta assinatura por aqui. Fale com o suporte." }, 409);
  }
  try {
    await updateSubscriptionPaymentMethod(alvo.stripe_subscription_id, p.pm.id);
  } catch (e) {
    console.error("checkout: trocar cartão da assinatura", alvo.stripe_subscription_id, (e as Error).message);
    return falhaStripe(e);
  }
  // Padrão do cliente (novas tentativas e faturas avulsas). Falha aqui não desfaz a troca na assinatura.
  await setDefaultPaymentMethod(p.customerId, p.pm.id).catch((e) => console.error("checkout: cartão padrão do cliente", (e as Error).message));
  const t = new Date().toISOString();
  const { error } = await sb.from("subscriptions").update({
    stripe_payment_method_id: p.pm.id, card_brand: p.card.brand, card_last4: p.card.last4, updated_at: t,
  }).eq("id", alvo.id);
  if (error) console.error("checkout: gravar cartão novo (a Stripe já usa o novo)", alvo.id, error.message);
  await logActivity(p.officeId, p.userId, "subscription.card_updated", "subscription", alvo.stripe_subscription_id, { status: alvo.status, brand: p.card.brand });
  return json({
    ok: true, status: "card_updated",
    message: `Cartão atualizado. As próximas cobranças usam o ${p.card.last4 ? `cartão final ${p.card.last4}` : "cartão novo"}.`,
  });
}

/**
 * 2º passo do checkout (o cartão já foi salvo pela Stripe no navegador, com 3DS se o banco pediu):
 * começa o teste grátis com o cartão ou assina com a cobrança na hora.
 * Respostas: {status:"trialing"} | {status:"active"} | {status:"pending"} (pagamento em processamento) |
 * {status:"action", clientSecret, subscriptionId} (o banco pediu autenticação: o navegador confirma e chama
 * /api/checkout/confirmar) | {status:"scheduled", message} (reativação dentro do período já pago, ou cartão
 * cadastrado durante a cortesia: a 1ª cobrança fica para o fim dela) | {status:"card_updated", message} (mesmo
 * plano, extras e ciclo: só o cartão da assinatura existente foi trocado, sem cobrança).
 */
export async function POST(req: Request) {
  const a = await abrirCheckout();
  if ("res" in a) return a.res;
  const { ctx } = a;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: p.error.issues[0]?.message ?? "Dados inválidos." }, 400);
  if (!(await rateLimitKey("checkout-finalizar", ctx.office.id, 20, 3600, { failClosed: true }))) {
    return json({ error: "Muitas tentativas de pagamento. Aguarde um pouco e tente de novo." }, 429);
  }
  const sb = createAdminClient();
  // Uma operação de pagamento por escritório de cada vez (abas, clique duplo, cortesia do admin ao mesmo tempo).
  return comTravaCobranca(sb, ctx.office.id, () => json({ error: TRAVA_OCUPADA_MSG }, 409), () => finalizar(sb, ctx, p.data));
}

async function finalizar(sb: SB, ctx: CheckoutCtx, data: z.infer<typeof schema>) {
  const p = { data };
  const officeId = ctx.office.id;
  const plan = p.data.plan;
  const extra = allowsExtraOabs(plan) ? p.data.extraOabs : 0;
  const cycle = p.data.cycle;
  const amount = planTotalCents(plan, extra, cycle);
  const now = Date.now();

  // O cartão: SetupIntent concluído, criado por nós para ESTE escritório (o metadado é gravado só pelo servidor).
  let customerId: string; let pm: StPaymentMethod;
  try {
    const si = await getSetupIntent(p.data.setupIntentId);
    if (si.metadata?.office_id !== officeId || !si.customer) return json({ error: "Cartão inválido. Digite os dados de novo." }, 400);
    if (si.status !== "succeeded" || !si.payment_method || typeof si.payment_method === "string") {
      return json({ error: "O cartão ainda não foi confirmado. Digite os dados de novo." }, 400);
    }
    customerId = si.customer; pm = si.payment_method;
  } catch (e) {
    console.error("checkout: SetupIntent", (e as Error).message);
    return falhaStripe(e);
  }
  const card = cardInfo(pm);

  const { data: subsData, error: subsErr } = await sb.from("subscriptions")
    .select("id, status, plan, extra_oabs, billing_cycle, stripe_subscription_id, stripe_customer_id, stripe_payment_method_id, payment_method, current_period_end, created_at, trial_ends_at")
    .eq("office_id", officeId).order("created_at", { ascending: false });
  if (subsErr) return json({ error: "Não foi possível consultar sua assinatura. Tente de novo." }, 500);
  const subs = (subsData ?? []) as SubRow[];
  const live = subs.filter((s) => (LIVE_SUB_STATUSES as readonly string[]).includes(s.status));

  /* ---------- Teste grátis com cartão ---------- */
  if (p.data.trial) {
    if (!testeDisponivel(ctx.office, now)) return json({ error: "O teste grátis deste escritório já foi usado. Assine com a cobrança começando hoje.", code: "trial_used" }, 409);
    // Clique duplo / duas abas: o MESMO pedido (plano, extras, ciclo e cartão) virou teste há menos de 2 minutos →
    // devolve o mesmo. Troca de plano ou de cartão segue o fluxo normal de troca.
    const recente = live.find((s) => s.status === "trialing" && s.stripe_subscription_id && now - Date.parse(s.created_at) < 120_000
      && normalizePlan(s.plan) === plan && s.extra_oabs === extra && (s.billing_cycle ?? "monthly") === cycle && s.stripe_payment_method_id === pm.id);
    if (recente) return json({ ok: true, status: "trialing", trialEndsAt: recente.trial_ends_at ?? ctx.office.trial_ends_at });
    // Pagamento com cartão acabou de começar (outra aba): não cancela nem cria nada agora.
    if (tentativaRecente(live, now)) return json({ error: EM_PROCESSAMENTO }, 409);

    // Anti-abuso: um teste por CPF/CNPJ, por OAB e por cartão. As chaves são registradas AGORA (inserção atômica),
    // antes da assinatura; se o teste não começar, as registradas por esta tentativa saem.
    let inseridas: string[] = [];
    const liberar = () => liberarChaves(sb, officeId, inseridas);
    try {
      const ch = await chavesDoTeste(sb, officeId, ctx.user.email ?? "", p.data.document);
      const r1 = await reservarChaves(sb, officeId, ch.doc, ch.doc);
      if (!r1.ok) return json({ error: "Este CPF/CNPJ já teve um teste grátis. Assine com a cobrança começando hoje.", code: "trial_used" }, 409);
      inseridas.push(...r1.inseridas);
      for (const o of ch.oabs) {
        const r = await reservarChaves(sb, officeId, [o.k.claim], o.k.check);
        if (!r.ok) {
          await liberar();
          return json({ error: `A ${o.nome} já teve o teste grátis em outra conta (cada OAB tem um teste só). Assine com a cobrança começando hoje.`, code: "trial_used" }, 409);
        }
        inseridas.push(...r.inseridas);
      }
      const cardKey = cardTrialKey(pm);
      if (cardKey) {
        if ((await usadasEmOutro(sb, [cardKey], officeId)).length) {
          await liberar();
          return json({ error: "Este cartão já foi usado em um teste grátis. Use outro cartão ou assine com a cobrança começando hoje.", code: "trial_used" }, 409);
        }
        const r = await reservarChaves(sb, officeId, [cardKey], [cardKey]);
        if (!r.ok) {
          await liberar();
          return json({ error: "Este cartão já foi usado em um teste grátis. Use outro cartão ou assine com a cobrança começando hoje.", code: "trial_used" }, 409);
        }
        inseridas.push(...r.inseridas);
      }
    } catch (e) {
      console.error("checkout: teste (chaves)", (e as Error).message);
      await liberar();
      return json({ error: "Não foi possível conferir o teste grátis agora. Tente de novo em instantes." }, 500);
    }

    // Validação de R$ 1,00 sem captura, cancelada na hora (só com STRIPE_CARD_PREAUTH=1; por padrão a Stripe
    // já valida o cartão ao salvá-lo, sem cobrança).
    if (cardPreauthEnabled()) {
      try {
        const auth = await preauthorizeCard({ customerId, paymentMethodId: pm.id, officeId, attemptKey: `${pm.id}-${new Date(now).toISOString().slice(0, 16)}` });
        if (!auth.ok) {
          await liberar();
          await logActivity(officeId, ctx.user.id, "trial.card_declined", "office", officeId, { status: auth.status });
          return json({ error: "O banco não autorizou o cartão. Confira os dados ou use outro cartão. O teste não foi iniciado." }, 402);
        }
      } catch (e) {
        console.error("checkout: validação do cartão", (e as Error).message);
        await liberar();
        return falhaStripe(e);
      }
    }

    // Assinatura com a 1ª cobrança no fim do teste. O teste começa agora se ainda não tinha começado.
    // Na troca de cartão ou de plano, a nova é criada ANTES de cancelar a anterior.
    const trialEnd = ctx.office.trial_ends_at ? Date.parse(ctx.office.trial_ends_at) : NaN;
    const startsNow = !Number.isFinite(trialEnd);
    const endsAt = startsNow ? trialEndsAtFrom(now) : new Date(trialEnd);
    let st: Awaited<ReturnType<typeof createSubscription>>;
    try {
      st = await createSubscription({ customerId, paymentMethodId: pm.id, plan, extraOabs: extra, officeId, cycle, trialEnd: endsAt, idempotencyKey: `trial-${p.data.setupIntentId}`, kind: "teste" });
    } catch (e) {
      console.error("checkout: assinatura do teste", (e as Error).message);
      await liberar();
      return falhaStripe(e);
    }
    // Tentativas de cobrança em aberto (nunca pagas) saem. Se não saírem, desfaz a nova.
    const blocked = await cancelOpenAttempts(sb, live.filter((s) => s.stripe_subscription_id !== st.id));
    if (blocked) {
      await desfazerNaStripe(sb, st.id, { officeId, motivo: "Teste com cartão não iniciado (tentativa anterior em aberto)." });
      await liberar();
      return blocked;
    }
    // Troca de plano ou de cartão no teste. A falha ao gravar a nova NUNCA pode apagar o teste:
    //  1. a anterior sai só no banco (o índice permite um teste por escritório);
    //  2. a nova é gravada; falhou → a anterior volta a "trialing" e a nova é desfeita na Stripe;
    //  3. deu certo → a anterior é cancelada na Stripe (falhou: pendência para o admin; a nova fica).
    const anteriores = live.filter((s) => s.status === "trialing" && s.stripe_subscription_id !== st.id);
    const marcadas: SubRow[] = [];
    const voltarAnteriores = async () => {
      for (const a of marcadas) {
        const { error } = await sb.from("subscriptions")
          .update({ status: "trialing", canceled_at: null, current_period_end: a.current_period_end, updated_at: new Date().toISOString() })
          .eq("id", a.id).eq("status", "canceled");
        if (error) console.error("checkout: devolver o teste anterior", a.id, error.message);
      }
    };
    for (const a of anteriores) {
      const t = new Date().toISOString();
      const { data: m, error } = await sb.from("subscriptions").update({ status: "canceled", canceled_at: t, updated_at: t, current_period_end: null })
        .eq("id", a.id).eq("status", "trialing").select("id");
      if (error) {
        console.error("checkout: encerrar o teste anterior", a.id, error.message);
        await voltarAnteriores();
        await desfazerNaStripe(sb, st.id, { officeId, motivo: "Troca no teste não concluída (falha ao gravar)." });
        await liberar();
        return json({ error: "Não foi possível trocar agora. O teste continua como estava e nada foi cobrado. Tente de novo." }, 500);
      }
      if (m?.length) marcadas.push(a);
    }
    const { error: insErr } = await sb.from("subscriptions").insert({
      office_id: officeId, stripe_customer_id: customerId, stripe_subscription_id: st.id, stripe_payment_method_id: pm.id,
      plan, extra_oabs: extra, amount_cents: amount, billing_cycle: cycle, payment_method: "credit_card", status: "trialing",
      trial_ends_at: endsAt.toISOString(), current_period_end: null, card_brand: card.brand, card_last4: card.last4,
    });
    if (insErr) {
      if (insErr.code === "23505") {
        // Repetição do mesmo pedido: a mesma assinatura (mesma chave de idempotência) já está gravada e em teste.
        const { data: mesma } = await sb.from("subscriptions").select("id, status, trial_ends_at").eq("stripe_subscription_id", st.id).maybeSingle();
        if (mesma && mesma.status === "trialing") {
          await voltarAnteriores();
          return json({ ok: true, status: "trialing", trialEndsAt: mesma.trial_ends_at ?? endsAt.toISOString() });
        }
      }
      await voltarAnteriores();
      await desfazerNaStripe(sb, st.id, { officeId, motivo: "Teste com cartão não gravado." });
      await liberar();
      if (insErr.code === "23505") return json({ error: "Já existe um teste com cartão em processamento. Atualize a página." }, 409);
      console.error("checkout: gravar assinatura do teste", insErr.message);
      return json({ error: startsNow
        ? "Não foi possível começar o teste. Nenhuma cobrança foi agendada. Tente de novo."
        : "Não foi possível trocar agora. O teste continua como estava e nada foi cobrado. Tente de novo." }, 500);
    }
    for (const a of marcadas) {
      if (!a.stripe_subscription_id) continue;
      try { await cancelSubscription(a.stripe_subscription_id); }
      catch (e) {
        // A nova fica (o teste já está nela). Se a anterior cobrar no fim do teste, o aviso estorna (cancelada no teste).
        console.error("checkout: cancelar o teste anterior na Stripe", a.stripe_subscription_id, (e as Error).message);
        await recordBillingIssue(sb, {
          kind: "cancelamento_pendente", ref: a.stripe_subscription_id, officeId, subscriptionId: a.id,
          detail: `Teste trocado (plano ou cartão): a assinatura anterior ${a.stripe_subscription_id} não foi cancelada na Stripe. Cancelar no painel da Stripe antes do fim do teste.`,
        });
      }
    }
    const { error: offErr } = await sb.from("offices")
      .update({ plan, extra_oabs: extra, ...(startsNow ? { trial_ends_at: endsAt.toISOString() } : {}) })
      .eq("id", officeId).eq("status", "trialing");
    if (offErr) console.error("checkout: escritório do teste", offErr.message);
    // Troca para um plano menor no teste: só as OABs que cabem continuam monitoradas (as mais novas são pausadas).
    else await enforceOabLimit(sb, officeId, plan, extra);
    await logActivity(officeId, ctx.user.id, "trial.started", "subscription", st.id, {
      plan, extra_oabs: extra, cycle, trial_ends_at: endsAt.toISOString(), first_charge_cents: amount, preauth: cardPreauthEnabled(), replaced: !startsNow,
    });
    if (startsNow) {
      // Busca os últimos dias (backfill_days) das OABs do escritório (o teste começou agora).
      const { data: oabs } = await sb.from("oabs").select("id").eq("office_id", officeId).eq("active", true).limit(10);
      after(async () => {
        const { syncDjen, processAiQueue } = await import("@/lib/sync");
        for (const o of (oabs ?? []) as { id: string }[]) await syncDjen("onboarding", { oabId: o.id }).catch(() => {});
        await processAiQueue(30).catch(() => {});
      });
    }
    return json({ ok: true, status: "trialing", trialEndsAt: endsAt.toISOString() });
  }

  /* ---------- Assinar (cobrança na hora, ou no fim da cortesia / do período já pago) ---------- */
  // Pagamento com cartão acabou de começar (outra aba): não cancela nem cria nada agora (evita cobrança dupla).
  if (tentativaRecente(live, now)) return json({ error: EM_PROCESSAMENTO }, 409);

  // Assinaturas de cartão vivas que já cobraram (existe pagamento pago delas).
  const cartaoVivas = live.filter((s) => isPaga(s) && !!s.stripe_subscription_id);
  const cobrou = new Set<string>();
  if (cartaoVivas.length) {
    const { data: pg, error: pgErr } = await sb.from("payments").select("subscription_id")
      .eq("office_id", officeId).eq("status", "paid").in("subscription_id", cartaoVivas.map((s) => s.id));
    if (pgErr) return json({ error: "Não foi possível consultar sua assinatura. Tente de novo." }, 500);
    for (const r of (pg ?? []) as { subscription_id: string | null }[]) if (r.subscription_id) cobrou.add(r.subscription_id);
  }
  // "Agendada": assinatura de cartão que nunca cobrou e só começa a cobrar no fim da cortesia ou do período já pago
  // (ativa sem nenhum pagamento, ou em teste na Stripe num escritório que já não está no teste: recebeu cortesia).
  // Pode ser substituída por outra agendada sem cobrança em dobro.
  const isAgendada = (s: SubRow) => isPaga(s) && !!s.stripe_subscription_id && !cobrou.has(s.id)
    && ((s.status === "active" && !!s.current_period_end && Date.parse(s.current_period_end) > now)
      || (s.status === "trialing" && ctx.office.status !== "trialing"));
  const agendadas = live.filter(isAgendada);
  const mesmoPedido = (s: SubRow) => normalizePlan(s.plan) === plan && s.extra_oabs === extra && (s.billing_cycle ?? "monthly") === cycle;

  // Mesmo plano, extras e ciclo de uma assinatura de cartão vigente (paga) ou agendada: troca só o cartão dela.
  const samePaid = live.find((s) => isPaga(s) && (s.status === "active" || s.status === "paid") && mesmoPedido(s) && subscriptionGrantsAccess(s));
  const alvoCartao = (ctx.office.status === "active" ? samePaid : undefined) ?? agendadas.find(mesmoPedido);
  if (alvoCartao) return trocarCartao(sb, alvoCartao, { customerId, pm, card, officeId, userId: ctx.user.id });

  // Crédito de indicação com adiamento na Stripe ainda não confirmado ("pending") numa assinatura de cartão que
  // seria substituída ou cujo fim entra no início da nova (canceladas incluídas, como em reactivationStart): o fim
  // dela ainda pode voltar atrás (o mês volta ao saldo). Nada muda até confirmar.
  try {
    if ((await idsComCreditoPendente(sb, subs.filter(isPaga).map((s) => s.id))).size) return json({ error: CREDITO_PENDENTE_MSG }, 409);
  } catch (e) {
    console.error("checkout: crédito de indicação pendente", (e as Error).message);
    return json({ error: "Não foi possível consultar sua assinatura. Tente de novo." }, 500);
  }

  // Tentativas anteriores ainda não pagas (criadas há mais de 3 minutos) saem antes da nova. Ativas, em atraso ou
  // em teste continuam até a nova ser paga; aí são canceladas (sem cobrança em dobro).
  // A cortesia do admin nunca é cancelada aqui: ela segue até o fim dela.
  const blocked = await cancelOpenAttempts(sb, live.filter((s) => !isCortesia(s)));
  if (blocked) return blocked;

  // Agendadas cujo fim foi estendido por crédito de indicação: esse mês já está pago (com o crédito). Ao substituir,
  // o fim delas conta como período pago (a nova começa depois dele) e a cancelada mantém o fim (o mês não se perde).
  let creditou: Set<string>;
  try { creditou = await idsComCreditoUsado(sb, agendadas.map((s) => s.id)); }
  catch (e) {
    console.error("checkout: crédito de indicação das agendadas", (e as Error).message);
    return json({ error: "Não foi possível consultar sua assinatura. Tente de novo." }, 500);
  }
  const fimsCredito = agendadas.filter((s) => creditou.has(s.id) && !!s.current_period_end)
    .map((s) => Date.parse(s.current_period_end!)).filter((t) => Number.isFinite(t) && t > now);
  /** Período já pago (com dinheiro ou com crédito de indicação): a cancelada mantém o fim. */
  const periodoPago = (s: SubRow) => cobrou.has(s.id) || creditou.has(s.id);

  // Quando a nova assinatura começa a cobrar:
  //  - com cortesia vigente: SEMPRE agendada, para o maior fim entre as cortesias e o período já cobrado
  //    (nunca cobra durante a cortesia);
  //  - sem cortesia e sem assinatura de cartão viva que já valha (as agendadas não contam): no fim do período
  //    pago de uma assinatura cancelada, como na reativação pelo painel;
  //  - senão, na hora.
  const pagasVivas = live.filter((s) => isPaga(s) && !isAgendada(s) && s.status !== "pending" && s.status !== "future");
  const fimCortesias = subs.filter((s) => isCortesiaVigente(s, now)).map((s) => Date.parse(s.current_period_end!));
  const fimCortesia = fimCortesias.length ? Math.max(...fimCortesias) : NaN;
  const comCortesia = Number.isFinite(fimCortesia);
  const resume = reactivationStart({ officeStatus: ctx.office.status, trialEndsAt: ctx.office.trial_ends_at, subs: subs.filter(isPaga) }, now);
  const fimsPagos = [
    ...(resume.kind === "paid" ? [Date.parse(resume.startAt)] : []),
    ...(comCortesia ? pagasVivas.map((s) => (s.current_period_end ? Date.parse(s.current_period_end) : NaN)).filter((t) => Number.isFinite(t) && t > now) : []),
    ...fimsCredito,
  ];
  const fimPago = fimsPagos.length ? Math.max(...fimsPagos) : NaN;
  const porCortesia = comCortesia && !(Number.isFinite(fimPago) && fimPago > fimCortesia);
  let resumeAt: string | null = comCortesia
    ? new Date(Number.isFinite(fimPago) ? Math.max(fimCortesia, fimPago) : fimCortesia).toISOString()
    : !pagasVivas.length && Number.isFinite(fimPago) ? new Date(fimPago).toISOString() : null;
  // A menos de 2 minutos do fim: agendar não funciona (a Stripe ignora um trial_end tão perto e a assinatura ficaria
  // sem cobrança). Cobra na hora; as antigas saem quando o pagamento for confirmado.
  if (resumeAt && Date.parse(resumeAt) - now < AGENDA_MINIMA_MS) resumeAt = null;

  if (resumeAt) {
    let st: Awaited<ReturnType<typeof createSubscription>>;
    try {
      // Mesma chave por cartão salvo (clique duplo); se ela devolver uma assinatura já desfeita, nasce outra.
      st = await criarAssinaturaNaoDesfeita(sb, { customerId, paymentMethodId: pm.id, plan, extraOabs: extra, officeId, cycle, trialEnd: resumeAt, idempotencyKey: `reativar-${p.data.setupIntentId}`, kind: "reativacao" });
    } catch (e) {
      console.error("checkout: reativar", (e as Error).message);
      return falhaStripe(e);
    }
    const { data: row, error: insErr } = await sb.from("subscriptions").insert({
      office_id: officeId, stripe_customer_id: customerId, stripe_subscription_id: st.id, stripe_payment_method_id: pm.id,
      plan, extra_oabs: extra, amount_cents: amount, billing_cycle: cycle, payment_method: "credit_card", status: "active", current_period_end: resumeAt,
      card_brand: card.brand, card_last4: card.last4,
    }).select("id").single();
    // Repetição (mesma chave): só vale a linha já gravada se ela ainda estiver viva (uma desfeita antes não conta).
    const mesma = !row && insErr?.code === "23505"
      ? (await sb.from("subscriptions").select("id, status").eq("stripe_subscription_id", st.id).maybeSingle()).data : null;
    const nova = row ?? (mesma && (LIVE_SUB_STATUSES as readonly string[]).includes(String(mesma.status)) ? { id: mesma.id } : null);
    if (!nova) {
      console.error("checkout: gravar reativação", insErr?.message);
      await desfazerNaStripe(sb, st.id, { officeId, motivo: "Assinatura agendada não gravada no banco." });
      return json({ error: "Não foi possível concluir agora. Nada foi cobrado. Tente de novo." }, 500);
    }

    // Só agora (nova criada e gravada) as substituídas saem, na Stripe e no banco: as agendadas e, com cortesia,
    // também a de cartão que já cobrou (senão ela renovaria no fim da cortesia junto com a nova).
    // Se a 1ª não sair, a nova é desfeita (sem cobrança em dobro). As que nunca cobraram saem primeiro.
    const substituir = (comCortesia
      ? live.filter((s) => isPaga(s) && !!s.stripe_subscription_id && s.status !== "pending" && s.status !== "future")
      : agendadas)
      .filter((s) => s.stripe_subscription_id !== st.id)
      .sort((a, b) => Number(periodoPago(a)) - Number(periodoPago(b)));
    const saidas: string[] = [];
    for (const s of substituir) {
      try { await cancelSubscription(s.stripe_subscription_id!); }
      catch (e) {
        console.error("checkout: cancelar assinatura substituída", s.id, (e as Error).message);
        if (saidas.length) {
          // Alguma substituída já saiu: desfazer a nova deixaria o escritório sem assinatura no fim. A nova fica;
          // a que não saiu vira pendência para o admin cancelar no painel (sem cobrança em dobro).
          await recordBillingIssue(sb, {
            kind: "cancelamento_pendente", ref: s.stripe_subscription_id!, officeId, subscriptionId: s.id,
            detail: `Troca de assinatura concluída (nova ${st.id}), mas a anterior ${s.stripe_subscription_id} não foi cancelada na Stripe. Cancelar no painel da Stripe para não cobrar em dobro.`,
          });
          // Cancelada aqui (como no teste): se ela cobrar, o aviso estorna/revisa em vez de reativar o plano antigo
          // e cancelar a nova.
          const tp = new Date().toISOString();
          const { error: pErr } = await sb.from("subscriptions")
            .update({ status: "canceled", canceled_at: tp, updated_at: tp, ...(periodoPago(s) ? {} : { current_period_end: null }) })
            .eq("id", s.id).in("status", [...LIVE_SUB_STATUSES]);
          if (pErr) console.error("checkout: gravar substituída pendente como cancelada", s.id, pErr.message);
          continue;
        }
        // Desfaz a nova. Só marca cancelada no banco se a Stripe confirmou; senão ela continua registrada como está
        // (viva na Stripe) e o admin recebe a pendência para cancelar no painel.
        const desfeita = await desfazerNaStripe(sb, st.id, { officeId, subscriptionId: nova.id as string, motivo: "Troca de assinatura não concluída (a anterior não saiu)." });
        if (desfeita) {
          const t = new Date().toISOString();
          await sb.from("subscriptions").update({ status: "canceled", canceled_at: t, updated_at: t, current_period_end: null }).eq("stripe_subscription_id", st.id);
          return json({ error: "Não foi possível concluir a troca agora. Nada foi cobrado e a assinatura anterior continua. Atualize a página e tente de novo em alguns minutos." }, 502);
        }
        return json({ error: "Não foi possível concluir a troca agora, e o sistema de pagamento não confirmou o desfazimento. Nada foi cobrado hoje. Nossa equipe foi avisada e vai deixar só uma assinatura, sem cobrança em dobro. Atualize a página e, se precisar, fale com o suporte." }, 502);
      }
      const t = new Date().toISOString();
      const { error: upErr } = await sb.from("subscriptions")
        .update({ status: "canceled", canceled_at: t, updated_at: t, ...(periodoPago(s) ? {} : { current_period_end: null }) })
        .eq("id", s.id).in("status", [...LIVE_SUB_STATUSES]);
      if (upErr) console.error("checkout: gravar substituída como cancelada (o aviso da Stripe repete)", s.id, upErr.message);
      saidas.push(s.id);
    }

    if (row) {
      await logActivity(officeId, ctx.user.id, porCortesia ? "subscription.created" : "subscription.reactivated", "subscription", st.id, {
        plan, cycle, method: "card", start_at: resumeAt, quando: porCortesia ? "cortesia" : "paid", por: "checkout",
        substituidas: saidas, ...(saidas.length < substituir.length ? { cancelamento_pendente: substituir.filter((s) => !saidas.includes(s.id)).map((s) => s.id) } : {}),
      });
    }
    const dia = subscriptionStartDate(resumeAt);
    if (porCortesia) {
      return json({ ok: true, status: "scheduled", message: `${substituir.length ? "Assinatura alterada" : "Cartão cadastrado"}. A 1ª cobrança, de ${brl(amount)}, será em ${ddmm(dia)}, no fim da cortesia.` });
    }
    return json({ ok: true, status: "scheduled", message: `${substituir.length ? "Assinatura alterada" : "Assinatura reativada"}. A próxima cobrança, de ${brl(amount)}, será em ${ddmm(dia)}${normalizePlan(ctx.office.plan) !== plan ? `, quando o plano ${PLANS[plan].name} passa a valer` : ""}.` });
  }

  const r = await assinarECobrarAgora(sb, {
    officeId, customerId, paymentMethodId: pm.id, plan, extraOabs: extra, cycle, card, attemptKey: p.data.setupIntentId, kind: "assinatura",
  });
  switch (r.kind) {
    case "paid":
      await logActivity(officeId, ctx.user.id, "subscription.created", "subscription", r.subId, { plan, cycle, method: "card" });
      return json({ ok: true, status: "active" });
    case "action":
      return json({ ok: true, status: "action", clientSecret: r.clientSecret, subscriptionId: r.subId });
    case "processing":
      return json({ ok: true, status: "pending" });
    case "declined":
      return json({ error: "Pagamento recusado pelo banco. Confira os dados ou use outro cartão. Nada foi cobrado." }, 402);
    case "busy":
      return json({ error: "Já existe um pagamento com cartão em processamento. Aguarde alguns minutos antes de tentar de novo." }, 409);
    default:
      return falhaStripe(r.status);
  }
}
