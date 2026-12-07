"use server";
import { createClient } from "@/lib/supabase/server";
import { rateLimitKey, sameOrigin } from "@/lib/security";
import { senhaAtualConfere } from "@/lib/reautenticar";
import { logActivity } from "@/lib/auth";
import { caminhoDeRetorno, conferirEmails, emailOk, normalizarEmail } from "@/lib/cadastro";
import {
  autorizarTrocaEmail, cancelarTrocaEmail, enviarAvisoSeguranca, enviarVerificacao, exigeSenhaAtual, lerEmailVerificado, origemDosLinks,
  sincronizarEmailDoPerfil,
} from "@/lib/conta-avisos";

export type TrocaEmailResult =
  | { ok: true; imediato: boolean; novo: string }
  | { ok: false; error: string; field?: "novo" | "confirmar" | "atual" };

/** Destino depois de abrir o link da troca de e-mail (passa pelo /auth/callback, tipo email_change). */
const DEPOIS_DA_TROCA = "/app/conta/senha?email=confirmado";

/**
 * Troca o e-mail de acesso (Senha e acesso › E-mail de acesso).
 *  - Contas com senha (conferida no banco, não no user_metadata): confirma a senha atual antes.
 *  - Contas só com Google (ou com a senha descartada pelo sistema): o e-mail é o do Google; a troca vale para o
 *    Advogando. Se alguém usar isso para pôr o e-mail de outra pessoa, o login dela pelo Google remove o Google
 *    de quem trocou (src/app/auth/callback/route.ts).
 *  - A troca é autorizada no banco antes (troca_email_autorizada): o gatilho on_auth_user_email_gate recusa trocas
 *    feitas direto na API do Supabase Auth com a sessão, sem passar por aqui (sem senha, sem limite, sem aviso).
 *  - Com o Confirm email DESLIGADO (configuração do produto), o Supabase troca na hora, sem link: o novo e-mail fica
 *    não verificado, recebe o link de verificação e o endereço antigo recebe um aviso de segurança.
 *  - Se o Confirm email estiver ligado, chega um link no novo endereço (e, com "Secure email change", também no
 *    antigo) e o e-mail só muda depois do clique (o /auth/callback grava o perfil).
 */
export async function trocarEmailAction(novo: string, confirmar: string, atual?: string, captchaToken?: string): Promise<TrocaEmailResult> {
  if (!(await sameOrigin())) return { ok: false, error: "Recarregue a página e tente de novo." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return { ok: false, error: "Sua sessão expirou. Entre de novo." };
  if (!(await rateLimitKey("conta-email", user.id, 5, 3600, { failClosed: true }))) {
    return { ok: false, error: "Muitas tentativas. Aguarde um pouco e tente de novo." };
  }

  const email = normalizarEmail(typeof novo === "string" ? novo : "");
  if (!emailOk(email)) return { ok: false, error: "Confira o novo e-mail.", field: "novo" };
  const difere = conferirEmails(email, typeof confirmar === "string" ? confirmar : "");
  if (difere) return { ok: false, error: difere, field: "confirmar" };
  const antigo = user.email;
  if (email === normalizarEmail(antigo)) return { ok: false, error: "Este já é o seu e-mail de acesso.", field: "novo" };

  // Quem tem senha confirma a senha atual (decidido aqui no servidor, nunca pelo formulário).
  const temSenha = await exigeSenhaAtual(user);
  if (temSenha) {
    if (typeof atual !== "string" || !atual) return { ok: false, error: "Digite a sua senha atual.", field: "atual" };
    const conferida = await senhaAtualConfere(antigo, atual, captchaToken);
    if (conferida === "captcha") return { ok: false, error: "Confirme a verificação anti-robô e tente de novo." };
    if (conferida === "limite") return { ok: false, error: "Muitas tentativas. Aguarde alguns minutos e tente de novo." };
    if (conferida !== "ok") return { ok: false, error: "A senha atual não confere.", field: "atual" };
  }

  const origem = await origemDosLinks();
  await autorizarTrocaEmail(user.id, email);
  const { data, error } = await supabase.auth.updateUser(
    { email },
    { emailRedirectTo: `${origem}${caminhoDeRetorno(DEPOIS_DA_TROCA, "/app/conta/senha", "email")}` },
  );
  if (error) {
    await cancelarTrocaEmail(user.id);
    const code = (error as { code?: string }).code ?? "";
    if (code === "email_exists" || /already (been )?registered|already exists/i.test(error.message)) {
      return { ok: false, error: "Não é possível usar este e-mail. Se ele já tem conta no Advogando, escolha outro.", field: "novo" };
    }
    if (code === "email_address_invalid" || /invalid/i.test(error.message)) return { ok: false, error: "Confira o novo e-mail.", field: "novo" };
    if (error.status === 429 || code.startsWith("over_")) return { ok: false, error: "Muitos pedidos agora. Aguarde alguns minutos e tente de novo." };
    if (code === "reauthentication_needed") return { ok: false, error: "Por segurança, saia e entre de novo antes de trocar o e-mail." };
    return { ok: false, error: "Não foi possível pedir a troca agora. Tente de novo." };
  }

  const imediato = normalizarEmail(data.user?.email) === email;
  if (imediato) {
    // Trocou na hora: o perfil acompanha, o novo e-mail começa não verificado e o antigo recebe o aviso.
    await sincronizarEmailDoPerfil(user.id, email, false);
    await enviarVerificacao({ userId: user.id, email, origem }).catch(() => null);
    await enviarAvisoSeguranca({ to: antigo, motivo: "email-alterado", novoEmail: email, origem }).catch(() => null);
  }
  await logActivity(null, user.id, imediato ? "email.trocado" : "email.troca_pedida", "user", user.id).catch(() => null);
  return { ok: true, imediato, novo: email };
}

export type ReenvioResult = { ok: true; jaVerificado?: boolean } | { ok: false; error: string };

/** Reenvia o link "confirme que este e-mail é seu" (não bloqueante). Limite: 3 por hora por conta. */
export async function reenviarVerificacaoAction(): Promise<ReenvioResult> {
  if (!(await sameOrigin())) return { ok: false, error: "Recarregue a página e tente de novo." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return { ok: false, error: "Sua sessão expirou. Entre de novo." };
  const verificado = await lerEmailVerificado(user.id);
  if (verificado) return { ok: true, jaVerificado: true };
  if (verificado === undefined) return { ok: false, error: "Não foi possível enviar agora. Tente de novo mais tarde." };
  if (!(await rateLimitKey("conta-verificacao", user.id, 3, 3600, { failClosed: true }))) {
    return { ok: false, error: "Já enviamos alguns links. Confira a caixa de entrada e o spam, ou aguarde uma hora." };
  }
  const r = await enviarVerificacao({ userId: user.id, email: user.email });
  if (!r.enviado) return { ok: false, error: "Não foi possível enviar o e-mail agora. Tente de novo mais tarde." };
  return { ok: true };
}
