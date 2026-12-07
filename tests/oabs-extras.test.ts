import test from "node:test";
import assert from "node:assert/strict";
import {
  modoOabExtra, mudancaOabExtra, proporcionalOabExtraCents, textoPreviaOabExtra, extraOabCycleCents, oabsExtrasNosItens,
  inicioDoPeriodo, lookupKeyPlano, lookupKeyOabExtra, stripeProdutoPlano, STRIPE_PRODUTO_OAB_EXTRA, type SubOabExtra,
  oabsCobradasHoje, ajustarCobrancaMinima, oabsPagasNoPeriodo, modoNaStripe, quantidadeCobradaNaMudanca, ehPagamentoDeMudanca, MIN_COBRANCA_OAB_CENTS,
} from "../src/lib/plans.ts";

const NOW = Date.parse("2026-12-06T12:00:00Z");
const futuro = "2026-12-20T03:00:00Z";
const passado = "2026-12-01T03:00:00Z";
const cartao = (o: Partial<SubOabExtra> = {}): SubOabExtra => ({
  status: "active", plan: "banca", payment_method: "credit_card", stripe_subscription_id: "sub_123",
  amount_cents: 49990, current_period_end: futuro, ...o,
});
const base = { officePlan: "banca", officeStatus: "active", trialEndsAt: null as string | null, jaCobrou: () => true };

test("catálogo: um produto por plano, mesmas lookup_keys de antes", () => {
  assert.deepEqual(stripeProdutoPlano("banca"), { id: "advogando_plano_banca", name: "Advogando — Plano Banca" });
  assert.equal(STRIPE_PRODUTO_OAB_EXTRA.id, "advogando_oab_extra");
  assert.equal(lookupKeyPlano("autonomo"), "advogando_autonomo_7990");
  assert.equal(lookupKeyPlano("banca", "annual"), "advogando_banca_499900_ano");
  assert.equal(lookupKeyOabExtra(), "advogando_oab_extra_3990");
  assert.equal(lookupKeyOabExtra("annual"), "advogando_oab_extra_39900_ano");
  assert.equal(extraOabCycleCents("annual"), 39900); // R$ 399,00/ano
});

test("modo: teste x ativa x cortesia x formulário", () => {
  // Plano sem OAB adicional.
  assert.equal(modoOabExtra({ ...base, officePlan: "equipe", subs: [cartao({ plan: "equipe" })] }, NOW).modo, "indisponivel");
  // Ativa, paga e com período vigente.
  assert.equal(modoOabExtra({ ...base, subs: [cartao()] }, NOW).modo, "ativa");
  // Ativa que nunca cobrou (agendada): formulário.
  assert.equal(modoOabExtra({ ...base, jaCobrou: () => false, subs: [cartao()] }, NOW).modo, "checkout");
  // Período vencido ou em atraso: formulário.
  assert.equal(modoOabExtra({ ...base, subs: [cartao({ current_period_end: passado })] }, NOW).modo, "checkout");
  assert.equal(modoOabExtra({ ...base, officeStatus: "past_due", subs: [cartao({ status: "past_due" })] }, NOW).modo, "checkout");
  // Teste grátis no cartão.
  const teste = { ...base, officeStatus: "trialing", trialEndsAt: futuro, jaCobrou: () => false };
  assert.equal(modoOabExtra({ ...teste, subs: [cartao({ status: "trialing", current_period_end: null })] }, NOW).modo, "teste");
  // Teste já vencido: formulário.
  assert.equal(modoOabExtra({ ...teste, trialEndsAt: passado, subs: [cartao({ status: "trialing" })] }, NOW).modo, "checkout");
  // Cortesia (valor 0, sem forma de pagamento): formulário.
  assert.equal(modoOabExtra({ ...base, subs: [cartao({ payment_method: null, stripe_subscription_id: null, amount_cents: 0 })] }, NOW).modo, "checkout");
  // Cortesia vigente junto com a do cartão (duas vivas): formulário.
  assert.equal(modoOabExtra({ ...base, subs: [cartao(), cartao({ payment_method: null, stripe_subscription_id: null, amount_cents: 0 })] }, NOW).modo, "checkout");
  // Tentativa pendente ao lado: formulário. Canceladas antigas não contam.
  assert.equal(modoOabExtra({ ...base, subs: [cartao(), cartao({ status: "pending" })] }, NOW).modo, "checkout");
  assert.equal(modoOabExtra({ ...base, subs: [cartao(), cartao({ status: "canceled" })] }, NOW).modo, "ativa");
  // Sem assinatura.
  assert.equal(modoOabExtra({ ...base, subs: [] }, NOW).modo, "checkout");
});

test("mudança: aumentar, diminuir, pausar antes e valores inválidos", () => {
  // Banca inclui 10 OABs.
  assert.deepEqual(mudancaOabExtra("ativa", "banca", 2, 5, 12), { kind: "cobrar_agora", delta: 3 });
  assert.deepEqual(mudancaOabExtra("ativa", "banca", 5, 2, 12), { kind: "reduzir", delta: -3 });
  assert.deepEqual(mudancaOabExtra("teste", "banca", 0, 2, 3), { kind: "teste", delta: 2 });
  assert.deepEqual(mudancaOabExtra("teste", "banca", 2, 0, 3), { kind: "teste", delta: -2 });
  // 14 ativas e o novo limite seria 12: pausar 2 antes.
  assert.deepEqual(mudancaOabExtra("ativa", "banca", 5, 2, 14), { kind: "pausar_antes", excedentes: 2, limite: 12 });
  assert.deepEqual(mudancaOabExtra("teste", "banca", 5, 0, 11), { kind: "pausar_antes", excedentes: 1, limite: 10 });
  assert.deepEqual(mudancaOabExtra("ativa", "banca", 3, 3, 0), { kind: "igual" });
  for (const v of [-1, 1.5, 91, "3", NaN, null]) assert.deepEqual(mudancaOabExtra("ativa", "banca", 0, v, 0), { kind: "invalido" });
});

test("proporcional: dias restantes do período pago", () => {
  const ini = Date.parse("2026-12-01T00:00:00Z");
  const fim = Date.parse("2026-12-31T00:00:00Z"); // 30 dias
  // Metade do período: metade do valor.
  assert.equal(proporcionalOabExtraCents({ delta: 2, cycle: "monthly", inicio: ini, fim, agora: Date.parse("2026-12-16T00:00:00Z") }), 3990);
  // Início do período: valor cheio; depois do fim: zero.
  assert.equal(proporcionalOabExtraCents({ delta: 1, cycle: "monthly", inicio: ini, fim, agora: ini }), 3990);
  assert.equal(proporcionalOabExtraCents({ delta: 1, cycle: "monthly", inicio: ini, fim, agora: fim + 1 }), 0);
  // 10 de 30 dias restantes: 1/3, arredondado ao centavo.
  assert.equal(proporcionalOabExtraCents({ delta: 1, cycle: "monthly", inicio: ini, fim, agora: Date.parse("2026-12-21T00:00:00Z") }), 1330);
  // Anual: base de R$ 399,00.
  const fimAno = Date.parse("2027-12-01T00:00:00Z");
  const meio = ini + (fimAno - ini) / 2;
  assert.equal(proporcionalOabExtraCents({ delta: 1, cycle: "annual", inicio: ini, fim: fimAno, agora: meio }), 19950);
  // Diminuição não cobra; período inválido não cobra.
  assert.equal(proporcionalOabExtraCents({ delta: -1, cycle: "monthly", inicio: ini, fim, agora: ini }), 0);
  assert.equal(proporcionalOabExtraCents({ delta: 1, cycle: "monthly", inicio: fim, fim: ini, agora: ini }), 0);
  // Início estimado pelo fim quando a Stripe não informa.
  assert.equal(inicioDoPeriodo("2026-12-31T00:00:00.000Z", "monthly"), "2026-11-30T00:00:00.000Z");
  assert.equal(inicioDoPeriodo("2027-12-01T00:00:00.000Z", "annual"), "2026-12-01T00:00:00.000Z");
});

test("textos da prévia", () => {
  const sp = (s: string) => s.replace(/\s/g, " ");
  assert.equal(sp(textoPreviaOabExtra({ kind: "teste", delta: 2 }, "monthly")), "Entra no fim do teste: +R$ 79,80/mês");
  assert.equal(sp(textoPreviaOabExtra({ kind: "cobrar_agora", delta: 1 }, "monthly", { hojeCents: 1330, fimPeriodo: "2026-12-31T12:00:00Z" })),
    "Cobrança hoje: R$ 13,30 (proporcional até 31/12) e depois +R$ 39,90/mês junto com o plano");
  assert.equal(sp(textoPreviaOabExtra({ kind: "cobrar_agora", delta: 1 }, "annual", { hojeCents: 19950, fimPeriodo: "2027-12-01T12:00:00Z" })),
    "Cobrança hoje: R$ 199,50 (proporcional até 01/12) e depois +R$ 399,00/ano junto com o plano");
  assert.match(sp(textoPreviaOabExtra({ kind: "reduzir", delta: -2 }, "monthly", { fimPeriodo: "2026-12-31T12:00:00Z" })), /^Sem cobrança hoje\. A partir da renovação em 31\/12: −R\$ 79,80\/mês$/);
  assert.match(textoPreviaOabExtra({ kind: "pausar_antes", excedentes: 2, limite: 12 }, "monthly"), /Pause 2 OABs/);
});

test("OABs adicionais lidas dos itens da assinatura na Stripe", () => {
  const plano = { quantity: 1, price: { lookup_key: "advogando_banca_49990", product: "advogando_plano_banca" } };
  assert.equal(oabsExtrasNosItens([plano]), 0);
  assert.equal(oabsExtrasNosItens([plano, { quantity: 3, price: { lookup_key: "advogando_oab_extra_3990", product: "advogando_oab_extra" } }]), 3);
  // Itens do catálogo antigo (produto único advogando_assinatura) continuam reconhecidos.
  assert.equal(oabsExtrasNosItens([
    { quantity: 1, price: { lookup_key: "advogando_banca_499900_ano", product: "advogando_assinatura" } },
    { quantity: 2, price: { lookup_key: "advogando_oab_extra_39900_ano", product: "advogando_assinatura" } },
  ]), 2);
  // Item desconhecido: não afirma nada (nada é sincronizado).
  assert.equal(oabsExtrasNosItens([plano, { quantity: 1, price: { lookup_key: null, product: "prod_x" } }]), null);
  assert.equal(oabsExtrasNosItens([]), null);
});

test("diminuir e voltar no mesmo período não cobra de novo as já pagas", () => {
  // Pagou 5, diminuiu para 3: voltar até 5 é sem cobrança; ir a 7 cobra só 2.
  assert.deepEqual(mudancaOabExtra("ativa", "banca", 3, 5, 0, 5), { kind: "incluir_sem_cobranca", delta: 2, motivo: "ja_pagas" });
  assert.deepEqual(mudancaOabExtra("ativa", "banca", 3, 4, 0, 5), { kind: "incluir_sem_cobranca", delta: 1, motivo: "ja_pagas" });
  const m = mudancaOabExtra("ativa", "banca", 3, 7, 0, 5);
  assert.deepEqual(m, { kind: "cobrar_agora", delta: 4, jaPagas: 2 });
  assert.equal(oabsCobradasHoje(m), 2);
  // Sem redução antes: tudo é cobrado.
  assert.equal(oabsCobradasHoje(mudancaOabExtra("ativa", "banca", 3, 7, 0)), 4);
  // No teste a quantidade paga não importa.
  assert.deepEqual(mudancaOabExtra("teste", "banca", 3, 5, 0, 5), { kind: "teste", delta: 2 });
});

test("quantidade paga no período (metadados da assinatura)", () => {
  const fim = "2026-12-31T03:00:00.000Z";
  assert.equal(oabsPagasNoPeriodo({ oabs_pagas: "5", oabs_pagas_fim: fim }, fim, 3), 5);
  // Outro período (já renovou): vale a atual.
  assert.equal(oabsPagasNoPeriodo({ oabs_pagas: "5", oabs_pagas_fim: fim }, "2027-01-31T03:00:00.000Z", 3), 3);
  // Nunca abaixo da atual; metadado ausente ou inválido: a atual.
  assert.equal(oabsPagasNoPeriodo({ oabs_pagas: "2", oabs_pagas_fim: fim }, fim, 3), 3);
  assert.equal(oabsPagasNoPeriodo({}, fim, 3), 3);
  assert.equal(oabsPagasNoPeriodo({ oabs_pagas: "x", oabs_pagas_fim: fim }, fim, 3), 3);
  assert.equal(oabsPagasNoPeriodo(undefined, null, 3), 3);
});

test("cobrança abaixo do mínimo: entra sem cobrança e vale na renovação", () => {
  const m = { kind: "cobrar_agora", delta: 1 } as const;
  assert.deepEqual(ajustarCobrancaMinima(m, MIN_COBRANCA_OAB_CENTS - 1), { kind: "incluir_sem_cobranca", delta: 1, motivo: "fim_do_periodo" });
  assert.deepEqual(ajustarCobrancaMinima(m, MIN_COBRANCA_OAB_CENTS), m);
  assert.deepEqual(ajustarCobrancaMinima({ kind: "reduzir", delta: -1 }, 0), { kind: "reduzir", delta: -1 });
  assert.ok(MIN_COBRANCA_OAB_CENTS >= 50); // mínimo da Stripe em BRL
});

test("modo conferido com a Stripe: teste, ativa, cobrança adiada, formulário", () => {
  const dia = 86_400;
  const agora = Math.floor(NOW / 1000);
  assert.equal(modoNaStripe("teste", { status: "trialing" }, NOW), "teste");
  assert.equal(modoNaStripe("teste", { status: "active" }, NOW), "checkout");
  assert.equal(modoNaStripe("ativa", { status: "active" }, NOW), "ativa");
  // Crédito de indicação / adiamento: trialing na Stripe, próxima cobrança perto.
  assert.equal(modoNaStripe("ativa", { status: "trialing", trial_end: agora + 20 * dia }, NOW), "adiada");
  // Troca para o anual (próxima cobrança em ~1 ano): formulário.
  assert.equal(modoNaStripe("ativa", { status: "trialing", trial_end: agora + 300 * dia }, NOW), "checkout");
  assert.equal(modoNaStripe("ativa", { status: "trialing", trial_end: null }, NOW), "checkout");
  assert.equal(modoNaStripe("ativa", { status: "past_due" }, NOW), "checkout");
});

test("textos: sem cobrança hoje (já pagas, fim do período, cobrança adiada)", () => {
  const sp = (s: string) => s.replace(/\s/g, " ");
  assert.equal(sp(textoPreviaOabExtra({ kind: "incluir_sem_cobranca", delta: 2, motivo: "ja_pagas" }, "monthly", { fimPeriodo: "2026-12-31T12:00:00Z" })),
    "Sem cobrança hoje (elas já foram pagas neste período). Depois +R$ 79,80/mês junto com o plano a partir de 31/12");
  assert.match(sp(textoPreviaOabExtra({ kind: "incluir_sem_cobranca", delta: 1, motivo: "fim_do_periodo" }, "monthly")), /^Sem cobrança hoje \(o período já está no fim\)/);
  assert.equal(sp(textoPreviaOabExtra({ kind: "teste", delta: 1 }, "monthly", { proximaCobranca: "2026-12-20T12:00:00Z" })),
    "Sem cobrança hoje. Entra na próxima cobrança, em 20/12: +R$ 39,90/mês");
});

test("fatura de mudança: quantidade cobrada e não conta como renovação", () => {
  // Aumento de 2 para 5: crédito do tempo não usado (negativo) e o restante com 5 (positivo).
  assert.equal(quantidadeCobradaNaMudanca([{ amount: -1330, quantity: 2 }, { amount: 3325, quantity: 5 }]), 5);
  assert.equal(quantidadeCobradaNaMudanca([{ amount: 0, quantity: 3 }]), null);
  assert.equal(quantidadeCobradaNaMudanca(undefined), null);
  assert.equal(ehPagamentoDeMudanca({ billing_reason: "subscription_update" }), true);
  assert.equal(ehPagamentoDeMudanca({ billing_reason: "subscription_cycle", motivo: "oabs_adicionais" }), true);
  assert.equal(ehPagamentoDeMudanca({ billing_reason: "subscription_cycle" }), false);
  assert.equal(ehPagamentoDeMudanca(null), false);
});
