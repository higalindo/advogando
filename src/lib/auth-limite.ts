import "server-only";
import { clientIp, rateLimitKey } from "@/lib/security";

/**
 * Limites do app para entrar, criar conta, pedir nova senha e reenviar o link, contados no servidor por e-mail
 * e por IP. Usados pelas server actions de /entrar e /comecar (que agora falam com o Supabase Auth pelo servidor)
 * e pela rota /auth/limite (mantida para páginas antigas ainda abertas no navegador).
 * Os e-mails (nova senha e reenvio de link) têm limite mais baixo: cada envio custa.
 */
export type AcaoAuth = "password" | "signup" | "reset" | "resend";

export const LIMITES_AUTH: Record<AcaoAuth, { email: readonly [number, number]; ip: readonly [number, number] }> = {
  // senha: no máximo 10 tentativas por e-mail e 30 por IP a cada 15 minutos
  password: { email: [10, 900], ip: [30, 900] },
  // criar conta: 3 por e-mail e 10 por IP por hora
  signup: { email: [3, 3600], ip: [10, 3600] },
  // link de nova senha: 3 por e-mail e 10 por IP por hora
  reset: { email: [3, 3600], ip: [10, 3600] },
  // reenviar o link de confirmação: 3 por e-mail e 10 por IP por hora
  resend: { email: [3, 3600], ip: [10, 3600] },
};

export const MENSAGEM_LIMITE: Record<AcaoAuth, string> = {
  password: "Muitas tentativas de entrar. Aguarde 15 minutos ou peça uma nova senha.",
  signup: "Muitas tentativas de cadastro. Aguarde alguns minutos e tente de novo.",
  reset: "Muitos pedidos de nova senha. Aguarde alguns minutos e confira o e-mail (e o spam).",
  resend: "Muitos reenvios. Aguarde alguns minutos e confira o e-mail (e o spam).",
};

/** Confere (e conta) o pedido. null = liberado; senão, a mensagem para a tela. */
export async function conferirLimiteAuth(acao: AcaoAuth, email: string): Promise<string | null> {
  const lim = LIMITES_AUTH[acao];
  const ip = await clientIp();
  const okEmail = await rateLimitKey(`auth-${acao}-email`, email, lim.email[0], lim.email[1]);
  const okIp = await rateLimitKey(`auth-${acao}-ip`, ip, lim.ip[0], lim.ip[1]);
  return okEmail && okIp ? null : MENSAGEM_LIMITE[acao];
}
