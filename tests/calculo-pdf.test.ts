/**
 * PDF da calculadora judicial gerado no aparelho (vale para computador, navegador do celular e app instalado).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { apelidos } from "./_modulos.ts";

apelidos();
const { calcular, mesesEntre } = await import("../src/lib/calculo-judicial.ts");
const { gerarPdfCalculo, nomeArquivoPdf, textoPdf, criteriosCalculo } = await import("../src/lib/calculo-pdf.ts");
const { PDFDocument } = await import("pdf-lib");

const um = Object.fromEntries(mesesEntre("2020-01", "2026-12").map((m: string) => [m, 1]));

function entrada(nParcelas = 1) {
  return {
    lancamentos: Array.from({ length: nParcelas }, (_, i) => ({ id: `l${i}`, descricao: i ? `Parcela ${i + 1}` : "Aluguel “março” — R$", valor: 5000, data: "2021-03-10" })),
    pagamentos: [{ id: "p1", descricao: "Depósito", valor: 1000, data: "2024-05-02" }],
    dataFinal: "2026-12-07",
    indice: "ipca_e" as const,
    juros: { tipo: "1am" as const, desde: "2021-06-01", convencao: "pro_rata" as const },
    preservarNominal: true,
    multaPct: 10,
    honorariosPct: 10,
    series: { ipca_e: um },
  };
}

test("gera um PDF válido com o total e a memória", async () => {
  const e = entrada();
  const r = calcular(e);
  const bytes = await gerarPdfCalculo({ entrada: e, resultado: r, info: { ipca_e: { ultimo: "2026-11", fonte: "BCB" } }, referencia: "0001234-56.2024.8.26.0100 — Fulano x Banco", geradoEm: "2026-12-07" });
  assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-");
  const doc = await PDFDocument.load(bytes);
  assert.ok(doc.getPageCount() >= 2, "memória mês a mês de ~70 meses ocupa mais de uma página");
  assert.match(doc.getTitle() ?? "", /07\/12\/2026/);
});

test("muitas parcelas: quebra de página sem erro", async () => {
  const e = entrada(12);
  const r = calcular(e);
  const bytes = await gerarPdfCalculo({ entrada: e, resultado: r, info: {}, referencia: null, geradoEm: "2026-12-07" });
  const doc = await PDFDocument.load(bytes);
  assert.ok(doc.getPageCount() > 10);
});

test("texto: só caracteres que a fonte padrão desenha", () => {
  assert.equal(textoPdf("(−) Pagamento ▾"), "(-) Pagamento ");
  assert.equal(textoPdf("Honorários “sobre” o saldo — ç ã õ é"), "Honorários “sobre” o saldo — ç ã õ é");
  assert.equal(textoPdf("R$ 1.000,00"), "R$ 1.000,00");
  assert.equal(textoPdf("a b 🙂"), "a b ");
});

test("nome do arquivo seguro", () => {
  assert.equal(nomeArquivoPdf("2026-12-07", "0001234-56.2024 — João/Banco"), "calculo-2026-12-07-0001234-56-2024-Joao-Banco.pdf");
  assert.equal(nomeArquivoPdf("2026-12-07", ""), "calculo-2026-12-07.pdf");
});

test("critérios iguais aos da tela", () => {
  const e = entrada();
  assert.match(criteriosCalculo(e, calcular(e)), /^Correção: .+ · Juros: .+ desde 01\/06\/2021$/);
});

test("composição do total: frações somam 1 e pagamentos ficam fora da barra", async () => {
  const { composicaoTotal } = await import("../src/lib/calculo-composicao.ts");
  const e = entrada();
  const partes = composicaoTotal(e, calcular(e));
  const soma = partes.reduce((s: number, p: { fracao: number }) => s + p.fracao, 0);
  assert.ok(Math.abs(soma - 1) < 1e-9, `soma ${soma}`);
  const pag = partes.find((p: { chave: string }) => p.chave === "pagamentos");
  assert.ok(pag && pag.valor < 0 && pag.fracao === 0);
  assert.deepEqual(partes.map((p: { chave: string }) => p.chave), ["principal", "correcao", "juros", "multa", "honorarios", "pagamentos"]);
});

test("valores enormes cabem (fonte encolhe) e o PDF não quebra", async () => {
  const e = { ...entrada(), lancamentos: [{ id: "z", descricao: "33333333333333", valor: 5555555555555555, data: "2026-12-03" }], pagamentos: [] };
  const bytes = await gerarPdfCalculo({ entrada: e, resultado: calcular(e), info: {}, referencia: "3".repeat(120), geradoEm: "2026-12-07" });
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
});

test("palavra longa sem espaços é quebrada para caber na largura", async () => {
  const { quebrar } = await import("../src/lib/calculo-pdf.ts");
  const { StandardFonts } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const linhas = quebrar("ref " + "x".repeat(400), f, 10, 200);
  assert.ok(linhas.length > 3);
  for (const l of linhas) assert.ok(f.widthOfTextAtSize(l, 10) <= 200, l);
});
