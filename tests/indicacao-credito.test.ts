import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { apelidos, STRIPE_FALSO } from "./_modulos.ts";
import { supabaseFalso, type Linha } from "./_supabase-falso.ts";

// Crédito de indicação no cartão com a Stripe e o banco simulados. A função consume_referral_credit imita a do
// banco (migração 20261208000600_1): uma linha por (assinatura, ciclo), crédito -1 e período +1 mês.
apelidos({ "@/lib/stripe": STRIPE_FALSO });
const { applyCardReferralCredits, cycleKeyOf, consumeCredit } = await import("../src/lib/indicacao-credito.ts");

type StripeMem = { subs: Record<string, unknown>; chamadas: unknown[][]; falhar: Record<string, string> };
const g = globalThis as unknown as { __stripe: StripeMem };
beforeEach(() => { g.__stripe = { invoices: {}, subs: {}, charges: {}, disputes: {}, pis: {}, chamadas: [], falhar: {} } as unknown as StripeMem; });

const DIA = 86_400_000;
const AGORA = new Date("2026-12-06T12:00:00Z");
const fimEm = (dias: number) => new Date(AGORA.getTime() + dias * DIA).toISOString();

const maisUmMes = (iso: string) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString(); };

function consumir(args: Record<string, unknown>, db: Record<string, Linha[]>) {
  const usos = (db.referral_credit_uses ??= []);
  const sub = db.subscriptions.find((s) => s.id === args.p_sub)!;
  const office = db.offices.find((o) => o.id === sub.office_id)!;
  if (usos.some((u) => u.subscription_id === args.p_sub && u.cycle_key === args.p_cycle)) return { data: [], error: null };
  if (Number(office.referral_credit_months ?? 0) < 1) return { data: [], error: null };
  office.referral_credit_months = Number(office.referral_credit_months) - 1;
  const old = sub.current_period_end as string, novo = maisUmMes(old);
  sub.current_period_end = novo;
  const id = `use_${usos.length + 1}`;
  usos.push({ id, office_id: sub.office_id, subscription_id: sub.id, cycle_key: args.p_cycle, old_period_end: old, new_period_end: novo, pagarme_status: "pending", created_at: AGORA.toISOString() });
  return { data: [{ use_id: id, old_end: old, new_end: novo }], error: null };
}

function cenario(subs: Linha[], creditos: Record<string, number>) {
  return supabaseFalso({
    subscriptions: subs,
    offices: Object.entries(creditos).map(([id, n]) => ({ id, referral_credit_months: n })),
    office_members: Object.keys(creditos).map((id) => ({ office_id: id, user_id: `dono_${id}`, role: "owner" })),
    notifications: [], payments: [], referral_credit_uses: [],
  }, { rpc: { consume_referral_credit: consumir, refund_referral_credit: () => ({ data: true, error: null }) } });
}
const subCartao = (id: string, office: string, dias: number): Linha => ({
  id, office_id: office, stripe_subscription_id: `st_${id}`, current_period_end: fimEm(dias), payment_method: "credit_card", status: "active",
});

test("chave do ciclo: data UTC do fim do período", () => {
  assert.equal(cycleKeyOf("2026-12-08T02:30:00-03:00"), "2026-12-08");
  assert.equal(cycleKeyOf("2026-12-07T23:30:00-03:00"), "2026-12-08");
});

test("renova em até 3 dias com crédito: consome 1 mês, adia a cobrança na Stripe e avisa os sócios", async () => {
  const { sb, db } = cenario([subCartao("s1", "o1", 2)], { o1: 2 });
  const r = await applyCardReferralCredits(sb as never, AGORA);
  assert.deepEqual(r, { usados: 1, adiados: 1, devolvidos: 0, erros: [] });
  assert.equal(db.offices[0].referral_credit_months, 1);
  assert.equal(db.referral_credit_uses[0].pagarme_status, "done");
  assert.deepEqual(g.__stripe.chamadas, [["postpone", "st_s1", maisUmMes(fimEm(2))]]);
  assert.equal(db.notifications.length, 1);
  assert.equal(db.notifications[0].user_id, "dono_o1");
});

test("rodar de novo no mesmo ciclo não consome o crédito duas vezes", async () => {
  const { sb, db } = cenario([subCartao("s1", "o1", 2)], { o1: 5 });
  await applyCardReferralCredits(sb as never, AGORA);
  // O período já andou 1 mês (fora da janela). Mesmo que voltasse, o ciclo já tem uso registrado.
  const r2 = await applyCardReferralCredits(sb as never, AGORA);
  assert.equal(r2.usados, 0);
  db.subscriptions[0].current_period_end = fimEm(2); // simula a mesma renovação vista de novo
  const r3 = await applyCardReferralCredits(sb as never, AGORA);
  assert.equal(r3.usados, 0);
  assert.equal(db.offices[0].referral_credit_months, 4);
  assert.equal(db.referral_credit_uses.length, 1);
  assert.equal(g.__stripe.chamadas.length, 1);
});

test("sem crédito ou fora da janela de 3 dias: nada consumido", async () => {
  const { sb, db } = cenario([subCartao("s1", "o1", 2), subCartao("s2", "o2", 10)], { o1: 0, o2: 3 });
  const r = await applyCardReferralCredits(sb as never, AGORA);
  assert.equal(r.usados, 0);
  assert.equal(db.referral_credit_uses.length, 0);
  assert.equal(g.__stripe.chamadas.length, 0);
});

test("duas assinaturas do mesmo escritório e 1 mês de crédito: só uma usa", async () => {
  const { sb, db } = cenario([subCartao("s1", "o1", 1), subCartao("s2", "o1", 2)], { o1: 1 });
  const r = await applyCardReferralCredits(sb as never, AGORA);
  assert.equal(r.usados, 1);
  assert.equal(db.offices[0].referral_credit_months, 0);
});

test("Stripe não aceita o adiamento: o uso fica pendente e é repetido na próxima rodada", async () => {
  const { sb, db } = cenario([subCartao("s1", "o1", 2)], { o1: 1 });
  g.__stripe.falhar.postponeSubscriptionBilling = "rede";
  const r1 = await applyCardReferralCredits(sb as never, AGORA);
  assert.deepEqual([r1.usados, r1.adiados], [1, 0]);
  assert.equal(db.referral_credit_uses[0].pagarme_status, "pending");
  assert.equal(db.referral_credit_uses[0].pagarme_error, "rede");
  // A linha pendente traz a assinatura embutida (o select usa subscriptions(stripe_subscription_id)).
  db.referral_credit_uses[0].subscriptions = { stripe_subscription_id: "st_s1" };
  g.__stripe.falhar = {};
  const r2 = await applyCardReferralCredits(sb as never, AGORA);
  assert.deepEqual([r2.usados, r2.adiados], [0, 1]);
  assert.equal(db.referral_credit_uses[0].pagarme_status, "done");
  assert.equal(db.offices[0].referral_credit_months, 0); // nada consumido de novo
});

test("consumeCredit sem a migração (função ausente): null, sem lançar", async () => {
  const { sb } = supabaseFalso({});
  assert.equal(await consumeCredit(sb as never, "s1", "2026-12-08", "credit_card"), null);
});
