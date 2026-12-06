import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import {
  verifyWebhookAuth, getInvoice, getOrder, getCharge, getSubscription, cancelSubscription, cancelPendingPixPayments,
  enforceBillingAccess, cancelCharge, PagarmeError, type PgCharge, type PgOrder,
} from "@/lib/pagarme";
import { addOneMonth, LIVE_SUB_STATUSES, BILLING_GRACE_DAYS, CARD_RENEWAL_TOLERANCE_DAYS, normalizePlan, allowsExtraOabs } from "@/lib/plans";
import { qualifyReferral } from "@/lib/indicacao";
import { enforceOabLimit, recordBillingIssue } from "@/lib/billing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SB = ReturnType<typeof createAdminClient>;
type LocalSub = {
  id: string; office_id: string; plan: string; extra_oabs: number; amount_cents: number; status: string;
  payment_method: string | null; current_period_end: string | null; pagarme_subscription_id: string | null;
  trial_ends_at?: string | null; canceled_at?: string | null;
};
type LocalPay = { id: string; office_id: string | null; subscription_id: string | null; amount_cents: number; method: string | null; status: string; created_at: string };
const SUB_COLS = "id, office_id, plan, extra_oabs, amount_cents, status, payment_method, current_period_end, pagarme_subscription_id, trial_ends_at, canceled_at";
const PAY_COLS = "id, office_id, subscription_id, amount_cents, method, status, created_at";

/** Erro do banco: responde 500 para o Pagar.me reenviar (o evento fica com processed_at nulo). */
function must<T>(r: { data: T; error: { message: string; code?: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.code ?? ""} ${r.error.message}`);
  return r.data;
}

const nowISO = () => new Date().toISOString();
const maxISO = (a: string | null | undefined, b: string) => (a && Date.parse(a) > Date.parse(b) ? a : b);

/** P2-9: em payments.raw só o mínimo para conferência (sem dados do pagador, cartão ou QR). */
function minimalRaw(c: PgCharge | null | undefined, extra: Record<string, unknown> = {}) {
  return {
    charge_id: c?.id ?? null, status: c?.status ?? null, amount: c?.amount ?? null, paid_amount: c?.paid_amount ?? null,
    paid_at: c?.paid_at ?? null, method: c?.payment_method ?? null, ...extra,
  };
}

async function activateOffice(sb: SB, sub: LocalSub) {
  // O plano vem da NOSSA linha de assinatura (gravada no checkout com o valor calculado no servidor), não dos metadados.
  const plan = normalizePlan(sub.plan);
  const extra = allowsExtraOabs(plan) ? sub.extra_oabs : 0;
  must(await sb.from("offices").update({ status: "active", plan, extra_oabs: extra }).eq("id", sub.office_id), "offices.activate");
  // Downgrade: só as OABs que cabem no plano continuam monitoradas (as mais novas são pausadas).
  await enforceOabLimit(sb, sub.office_id, plan, extra);
}

/** P1-11: confirmada a assinatura nova, as outras vivas do escritório são canceladas (sem cobrança paralela). */
async function cancelOtherSubs(sb: SB, officeId: string, keepId: string) {
  const others = (must(await sb.from("subscriptions").select("id, pagarme_subscription_id")
    .eq("office_id", officeId).neq("id", keepId).in("status", [...LIVE_SUB_STATUSES]), "subscriptions.others") ?? []) as { id: string; pagarme_subscription_id: string | null }[];
  for (const o of others) {
    if (o.pagarme_subscription_id) {
      try { await cancelSubscription(o.pagarme_subscription_id); }
      catch (e) {
        // Já cancelada (ou inexistente) no Pagar.me: segue. Senão, a anterior continuaria cobrando (ex.: a do teste
        // no start_at): falha temporária (Error comum, não PagarmeError) → 500 e o Pagar.me reenvia o evento.
        const gone = await getSubscription(o.pagarme_subscription_id)
          .then((r) => r.status === "canceled", (err) => err instanceof PagarmeError && err.status === 404);
        if (!gone) throw new Error(`assinatura anterior ${o.id} não cancelada no Pagar.me: ${(e as Error).message}`);
      }
    } else {
      await cancelPendingPixPayments(sb, o.id);
    }
    const t = nowISO();
    must(await sb.from("subscriptions").update({ status: "canceled", canceled_at: t, updated_at: t }).eq("id", o.id), "subscriptions.cancelOther");
  }
}

/* ---------------- Cartão: faturas da assinatura recorrente ---------------- */

async function onInvoice(sb: SB, invoiceId: string, kind: "paid" | "failed") {
  const inv = await getInvoice(invoiceId);
  const pgSubId = inv.subscription?.id;
  if (!pgSubId) return "fatura sem assinatura";
  const sub = must(await sb.from("subscriptions").select(SUB_COLS).eq("pagarme_subscription_id", pgSubId).maybeSingle(), "subscriptions.byPg") as LocalSub | null;
  if (!sub) return "assinatura desconhecida";
  if (inv.customer?.code && inv.customer.code !== sub.office_id) {
    console.error("webhook: cliente da fatura não confere com o escritório", inv.id);
    return "cliente divergente";
  }

  if (kind === "failed") {
    if (inv.status === "paid") return "fatura já paga";
    if (sub.status === "pending" || sub.status === "future") {
      // Primeira cobrança recusada: a tentativa é encerrada (sem novas cobranças) e não gera período.
      try { await cancelSubscription(pgSubId); }
      catch (e) {
        const s = await getSubscription(pgSubId);
        if (s.status !== "canceled") throw e;
      }
      const t = nowISO();
      must(await sb.from("subscriptions").update({ status: "canceled", canceled_at: t, updated_at: t, current_period_end: null })
        .eq("id", sub.id).in("status", ["pending", "future"]), "subscriptions.firstFailed");
      return "primeira cobrança recusada";
    }
    if (sub.status === "trialing") {
      // 1ª cobrança depois do teste recusada (antes de o cron/app virar o teste em "active"): igual a uma
      // renovação recusada. O período "pago" é o do teste; a carência conta a partir do fim dele e o
      // Pagar.me segue tentando cobrar. Fatura paga depois disso reativa (ramo "paid" abaixo).
      const t = nowISO();
      must(await sb.from("subscriptions").update({ status: "past_due", current_period_end: sub.trial_ends_at ?? t, updated_at: t })
        .eq("id", sub.id).eq("status", "trialing"), "subscriptions.trialFailed");
      must(await sb.from("offices").update({ status: "past_due" }).eq("id", sub.office_id).in("status", ["trialing", "active"]), "offices.trialFailed");
      return "past_due (1ª cobrança após o teste)";
    }
    if (sub.status !== "active" && sub.status !== "paid") return "nada a fazer";
    const t = nowISO();
    // updated_at marca o início da inadimplência; a carência conta a partir do fim do período pago.
    must(await sb.from("subscriptions").update({ status: "past_due", updated_at: t }).eq("id", sub.id).in("status", ["active", "paid"]), "subscriptions.pastDue");
    must(await sb.from("offices").update({ status: "past_due" }).eq("id", sub.office_id).eq("status", "active"), "offices.pastDue");
    return "past_due";
  }

  if (inv.status !== "paid") return `fatura ${inv.status}`;
  if (inv.charge?.id) {
    must(await sb.from("payments").upsert({
      office_id: sub.office_id, subscription_id: sub.id, pagarme_charge_id: inv.charge.id,
      amount_cents: inv.charge.paid_amount ?? inv.amount ?? sub.amount_cents, method: "credit_card", status: "paid",
      paid_at: inv.charge.paid_at ?? nowISO(), raw: minimalRaw(inv.charge, { invoice_id: inv.id }),
    }, { onConflict: "pagarme_charge_id", ignoreDuplicates: true }), "payments.card");
  }
  if (sub.status === "canceled") {
    // Cancelada ainda no teste: a promessa é "você não será cobrado". Se o Pagar.me cobrar mesmo assim
    // (cancelamento e start_at quase ao mesmo tempo), a cobrança é estornada na hora.
    const canceledInTrial = !!sub.trial_ends_at && !sub.current_period_end
      && (!sub.canceled_at || Date.parse(sub.canceled_at) <= Date.parse(sub.trial_ends_at));
    if (canceledInTrial && inv.charge?.id) {
      try {
        await cancelCharge(inv.charge.id);
        must(await sb.from("payments").update({ status: "refunded" }).eq("pagarme_charge_id", inv.charge.id), "payments.trialRefund");
        console.error("webhook: cobrança de assinatura cancelada no teste estornada", sub.id, inv.id);
        return "cancelada no teste: cobrança estornada";
      } catch (e) {
        console.error("webhook: estorno de assinatura cancelada no teste FALHOU (estornar no painel)", sub.id, inv.id, (e as Error).message);
        return "cancelada no teste: estornar no painel";
      }
    }
    // Ciclo que começou ANTES do cancelamento (ex.: 1ª cobrança no fim do teste, ou renovação, cobrada pouco antes
    // de a pessoa cancelar e confirmada depois): o período foi pago. Ele passa a valer até o fim do ciclo,
    // sem renovar (a assinatura segue cancelada), e o acesso volta se o cancelamento já o tinha tirado.
    const cycleStart = inv.cycle?.start_at ? Date.parse(inv.cycle.start_at) : NaN;
    if (!canceledInTrial && sub.canceled_at && inv.cycle?.end_at && Number.isFinite(cycleStart) && cycleStart <= Date.parse(sub.canceled_at)) {
      if (typeof inv.amount === "number" && inv.amount !== sub.amount_cents) {
        console.error("webhook: valor da fatura diverge da assinatura cancelada", sub.id, inv.amount, sub.amount_cents);
        await recordBillingIssue(sb, { kind: "valor_divergente", ref: inv.charge?.id ?? inv.id, officeId: sub.office_id, subscriptionId: sub.id,
          amountCents: inv.amount, expectedCents: sub.amount_cents, detail: `Fatura ${inv.id} de assinatura cancelada com valor diferente do contratado.` });
        return "valor divergente";
      }
      const end = maxISO(sub.current_period_end, inv.cycle.end_at);
      if (Date.parse(end) > Date.now()) {
        must(await sb.from("subscriptions").update({ current_period_end: end, updated_at: nowISO() }).eq("id", sub.id).eq("status", "canceled"), "subscriptions.paidAfterCancel");
        const reativado = must(await sb.from("offices").update({ status: "active", plan: normalizePlan(sub.plan), extra_oabs: allowsExtraOabs(sub.plan) ? sub.extra_oabs : 0 })
          .eq("id", sub.office_id).in("status", ["canceled", "expired", "past_due"]).select("id"), "offices.paidAfterCancel") as { id: string }[] | null;
        if (reativado?.length) await enforceOabLimit(sb, sub.office_id, normalizePlan(sub.plan), allowsExtraOabs(sub.plan) ? sub.extra_oabs : 0);
        await qualifyReferral(sub.office_id);
        return "cancelada: ciclo pago antes do cancelamento vale até o fim";
      }
    }
    console.error("webhook: fatura paga de assinatura cancelada (revisar/estornar)", sub.id, inv.id);
    await recordBillingIssue(sb, { kind: "pago_apos_cancelamento", ref: inv.charge?.id ?? inv.id, officeId: sub.office_id, subscriptionId: sub.id,
      amountCents: inv.charge?.paid_amount ?? inv.amount ?? null, expectedCents: sub.amount_cents, detail: `Fatura ${inv.id} paga depois do cancelamento da assinatura (cartão). Ativar ou estornar.` });
    return "pagamento após cancelamento: revisar";
  }
  if (typeof inv.amount === "number" && inv.amount !== sub.amount_cents) {
    console.error("webhook: valor da fatura diverge da assinatura", sub.id, inv.amount, sub.amount_cents);
    await recordBillingIssue(sb, { kind: "valor_divergente", ref: inv.charge?.id ?? inv.id, officeId: sub.office_id, subscriptionId: sub.id,
      amountCents: inv.amount, expectedCents: sub.amount_cents, detail: `Fatura ${inv.id} com valor diferente do contratado (cartão).` });
    return "valor divergente";
  }
  const end = maxISO(sub.current_period_end, inv.cycle?.end_at ?? addOneMonth(new Date()).toISOString());
  must(await sb.from("subscriptions").update({ status: "active", current_period_end: end, updated_at: nowISO() }).eq("id", sub.id), "subscriptions.activate");
  await activateOffice(sb, sub);
  await cancelOtherSubs(sb, sub.office_id, sub.id);
  await qualifyReferral(sub.office_id); // Indique um colega: idempotente, nunca lança.
  return "ativado";
}

/* ---------------- Pix: pedidos avulsos por ciclo ---------------- */

async function onPix(sb: SB, kind: "paid" | "failed", ref: { orderId?: string; chargeId?: string }) {
  let order: PgOrder | null = null;
  let charge: PgCharge | null = null;
  if (ref.orderId) { order = await getOrder(ref.orderId); charge = order.charges?.[0] ?? null; }
  else if (ref.chargeId) { charge = await getCharge(ref.chargeId); }
  const orderId = order?.id ?? charge?.order?.id ?? null;
  const chargeId = charge?.id ?? ref.chargeId ?? null;

  let row: LocalPay | null = null;
  if (chargeId) row = must(await sb.from("payments").select(PAY_COLS).eq("pagarme_charge_id", chargeId).maybeSingle(), "payments.byCharge") as LocalPay | null;
  if (!row && orderId) {
    row = must(await sb.from("payments").select(PAY_COLS).eq("pagarme_order_id", orderId)
      .order("created_at", { ascending: false }).limit(1).maybeSingle(), "payments.byOrder") as LocalPay | null;
  }
  // Sem linha nossa: cobrança de cartão (tratada pela fatura) ou de fora do app. Nada é ativado.
  if (!row || row.method !== "pix" || !row.office_id) return "cobrança sem Pix correspondente";
  if (!order && orderId) order = await getOrder(orderId);
  const customerCode = order?.customer?.code ?? charge?.customer?.code;
  if (customerCode && customerCode !== row.office_id) {
    console.error("webhook: cliente do Pix não confere com o escritório", row.id);
    return "cliente divergente";
  }
  const paid = charge?.status === "paid" || order?.status === "paid";

  if (kind === "failed") {
    if (paid) return "Pix já pago";
    must(await sb.from("payments").update({ status: charge?.status ?? order?.status ?? "failed", raw: minimalRaw(charge, { order_id: orderId }) })
      .eq("id", row.id).neq("status", "paid"), "payments.failed");
    return "Pix não pago";
  }

  if (!paid) return `Pix ${charge?.status ?? order?.status ?? "sem status"}`;
  const paidAmount = charge?.paid_amount ?? charge?.amount ?? order?.amount ?? 0;
  if (paidAmount < row.amount_cents) {
    console.error("webhook: valor pago do Pix menor que o cobrado", row.id, paidAmount, row.amount_cents);
    await recordBillingIssue(sb, { kind: "valor_divergente", ref: chargeId ?? orderId ?? row.id, officeId: row.office_id, subscriptionId: row.subscription_id, paymentId: row.id,
      amountCents: paidAmount, expectedCents: row.amount_cents, detail: "Pix pago com valor menor que o cobrado." });
    return "valor divergente";
  }
  must(await sb.from("payments").update({ status: "paid", paid_at: charge?.paid_at ?? nowISO(), raw: minimalRaw(charge, { order_id: orderId }) })
    .eq("id", row.id), "payments.paid");

  // P1-10: ativa SÓ a assinatura desta cobrança, nunca "todas as Pix do escritório".
  if (!row.subscription_id) return "Pix sem assinatura";
  const sub = must(await sb.from("subscriptions").select(SUB_COLS).eq("id", row.subscription_id).maybeSingle(), "subscriptions.byId") as LocalSub | null;
  if (!sub || sub.office_id !== row.office_id) return "assinatura divergente";
  if (sub.status === "canceled") {
    console.error("webhook: Pix pago de assinatura cancelada (revisar/estornar)", sub.id, row.id);
    await recordBillingIssue(sb, { kind: "pago_apos_cancelamento", ref: chargeId ?? orderId ?? row.id, officeId: row.office_id, subscriptionId: sub.id, paymentId: row.id,
      amountCents: paidAmount, expectedCents: row.amount_cents, detail: "Pix pago depois que a assinatura foi cancelada (ex.: troca para cartão). Ativar ou estornar." });
    return "pagamento após cancelamento: revisar";
  }
  // Período: o ciclo deste Pix (metadata.cycle = data de vencimento que ele paga) + 1 mês. Idempotente (usa o maior fim).
  const cycle = order?.metadata?.cycle;
  const base = sub.current_period_end && cycle && sub.current_period_end.slice(0, 10) === cycle ? sub.current_period_end : row.created_at;
  let end = addOneMonth(new Date(base));
  if (end.getTime() <= Date.now()) end = addOneMonth(new Date());
  const newEnd = maxISO(sub.current_period_end, end.toISOString());
  must(await sb.from("subscriptions").update({ status: "active", current_period_end: newEnd, updated_at: nowISO() }).eq("id", sub.id), "subscriptions.activatePix");
  await activateOffice(sb, sub);
  await cancelOtherSubs(sb, sub.office_id, sub.id);
  await qualifyReferral(sub.office_id);
  return "ativado";
}

/* ---------------- Cancelamento, estorno e chargeback ---------------- */

async function onSubscriptionCanceled(sb: SB, pgSubId: string) {
  const s = await getSubscription(pgSubId);
  if (s.status !== "canceled") return `assinatura ${s.status}`;
  const sub = must(await sb.from("subscriptions").select(SUB_COLS).eq("pagarme_subscription_id", pgSubId).maybeSingle(), "subscriptions.byPg") as LocalSub | null;
  if (!sub) return "assinatura desconhecida";
  if (sub.status !== "canceled") {
    const t = nowISO();
    // current_period_end é mantido: o acesso segue até o fim do período pago e o cron tira depois.
    // Tentativa que nunca foi paga (pending/future) não tem período pago: zera o fim.
    const neverPaid = sub.status === "pending" || sub.status === "future" || sub.status === "trialing";
    must(await sb.from("subscriptions").update({ status: "canceled", canceled_at: t, updated_at: t, ...(neverPaid ? { current_period_end: null } : {}) })
      .eq("id", sub.id), "subscriptions.canceled");
  }
  await enforceBillingAccess(sb, [sub.office_id]);
  return "cancelada";
}

async function onChargeReversal(sb: SB, chargeId: string, kind: "refunded" | "chargedback") {
  const charge = await getCharge(chargeId);
  if (charge.status !== kind) return `cobrança ${charge.status}`;
  const row = must(await sb.from("payments").select(PAY_COLS).eq("pagarme_charge_id", charge.id).maybeSingle(), "payments.byCharge") as LocalPay | null;
  if (!row) return "cobrança desconhecida";
  must(await sb.from("payments").update({ status: kind, raw: minimalRaw(charge) }).eq("id", row.id), "payments.reversal");
  if (kind === "chargedback" && row.subscription_id) {
    // Chargeback: o período que ele pagava deixa de estar pago e não há carência (o dinheiro já voltou ao pagador).
    // O fim do período fica antes da carência, para enforceBillingAccess tirar o acesso agora.
    const t = nowISO();
    const semCarencia = new Date(Date.now() - (BILLING_GRACE_DAYS + CARD_RENEWAL_TOLERANCE_DAYS + 1) * 86_400_000).toISOString();
    must(await sb.from("subscriptions").update({ status: "past_due", current_period_end: semCarencia, updated_at: t })
      .eq("id", row.subscription_id).in("status", ["active", "paid", "past_due"]), "subscriptions.chargeback");
    if (row.office_id) {
      must(await sb.from("offices").update({ status: "past_due" }).eq("id", row.office_id).eq("status", "active"), "offices.chargeback");
      await enforceBillingAccess(sb, [row.office_id]);
    }
  }
  return kind;
}

async function handle(sb: SB, type: string, objId: string) {
  if (!objId) return "evento sem objeto";
  switch (type) {
    case "invoice.paid": return onInvoice(sb, objId, "paid");
    case "invoice.payment_failed": return onInvoice(sb, objId, "failed");
    case "order.paid": return onPix(sb, "paid", { orderId: objId });
    case "charge.paid": return onPix(sb, "paid", { chargeId: objId });
    case "order.payment_failed":
    case "order.canceled": return onPix(sb, "failed", { orderId: objId });
    case "charge.payment_failed":
    case "charge.canceled": return onPix(sb, "failed", { chargeId: objId });
    case "subscription.canceled": return onSubscriptionCanceled(sb, objId);
    case "charge.refunded": return onChargeReversal(sb, objId, "refunded");
    case "charge.chargedback": return onChargeReversal(sb, objId, "chargedback");
    default: return "ignorado";
  }
}

/**
 * Webhook Pagar.me v5.
 * - Autenticação: Basic Auth configurado no painel, comparado em tempo constante (verifyWebhookAuth).
 * - O corpo é só um aviso: o estado é decidido pelo que a API do Pagar.me devolve para o id do objeto
 *   e pelas NOSSAS linhas de subscriptions/payments (escritório, plano e valor), nunca por metadados do evento.
 * - Idempotência pelo id do evento: duplicado só se já processado; erro de banco → 500 para o Pagar.me reenviar.
 */
export async function POST(req: Request) {
  if (!verifyWebhookAuth(req.headers.get("authorization"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const hook = (await req.json().catch(() => null)) as { id?: unknown; type?: unknown; data?: { id?: unknown } } | null;
  const id = typeof hook?.id === "string" ? hook.id : "";
  const type = typeof hook?.type === "string" ? hook.type : "";
  const objId = typeof hook?.data?.id === "string" ? hook.data.id : "";
  if (!/^[\w-]{1,100}$/.test(id) || !/^[a-z_]{1,40}\.[a-z_]{1,40}$/.test(type) || (objId && !/^[\w-]{1,64}$/.test(objId))) {
    return NextResponse.json({ error: "payload inválido" }, { status: 400 });
  }

  const sb = createAdminClient();
  // Guarda só a referência do evento (o objeto completo é consultado na API).
  const { error: insErr } = await sb.from("webhook_events").insert({ id, type, payload: { id, type, object_id: objId || null } });
  if (insErr) {
    if (insErr.code !== "23505") {
      console.error("webhook pagarme: registro do evento", insErr.code, insErr.message);
      return NextResponse.json({ error: "falha temporária" }, { status: 500 });
    }
    const { data: ev, error: evErr } = await sb.from("webhook_events").select("processed_at").eq("id", id).maybeSingle();
    if (evErr) return NextResponse.json({ error: "falha temporária" }, { status: 500 });
    if (ev?.processed_at) return NextResponse.json({ ok: true, duplicate: true });
    // Registrado mas não processado (falha anterior): reprocessa. Os efeitos abaixo são idempotentes.
  }

  let result: string;
  try {
    result = await handle(sb, type, objId);
  } catch (e) {
    const pe = e instanceof PagarmeError ? e : null;
    // Objeto inexistente/inválido no Pagar.me (id forjado ou de outra conta): não adianta reenviar.
    if (pe && [400, 404, 422].includes(pe.status)) {
      console.error("webhook pagarme: objeto não confirmado na API", type, pe.status);
      result = "objeto não confirmado no Pagar.me";
    } else {
      console.error("webhook pagarme", type, id, (e as Error).message);
      return NextResponse.json({ error: "falha temporária" }, { status: 500 });
    }
  }

  const { error: doneErr } = await sb.from("webhook_events").update({ processed_at: nowISO() }).eq("id", id);
  if (doneErr) console.error("webhook pagarme: processed_at", doneErr.message);
  return NextResponse.json({ ok: true, result });
}
