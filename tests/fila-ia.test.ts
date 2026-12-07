import { test } from "node:test";
import assert from "node:assert/strict";
import { leitoresParaFila, MAX_LEITORES } from "../src/lib/fila-ia.ts";

test("leitores conforme o tamanho da fila", () => {
  assert.equal(leitoresParaFila(0), 0);
  assert.equal(leitoresParaFila(1), 1);
  assert.equal(leitoresParaFila(120), 1);
  assert.equal(leitoresParaFila(121), 2);
  assert.equal(leitoresParaFila(650), 6);
  assert.equal(leitoresParaFila(30000), MAX_LEITORES);
  assert.equal(leitoresParaFila(Number.NaN), 0);
});
