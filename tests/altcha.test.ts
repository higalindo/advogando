import { test } from "node:test";
import assert from "node:assert/strict";
import { createChallenge, solveChallenge, verifySolution } from "altcha-lib";
import { deriveKey } from "altcha-lib/algorithms/pbkdf2";
import {
  ALTCHA_ALGORITMO, ALTCHA_CONTADOR_MAX, ALTCHA_CONTADOR_MIN, ALTCHA_CUSTO, ALTCHA_PAYLOAD_MAX,
  chaveReuso, lerPayloadAltcha, segredosAltcha,
} from "../src/lib/altcha-regras.ts";

test("segredos: ALTCHA_HMAC_KEY, derivado da chave de serviço ou nenhum", () => {
  assert.equal(segredosAltcha({}), null);
  assert.equal(segredosAltcha({ ALTCHA_HMAC_KEY: "  ", SUPABASE_SERVICE_ROLE_KEY: "" }), null);
  const d = segredosAltcha({ SUPABASE_SERVICE_ROLE_KEY: "service-role-xyz" })!;
  assert.equal(d.derivado, true);
  assert.match(d.assinatura, /^[0-9a-f]{64}$/);
  assert.ok(!d.assinatura.includes("service-role-xyz"));
  assert.notEqual(d.assinatura, d.chave);
  // estável entre chamadas (o desafio criado numa instância é conferido em outra)
  assert.deepEqual(segredosAltcha({ SUPABASE_SERVICE_ROLE_KEY: "service-role-xyz" }), d);
  const proprio = "k".repeat(40);
  const p = segredosAltcha({ ALTCHA_HMAC_KEY: proprio, SUPABASE_SERVICE_ROLE_KEY: "service-role-xyz" })!;
  assert.equal(p.derivado, false);
  assert.equal(p.assinatura, proprio);
  // chave própria curta: derivada dela (nunca da chave de serviço)
  const curta = segredosAltcha({ ALTCHA_HMAC_KEY: "curta", SUPABASE_SERVICE_ROLE_KEY: "service-role-xyz" })!;
  assert.notEqual(curta.assinatura, d.assinatura);
});

test("dificuldade dentro da faixa combinada (~1 milhão de iterações em média)", () => {
  assert.equal(ALTCHA_ALGORITMO, "PBKDF2/SHA-256");
  const media = ALTCHA_CUSTO * (ALTCHA_CONTADOR_MIN + ALTCHA_CONTADOR_MAX) / 2;
  assert.ok(media >= 500_000 && media <= 2_000_000, String(media));
});

test("lerPayloadAltcha recusa lixo e formatos estranhos", () => {
  assert.equal(lerPayloadAltcha(null), null);
  assert.equal(lerPayloadAltcha(""), null);
  assert.equal(lerPayloadAltcha(123), null);
  assert.equal(lerPayloadAltcha("não é base64!"), null);
  assert.equal(lerPayloadAltcha("A".repeat(ALTCHA_PAYLOAD_MAX + 1)), null);
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
  assert.equal(lerPayloadAltcha(b64([1, 2])), null);
  const base = { challenge: { parameters: { algorithm: "PBKDF2/SHA-256", nonce: "ab12cd34ef56", salt: "00" }, signature: "x" }, solution: { counter: 5, derivedKey: "abcd" } };
  assert.ok(lerPayloadAltcha(b64(base)));
  assert.equal(lerPayloadAltcha(b64({ ...base, challenge: { ...base.challenge, parameters: { ...base.challenge.parameters, algorithm: "SHA-1" } } })), null);
  assert.equal(lerPayloadAltcha(b64({ ...base, challenge: { ...base.challenge, signature: "" } })), null);
  assert.equal(lerPayloadAltcha(b64({ ...base, solution: { counter: -1, derivedKey: "ab" } })), null);
  assert.equal(lerPayloadAltcha(b64({ ...base, solution: { counter: 1.5, derivedKey: "ab" } })), null);
  // formato v1 (sem "parameters") não serve
  assert.equal(lerPayloadAltcha(b64({ algorithm: "SHA-256", challenge: "x", number: 1, salt: "s", signature: "y" })), null);
});

test("desafio assinado: resolve, confere, e adulteração ou segredo errado falham; chave de reuso estável", async () => {
  const s = segredosAltcha({ SUPABASE_SERVICE_ROLE_KEY: "segredo-de-teste" })!;
  // Contador pequeno só para o teste ser rápido (a dificuldade real está nas constantes).
  const challenge = await createChallenge({
    algorithm: ALTCHA_ALGORITMO, cost: 50, counter: 40, deriveKey,
    expiresAt: Math.floor(Date.now() / 1000) + 600, hmacSignatureSecret: s.assinatura, hmacKeySignatureSecret: s.chave,
  });
  const solution = await solveChallenge({ challenge, deriveKey, timeout: 20_000 });
  assert.ok(solution);
  const raw = Buffer.from(JSON.stringify({ challenge: { parameters: challenge.parameters, signature: challenge.signature }, solution })).toString("base64");
  const p = lerPayloadAltcha(raw);
  assert.ok(p);
  const conferir = (segredo = s.assinatura, chave = s.chave, payload = p!) => verifySolution({
    challenge: payload.challenge as unknown as Parameters<typeof verifySolution>[0]["challenge"],
    solution: payload.solution, deriveKey, hmacSignatureSecret: segredo, hmacKeySignatureSecret: chave,
  });
  assert.equal((await conferir()).verified, true);
  assert.equal((await conferir("outro-segredo", "outra-chave")).verified, false);
  // baixar o custo depois de assinado invalida a assinatura
  const barato = structuredClone(p!);
  barato.challenge.parameters.cost = 1;
  assert.equal((await conferir(s.assinatura, s.chave, barato)).verified, false);
  // chave derivada inventada (sem fazer o trabalho) não passa
  const errado = structuredClone(p!);
  errado.solution.derivedKey = errado.solution.derivedKey.replace(/^./, (c) => (c === "0" ? "1" : "0"));
  assert.equal((await conferir(s.assinatura, s.chave, errado)).verified, false);
  // reuso: a chave depende só do nonce do desafio
  assert.equal(chaveReuso(p!), chaveReuso(lerPayloadAltcha(raw)!));
  assert.match(chaveReuso(p!), /^[0-9a-f]{64}$/);
});

test("desafio expirado não vale", async () => {
  const s = segredosAltcha({ ALTCHA_HMAC_KEY: "x".repeat(40) })!;
  const challenge = await createChallenge({
    algorithm: ALTCHA_ALGORITMO, cost: 10, counter: 5, deriveKey,
    expiresAt: Math.floor(Date.now() / 1000) - 5, hmacSignatureSecret: s.assinatura, hmacKeySignatureSecret: s.chave,
  });
  const solution = await solveChallenge({ challenge, deriveKey, timeout: 10_000 });
  const v = await verifySolution({ challenge, solution: solution!, deriveKey, hmacSignatureSecret: s.assinatura, hmacKeySignatureSecret: s.chave });
  assert.equal(v.verified, false);
  assert.equal(v.expired, true);
});
