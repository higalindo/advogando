import "server-only";
import { enviarViaResend, type EmailMensagem, type EmailResultado } from "@/lib/email-core";

/**
 * E-mails transacionais do app pelo Resend (REST, sem SDK), só no servidor.
 *  - RESEND_API_KEY: chave da API do Resend. Vazia: nada é enviado (só um aviso no log); o fluxo segue normal.
 *  - EMAIL_FROM: remetente (padrão "Advogando <nao-responda@advogando.io>"); o domínio precisa estar verificado no Resend.
 * Redefinição de senha, troca de e-mail e convite saem pelo SMTP do Supabase Auth (configurado com o SMTP do Resend).
 */
export function enviarEmail(msg: EmailMensagem): Promise<EmailResultado> {
  return enviarViaResend(msg, { apiKey: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM });
}

export type { EmailMensagem, EmailResultado };

/** Há como enviar os e-mails do app? Sem a chave, as telas não oferecem "Enviar o link" (ele nunca chegaria). */
export const emailConfigurado = (): boolean => !!process.env.RESEND_API_KEY?.trim();
