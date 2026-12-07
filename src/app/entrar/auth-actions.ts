"use server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { NOVA_SENHA_PATH, emailNaoConfirmado, emailOk, mensagemErroLogin, normalizarEmail } from "@/lib/cadastro";
import { avisarLimiteSupabase, campoAltcha, campoNext, campoTurnstile, porta, retornoServidor } from "./auth-servidor";

/*
 * Entrar com e-mail e senha, pedir nova senha e reenviar o link de confirmação, pelo SERVIDOR.
 * Cada pedido passa pela "porta" (origem, captcha ALTCHA e limites por e-mail e IP) e só então chama o Supabase
 * Auth com o cliente de servidor, que grava a sessão nos cookies. Respostas neutras: nada revela se o e-mail tem conta.
 * O login com o Google continua no navegador (signInWithOAuth), sem captcha.
 */

export type RespostaEntrar = { ok: true } | { ok: false; error: string; naoConfirmado?: boolean };
export type RespostaEnvio = { ok: true } | { ok: false; error: string };

const ERRO_GERAL = "Não foi possível continuar agora. Tente de novo em instantes.";

const schemaEntrar = z.object({
  email: z.string().max(320),
  senha: z.string().min(1).max(512),
  altcha: campoAltcha,
  captchaToken: campoTurnstile,
});

export async function entrarComSenha(input: z.input<typeof schemaEntrar>): Promise<RespostaEntrar> {
  const p = schemaEntrar.safeParse(input);
  if (!p.success) return { ok: false, error: "Informe o e-mail e a senha." };
  const email = normalizarEmail(p.data.email);
  if (!emailOk(email)) return { ok: false, error: "Informe o e-mail e a senha." };
  const bloqueio = await porta("password", email, p.data.altcha);
  if (bloqueio) return { ok: false, error: bloqueio };
  try {
    const sb = await createClient();
    const { error } = await sb.auth.signInWithPassword({
      email, password: p.data.senha,
      ...(p.data.captchaToken ? { options: { captchaToken: p.data.captchaToken } } : {}),
    });
    avisarLimiteSupabase("password", error);
    if (error) return { ok: false, error: mensagemErroLogin(error), naoConfirmado: emailNaoConfirmado(error) };
    return { ok: true };
  } catch {
    return { ok: false, error: ERRO_GERAL };
  }
}

const schemaEmail = z.object({
  email: z.string().max(320),
  altcha: campoAltcha,
  captchaToken: campoTurnstile,
  next: campoNext,
});

/** "Esqueci a senha": manda o link de nova senha (resposta neutra; o navegador grava o marcador ESQUECI_COOKIE antes). */
export async function pedirNovaSenha(input: z.input<typeof schemaEmail>): Promise<RespostaEnvio> {
  const p = schemaEmail.safeParse(input);
  const email = p.success ? normalizarEmail(p.data.email) : "";
  if (!p.success || !emailOk(email)) return { ok: false, error: "Informe o e-mail da sua conta." };
  const bloqueio = await porta("reset", email, p.data.altcha);
  if (bloqueio) return { ok: false, error: bloqueio };
  try {
    const sb = await createClient();
    const { error } = await sb.auth.resetPasswordForEmail(email, {
      redirectTo: await retornoServidor(NOVA_SENHA_PATH, undefined, "email"),
      ...(p.data.captchaToken ? { captchaToken: p.data.captchaToken } : {}),
    });
    avisarLimiteSupabase("reset", error);
    if (error && /captcha/i.test(error.message)) return { ok: false, error: "Confirme a verificação anti-robô e tente de novo." };
    if (error && error.status === 429) return { ok: false, error: "Muitos pedidos agora. Aguarde alguns minutos e tente de novo." };
    // Outros erros: resposta neutra (não revela se o e-mail tem conta).
    return { ok: true };
  } catch {
    return { ok: false, error: ERRO_GERAL };
  }
}

/**
 * Reenvia o link de confirmação do cadastro (contas antigas não confirmadas, ou Confirm email ainda ligado).
 * Usado em /entrar e em /comecar. Sempre responde de forma neutra quando passa pela porta.
 */
export async function reenviarConfirmacao(input: z.input<typeof schemaEmail>): Promise<RespostaEnvio> {
  const p = schemaEmail.safeParse(input);
  const email = p.success ? normalizarEmail(p.data.email) : "";
  if (!p.success || !emailOk(email)) return { ok: false, error: "Confira o e-mail digitado." };
  const bloqueio = await porta("resend", email, p.data.altcha);
  if (bloqueio) return { ok: false, error: bloqueio };
  try {
    const sb = await createClient();
    const { error } = await sb.auth.resend({
      type: "signup", email,
      options: {
        emailRedirectTo: await retornoServidor(p.data.next, undefined, "email"),
        ...(p.data.captchaToken ? { captchaToken: p.data.captchaToken } : {}),
      },
    });
    avisarLimiteSupabase("resend", error);
  } catch { /* resposta neutra */ }
  return { ok: true };
}
