import "server-only";
import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import type { SupabaseClient, UserIdentity } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/server";
import { APP_URL } from "@/lib/site";
import { origemDoApp } from "@/lib/cadastro";
import { enviarEmail, type EmailResultado } from "@/lib/email";
import { emailAvisoSeguranca, emailBoasVindas, emailVerificacao, type MotivoAviso } from "@/lib/email-templates";
import { assinarVerificacao, linkVerificacao, type IdentidadeAuth } from "@/lib/verificacao-email";
import { segredoRecuperacao } from "@/lib/recuperacao";

/**
 * Verificação de e-mail (não bloqueante) e e-mails transacionais da conta, no servidor.
 * Tudo aqui degrada sem a migração 20261213000100_1 (colunas email_verificado_em e boas_vindas_enviadas_em):
 * erro de coluna inexistente vira "não sei" e nunca quebra login, cadastro ou primeiro acesso.
 */

/** Data da verificação do e-mail: string (verificado), null (não verificado) ou undefined (coluna ausente / erro). */
export async function lerEmailVerificado(userId: string): Promise<string | null | undefined> {
  try {
    const { data, error } = await createAdminClient().from("profiles").select("email_verificado_em").eq("id", userId).maybeSingle();
    if (error || !data) return undefined;
    const v = (data as { email_verificado_em?: unknown }).email_verificado_em;
    return typeof v === "string" ? v : null;
  } catch {
    return undefined;
  }
}

/** Marca o e-mail atual como verificado (só se ainda não estava). Falha silenciosa. */
export async function marcarEmailVerificado(userId: string): Promise<boolean> {
  try {
    const { error } = await createAdminClient().from("profiles")
      .update({ email_verificado_em: new Date().toISOString() }).eq("id", userId).is("email_verificado_em", null);
    return !error;
  } catch {
    return false;
  }
}

/** Grava o novo e-mail no perfil; `verificado` decide se a verificação é marcada agora ou zerada. */
export async function sincronizarEmailDoPerfil(userId: string, email: string, verificado: boolean): Promise<void> {
  const sb = createAdminClient();
  const agora = new Date().toISOString();
  try {
    const { error } = await sb.from("profiles").update({ email, email_verificado_em: verificado ? agora : null }).eq("id", userId);
    if (error) await sb.from("profiles").update({ email }).eq("id", userId);
  } catch { /* o gatilho do banco também sincroniza o e-mail */ }
}

/* ---------- Proteção do dono real do e-mail (pré-cadastro / tomada de conta) ---------- */

type UsuarioAuth = {
  id: string;
  identities?: IdentidadeAuth[] | null;
  user_metadata?: Record<string, unknown> | null;
  app_metadata?: Record<string, unknown> | null;
};

/**
 * A conta tem senha no Supabase Auth? Pelo banco (RPC conta_tem_senha, só a service role), que não depende de nada
 * que o próprio usuário possa gravar. Sem a migração: identidade "email" ou marca do cadastro (na dúvida, tem).
 */
export async function contaTemSenha(user: UsuarioAuth): Promise<boolean> {
  try {
    const { data, error } = await createAdminClient().rpc("conta_tem_senha", { p_user: user.id });
    if (!error && typeof data === "boolean") return data;
  } catch { /* sem a migração */ }
  return (user.identities ?? []).some((i) => i.provider === "email") || !!user.user_metadata?.senha_definida_em;
}

/** Senha descartada pelo sistema para proteger o dono: marca em app_metadata (só o servidor altera). */
export const senhaDescartada = (user: UsuarioAuth) => !!user.app_metadata?.senha_descartada_em;

/**
 * Pedir a senha atual para criar/trocar a senha ou trocar o e-mail? Sim quando a conta tem uma senha que o dono
 * conhece. Não depende do user_metadata (gravável pelo próprio usuário com a sessão).
 */
export async function exigeSenhaAtual(user: UsuarioAuth): Promise<boolean> {
  if (senhaDescartada(user)) return false;
  return contaTemSenha(user);
}

/** Troca a senha por uma aleatória (ninguém a conhece) e marca o descarte em app_metadata. */
export async function descartarSenha(userId: string): Promise<boolean> {
  try {
    const { error } = await createAdminClient().auth.admin.updateUserById(userId, {
      password: `${randomBytes(32).toString("base64url")}Aa1!`,
      user_metadata: { senha_definida_em: null },
      app_metadata: { senha_descartada_em: new Date().toISOString() },
    });
    return !error;
  } catch {
    return false;
  }
}

/** Depois que o dono cria uma senha, a marca de descarte sai. */
export async function limparSenhaDescartada(user: UsuarioAuth): Promise<void> {
  if (!senhaDescartada(user)) return;
  try {
    await createAdminClient().auth.admin.updateUserById(user.id, { app_metadata: { senha_descartada_em: null } });
  } catch { /* não impede nada: só deixa de pedir a senha atual na próxima troca */ }
}

/**
 * Tira o acesso de terceiros: remove identidades que não provam o e-mail da conta e os fatores MFA e, com
 * `encerrarSessoes`, todas as sessões (RPC proteger_conta_dono, só a service role).
 * Sem a migração: remove as identidades alheias pela sessão do próprio dono (`unlinkIdentity`, exige "Manual linking"
 * ligado no Supabase). Devolve false se pode ter sobrado identidade alheia.
 */
export async function limparAcessoAlheio(p: {
  userId: string;
  email: string;
  alheias: IdentidadeAuth[];
  encerrarSessoes?: boolean;
  sbDono?: SupabaseClient;
}): Promise<boolean> {
  try {
    const { error } = await createAdminClient().rpc("proteger_conta_dono", {
      p_user: p.userId, p_email: p.email, p_encerrar_sessoes: !!p.encerrarSessoes,
    });
    if (!error) return true;
  } catch { /* sem a migração */ }
  if (!p.alheias.length) return true;
  if (!p.sbDono) return false;
  for (const i of p.alheias) {
    try {
      const { error } = await p.sbDono.auth.unlinkIdentity(i as UserIdentity);
      if (error) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Autoriza UMA troca de e-mail para este endereço (48 h). O gatilho on_auth_user_email_gate (migração) recusa no
 * banco qualquer troca de e-mail feita pela API do Supabase Auth sem esta autorização: chamar
 * PUT /auth/v1/user direto com a sessão não pula a senha atual pedida em Senha e acesso.
 */
export async function autorizarTrocaEmail(userId: string, email: string): Promise<void> {
  try {
    await createAdminClient().from("troca_email_autorizada").upsert({
      user_id: userId, email_novo: email, expira_em: new Date(Date.now() + 48 * 3600_000).toISOString(),
    });
  } catch { /* sem a migração não há gatilho para conferir */ }
}

/** Desfaz a autorização (troca recusada ou já concluída). */
export async function cancelarTrocaEmail(userId: string): Promise<void> {
  try {
    await createAdminClient().from("troca_email_autorizada").delete().eq("user_id", userId);
  } catch { /* ok */ }
}

/** Origem para os links dos e-mails: o host do app em produção; a própria origem no local e nos previews. */
export async function origemDosLinks(): Promise<string> {
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host")?.split(",")[0]?.trim() || h.get("host");
    const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim() || (host?.startsWith("localhost") ? "http" : "https");
    if (host) return origemDoApp(`${proto}://${host}`, process.env.NEXT_PUBLIC_APP_URL ? APP_URL : null);
  } catch { /* fora de uma requisição */ }
  return APP_URL;
}

/** Link assinado "confirme que este e-mail é seu" (7 dias). Null sem o segredo do servidor. */
export function montarLinkVerificacao(userId: string, email: string, origem: string): string | null {
  const segredo = segredoRecuperacao();
  if (!segredo) return null;
  return linkVerificacao(origem, assinarVerificacao(userId, email, Date.now(), segredo));
}

/** (b) Envia o e-mail de verificação. */
export async function enviarVerificacao(p: { userId: string; email: string; nome?: string | null; origem?: string }): Promise<EmailResultado> {
  const link = montarLinkVerificacao(p.userId, p.email, p.origem ?? (await origemDosLinks()));
  if (!link) return { enviado: false, motivo: "erro" };
  return enviarEmail({ to: p.email, tag: "verificacao", ...emailVerificacao({ link, nome: p.nome }) });
}

/**
 * (a) Boas-vindas, uma vez por conta: reserva em profiles.boas_vindas_enviadas_em (update ... where is null).
 * Sem a coluna, envia com a chave de idempotência do Resend (o mesmo envio não se repete em 24 h).
 * Com `verificar`, o e-mail leva também o link para confirmar o endereço.
 */
export async function enviarBoasVindasUmaVez(p: { userId: string; email: string; nome?: string | null; verificar: boolean; origem?: string }): Promise<void> {
  const sb = createAdminClient();
  let reservado = false;
  let semColuna = false;
  try {
    const { data, error } = await sb.from("profiles").update({ boas_vindas_enviadas_em: new Date().toISOString() })
      .eq("id", p.userId).is("boas_vindas_enviadas_em", null).select("id");
    if (error) semColuna = true;
    else reservado = (data ?? []).length > 0;
  } catch { semColuna = true; }
  if (!reservado && !semColuna) return; // já enviado antes
  const origem = p.origem ?? (await origemDosLinks());
  const link = p.verificar ? montarLinkVerificacao(p.userId, p.email, origem) : null;
  const r = await enviarEmail({
    to: p.email, tag: "boas-vindas", idempotencyKey: `boas-vindas/${p.userId}`,
    ...emailBoasVindas({ nome: p.nome, appUrl: origem, linkVerificacao: link }),
  });
  // Não saiu (sem chave ou falha): libera a reserva para uma próxima tentativa.
  if (!r.enviado && reservado) {
    await sb.from("profiles").update({ boas_vindas_enviadas_em: null }).eq("id", p.userId).then(() => {}, () => {});
  }
}

/** (c) Aviso de segurança (senha descartada pelo sistema, senha redefinida pelo link, e-mail alterado). */
export async function enviarAvisoSeguranca(p: { to: string; motivo: MotivoAviso; novoEmail?: string | null; origem?: string }): Promise<EmailResultado> {
  const origem = p.origem ?? (await origemDosLinks());
  return enviarEmail({ to: p.to, tag: "seguranca", ...emailAvisoSeguranca({ motivo: p.motivo, appUrl: origem, quando: new Date(), novoEmail: p.novoEmail }) });
}
