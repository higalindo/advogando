import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aplicarPct, calcularEncargos, regraEncargos, validarComposicao, totalRecebido, lerPct, diasEntre,
  acumularIndice, janelaMeses, lerSerieSGS, reajustarCents, parcelasReajustaveis, calcularReajuste, aniversarioDevido, textoReajuste, somarMeses,
} from "../src/app/app/(shell)/financeiro/_lib/encargos.ts";
import {
  dividirValor, lerRegra, validarRegra, regraEfetiva, entraNaDivisao, somarPorPessoa, montarCSV, centavosCSV,
} from "../src/app/app/(shell)/financeiro/_lib/divisao.ts";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

/* ---------------- Multa e juros ---------------- */

test("encargos: atraso conta a partir do dia seguinte ao vencimento", () => {
  const regra = { multaPct: 2, jurosMesPct: 1 };
  const noDia = calcularEncargos({ principalCents: 100_000, vencimento: "2026-03-10", pagamento: "2026-03-10", regra });
  assert.equal(noDia.dias, 0);
  assert.equal(noDia.multaCents, 0);
  assert.equal(noDia.jurosCents, 0);
  assert.equal(noDia.totalCents, 100_000);
  const antes = calcularEncargos({ principalCents: 100_000, vencimento: "2026-03-10", pagamento: "2026-03-05", regra });
  assert.equal(antes.dias, 0);
  assert.equal(antes.totalCents, 100_000);
  const umDia = calcularEncargos({ principalCents: 100_000, vencimento: "2026-03-10", pagamento: "2026-03-11", regra });
  assert.equal(umDia.dias, 1);
  assert.equal(umDia.multaCents, 2_000); // 2% de R$ 1.000
  assert.equal(umDia.jurosCents, 33); // 1% a.m. × 1/30 de R$ 1.000 = 33,33 centavos → 33
});

test("encargos: multa 2% + juros 1% a.m. pro rata die", () => {
  const r = calcularEncargos({ principalCents: 150_000, vencimento: "2026-01-31", pagamento: "2026-03-17", regra: { multaPct: 2, jurosMesPct: 1 } });
  assert.equal(r.dias, 45);
  assert.equal(r.multaCents, 3_000); // 2% de 1.500
  assert.equal(r.jurosCents, 2_250); // 1,5% de 1.500 (45/30 meses)
  assert.equal(r.jurosPctPeriodo, 1.5);
  assert.equal(r.totalCents, 155_250);
  assert.ok(r.memoria.some((l) => l.includes("45 dias")));
  assert.ok(r.memoria.some((l) => l.startsWith("Multa")));
  assert.ok(r.memoria.some((l) => l.startsWith("Juros")));
});

test("encargos: arredondamento meio para cima, em inteiros", () => {
  assert.equal(aplicarPct(25, 2), 1); // 0,5 centavo → 1
  assert.equal(aplicarPct(24, 2), 0); // 0,48 → 0
  assert.equal(aplicarPct(1, 50), 1); // 0,5 → 1
  assert.equal(aplicarPct(333_333, 2.5), 8_333); // 8333,325 → 8333
  // juros: 1.000 centavos × 1% × 15/30 = 5 centavos exatos
  assert.equal(calcularEncargos({ principalCents: 1_000, vencimento: "2026-05-01", pagamento: "2026-05-16", regra: { multaPct: 0, jurosMesPct: 1 } }).jurosCents, 5);
  // 1.001 × 1% × 15/30 = 5,005 → 5
  assert.equal(calcularEncargos({ principalCents: 1_001, vencimento: "2026-05-01", pagamento: "2026-05-16", regra: { multaPct: 0, jurosMesPct: 1 } }).jurosCents, 5);
  // valores grandes não perdem precisão (BigInt)
  const g = calcularEncargos({ principalCents: 9_000_000_000_000, vencimento: "2020-01-01", pagamento: "2026-01-01", regra: { multaPct: 2, jurosMesPct: 1 } });
  assert.equal(g.multaCents, 180_000_000_000);
  assert.ok(Number.isSafeInteger(g.jurosCents));
});

test("encargos: sem vencimento, sem regra ou principal zero não gera encargos", () => {
  assert.equal(calcularEncargos({ principalCents: 10_000, vencimento: null, pagamento: "2026-01-10", regra: { multaPct: 2, jurosMesPct: 1 } }).totalCents, 10_000);
  const semRegra = calcularEncargos({ principalCents: 10_000, vencimento: "2026-01-01", pagamento: "2026-02-01", regra: { multaPct: 0, jurosMesPct: 0 } });
  assert.equal(semRegra.multaCents + semRegra.jurosCents, 0);
  assert.equal(calcularEncargos({ principalCents: 0, vencimento: "2026-01-01", pagamento: "2026-02-01", regra: { multaPct: 2, jurosMesPct: 1 } }).totalCents, 0);
});

test("encargos: regra do contrato vale campo a campo sobre a do escritório", () => {
  assert.deepEqual(regraEncargos({ multaPct: 10, jurosMesPct: null }, { multaPct: 2, jurosMesPct: 1 }), { multaPct: 10, jurosMesPct: 1 });
  assert.deepEqual(regraEncargos(null, { multaPct: 2, jurosMesPct: 1 }), { multaPct: 2, jurosMesPct: 1 });
  assert.deepEqual(regraEncargos({ multaPct: 0, jurosMesPct: 0 }, { multaPct: 2, jurosMesPct: 1 }), { multaPct: 0, jurosMesPct: 0 });
  assert.deepEqual(regraEncargos(null, null), { multaPct: 0, jurosMesPct: 0 });
});

test("encargos: composição do recebimento e validação", () => {
  const c = { principalCents: 100_000, multaCents: 2_000, jurosCents: 500, descontoCents: 1_000 };
  assert.equal(totalRecebido(c), 101_500);
  assert.equal(validarComposicao(c), null);
  assert.equal(validarComposicao({ ...c, descontoCents: 200_000 })?.campo, "descontoCents");
  assert.equal(validarComposicao({ ...c, principalCents: 0 })?.campo, "principalCents");
  assert.equal(validarComposicao({ ...c, multaCents: -1 })?.campo, "multaCents");
  assert.equal(validarComposicao({ ...c, multaCents: 100_001 })?.campo, "multaCents");
});

test("encargos: leitura de percentuais e dias", () => {
  assert.equal(lerPct("2,5"), 2.5);
  assert.equal(lerPct("1"), 1);
  assert.equal(lerPct(""), null);
  assert.equal(lerPct("abc"), null);
  assert.equal(lerPct("30", 20), null);
  assert.equal(lerPct("0"), 0);
  assert.equal(diasEntre("2026-02-28", "2026-03-01"), 1);
  assert.equal(diasEntre("2024-02-28", "2024-03-01"), 2); // bissexto
});

/* ---------------- Reajuste anual ---------------- */

test("reajuste: janela de 12 meses antes do mês de aniversário", () => {
  const j = janelaMeses("2026-03");
  assert.equal(j.length, 12);
  assert.equal(j[0], "2025-03");
  assert.equal(j[11], "2026-02");
  assert.equal(somarMeses("2026-01", -1), "2025-12");
  assert.equal(somarMeses("2025-12", 1), "2026-01");
});

test("reajuste: índice acumulado (produto) e falta de mês", () => {
  const meses = ["2026-01", "2026-02", "2026-03"];
  const v = [{ mes: "2026-01", pct: 1 }, { mes: "2026-02", pct: 1 }, { mes: "2026-03", pct: 1 }];
  assert.equal(acumularIndice(v, meses), 3.0301);
  assert.equal(acumularIndice(v.slice(0, 2), meses), null);
  assert.equal(acumularIndice([{ mes: "2026-01", pct: -0.5 }], ["2026-01"]), -0.5);
  const sgs = lerSerieSGS([{ data: "01/01/2026", valor: "0.16" }, { data: "01/02/2026", valor: "1,31" }, { data: "x", valor: "1" }]);
  assert.deepEqual(sgs, [{ mes: "2026-01", pct: 0.16 }, { mes: "2026-02", pct: 1.31 }]);
});

test("reajuste: parcela paga, parcial, cancelada ou vencida não reajusta", () => {
  const hoje = "2026-03-15";
  const entries = [
    { id: "1", amount_cents: 100_000, paid_cents: 100_000, due_date: "2026-04-10", status: "pago" },
    { id: "2", amount_cents: 100_000, paid_cents: 30_000, due_date: "2026-05-10", status: "parcial" },
    { id: "3", amount_cents: 100_000, paid_cents: 0, due_date: "2026-06-10", status: "cancelado", canceled_at: "2026-03-01T00:00:00Z" },
    { id: "4", amount_cents: 100_000, paid_cents: 0, due_date: "2026-03-10", status: "aberto" },
    { id: "5", amount_cents: 100_000, paid_cents: 0, due_date: "2026-07-10", status: "aberto" },
    { id: "6", amount_cents: 100_000, paid_cents: 0, due_date: "2026-03-15", status: "aberto" },
  ];
  assert.deepEqual(parcelasReajustaveis(entries, hoje).map((e) => e.id), ["5", "6"]);
  const r = calcularReajuste(entries, 4.5, hoje);
  assert.deepEqual(r.itens.map((i) => i.entry_id), ["6", "5"]);
  assert.ok(r.itens.every((i) => i.depois === 104_500));
  assert.equal(r.antes, 200_000);
  assert.equal(r.depois, 209_000);
});

test("reajuste: valor reajustado arredonda e índice negativo não reduz", () => {
  assert.equal(reajustarCents(100_000, 4.5), 104_500);
  assert.equal(reajustarCents(33_333, 3.3333), 34_444); // 33333 × 1,033333 = 34444,1
  assert.equal(reajustarCents(100_000, -1.2), 100_000);
  assert.equal(reajustarCents(100_000, 0), 100_000);
});

test("reajuste: aniversário só com 12 meses de contrato, ativo e no mês configurado", () => {
  const base = { status: "ativo", adjust_index: "ipca", adjust_month: 3, inicio: "2025-03-10" };
  assert.equal(aniversarioDevido(base, "2026-03"), true);
  assert.equal(aniversarioDevido(base, "2026-04"), false);
  assert.equal(aniversarioDevido({ ...base, inicio: "2025-04-01" }, "2026-03"), false);
  assert.equal(aniversarioDevido({ ...base, status: "encerrado" }, "2026-03"), false);
  assert.equal(aniversarioDevido({ ...base, adjust_index: null }, "2026-03"), false);
  assert.equal(textoReajuste("igpm", 1), "IGP-M em janeiro");
  assert.equal(textoReajuste("fixo", 12, 5), "5% fixo em dezembro");
});

/* ---------------- Divisão de honorários ---------------- */

test("divisão: taxa do escritório antes, depois as pessoas; soma sempre igual ao total", () => {
  const regra = { escritorio_pct: 10, membros: [{ user_id: A, pct: 60 }, { user_id: B, pct: 40 }], desde: null };
  const p = dividirValor(100_000, regra);
  assert.deepEqual(p, [
    { user_id: null, kind: "escritorio", pct: 10, cents: 10_000 },
    { user_id: A, kind: "membro", pct: 60, cents: 54_000 },
    { user_id: B, kind: "membro", pct: 40, cents: 36_000 },
  ]);
  assert.equal(p.reduce((s, x) => s + x.cents, 0), 100_000);
});

test("divisão: resto de centavos vai de forma determinística (maior resto, depois maior %, depois user_id)", () => {
  const terco = { escritorio_pct: 0, membros: [{ user_id: C, pct: 33.33 }, { user_id: A, pct: 33.33 }, { user_id: B, pct: 33.34 }], desde: null };
  const p1 = dividirValor(100, terco);
  // 100 × 33,33% = 33,33 → 33 (resto 0,33); 33,34% = 33,34 → 33 (resto 0,34): sobra 1 centavo para B (maior resto)
  assert.deepEqual(p1.map((x) => [x.user_id, x.cents]), [[C, 33], [A, 33], [B, 34]]);
  // Empate de resto e de %: menor user_id ganha o centavo, independentemente da ordem da lista
  const iguais = { escritorio_pct: 0, membros: [{ user_id: B, pct: 50 }, { user_id: A, pct: 50 }], desde: null };
  assert.deepEqual(dividirValor(101, iguais).map((x) => [x.user_id, x.cents]), [[B, 50], [A, 51]]);
  const inv = { ...iguais, membros: [...iguais.membros].reverse() };
  assert.deepEqual(dividirValor(101, inv).map((x) => [x.user_id, x.cents]), [[A, 51], [B, 50]]);
  // Mesma entrada → mesma saída
  assert.deepEqual(dividirValor(12_345, terco), dividirValor(12_345, terco));
  for (const total of [1, 2, 7, 99, 101, 999_999, 123_457]) {
    assert.equal(dividirValor(total, terco).reduce((s, x) => s + x.cents, 0), total);
    assert.equal(dividirValor(total, { ...terco, escritorio_pct: 12.5 }).reduce((s, x) => s + x.cents, 0), total);
  }
});

test("divisão: taxa do escritório arredonda meio para cima", () => {
  const r = { escritorio_pct: 12.5, membros: [{ user_id: A, pct: 100 }], desde: null };
  assert.deepEqual(dividirValor(4, r).map((x) => x.cents), [1, 3]); // 0,5 → 1
  assert.deepEqual(dividirValor(3, r).map((x) => x.cents), [0, 3]); // 0,375 → 0
});

test("divisão: validação, leitura e regra efetiva", () => {
  assert.equal(validarRegra({ escritorio_pct: 10, membros: [{ user_id: A, pct: 50 }, { user_id: B, pct: 50 }], desde: null }), null);
  assert.match(validarRegra({ escritorio_pct: 0, membros: [{ user_id: A, pct: 50 }, { user_id: B, pct: 40 }], desde: null }) ?? "", /somam 90%/);
  assert.match(validarRegra({ escritorio_pct: 0, membros: [{ user_id: A, pct: 50 }, { user_id: A, pct: 50 }], desde: null }) ?? "", /duas vezes/);
  assert.match(validarRegra({ escritorio_pct: 101, membros: [], desde: null }) ?? "", /Taxa/);
  assert.equal(validarRegra({ escritorio_pct: 0, membros: [], desde: null }), null);
  assert.deepEqual(lerRegra(JSON.stringify({ escritorio_pct: 5, membros: [{ user_id: A, pct: 100 }], desde: "2026-12-01" })),
    { escritorio_pct: 5, membros: [{ user_id: A, pct: 100 }], desde: "2026-12-01" });
  assert.equal(lerRegra({ membros: [{ user_id: "x", pct: 1 }] }), null);
  assert.equal(lerRegra(null), null);
  const esc = { escritorio_pct: 0, membros: [{ user_id: A, pct: 100 }], desde: null };
  const con = { escritorio_pct: 0, membros: [{ user_id: B, pct: 100 }], desde: null };
  assert.equal(regraEfetiva(con, esc), con);
  assert.equal(regraEfetiva(null, esc), esc);
  assert.deepEqual(dividirValor(1_000, { escritorio_pct: 0, membros: [], desde: null }), []);
});

test("divisão: o que entra (sem reembolso, a partir de 'desde')", () => {
  const r = { escritorio_pct: 0, membros: [{ user_id: A, pct: 100 }], desde: "2026-12-01" };
  assert.equal(entraNaDivisao({ tipo: "honorario", paidOn: "2026-12-01", regra: r }), true);
  assert.equal(entraNaDivisao({ tipo: "honorario", paidOn: "2026-11-30", regra: r }), false);
  assert.equal(entraNaDivisao({ tipo: "reembolso", paidOn: "2026-12-10", regra: r }), false);
  assert.equal(entraNaDivisao({ tipo: "honorario", paidOn: "2026-12-10", regra: null }), false);
  const soma = somarPorPessoa([{ user_id: null, kind: "escritorio", cents: 10 }, { user_id: A, kind: "membro", cents: 5 }, { user_id: A, kind: "membro", cents: 7 }]);
  assert.equal(soma.get("escritorio"), 10);
  assert.equal(soma.get(A), 12);
});

test("divisão: CSV com BOM, ; e proteção contra fórmula", () => {
  const csv = montarCSV(["Pessoa", "Valor"], [["=SOMA(1)", centavosCSV(123_456)], ["Ana; Bia", centavosCSV(5)]]);
  assert.ok(csv.startsWith("﻿Pessoa;Valor\r\n"));
  assert.ok(csv.includes("'=SOMA(1);1234,56"));
  assert.ok(csv.includes("\"Ana; Bia\";0,05"));
});
