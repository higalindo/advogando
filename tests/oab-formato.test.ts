import { test } from "node:test";
import assert from "node:assert/strict";
import { numeroOab, rotuloOab } from "../src/lib/oab-formato.ts";

test("número da OAB com ponto de milhar", () => {
  assert.equal(numeroOab("44547"), "44.547");
  assert.equal(numeroOab("123456"), "123.456");
  assert.equal(numeroOab("999"), "999");
  assert.equal(numeroOab("1234"), "1.234");
  assert.equal(numeroOab("0044547"), "44.547");
  assert.equal(numeroOab("12345A"), "12.345A");
  assert.equal(numeroOab("44.547"), "44.547");
  assert.equal(numeroOab(44547), "44.547");
  assert.equal(numeroOab(null), "");
});

test("rótulo completo", () => {
  assert.equal(rotuloOab("pr", "44547"), "OAB/PR 44.547");
});
