import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// security.ts importa "server-only", "next/headers", o cliente do Supabase e o SITE: troca por módulos vazios
// para testar só a regra pura (origemConfere).
const STUB = "data:text/javascript,export const headers = async () => new Map(); export const createAdminClient = () => ({}); export const SITE = {};";
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "server-only" || spec === "next/headers" || spec.startsWith("@/")) return { url: STUB, shortCircuit: true };
    return next(spec, ctx);
  },
});
const { origemConfere, hostDaUrl } = await import("../src/lib/security.ts");

const H = (o: Record<string, string>) => ({ get: (n: string) => o[n.toLowerCase()] ?? null });
const SITE = { site: "https://advogando.io", production: true };

test("Origin do próprio site passa; de outro site é recusado", () => {
  assert.equal(origemConfere(H({ origin: "https://advogando.io" }), SITE), true);
  assert.equal(origemConfere(H({ origin: "https://malicioso.com" }), SITE), false);
  assert.equal(origemConfere(H({ origin: "null" }), SITE), false);
});

test("localhost só fora de produção", () => {
  assert.equal(origemConfere(H({ origin: "http://localhost:3000" }), SITE), false);
  assert.equal(origemConfere(H({ origin: "http://localhost:3000" }), { ...SITE, production: false }), true);
});

test("sem Origin: decide pelo Sec-Fetch-Site", () => {
  assert.equal(origemConfere(H({ "sec-fetch-site": "same-origin" }), SITE), true);
  assert.equal(origemConfere(H({ "sec-fetch-site": "none" }), SITE), true);
  assert.equal(origemConfere(H({ "sec-fetch-site": "cross-site" }), SITE), false);
  assert.equal(origemConfere(H({ "sec-fetch-site": "same-site" }), SITE), false);
  // Sec-Fetch-Site manda mais que o Referer
  assert.equal(origemConfere(H({ "sec-fetch-site": "cross-site", referer: "https://advogando.io/app" }), SITE), false);
});

test("sem Origin nem Sec-Fetch-Site: vale o Referer da mesma origem", () => {
  assert.equal(origemConfere(H({ referer: "https://advogando.io/entrar" }), SITE), true);
  assert.equal(origemConfere(H({ referer: "https://malicioso.com/x" }), SITE), false);
  assert.equal(origemConfere(H({}), SITE), false);
});

test("métodos que não alteram estado passam sem cabeçalho", () => {
  assert.equal(origemConfere(H({}), { ...SITE, method: "GET" }), true);
  assert.equal(origemConfere(H({}), { ...SITE, method: "delete" }), false);
});

test("origem: aceita o host da própria requisição (domínio da Vercel ou de preview)", () => {
  const vercel = { ...SITE, hosts: ["advogando-abc123.vercel.app", null] };
  assert.equal(origemConfere(H({ origin: "https://advogando-abc123.vercel.app" }), vercel), true);
  assert.equal(origemConfere(H({ origin: "https://malicioso.com" }), vercel), false);
  assert.equal(origemConfere(H({ origin: "https://advogando-abc123.vercel.app.malicioso.com" }), vercel), false);
});

test("origem: painel em domínio próprio (NEXT_PUBLIC_APP_URL) é aceito", () => {
  const app = { ...SITE, hosts: [hostDaUrl("https://app.advogando.io"), hostDaUrl(undefined), hostDaUrl("lixo")] };
  assert.equal(origemConfere(H({ origin: "https://app.advogando.io" }), app), true);
  assert.equal(origemConfere(H({ origin: "https://advogando.io" }), app), true);
  assert.equal(origemConfere(H({ origin: "https://app.advogando.io.malicioso.com" }), app), false);
  assert.equal(origemConfere(H({ referer: "https://app.advogando.io/app/hoje" }), app), true);
});
