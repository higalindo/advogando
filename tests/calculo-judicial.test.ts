import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calcular, fracaoDoMes, mesesEntre, parseSerieBCB, parseValorBR, r2, valorDoMes, seriesNecessarias, memoriaCSV, resumoTexto,
  validarEntrada, ErroCalculo, type EntradaCalculo, type Serie,
} from "../src/lib/calculo-judicial.ts";

const perto = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

// Série fictícia: 1% em todos os meses de 2026 (facilita conferir à mão).
const um: Serie = Object.fromEntries(mesesEntre("2025-01", "2026-12").map((m) => [m, 1]));

function base(p: Partial<EntradaCalculo> = {}): EntradaCalculo {
  return {
    lancamentos: [{ valor: 1000, data: "2026-01-10" }],
    dataFinal: "2026-04-10",
    indice: "ipca",
    juros: { tipo: "nenhum" },
    series: { ipca: um, selic: um },
    ...p,
  };
}

test("parseSerieBCB converte o formato do SGS", () => {
  const s = parseSerieBCB([{ data: "01/06/2026", valor: "0.16" }, { data: "01/07/2026", valor: "-0.32" }, { data: "x", valor: "1" }]);
  assert.deepEqual(s, { "2026-06": 0.16, "2026-07": -0.32 });
  assert.deepEqual(parseSerieBCB(null), {});
});

test("parseValorBR aceita formatos brasileiros", () => {
  assert.equal(parseValorBR("1.234,56"), 1234.56);
  assert.equal(parseValorBR("R$ 10.000"), 10000);
  assert.equal(parseValorBR("1234.5"), 1234.5);
  assert.equal(parseValorBR("abc"), null);
});

test("correção por índice: fator acumulado (meses da data-base até o anterior ao final)", () => {
  // jan, fev, mar → 1,01³
  const r = calcular(base());
  perto(r.parcelas[0].fator, 1.01 ** 3);
  perto(r.corrigido, 1000 * 1.01 ** 3);
  assert.equal(r.totalCentavos, 1030.30);
  const linhas = r.parcelas[0].linhas;
  assert.deepEqual(linhas.map((l) => l.mes), ["2026-01", "2026-02", "2026-03", "2026-04"]);
  assert.equal(linhas[3].indicePct, null); // mês final fora da correção
  perto(linhas[1].fatorAcumulado, 1.01 ** 2);
  // Incluindo o mês final: 4 índices.
  perto(calcular(base({ incluirMesFinal: true })).parcelas[0].fator, 1.01 ** 4);
});

test("índices variados e deflação preservando o nominal (Tema 678)", () => {
  const s: Serie = { "2026-01": -2, "2026-02": 0.5, "2026-03": 0.5 };
  const r = calcular(base({ series: { ipca: s } }));
  assert.equal(r.parcelas[0].fator, 1); // 0,98 × 1,005² < 1 → nominal
  assert.ok(r.avisos.some((a) => a.includes("Tema 678")));
  const sem = calcular(base({ series: { ipca: s }, preservarNominal: false }));
  perto(sem.parcelas[0].fator, 0.98 * 1.005 * 1.005);
});

test("mês ainda não publicado repete o último disponível e avisa", () => {
  const s: Serie = { "2026-01": 1, "2026-02": 2 };
  const r = calcular(base({ series: { ipca: s } }));
  perto(r.parcelas[0].fator, 1.01 * 1.02 * 1.02);
  assert.ok(r.parcelas[0].linhas[2].estimado);
  assert.ok(r.avisos.some((a) => a.includes("ainda não publicado")));
  assert.deepEqual(valorDoMes(s, "2026-05", "IPCA"), { valor: 2, estimado: true });
  assert.throws(() => valorDoMes(s, "2025-12", "IPCA"), ErroCalculo);
});

test("juros simples 1% a.m.: pro rata die vs mês cheio", () => {
  // 15/03 → 15/05: 17/31 + 1 + 14/31 = 2 meses exatos.
  perto(fracaoDoMes("2026-03", "2026-03-15", "2026-05-15"), 17 / 31);
  perto(fracaoDoMes("2026-04", "2026-03-15", "2026-05-15"), 1);
  perto(fracaoDoMes("2026-05", "2026-03-15", "2026-05-15"), 14 / 31);

  const e = (convencao: "pro_rata" | "mes_cheio") => base({
    indice: "nenhum", lancamentos: [{ valor: 1000, data: "2026-03-25" }], dataFinal: "2026-05-05",
    juros: { tipo: "1am", convencao },
  });
  // Pro rata: 7/31 (mar) + 1 (abr) + 4/31 (mai) = 1,3548… meses
  const pr = calcular(e("pro_rata"));
  perto(pr.juros, 1000 * (7 / 31 + 1 + 4 / 31) / 100);
  assert.equal(r2(pr.juros), 13.55);
  // Mês cheio: março e abril (mês final fora) = 2%
  const mc = calcular(e("mes_cheio"));
  perto(mc.juros, 20);
});

test("juros a partir da citação, sobre o valor corrigido; 0,5% a.m.", () => {
  const r = calcular(base({ juros: { tipo: "05am", desde: "2026-02-01", convencao: "mes_cheio" } }));
  // Juros de fev e mar = 1% sobre o corrigido final.
  perto(r.juros, 1000 * 1.01 ** 3 * 0.01);
  assert.equal(r.parcelas[0].jurosDesde, "2026-02-01");
  // Citação anterior ao lançamento: juros desde o lançamento.
  const r2_ = calcular(base({ juros: { tipo: "1am", desde: "2025-06-01", convencao: "mes_cheio" } }));
  assert.equal(r2_.parcelas[0].jurosDesde, "2026-01-10");
  perto(r2_.parcelas[0].jurosPct, 3);
});

test("multa e honorários", () => {
  const r = calcular(base({ indice: "nenhum", multaPct: 10, honorariosPct: 10 }));
  perto(r.saldo, 1000);
  perto(r.multa, 100);
  perto(r.honorarios, 100); // 10% sobre o saldo, sem a multa (STJ, REsp 1.757.033/DF)
  assert.equal(r.totalCentavos, 1200);
  const s = calcular(base({ indice: "nenhum", multaPct: 10, honorariosPct: 10, honorariosSobreMulta: true }));
  perto(s.honorarios, 110); // escolha explícita: 10% sobre (1000 + 100)
  assert.equal(s.totalCentavos, 1210);
  assert.ok(s.avisos.some((a) => /multa não entra/.test(a)));
});

test("várias parcelas e abatimento de pagamento parcial com data", () => {
  const r = calcular(base({
    lancamentos: [{ valor: 1000, data: "2026-01-10" }, { valor: 500, data: "2026-03-01" }],
    pagamentos: [{ valor: 300, data: "2026-02-15" }],
    juros: { tipo: "1am", convencao: "mes_cheio" },
  }));
  const c1 = 1000 * 1.01 ** 3, c2 = 500 * 1.01, p = 300 * 1.01 ** 2;
  perto(r.corrigido, c1 + c2);
  perto(r.juros, c1 * 0.03 + c2 * 0.01);
  perto(r.pagamentos, p * 1.02);
  perto(r.saldo, c1 * 1.03 + c2 * 1.01 - p * 1.02);
  assert.equal(r.parcelas.length, 3);
  assert.equal(r.parcelas[2].tipo, "pagamento");
});

test("pagamentos maiores que o débito: saldo negativo, sem multa", () => {
  const r = calcular(base({ indice: "nenhum", pagamentos: [{ valor: 1500, data: "2026-02-01" }], multaPct: 10, honorariosPct: 10 }));
  perto(r.saldo, -500);
  assert.equal(r.multa, 0);
  assert.equal(r.honorarios, 0);
  assert.ok(r.avisos.some((a) => a.includes("saldo a favor")));
});

test("Selic engloba juros: não soma juros de mora sem escolha explícita", () => {
  const e = base({ indice: "selic", juros: { tipo: "1am", convencao: "mes_cheio" } });
  const r = calcular(e);
  assert.equal(r.jurosAplicados, false);
  assert.equal(r.juros, 0);
  perto(r.parcelas[0].fator, 1.03); // soma simples: 1 + 3%
  assert.ok(r.avisos.some((a) => a.includes("EC 113")));
  assert.deepEqual(seriesNecessarias(e), ["selic"]);
  // Composta
  perto(calcular({ ...e, selicComposta: true }).parcelas[0].fator, 1.01 ** 3);
  // Escolha explícita
  const forcado = calcular({ ...e, jurosComSelic: true });
  assert.equal(forcado.jurosAplicados, true);
  perto(forcado.juros, 1030 * 0.03);
});

test("taxa legal do art. 406 CC: Selic − IPCA, mínimo zero no mês", () => {
  const selic: Serie = { "2026-01": 1, "2026-02": 1, "2026-03": 1 };
  const ipca: Serie = { "2026-01": 0.4, "2026-02": 1.5, "2026-03": 0.5 };
  const r = calcular(base({ indice: "ipca", juros: { tipo: "legal_406" }, series: { ipca, selic } }));
  perto(r.parcelas[0].jurosPct, 0.6 + 0 + 0.5);
  assert.ok(!r.avisos.some((a) => /30\/08\/2024/.test(a)));
  // Antes da Lei 14.905/2024 (vigência 30/08/2024): calcula, mas avisa da troca de regime.
  const sel2: Serie = { "2024-07": 1, "2024-08": 1, "2024-09": 1 };
  const ipc2: Serie = { "2024-07": 0.5, "2024-08": 0.5, "2024-09": 0.5 };
  const a = calcular(base({
    indice: "ipca", juros: { tipo: "legal_406" }, series: { ipca: ipc2, selic: sel2 },
    lancamentos: [{ valor: 1000, data: "2024-07-10" }], dataFinal: "2024-10-10",
  }));
  assert.ok(a.avisos.some((x) => /30\/08\/2024/.test(x)));
});

test("arredondamento em centavos só no fim", () => {
  const r = calcular(base({
    indice: "nenhum",
    lancamentos: [{ valor: 0.333, data: "2026-01-01" }, { valor: 0.333, data: "2026-01-01" }, { valor: 0.333, data: "2026-01-01" }],
  }));
  assert.equal(r.totalCentavos, 1); // 0,999 → 1,00 (arredondar cada um daria 0,99)
  assert.equal(r2(2.675), 2.68);
  assert.equal(r2(-2.675), -2.68);
});

test("validação e saídas", () => {
  assert.ok(validarEntrada(base({ lancamentos: [{ valor: 100, data: "2026-05-01" }] })).some((x) => x.includes("posterior")));
  assert.ok(validarEntrada(base({ juros: { tipo: "personalizado" } })).length > 0);
  assert.throws(() => calcular(base({ series: { ipca: { "2026-03": 1 } } })), ErroCalculo);
  const e = base({ juros: { tipo: "1am", convencao: "pro_rata" }, multaPct: 10, honorariosPct: 10 });
  const r = calcular(e);
  const csv = memoriaCSV(e, r);
  assert.ok(csv.includes("Fator acumulado"));
  assert.ok(csv.includes("01/2026;"));
  const txt = resumoTexto(e, r);
  assert.ok(txt.includes("TOTAL"));
  assert.ok(txt.includes("Confira com a decisão judicial"));
});
