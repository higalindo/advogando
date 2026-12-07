"use server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { conferirEmails, emailOk, mensagemErroCadastro, normalizarEmail, validarSenhaCadastro } from "@/lib/cadastro";
import { avisarLimiteSupabase, campoAltcha, campoNext, campoTurnstile, porta, retornoServidor } from "@/app/entrar/auth-servidor";

/*
 * Criar conta com e-mail e senha, pelo SERVIDOR (o cadastro pelo Google continua no navegador).
 * Repete no servidor as regras da tela (e-mail digitado duas vezes, senha forte, aceite dos termos) e passa pela
 * "porta" (origem, captcha ALTCHA e limites por e-mail e IP) antes do signUp. O cliente de servidor grava a sessão
 * nos cookies: com o Confirm email desligado, a pessoa já sai daqui logada e vai ao primeiro acesso.
 * E-mail que já tem conta NÃO vira erro: a resposta é a mesma do cadastro novo sem sessão (tela neutra).
 * O aceite e a origem da visita (UTM) continuam guardados no navegador e vão no primeiro acesso.
 */

export type RespostaCadastro =
  | { ok: true; sessao: boolean; novo: boolean }
  | { ok: false; error: string; campo?: "email" | "email2" | "senha" };

const schema = z.object({
  email: z.string().max(320),
  email2: z.string().max(320),
  senha: z.string().max(512),
  aceite: z.boolean(),
  website: z.string().max(200).optional(),
  altcha: campoAltcha,
  captchaToken: campoTurnstile,
  /** Destino depois do link de e-mail, se o Confirm email ainda estiver ligado no painel (transição). */
  destino: campoNext,
});

export async function criarConta(input: z.input<typeof schema>): Promise<RespostaCadastro> {
  const p = schema.safeParse(input);
  if (!p.success) return { ok: false, error: "Confira os dados do cadastro." };
  const email = normalizarEmail(p.data.email);
  if (!emailOk(email)) return { ok: false, error: "Confira o e-mail digitado.", campo: "email" };
  const difere = conferirEmails(p.data.email, p.data.email2);
  if (difere) return { ok: false, error: difere, campo: "email2" };
  const fraca = validarSenhaCadastro(p.data.senha, email);
  if (fraca) return { ok: false, error: fraca, campo: "senha" };
  if (!p.data.aceite) return { ok: false, error: "Para criar a conta, aceite os termos de uso e a política de privacidade." };
  // Robô (campo escondido preenchido): finge que deu certo, sem sessão.
  if (p.data.website) return { ok: true, sessao: false, novo: false };

  const bloqueio = await porta("signup", email, p.data.altcha);
  if (bloqueio) return { ok: false, error: bloqueio };
  try {
    const sb = await createClient();
    const { data, error } = await sb.auth.signUp({
      email, password: p.data.senha,
      options: {
        emailRedirectTo: await retornoServidor(p.data.destino, undefined, "email"),
        ...(p.data.captchaToken ? { captchaToken: p.data.captchaToken } : {}),
        // Só a data da senha: aceite e origem gravados aqui não seriam confiáveis (qualquer um poderia usar o e-mail de outra pessoa).
        data: { senha_definida_em: new Date().toISOString() },
      },
    });
    avisarLimiteSupabase("signup", error);
    const msg = mensagemErroCadastro(error);
    if (msg) return { ok: false, error: msg };
    // E-mail já cadastrado volta sem erro e sem identidades (resposta neutra): não conta como cadastro novo.
    return { ok: true, sessao: !!data?.session, novo: !!data?.user?.identities?.length };
  } catch {
    return { ok: false, error: "Não foi possível criar a conta agora. Tente de novo." };
  }
}
