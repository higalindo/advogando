import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PLANS, parsePlan, normalizePlan, planName, allowsExtraOabs, planTotalCents, planOabLimit, EXTRA_OAB_CENTS,
  trialEndsAtFrom, subscriptionStartDate, trialDates, trialNoticeDue, trialNoticeText, brDay, ddmm, addDaysYmd, daysBetweenYmd,
  cancellationOutcome, cancellationMessage, reactivationStart, canceledState, canceledStateText,
  subscriptionGrantsAccess, cardFingerprint, LIVE_SUB_STATUSES, TRIAL_RULE,
} from "../src/lib/plans.ts";

const brt = (iso: string) => Date.parse(`${iso}-03:00`);
const DAY = 86_400_000;

/* ---------------- Planos ---------------- */

test("planos: nomes, OABs e preços", () => {
  assert.deepEqual(Object.keys(PLANS), ["autonomo", "escritorio", "equipe", "banca"]);
  assert.deepEqual(Object.values(PLANS).map((p) => p.name), ["Autônomo", "Escritório", "Equipe", "Banca"]);
  assert.deepEqual(Object.values(PLANS).map((p) => p.oabs), [1, 3, 5, 10]);
  assert.deepEqual(Object.values(PLANS).map((p) => p.priceCents), [7990, 19990, 29990, 49990]);
  assert.equal(PLANS.escritorio.recommended, true);
  assert.match(TRIAL_RULE, /8º dia/);
});

test("normalizePlan: códigos atuais, antigos, maiúsculas e lixo", () => {
  assert.equal(parsePlan("autonomo"), "autonomo");
  assert.equal(parsePlan("mesa"), "autonomo");
  assert.equal(parsePlan("sala"), "escritorio");
  assert.equal(parsePlan("andar"), "equipe");
  assert.equal(parsePlan(" SEDE "), "banca");
  assert.equal(parsePlan("toString"), null);
  assert.equal(parsePlan("__proto__"), null);
  assert.equal(parsePlan(undefined), null);
  assert.equal(parsePlan(42), null);
  assert.equal(normalizePlan(null), "escritorio");
  assert.equal(normalizePlan("xyz", "autonomo"), "autonomo");
  assert.equal(planName("sede"), "Banca");
});

test("OAB extra só na Banca (também pelo código antigo)", () => {
  assert.equal(allowsExtraOabs("banca"), true);
  assert.equal(allowsExtraOabs("sede"), true);
  assert.equal(allowsExtraOabs("equipe"), false);
  assert.equal(planTotalCents("banca", 2), 49990 + 2 * EXTRA_OAB_CENTS);
  assert.equal(planTotalCents("sede", 2), 49990 + 2 * EXTRA_OAB_CENTS);
  assert.equal(planTotalCents("equipe", 2), 29990);
  assert.equal(planTotalCents("banca", -3), 49990);
  assert.equal(planOabLimit("banca", 3), 13);
  assert.equal(planOabLimit("mesa", 3), 1);
});

/* ---------------- Datas do teste ---------------- */

test("datas do teste: último dia e 1ª cobrança no 8º dia (Brasília)", () => {
  const inicio = brt("2026-12-01T10:00:00");
  const fim = trialEndsAtFrom(inicio);
  // Fim do teste alinhado a 00:00 (Brasília) do dia da 1ª cobrança.
  assert.equal(fim.getTime(), brt("2026-12-08T00:00:00"));
  // Começou às 22h (já dia seguinte em UTC): vale o dia de Brasília.
  assert.equal(trialEndsAtFrom(brt("2026-12-01T22:00:00")).getTime(), brt("2026-12-08T00:00:00"));
  // start_at do Pagar.me (data): o mesmo dia da cobrança mostrado no app; fim de ciclo 00:00 UTC fica no próprio dia.
  assert.equal(subscriptionStartDate(fim), "2026-12-08");
  assert.equal(subscriptionStartDate("2027-01-08T00:00:00Z"), "2027-01-08");
  assert.deepEqual(trialDates(fim), { lastDay: "2026-12-07", chargeDay: "2026-12-08" });
  // 23h30 em Brasília já é o dia seguinte em UTC: vale o dia de Brasília.
  assert.deepEqual(trialDates(new Date(brt("2026-12-08T23:30:00"))), { lastDay: "2026-12-07", chargeDay: "2026-12-08" });
  assert.equal(ddmm("2026-12-08"), "08/12");
  assert.equal(addDaysYmd("2026-12-31", 1), "2027-01-01");
  assert.equal(addDaysYmd("2027-03-01", -1), "2027-02-28");
  assert.equal(daysBetweenYmd("2026-12-30", "2027-01-02"), 3);
  assert.equal(brDay(Date.parse("2026-12-08T02:00:00Z")), "2026-12-07");
});

test("avisos do teste: 2 dias antes e no último dia, sem repetir", () => {
  const fim = new Date(brt("2026-12-08T10:00:00")).toISOString(); // teste até 07/12, cobrança em 08/12
  assert.equal(trialNoticeDue(fim, brt("2026-12-04T09:00:00"), []), null);        // faltam 3 dias
  assert.equal(trialNoticeDue(fim, brt("2026-12-05T09:00:00"), []), "trial_d2");  // faltam 2 dias
  assert.equal(trialNoticeDue(fim, brt("2026-12-05T09:00:00"), ["trial_d2"]), null);
  assert.equal(trialNoticeDue(fim, brt("2026-12-06T09:00:00"), []), "trial_d2");  // cron falhou ontem
  assert.equal(trialNoticeDue(fim, brt("2026-12-07T09:00:00"), ["trial_d2"]), "trial_d0");
  assert.equal(trialNoticeDue(fim, brt("2026-12-07T09:00:00"), []), "trial_d0");  // só o do último dia
  assert.equal(trialNoticeDue(fim, brt("2026-12-07T09:00:00"), ["trial_d0"]), null);
  assert.equal(trialNoticeDue(fim, brt("2026-12-08T09:00:00"), ["trial_d2"]), "trial_d0"); // antes da cobrança
  assert.equal(trialNoticeDue(fim, brt("2026-12-08T11:00:00"), []), null);        // já cobrou
  assert.equal(trialNoticeDue(null, brt("2026-12-05T09:00:00"), []), null);
  const t = trialNoticeText("trial_d2", fim, 19990);
  assert.match(t.body, /^Seu teste termina em 07\/12; a primeira cobrança de R\$\s?199,90 será em 08\/12\./);
});

/* ---------------- Cancelamento e reativação ---------------- */

const now = brt("2026-12-10T12:00:00");
const iso = (ms: number) => new Date(ms).toISOString();

test("cancelamento no teste: sem cobrança, acesso até o fim do teste", () => {
  const fim = iso(now + 3 * DAY);
  const o = cancellationOutcome({ officeStatus: "trialing", trialEndsAt: fim, subs: [{ status: "trialing", current_period_end: null }] }, now);
  assert.deepEqual(o, { kind: "trial", accessUntil: fim });
  assert.match(cancellationMessage(o), /^Você não será cobrado\. O acesso continua até \d\d\/\d\d \(fim do teste\)\.$/);
});

test("cancelamento com período pago: sem novas cobranças, acesso até o fim do período", () => {
  const fim = iso(now + 12 * DAY);
  const o = cancellationOutcome({ officeStatus: "active", trialEndsAt: null, subs: [{ status: "active", current_period_end: fim }] }, now);
  assert.deepEqual(o, { kind: "paid", accessUntil: fim });
  assert.match(cancellationMessage(o), /^Não haverá novas cobranças\. Você mantém o acesso até \d\d\/\d\d, fim do período já pago\.$/);
});

test("cancelamento com pagamento pendente e período vencido: modo leitura agora", () => {
  const o = cancellationOutcome({ officeStatus: "past_due", trialEndsAt: null, subs: [{ status: "past_due", current_period_end: iso(now - 3 * DAY) }] }, now);
  assert.deepEqual(o, { kind: "due" });
});

test("nada a cancelar: só assinaturas já canceladas", () => {
  const o = cancellationOutcome({ officeStatus: "active", trialEndsAt: null, subs: [{ status: "canceled", current_period_end: iso(now + DAY) }] }, now);
  assert.deepEqual(o, { kind: "none" });
});

test("estado depois de cancelar e reativação sem cobrança em dobro", () => {
  const fimPago = iso(now + 12 * DAY);
  const pago = { officeStatus: "active", trialEndsAt: null, subs: [{ status: "canceled", current_period_end: fimPago, canceled_at: iso(now - DAY) }] };
  const c = canceledState(pago, now);
  assert.deepEqual(c, { canceledAt: iso(now - DAY), accessUntil: fimPago, trial: false });
  assert.match(canceledStateText(c!), /^Assinatura cancelada em 09\/12\. Acesso até 22\/12\.$/);
  assert.deepEqual(reactivationStart(pago, now), { kind: "paid", startAt: fimPago });

  const fimTeste = iso(brt("2026-12-13T10:00:00"));
  const teste = { officeStatus: "trialing", trialEndsAt: fimTeste, subs: [{ status: "canceled", current_period_end: null, canceled_at: iso(now) }] };
  assert.equal(canceledState(teste, now)?.trial, true);
  assert.match(canceledStateText(canceledState(teste, now)!), /Acesso até 12\/12\.$/);
  assert.deepEqual(reactivationStart(teste, now), { kind: "trial", startAt: fimTeste });

  // Período acabou: reativar = assinar de novo (cobrança agora).
  const acabou = { officeStatus: "canceled", trialEndsAt: null, subs: [{ status: "canceled", current_period_end: iso(now - DAY) }] };
  assert.equal(canceledState(acabou, now), null);
  assert.deepEqual(reactivationStart(acabou, now), { kind: "now" });
  // Com assinatura viva não há "cancelada".
  assert.equal(canceledState({ ...pago, subs: [...pago.subs, { status: "active", current_period_end: fimPago }] }, now), null);
});

/* ---------------- Acesso pela cobrança ---------------- */

test("acesso: teste não garante pela assinatura; cancelada só até o fim do período", () => {
  assert.ok((LIVE_SUB_STATUSES as readonly string[]).includes("trialing"));
  assert.equal(subscriptionGrantsAccess({ status: "trialing", current_period_end: null }, now), false);
  assert.equal(subscriptionGrantsAccess({ status: "canceled", current_period_end: iso(now + DAY) }, now), true);
  assert.equal(subscriptionGrantsAccess({ status: "canceled", current_period_end: iso(now - 1) }, now), false);
  // Fim do teste vira período "pago" até o dia da 1ª cobrança: cartão tem folga (2) + carência (5).
  const fimTeste = iso(now - 6 * DAY);
  assert.equal(subscriptionGrantsAccess({ status: "active", payment_method: "credit_card", current_period_end: fimTeste }, now), true);
  assert.equal(subscriptionGrantsAccess({ status: "active", payment_method: "credit_card", current_period_end: iso(now - 8 * DAY) }, now), false);
});

test("cartão: chave anti-abuso", () => {
  assert.equal(cardFingerprint({ first_six_digits: "411111", last_four_digits: "1111", exp_month: 3, exp_year: 30 }), "411111111103" + "2030");
  assert.equal(cardFingerprint({ first_six_digits: "411111", last_four_digits: "1111", exp_month: "12", exp_year: 2031 }), "4111111111122031");
  assert.equal(cardFingerprint({ first_six_digits: "4111", last_four_digits: "1111", exp_month: 3, exp_year: 2030 }), null);
  assert.equal(cardFingerprint({ first_six_digits: "411111", last_four_digits: "1111", exp_month: 13, exp_year: 2030 }), null);
});
