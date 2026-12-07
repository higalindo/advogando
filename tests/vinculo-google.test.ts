import { test } from "node:test";
import assert from "node:assert/strict";
import { assinarVinculo, conferirVinculo, motivoDoErro, motivoValido, VINCULO_VALIDADE_MS } from "../src/lib/vinculo-google.ts";

const S = "segredo-de-teste";
const U = "8f0c6a2e-1111-4222-8333-944455556666";
const T = 1_800_000_000_000;

test("vínculo Google: selo vale só para o mesmo usuário, dentro da validade", () => {
  const selo = assinarVinculo(U, T, S);
  assert.equal(conferirVinculo(selo, U, T + 60_000, S), true);
  assert.equal(conferirVinculo(selo, "outro-usuario-0000", T, S), false);
  assert.equal(conferirVinculo(selo, U, T + VINCULO_VALIDADE_MS + 1, S), false);
  assert.equal(conferirVinculo(selo, U, T, "outro-segredo"), false);
  assert.equal(conferirVinculo(selo.slice(0, -2) + "xx", U, T, S), false);
  assert.equal(conferirVinculo(null, U, T, S), false);
  assert.equal(conferirVinculo(selo, null, T, S), false);
});

test("vínculo Google: motivo a partir do erro do retorno", () => {
  assert.equal(motivoDoErro("server_error", "Identity is already linked to another user", "identity_already_exists"), "em-uso");
  assert.equal(motivoDoErro("access_denied", "The user denied the request", null), "cancelado");
  assert.equal(motivoDoErro("invalid_request", "Manual linking is disabled", "manual_linking_disabled"), "desligado");
  assert.equal(motivoDoErro("server_error", "boom", null), "falhou");
  assert.equal(motivoValido("conectado"), true);
  assert.equal(motivoValido("<script>"), false);
});
