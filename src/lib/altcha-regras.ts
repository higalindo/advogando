import { createHash, createHmac } from "node:crypto";

/**
 * Regras puras do captcha ALTCHA (prova de trabalho, código aberto, sem conta em terceiros e sem cookie).
 * O servidor (src/lib/altcha.ts) cria o desafio assinado em /api/altcha/desafio; o navegador resolve
 * (src/components/altcha.tsx) e manda a solução junto com o pedido de entrar, criar conta, pedir nova senha
 * ou reenviar o link. Testadas em tests/altcha.test.ts.
 */

/** Algoritmo da prova de trabalho (WebCrypto no navegador, node:crypto no servidor). */
export const ALTCHA_ALGORITMO = "PBKDF2/SHA-256" as const;

/**
 * Dificuldade: cada tentativa custa ALTCHA_CUSTO iterações de PBKDF2 e o contador sorteado fica entre
 * ALTCHA_CONTADOR_MIN e ALTCHA_CONTADOR_MAX. Em média ~1 milhão de iterações: cerca de 0,5–1 s num celular
 * intermediário (vários workers em paralelo) e bem menos no computador. O servidor faz só UMA derivação ao criar
 * e outra ao conferir (barato). Para endurecer num ataque, suba ALTCHA_CUSTO (ou o contador) e faça novo deploy.
 */
export const ALTCHA_CUSTO = 200;
export const ALTCHA_CONTADOR_MIN = 3_000;
export const ALTCHA_CONTADOR_MAX = 7_000;

/** O desafio vale 10 minutos; a solução usada fica registrada até lá (contra reuso). */
export const ALTCHA_VALIDADE_S = 10 * 60;

/** Caminho da rota que entrega o desafio. */
export const ALTCHA_ROTA = "/api/altcha/desafio";

/** Nome do campo/parâmetro com a solução (base64 de JSON { challenge, solution }). */
export const ALTCHA_CAMPO = "altcha";

/** Tamanho máximo aceito para a solução (base64). Uma solução real tem ~600 caracteres. */
export const ALTCHA_PAYLOAD_MAX = 4_000;

/**
 * Segredos HMAC do desafio. ALTCHA_HMAC_KEY, se existir; senão, derivado da chave de serviço do Supabase
 * (segredo que só existe no servidor), com um rótulo próprio: vazar um desafio não revela a chave de serviço.
 * Sem nenhum dos dois, devolve null (o captcha fica indisponível e os pedidos são recusados).
 */
export function segredosAltcha(env: { ALTCHA_HMAC_KEY?: string; SUPABASE_SERVICE_ROLE_KEY?: string }):
  { assinatura: string; chave: string; derivado: boolean } | null {
  const proprio = env.ALTCHA_HMAC_KEY?.trim();
  const base = proprio || env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!base) return null;
  const assinatura = proprio && proprio.length >= 32
    ? proprio
    : createHash("sha256").update(`advogando:altcha:v1:${base}`).digest("hex");
  // Segunda chave (assinatura da chave derivada, modo determinístico): outra derivação do mesmo segredo.
  const chave = createHmac("sha256", assinatura).update("advogando:altcha:chave-derivada").digest("hex");
  return { assinatura, chave, derivado: !proprio };
}

type PayloadAltcha = {
  challenge: { parameters: { nonce: string; algorithm: string; expiresAt?: number; [k: string]: unknown }; signature?: string };
  solution: { counter: number; derivedKey: string; time?: number };
};

/**
 * Lê a solução enviada pelo navegador (base64 de JSON). Só aceita o formato do ALTCHA v2 com o algoritmo
 * deste app; qualquer outra coisa vira null. Não confere assinatura nem solução (isso é do verifySolution).
 */
export function lerPayloadAltcha(raw: unknown): PayloadAltcha | null {
  if (typeof raw !== "string" || !raw || raw.length > ALTCHA_PAYLOAD_MAX) return null;
  if (!/^[A-Za-z0-9+/=_-]+$/.test(raw)) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const o = obj as Record<string, unknown>;
  const ch = o.challenge as Record<string, unknown> | undefined;
  const sol = o.solution as Record<string, unknown> | undefined;
  const params = ch?.parameters as Record<string, unknown> | undefined;
  if (!ch || !sol || !params || typeof ch !== "object" || typeof sol !== "object" || typeof params !== "object") return null;
  if (params.algorithm !== ALTCHA_ALGORITMO) return null;
  if (typeof params.nonce !== "string" || !/^[0-9a-f]{8,128}$/i.test(params.nonce)) return null;
  if (typeof ch.signature !== "string" || !ch.signature) return null;
  if (typeof sol.counter !== "number" || !Number.isInteger(sol.counter) || sol.counter < 0) return null;
  if (typeof sol.derivedKey !== "string" || !/^[0-9a-f]{2,256}$/i.test(sol.derivedKey)) return null;
  return o as unknown as PayloadAltcha;
}

/** Chave do registro anti-reuso: o nonce do desafio (único por desafio), em hash. */
export const chaveReuso = (p: PayloadAltcha) => createHash("sha256").update(`altcha:${p.challenge.parameters.nonce.toLowerCase()}`).digest("hex");

/** Mensagem neutra quando a verificação anti-robô falha (expirou, reuso, inválida ou ausente). */
export const MENSAGEM_ALTCHA = "A verificação anti-robô não foi concluída. Aguarde um instante e tente de novo; se continuar, recarregue a página.";
