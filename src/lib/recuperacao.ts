import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Selo de "acabou de abrir o link de nova senha" (recuperação de senha ou convite de equipe).
 * Gravado num cookie httpOnly pelo /auth/callback depois que o Supabase confere o link do e-mail.
 * Com ele, a tela /entrar/nova-senha deixa definir a senha sem pedir a senha atual (que a pessoa esqueceu).
 * Vale por pouco tempo e só para o mesmo usuário. Funções puras, testadas em tests/cadastro.test.ts.
 */
export const RECUPERACAO_COOKIE = "adv_rec";
export const RECUPERACAO_VALIDADE_MS = 30 * 60_000;

const chave = (segredo: string) => createHash("sha256").update(`advogando:recuperacao:v1:${segredo}`).digest();

export function assinarRecuperacao(userId: string, agora: number, segredo: string): string {
  const exp = agora + RECUPERACAO_VALIDADE_MS;
  const corpo = `${userId}.${exp}`;
  const sig = createHmac("sha256", chave(segredo)).update(corpo).digest("base64url");
  return `${corpo}.${sig}`;
}

export function conferirRecuperacao(valor: string | null | undefined, userId: string, agora: number, segredo: string): boolean {
  if (!valor || !userId || !segredo || valor.length > 300) return false;
  const partes = valor.split(".");
  if (partes.length !== 3) return false;
  const [uid, expStr, sig] = partes;
  if (uid !== userId || !/^\d{10,16}$/.test(expStr)) return false;
  const exp = Number(expStr);
  if (exp < agora || exp > agora + RECUPERACAO_VALIDADE_MS) return false;
  const esperado = createHmac("sha256", chave(segredo)).update(`${uid}.${expStr}`).digest();
  let recebido: Buffer;
  try { recebido = Buffer.from(sig, "base64url"); } catch { return false; }
  return recebido.length === esperado.length && timingSafeEqual(recebido, esperado);
}

/** Segredo do servidor (a chave de serviço do Supabase, que só existe no servidor). */
export const segredoRecuperacao = () => process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
