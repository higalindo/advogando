import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { apelidos } from "./_modulos.ts";

// security.ts importa next/headers, o cliente do Supabase e o SITE: troca por módulos vazios.
apelidos({
  "next/headers": "export const headers = async () => new Map();",
  "@/lib/supabase/server": "export const createAdminClient = () => ({});",
  "@/lib/site": "export const SITE = {};",
});
const { isCronAuthorized } = await import("../src/lib/security.ts");

const ORIGINAL = process.env.CRON_SECRET;
afterEach(() => { if (ORIGINAL === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = ORIGINAL; });

const req = (auth?: string) => new Request("https://advogando.io/api/cron/djen", { headers: auth === undefined ? {} : { authorization: auth } });

test("sem CRON_SECRET configurado: recusa sempre (até 'Bearer ' vazio)", () => {
  delete process.env.CRON_SECRET;
  assert.equal(isCronAuthorized(req()), false);
  assert.equal(isCronAuthorized(req("Bearer ")), false);
  assert.equal(isCronAuthorized(req("Bearer undefined")), false);
  process.env.CRON_SECRET = "";
  assert.equal(isCronAuthorized(req("Bearer ")), false);
});

test("Bearer errado, sem cabeçalho ou em outro formato: recusa", () => {
  process.env.CRON_SECRET = "segredo-de-teste-cron";
  assert.equal(isCronAuthorized(req()), false);
  assert.equal(isCronAuthorized(req("Bearer outro-segredo")), false);
  assert.equal(isCronAuthorized(req("Bearer segredo-de-teste-cro")), false); // tamanho diferente
  assert.equal(isCronAuthorized(req("segredo-de-teste-cron")), false); // sem "Bearer "
  assert.equal(isCronAuthorized(req("bearer segredo-de-teste-cron")), false); // caixa diferente
});

test("Bearer certo: autoriza", () => {
  process.env.CRON_SECRET = "segredo-de-teste-cron";
  assert.equal(isCronAuthorized(req("Bearer segredo-de-teste-cron")), true);
});
