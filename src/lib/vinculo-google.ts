import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Conectar a conta do Google a um usuário que já existe (Senha e acesso › Formas de entrar).
 * O app grava um selo (cookie httpOnly) ao iniciar o vínculo; no /auth/callback, o retorno só conta como vínculo
 * (e não como login pelo Google, que pode disparar a proteção contra pré-cadastro e descartar a senha) quando:
 * o selo confere para o mesmo usuário, dentro da validade, E esse usuário já estava logado antes da troca do código.
 * Funções puras, testadas em tests/vinculo-google.test.ts.
 */
export const VINCULO_COOKIE = "adv_vinc_g";
export const VINCULO_VALIDADE_MS = 15 * 60_000;
export const CONTA_ACESSO_PATH = "/app/conta/senha";

const chave = (segredo: string) => createHash("sha256").update(`advogando:vinculo-google:v1:${segredo}`).digest();

export function assinarVinculo(userId: string, agora: number, segredo: string): string {
  const exp = agora + VINCULO_VALIDADE_MS;
  const corpo = `${userId}.${exp}`;
  return `${corpo}.${createHmac("sha256", chave(segredo)).update(corpo).digest("base64url")}`;
}

export function conferirVinculo(valor: string | null | undefined, userId: string | null | undefined, agora: number, segredo: string): boolean {
  if (!valor || !userId || !segredo || valor.length > 300) return false;
  const partes = valor.split(".");
  if (partes.length !== 3) return false;
  const [uid, expStr, sig] = partes;
  if (uid !== userId || !/^\d{10,16}$/.test(expStr)) return false;
  const exp = Number(expStr);
  if (exp < agora || exp > agora + VINCULO_VALIDADE_MS) return false;
  const esperado = createHmac("sha256", chave(segredo)).update(`${uid}.${expStr}`).digest();
  let recebido: Buffer;
  try { recebido = Buffer.from(sig, "base64url"); } catch { return false; }
  return recebido.length === esperado.length && timingSafeEqual(recebido, esperado);
}

export type MotivoVinculo = "conectado" | "desconectado" | "em-uso" | "cancelado" | "desligado" | "falhou";

/** Motivo (para ?google=) a partir do erro devolvido pelo Supabase/Google no retorno. */
export function motivoDoErro(erro: string | null | undefined, descricao: string | null | undefined, codigo?: string | null): MotivoVinculo {
  const t = `${erro ?? ""} ${descricao ?? ""} ${codigo ?? ""}`.toLowerCase();
  if (/already (linked|exists)|identity_already_exists|already registered|already in use/.test(t)) return "em-uso";
  if (/manual.?linking|manual_linking_disabled/.test(t)) return "desligado";
  if (/access_denied|cancel/.test(t)) return "cancelado";
  return "falhou";
}

export const MENSAGEM_VINCULO: Record<MotivoVinculo, { ok: boolean; texto: string }> = {
  conectado: { ok: true, texto: "Conta do Google conectada. Agora você também pode entrar pelo botão do Google." },
  desconectado: { ok: true, texto: "Conta do Google desconectada. Você continua entrando com e-mail e senha." },
  "em-uso": { ok: false, texto: "Essa conta do Google já está ligada a outro usuário do Advogando. Use outra conta do Google ou entre com ela e remova o vínculo lá." },
  cancelado: { ok: false, texto: "A conexão com o Google foi cancelada. Nada mudou na sua conta." },
  desligado: { ok: false, texto: "A conexão de contas do Google ainda não está liberada. Tente mais tarde ou fale com o suporte." },
  falhou: { ok: false, texto: "Não foi possível conectar o Google agora. Tente de novo." },
};

export const motivoValido = (v: unknown): v is MotivoVinculo => typeof v === "string" && v in MENSAGEM_VINCULO;
