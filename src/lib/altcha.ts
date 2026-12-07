import "server-only";
import { createChallenge, randomInt, verifySolution } from "altcha-lib";
import { deriveKey } from "altcha-lib/algorithms/pbkdf2";
import { rateLimitKey } from "@/lib/security";
import {
  ALTCHA_ALGORITMO, ALTCHA_CONTADOR_MAX, ALTCHA_CONTADOR_MIN, ALTCHA_CUSTO, ALTCHA_VALIDADE_S,
  chaveReuso, lerPayloadAltcha, segredosAltcha,
} from "@/lib/altcha-regras";

/**
 * Captcha ALTCHA no servidor (prova de trabalho, sem terceiros e sem cookie).
 *  - criarDesafioAltcha(): desafio assinado (HMAC) que expira em 10 minutos, entregue por /api/altcha/desafio.
 *  - conferirAltcha(payload): confere assinatura, validade e solução, e registra o desafio como usado
 *    (tabela rate_limits, via hit_rate_limit) até ele expirar: a mesma solução não serve duas vezes.
 * Segredo: ALTCHA_HMAC_KEY ou, sem ela, derivado de SUPABASE_SERVICE_ROLE_KEY (src/lib/altcha-regras.ts).
 * Válvula de emergência: ALTCHA_DESLIGADO=1 deixa passar pedidos sem solução válida (use só se o captcha
 * estiver impedindo pessoas reais de entrar; os limites por e-mail e IP continuam valendo).
 */

const segredos = () => segredosAltcha({ ALTCHA_HMAC_KEY: process.env.ALTCHA_HMAC_KEY, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY });
export const altchaDesligado = () => process.env.ALTCHA_DESLIGADO === "1";

export async function criarDesafioAltcha() {
  const s = segredos();
  if (!s) return null;
  return createChallenge({
    algorithm: ALTCHA_ALGORITMO,
    cost: ALTCHA_CUSTO,
    counter: randomInt(ALTCHA_CONTADOR_MAX, ALTCHA_CONTADOR_MIN),
    deriveKey,
    expiresAt: Math.floor(Date.now() / 1000) + ALTCHA_VALIDADE_S,
    hmacSignatureSecret: s.assinatura,
    hmacKeySignatureSecret: s.chave,
  });
}

export type ResultadoAltcha = { ok: true } | { ok: false; motivo: "ausente" | "invalido" | "expirado" | "reuso" | "indisponivel" };

/** Confere a solução enviada pelo navegador. Nunca lança. */
export async function conferirAltcha(raw: unknown): Promise<ResultadoAltcha> {
  const r = await conferir(raw);
  if (!r.ok && altchaDesligado()) return { ok: true };
  return r;
}

async function conferir(raw: unknown): Promise<ResultadoAltcha> {
  if (!raw) return { ok: false, motivo: "ausente" };
  const s = segredos();
  if (!s) return { ok: false, motivo: "indisponivel" };
  const p = lerPayloadAltcha(raw);
  if (!p) return { ok: false, motivo: "invalido" };
  try {
    const v = await verifySolution({
      challenge: p.challenge as unknown as Parameters<typeof verifySolution>[0]["challenge"],
      solution: p.solution,
      deriveKey,
      hmacSignatureSecret: s.assinatura,
      hmacKeySignatureSecret: s.chave,
    });
    if (!v.verified) return { ok: false, motivo: v.expired ? "expirado" : "invalido" };
  } catch {
    return { ok: false, motivo: "invalido" };
  }
  // Uso único: o primeiro pedido com este desafio passa; os seguintes, até expirar, não.
  // Nome com "auth-": se o banco do limite falhar, recusa (mesma regra dos limites de entrar e cadastro).
  const primeiro = await rateLimitKey("auth-altcha-uso", chaveReuso(p), 1, ALTCHA_VALIDADE_S + 60);
  return primeiro ? { ok: true } : { ok: false, motivo: "reuso" };
}
