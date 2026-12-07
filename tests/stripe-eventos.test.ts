import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { apelidos, falso, definirFalsos, STRIPE_FALSO } from "./_modulos.ts";
import { supabaseFalso, type Linha } from "./_supabase-falso.ts";

// stripe-eventos.ts com a Stripe, a cobrança, a indicação e o billing simulados; o banco é o falso em memória.
apelidos({
  "@/lib/stripe": STRIPE_FALSO,
  "@/lib/cobranca": falso(["enforceBillingAccess", "settleEndedTrials"]),
  "@/lib/indicacao": falso(["qualifyReferral"]),
  "@/lib/billing": falso(["enforceOabLimit", "recordBillingIssue"]),
});
const { handleStripeEvent, onInvoice, onChargeRefunded, sincronizarOabsExtras } = await import("../src/lib/stripe-eventos.ts");

type StripeMem = { invoices: Record<string, unknown>; subs: Record<string, unknown>; charges: Record<string, unknown>; disputes: Record<string, unknown>; pis: Record<string, unknown>; chamadas: unknown[][]; falhar: Record<string, string> };
const g = globalThis as unknown as { __stripe: StripeMem };

const DIA = 86_400;
const agora = Math.floor(Date.now() / 1000);
const OFF = "11111111-1111-4111-8111-111111111111";

let chamadas: { issues: { kind: string; ref: string }[]; acesso: string[][]; indicacao: string[]; limite: unknown[][] };

beforeEach(() => {
  g.__stripe = { invoices: {}, subs: {}, charges: {}, disputes: {}, pis: {}, chamadas: [], falhar: {} };
  chamadas = { issues: [], acesso: [], indicacao: [], limite: [] };
  definirFalsos({
    recordBillingIssue: (async (_sb: unknown, i: { kind: string; ref: string }) => { chamadas.issues.push({ kind: i.kind, ref: i.ref }); }) as never,
    enforceBillingAccess: (async (_sb: unknown, ids: string[]) => { chamadas.acesso.push(ids); }) as never,
    qualifyReferral: (async (id: string) => { chamadas.indicacao.push(id); }) as never,
    enforceOabLimit: (async (...a: unknown[]) => { chamadas.limite.push(a.slice(1)); return []; }) as never,
  });
});

function sub(extra: Partial<Linha> = {}): Linha {
  return {
    id: "sub_local", office_id: OFF, plan: "escritorio", extra_oabs: 0, amount_cents: 19990, status: "active",
    payment_method: "credit_card", current_period_end: new Date((agora + DIA) * 1000).toISOString(),
    stripe_subscription_id: "sub_st1", stripe_customer_id: "cus_1", trial_ends_at: null, canceled_at: null, billing_cycle: "monthly",
    ...extra,
  };
}
const office = (extra: Partial<Linha> = {}): Linha => ({ id: OFF, status: "active", plan: "escritorio", extra_oabs: 0, ...extra });

function fatura(id: string, extra: Record<string, unknown> = {}) {
  const inv = {
    id, status: "paid", customer: "cus_1", amount_paid: 19990, amount_due: 19990, billing_reason: "subscription_cycle",
    parent: { subscription_details: { subscription: "sub_st1" } },
    payments: { data: [{ status: "paid", payment: { payment_intent: `pi_${id}` } }] },
    lines: { data: [{ period: { start: agora, end: agora + 31 * DIA }, amount: 19990, quantity: 1 }] },
    status_transitions: { paid_at: agora },
    ...extra,
  };
  g.__stripe.invoices[id] = inv;
  return inv;
}

// ---------- Fatura paga ----------

test("invoice.paid (renovação): grava o pagamento, estende o período, ativa o escritório e qualifica a indicação", async () => {
  const { sb, db } = supabaseFalso({ subscriptions: [sub({ status: "past_due" })], offices: [office({ status: "past_due" })], payments: [] });
  fatura("in_1");
  const r = await handleStripeEvent(sb as never, "invoice.paid", "in_1");
  assert.equal(r, "ativado");
  assert.equal(db.payments.length, 1);
  assert.equal(db.payments[0].status, "paid");
  assert.equal(db.payments[0].amount_cents, 19990);
  assert.equal(db.payments[0].stripe_payment_intent_id, "pi_in_1");
  assert.equal(db.subscriptions[0].status, "active");
  assert.equal(db.subscriptions[0].current_period_end, new Date((agora + 31 * DIA) * 1000).toISOString());
  assert.equal(db.offices[0].status, "active");
  assert.deepEqual(chamadas.indicacao, [OFF]);
});

test("invoice.paid repetido: um único pagamento e o mesmo estado (idempotente)", async () => {
  const { sb, db } = supabaseFalso({ subscriptions: [sub()], offices: [office()], payments: [] });
  fatura("in_1");
  await onInvoice(sb as never, "in_1", "paid");
  const fim = db.subscriptions[0].current_period_end;
  await onInvoice(sb as never, "in_1", "paid");
  assert.equal(db.payments.length, 1);
  assert.equal(db.subscriptions[0].current_period_end, fim);
});

test("invoice.paid confirma a assinatura nova e cancela as outras vivas do escritório", async () => {
  const { sb, db } = supabaseFalso({
    subscriptions: [sub({ status: "pending", current_period_end: null }), sub({ id: "sub_velha", stripe_subscription_id: "sub_st_velha", status: "trialing" })],
    offices: [office({ status: "trialing" })], payments: [],
  });
  g.__stripe.subs.sub_st_velha = { id: "sub_st_velha", status: "trialing", customer: "cus_1" };
  fatura("in_1", { billing_reason: "subscription_create" });
  g.__stripe.subs.sub_st1 = { id: "sub_st1", status: "active", customer: "cus_1", metadata: {} };
  assert.equal(await onInvoice(sb as never, "in_1", "paid"), "ativado");
  assert.equal(db.subscriptions.find((s) => s.id === "sub_velha")!.status, "canceled");
  assert.ok(g.__stripe.chamadas.some((c) => c[0] === "cancel" && c[1] === "sub_st_velha"));
});

test("invoice.paid com valor diferente do contratado: não ativa e registra para o admin", async () => {
  const { sb, db } = supabaseFalso({ subscriptions: [sub({ status: "past_due" })], offices: [office({ status: "past_due" })], payments: [] });
  fatura("in_1", { amount_paid: 100 });
  assert.equal(await onInvoice(sb as never, "in_1", "paid"), "valor divergente");
  assert.equal(db.subscriptions[0].status, "past_due");
  assert.deepEqual(chamadas.issues, [{ kind: "valor_divergente", ref: "in_1" }]);
});

test("invoice.paid de assinatura que não existe aqui: registra e não grava pagamento", async () => {
  const { sb, db } = supabaseFalso({ subscriptions: [], payments: [] });
  fatura("in_1");
  assert.equal(await onInvoice(sb as never, "in_1", "paid"), "assinatura desconhecida");
  assert.equal((db.payments ?? []).length, 0);
  assert.deepEqual(chamadas.issues.map((i) => i.kind), ["assinatura_desconhecida"]);
});

test("invoice.paid de outro cliente da Stripe: ignorado", async () => {
  const { sb, db } = supabaseFalso({ subscriptions: [sub()], offices: [office()], payments: [] });
  fatura("in_1", { customer: "cus_outro" });
  assert.equal(await onInvoice(sb as never, "in_1", "paid"), "cliente divergente");
  assert.equal(db.payments.length, 0);
});

// ---------- Fatura recusada ----------

test("invoice.payment_failed na renovação: assinatura e escritório em atraso", async () => {
  const { sb, db } = supabaseFalso({ subscriptions: [sub()], offices: [office()], payments: [] });
  fatura("in_2", { status: "open", amount_paid: 0 });
  assert.equal(await handleStripeEvent(sb as never, "invoice.payment_failed", "in_2"), "past_due");
  assert.equal(db.subscriptions[0].status, "past_due");
  assert.equal(db.offices[0].status, "past_due");
});

test("invoice.payment_failed de fatura já paga: nada muda", async () => {
  const { sb, db } = supabaseFalso({ subscriptions: [sub()], offices: [office()] });
  fatura("in_2");
  assert.equal(await onInvoice(sb as never, "in_2", "failed"), "fatura já paga");
  assert.equal(db.subscriptions[0].status, "active");
});

test("invoice.payment_failed na 1ª cobrança aguardando 3DS: não encerra", async () => {
  const { sb, db } = supabaseFalso({ subscriptions: [sub({ status: "pending", current_period_end: null })], offices: [office({ status: "trialing" })] });
  fatura("in_3", { status: "open", amount_paid: 0, billing_reason: "subscription_create" });
  g.__stripe.pis.pi_in_3 = { id: "pi_in_3", status: "requires_action", amount: 19990 };
  assert.equal(await onInvoice(sb as never, "in_3", "failed"), "aguardando autenticação");
  assert.equal(db.subscriptions[0].status, "pending");
  assert.equal(g.__stripe.chamadas.length, 0);
});

test("invoice.payment_failed na 1ª cobrança recusada: tentativa encerrada sem período", async () => {
  const { sb, db } = supabaseFalso({ subscriptions: [sub({ status: "pending", current_period_end: null })], offices: [office({ status: "trialing" })] });
  fatura("in_3", { status: "open", amount_paid: 0, billing_reason: "subscription_create" });
  g.__stripe.pis.pi_in_3 = { id: "pi_in_3", status: "requires_payment_method", amount: 19990 };
  assert.equal(await onInvoice(sb as never, "in_3", "failed"), "primeira cobrança recusada");
  assert.equal(db.subscriptions[0].status, "canceled");
  assert.equal(db.subscriptions[0].current_period_end, null);
  assert.ok(g.__stripe.chamadas.some((c) => c[0] === "cancel" && c[1] === "sub_st1"));
});

test("invoice.payment_failed de mudança (OABs adicionais): não vira atraso", async () => {
  const { sb, db } = supabaseFalso({ subscriptions: [sub({ plan: "banca" })], offices: [office({ plan: "banca" })] });
  fatura("in_4", { status: "open", amount_paid: 0, billing_reason: "subscription_update" });
  assert.equal(await onInvoice(sb as never, "in_4", "failed"), "mudança na assinatura não paga: nada muda");
  assert.equal(db.subscriptions[0].status, "active");
  assert.equal(db.offices[0].status, "active");
});

// ---------- Mudança de OABs adicionais (subscription_update) ----------

const itensBanca = (extra: number) => ({
  data: [
    { id: "si_plano", quantity: 1, price: { id: "price_banca", lookup_key: "advogando_banca_49990", product: "advogando_plano_banca" } },
    ...(extra ? [{ id: "si_oab", quantity: extra, price: { id: "price_oab", lookup_key: "advogando_oab_extra_3990", product: "advogando_oab_extra" } }] : []),
  ],
});

test("subscription_update paga: registra o proporcional, sincroniza as OABs adicionais e não estende o período", async () => {
  const fim = new Date((agora + 10 * DIA) * 1000).toISOString();
  const { sb, db } = supabaseFalso({
    subscriptions: [sub({ plan: "banca", amount_cents: 49990, extra_oabs: 0, current_period_end: fim })],
    offices: [office({ plan: "banca" })], payments: [],
  });
  g.__stripe.subs.sub_st1 = { id: "sub_st1", status: "active", customer: "cus_1", metadata: {}, items: itensBanca(2) };
  fatura("in_5", { billing_reason: "subscription_update", amount_paid: 2660, lines: { data: [{ period: { start: agora, end: agora + 10 * DIA }, amount: 2660, quantity: 2 }] } });
  assert.equal(await handleStripeEvent(sb as never, "invoice.paid", "in_5"), "OABs adicionais: 2");
  assert.equal(db.payments.length, 1);
  assert.equal((db.payments[0].raw as { motivo?: string }).motivo, "oabs_adicionais");
  assert.equal(db.subscriptions[0].extra_oabs, 2);
  assert.equal(db.subscriptions[0].amount_cents, 49990 + 2 * 3990);
  assert.equal(db.subscriptions[0].current_period_end, fim); // não estende
  assert.equal(db.offices[0].extra_oabs, 2);
  assert.ok(g.__stripe.chamadas.some((c) => c[0] === "metadata" && (c[2] as { extra_oabs: string }).extra_oabs === "2"));
});

test("subscription_update paga sem as OABs na Stripe: registra para estornar ou aplicar", async () => {
  const { sb, db } = supabaseFalso({ subscriptions: [sub({ plan: "banca", amount_cents: 49990 })], offices: [office({ plan: "banca" })], payments: [] });
  g.__stripe.subs.sub_st1 = { id: "sub_st1", status: "active", customer: "cus_1", metadata: {}, items: itensBanca(0) };
  fatura("in_6", { billing_reason: "subscription_update", amount_paid: 1330, lines: { data: [{ amount: 1330, quantity: 1 }] } });
  assert.equal(await onInvoice(sb as never, "in_6", "paid"), "mudança paga sem aplicar: revisar");
  assert.deepEqual(chamadas.issues.map((i) => i.kind), ["oabs_pagas_sem_aplicar"]);
  assert.equal(db.subscriptions[0].extra_oabs, 0);
});

test("sincronizarOabsExtras: mudança pendente de pagamento ou plano sem OAB adicional não mexe em nada", async () => {
  const { sb, db } = supabaseFalso({ subscriptions: [sub({ plan: "banca", amount_cents: 49990 })], offices: [office({ plan: "banca" })] });
  assert.equal(await sincronizarOabsExtras(sb as never, { id: "sub_st1", status: "active", customer: "cus_1", items: itensBanca(3), pending_update: { expires_at: agora + 3600 } }), null);
  assert.equal(db.subscriptions[0].extra_oabs, 0);
  const b = supabaseFalso({ subscriptions: [sub()], offices: [office()] });
  assert.equal(await sincronizarOabsExtras(b.sb as never, { id: "sub_st1", status: "active", customer: "cus_1", items: itensBanca(3) }), null);
});

test("sincronizarOabsExtras: reduzir aplica o limite de OABs do escritório", async () => {
  const { sb, db } = supabaseFalso({ subscriptions: [sub({ plan: "banca", extra_oabs: 3, amount_cents: 49990 + 3 * 3990 })], offices: [office({ plan: "banca", extra_oabs: 3 })] });
  g.__stripe.subs.sub_st1 = { id: "sub_st1", status: "active", customer: "cus_1", metadata: { extra_oabs: "3" }, items: itensBanca(1) };
  assert.equal(await sincronizarOabsExtras(sb as never, g.__stripe.subs.sub_st1 as never), 1);
  assert.equal(db.subscriptions[0].amount_cents, 49990 + 3990);
  assert.deepEqual(chamadas.limite, [[OFF, "banca", 1]]);
});

// ---------- Estornos e contestação ----------

test("charge.refunded total: o pagamento vira estornado", async () => {
  const { sb, db } = supabaseFalso({ payments: [{ id: "pay_1", office_id: OFF, subscription_id: "sub_local", amount_cents: 19990, status: "paid", stripe_payment_intent_id: "pi_1" }] });
  g.__stripe.charges.ch_1 = { id: "ch_1", payment_intent: "pi_1", refunded: true, amount: 19990, amount_refunded: 19990 };
  assert.equal(await handleStripeEvent(sb as never, "charge.refunded", "ch_1"), "refunded");
  assert.equal(db.payments[0].status, "refunded");
  assert.equal(db.payments[0].stripe_charge_id, "ch_1");
});

test("charge.refunded parcial: não muda pagamento nem assinatura e fica no registro de atividade (uma vez por valor)", async () => {
  const { sb, db } = supabaseFalso({
    payments: [{ id: "pay_1", office_id: OFF, subscription_id: "sub_local", amount_cents: 19990, status: "paid", stripe_payment_intent_id: "pi_1" }],
    subscriptions: [sub()], activity_log: [],
  });
  g.__stripe.charges.ch_1 = { id: "ch_1", payment_intent: "pi_1", refunded: false, amount: 19990, amount_refunded: 5000 };
  assert.equal(await onChargeRefunded(sb as never, "ch_1"), "estorno parcial");
  assert.equal(await onChargeRefunded(sb as never, "ch_1"), "estorno parcial"); // reenvio: não duplica
  assert.equal(db.payments[0].status, "paid");
  assert.equal(db.subscriptions[0].status, "active");
  assert.equal(db.activity_log.length, 1);
  const log = db.activity_log[0] as { action: string; office_id: string; entity_id: string; meta: Record<string, unknown> };
  assert.equal(log.action, "billing.partial_refund");
  assert.equal(log.office_id, OFF);
  assert.equal(log.entity_id, "ch_1");
  assert.equal(log.meta.amount_refunded, 5000);
  assert.equal(log.meta.payment_id, "pay_1");
  // segundo estorno parcial (valor acumulado maior): novo registro
  (g.__stripe.charges.ch_1 as { amount_refunded: number }).amount_refunded = 8000;
  await onChargeRefunded(sb as never, "ch_1");
  assert.equal(db.activity_log.length, 2);
});

test("charge.refunded parcial com o registro de atividade indisponível: não lança", async () => {
  const { sb } = supabaseFalso({ payments: [] }, { falhar: { activity_log: { message: "relation does not exist" } } });
  g.__stripe.charges.ch_2 = { id: "ch_2", payment_intent: "pi_x", refunded: false, amount: 19990, amount_refunded: 100 };
  assert.equal(await onChargeRefunded(sb as never, "ch_2"), "estorno parcial");
});

test("charge.dispute.created: pagamento contestado, assinatura em atraso sem carência e acesso reavaliado", async () => {
  const { sb, db } = supabaseFalso({
    payments: [{ id: "pay_1", office_id: OFF, subscription_id: "sub_local", amount_cents: 19990, status: "paid", stripe_payment_intent_id: "pi_1" }],
    subscriptions: [sub()], offices: [office()],
  });
  g.__stripe.disputes.dp_1 = { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", status: "needs_response", amount: 19990 };
  assert.equal(await handleStripeEvent(sb as never, "charge.dispute.created", "dp_1"), "chargedback");
  assert.equal(db.payments[0].status, "chargedback");
  assert.equal(db.subscriptions[0].status, "past_due");
  assert.ok(Date.parse(db.subscriptions[0].current_period_end as string) < Date.now());
  assert.equal(db.offices[0].status, "past_due");
  assert.deepEqual(chamadas.acesso, [[OFF]]);
});

test("customer.subscription.deleted: assinatura cancelada aqui, mantendo o período pago", async () => {
  const fim = new Date((agora + 5 * DIA) * 1000).toISOString();
  const { sb, db } = supabaseFalso({ subscriptions: [sub({ current_period_end: fim })] });
  g.__stripe.subs.sub_st1 = { id: "sub_st1", status: "canceled", customer: "cus_1" };
  assert.equal(await handleStripeEvent(sb as never, "customer.subscription.deleted", "sub_st1"), "cancelada");
  assert.equal(db.subscriptions[0].status, "canceled");
  assert.equal(db.subscriptions[0].current_period_end, fim);
  // "updated" de assinatura ainda viva: nada a fazer
  g.__stripe.subs.sub_st1 = { id: "sub_st1", status: "active", customer: "cus_1" };
  assert.equal(await handleStripeEvent(sb as never, "customer.subscription.updated", "sub_st1"), "assinatura active");
});

test("handleStripeEvent: evento sem objeto ou de tipo não tratado", async () => {
  const { sb, log } = supabaseFalso();
  assert.equal(await handleStripeEvent(sb as never, "invoice.paid", ""), "evento sem objeto");
  assert.equal(await handleStripeEvent(sb as never, "customer.created", "cus_1"), "ignorado");
  assert.equal(log.length, 0);
});
