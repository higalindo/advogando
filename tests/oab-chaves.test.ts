import test from "node:test";
import assert from "node:assert/strict";
import { oabTrialKeys } from "../src/lib/oab-chaves.ts";

test("chave da OAB no registro de testes: mesmo formato antigo, sem zeros e com variantes", () => {
  const k = oabTrialKeys("sp", "012.345");
  assert.ok(k);
  assert.equal(k.claim, "oab:SP:12345");
  assert.ok(k.check.includes("oab:SP:12345"));
  assert.ok(k.check.includes("oab:SP:012345"));
  assert.ok(k.check.includes("oab:SP:0000012345"));
  assert.equal(k.check.length, 6); // 5 dígitos → variantes até 10 caracteres
  assert.equal(oabTrialKeys("SP", "12345A")?.claim, "oab:SP:12345"); // letra de suplementar não muda a inscrição
  assert.equal(oabTrialKeys("", "123"), null);
  assert.equal(oabTrialKeys("SP", "000"), null);
});
