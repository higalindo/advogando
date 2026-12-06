import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  planTotalCents, annualSavingsCents, parseCycle, addMonths, addCycle, cycleSuffix, ANNUAL_MONTHS_CHARGED,
} from "../src/lib/plans.ts";
import { verifyWebhookSignature } from "../src/lib/stripe-assinatura.ts";

test("anual: 10 mensalidades (2 meses grátis), cobradas de uma vez", () => {
  assert.equal(ANNUAL_MONTHS_CHARGED, 10);
  assert.equal(planTotalCents("autonomo"), 7990);
  assert.equal(planTotalCents("autonomo", 0, "annual"), 79900); // R$ 79,90 → R$ 799,00
  assert.equal(planTotalCents("escritorio", 0, "annual"), 199900);
  // OABs adicionais também entram no anual com o mesmo desconto.
  assert.equal(planTotalCents("banca", 2, "annual"), (49990 + 2 * 3990) * 10);
  // Plano sem OAB adicional ignora o número.
  assert.equal(planTotalCents("equipe", 3, "annual"), 299900);
  assert.equal(annualSavingsCents("autonomo"), 7990 * 2);
});

test("ciclo: valores de fora viram mensal, exceto anual", () => {
  assert.equal(parseCycle("annual"), "annual");
  assert.equal(parseCycle("anual"), "annual");
  assert.equal(parseCycle("monthly"), "monthly");
  assert.equal(parseCycle(null), "monthly");
  assert.equal(parseCycle("qualquer"), "monthly");
  assert.equal(cycleSuffix("annual"), "/ano");
  assert.equal(cycleSuffix("monthly"), "/mês");
});

test("períodos: 12 meses de calendário sem escorregar o dia", () => {
  assert.equal(addMonths(new Date("2026-01-31T03:00:00Z"), 12).toISOString(), "2027-01-31T03:00:00.000Z");
  assert.equal(addMonths(new Date("2026-01-31T03:00:00Z"), 1).toISOString(), "2026-02-28T03:00:00.000Z");
  assert.equal(addMonths(new Date("2028-02-29T03:00:00Z"), 12).toISOString(), "2029-02-28T03:00:00.000Z");
  assert.equal(addCycle(new Date("2026-05-10T03:00:00Z"), "annual").toISOString(), "2027-05-10T03:00:00.000Z");
  assert.equal(addCycle(new Date("2026-05-10T03:00:00Z"), "monthly").toISOString(), "2026-06-10T03:00:00.000Z");
});

test("webhook da Stripe: assinatura v1 conferida, com tolerância de 5 minutos", () => {
  const segredo = "whsec_teste_ficticio";
  const corpo = JSON.stringify({ id: "evt_123", type: "invoice.paid" });
  const t = 1_800_000_000;
  const sig = createHmac("sha256", segredo).update(`${t}.${corpo}`, "utf8").digest("hex");
  const agora = t * 1000 + 10_000;
  assert.equal(verifyWebhookSignature(corpo, `t=${t},v1=${sig}`, agora, segredo), true);
  // Vários segredos (troca de segredo) e várias assinaturas no cabeçalho.
  assert.equal(verifyWebhookSignature(corpo, `t=${t},v1=abc,v1=${sig}`, agora, `whsec_velho, ${segredo}`), true);
  // Corpo alterado, segredo errado, fora do prazo, sem cabeçalho, sem segredo.
  assert.equal(verifyWebhookSignature(corpo + " ", `t=${t},v1=${sig}`, agora, segredo), false);
  assert.equal(verifyWebhookSignature(corpo, `t=${t},v1=${sig}`, agora, "whsec_outro"), false);
  assert.equal(verifyWebhookSignature(corpo, `t=${t},v1=${sig}`, t * 1000 + 301_000, segredo), false);
  assert.equal(verifyWebhookSignature(corpo, null, agora, segredo), false);
  assert.equal(verifyWebhookSignature(corpo, `t=${t},v1=${sig}`, agora, ""), false);
});
