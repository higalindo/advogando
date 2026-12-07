import { test } from "node:test";
import assert from "node:assert/strict";
import { dividir, parcelas, vencimentoParcela, valorExtenso } from "../src/components/app/financeiro/money.ts";
import { caminhoLevantamentoValido, momentoArquivoLevantamento, pastaLevantamento } from "../src/app/app/(shell)/financeiro/_lib/comprovante-levantamento.ts";

// ---------- dividir: centavos ----------

test("dividir: a soma das parcelas é sempre o total e a sobra dos centavos vai na 1ª", () => {
  assert.deepEqual(dividir(10000, 3), [3334, 3333, 3333]);
  assert.deepEqual(dividir(1, 3), [1, 0, 0]);
  assert.deepEqual(dividir(9000, 3), [3000, 3000, 3000]);
  assert.deepEqual(dividir(12345, 1), [12345]);
  for (const total of [1, 99, 100, 1001, 33333, 1_000_001, 987_654_321]) {
    for (const n of [1, 2, 3, 7, 12, 24, 60]) {
      const v = dividir(total, n);
      assert.equal(v.length, n);
      assert.equal(v.reduce((a, b) => a + b, 0), total, `${total}/${n}`);
      assert.ok(v.every((x) => Number.isInteger(x) && x >= 0));
      assert.ok(v[0] - v[n - 1] < n, "a diferença nunca passa de n-1 centavos");
      assert.ok(v.slice(1).every((x) => x === v[1]), "da 2ª em diante, todas iguais");
    }
  }
});

// ---------- parcelas: vencimentos ----------

test("parcelas: um vencimento por mês, sem escorregar no fim do mês", () => {
  assert.deepEqual(parcelas("2026-01-31", 4), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
  assert.deepEqual(parcelas("2028-01-30", 2), ["2028-01-30", "2028-02-29"]); // bissexto
  assert.deepEqual(parcelas("2026-11-15", 3), ["2026-11-15", "2026-12-15", "2027-01-15"]); // vira o ano
});

test("parcelas: dia fixo; a 1ª nunca vence antes da data inicial", () => {
  assert.deepEqual(parcelas("2026-12-20", 3, 5), ["2027-01-05", "2027-02-05", "2027-03-05"]);
  assert.deepEqual(parcelas("2026-12-01", 2, 10), ["2026-12-10", "2027-01-10"]);
  assert.deepEqual(parcelas("2026-01-10", 2, 31), ["2026-01-31", "2026-02-28"]);
  assert.equal(vencimentoParcela("2026-12-20", 0, 20), "2026-12-20");
  for (const d of parcelas("2026-06-17", 12, 3)) assert.ok(d >= "2026-06-17");
});

// ---------- valor por extenso (recibo) ----------

test("valorExtenso: reais e centavos, singular e plural", () => {
  assert.equal(valorExtenso(0), "zero reais");
  assert.equal(valorExtenso(1), "um centavo");
  assert.equal(valorExtenso(100), "um real");
  assert.equal(valorExtenso(101), "um real e um centavo");
  assert.equal(valorExtenso(1999), "dezenove reais e noventa e nove centavos");
  assert.equal(valorExtenso(10000), "cem reais");
  assert.equal(valorExtenso(10100), "cento e um reais");
});

test("valorExtenso: milhares e milhões, com o 'e' e o 'de' certos", () => {
  assert.equal(valorExtenso(100000), "mil reais");
  assert.equal(valorExtenso(100100), "mil e um reais");
  assert.equal(valorExtenso(110000), "mil e cem reais");
  assert.equal(valorExtenso(123456), "mil duzentos e trinta e quatro reais e cinquenta e seis centavos");
  assert.equal(valorExtenso(2100000), "vinte e um mil reais");
  assert.equal(valorExtenso(100000000), "um milhão de reais");
  assert.equal(valorExtenso(300000000), "três milhões de reais");
});

test("valorExtenso: centavos de valores calculados não viram fração", () => {
  // 3 parcelas de R$ 100,00 → 33,34 + 33,33 + 33,33; cada uma por extenso, sem "e zero centavos"
  const [a, b] = dividir(10000, 3);
  assert.equal(valorExtenso(a), "trinta e três reais e trinta e quatro centavos");
  assert.equal(valorExtenso(b), "trinta e três reais e trinta e três centavos");
});

// ---------- comprovante de levantamento ----------

const O = "11111111-1111-4111-8111-111111111111";
const L = "22222222-2222-4222-8222-222222222222";

test("comprovante de levantamento: só arquivos deste escritório e levantamento, sem ../", () => {
  const ok = `${pastaLevantamento(O, L)}/1765000000000.pdf`;
  assert.equal(caminhoLevantamentoValido(O, L, ok), true);
  assert.equal(caminhoLevantamentoValido(O, L, `${pastaLevantamento(O, L)}/../x/1765000000000.pdf`), false);
  assert.equal(caminhoLevantamentoValido(O, L, `${pastaLevantamento(O, L)}/1765000000000.exe`), false);
  assert.equal(caminhoLevantamentoValido("33333333-3333-4333-8333-333333333333", L, ok), false);
  assert.equal(caminhoLevantamentoValido(O, L, null), false);
  assert.equal(momentoArquivoLevantamento("1765000000000.png"), 1765000000000);
  assert.equal(momentoArquivoLevantamento("foto.png"), null);
});
