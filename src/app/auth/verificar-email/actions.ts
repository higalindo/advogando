"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { rateLimit, sameOrigin } from "@/lib/security";
import { logActivity } from "@/lib/auth";
import { identidadesAlheias } from "@/lib/verificacao-email";
import { descartarSenha, limparAcessoAlheio, marcarEmailVerificado } from "@/lib/conta-avisos";
import { contaDoSelo } from "./selo";

const INVALIDO = "/entrar?aviso=verificacao-invalida";

/** "Sim, criei esta conta": grava profiles.email_verificado_em. */
export async function confirmarEmailAction(formData: FormData): Promise<void> {
  if (!(await sameOrigin()) || !(await rateLimit("verificar-email", 30, 3600))) redirect(INVALIDO);
  const conta = await contaDoSelo(String(formData.get("t") ?? ""));
  if (!conta) redirect(INVALIDO);
  await marcarEmailVerificado(conta.id);
  await logActivity(null, conta.id, "email.verificado", "user", conta.id).catch(() => null);
  let logado = false;
  try {
    const { data: { user } } = await (await createClient()).auth.getUser();
    logado = user?.id === conta.id;
  } catch { logado = false; }
  redirect(logado ? "/app/conta/senha?email=verificado" : "/entrar?aviso=email-verificado");
}

/**
 * "Não fui eu": quem abriu o link provou ser dono do e-mail e diz que não criou a conta. Tira o acesso de quem a
 * criou: senha descartada, identidades que não provam o e-mail e MFA removidos, todas as sessões encerradas.
 * O e-mail NÃO fica verificado (o login do dono pelo Google continua protegendo a conta).
 */
export async function naoFuiEuAction(formData: FormData): Promise<void> {
  if (!(await sameOrigin()) || !(await rateLimit("verificar-email", 30, 3600))) redirect(INVALIDO);
  const conta = await contaDoSelo(String(formData.get("t") ?? ""));
  if (!conta) redirect(INVALIDO);
  await descartarSenha(conta.id);
  await limparAcessoAlheio({ userId: conta.id, email: conta.email, alheias: identidadesAlheias(conta.identidades, conta.email), encerrarSessoes: true });
  await logActivity(null, conta.id, "conta.nao_fui_eu", "user", conta.id).catch(() => null);
  // Se a pessoa estava logada nesta conta neste navegador, sai também.
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (user?.id === conta.id) await sb.auth.signOut({ scope: "local" });
  } catch { /* ok */ }
  redirect("/entrar?aviso=nao-fui-eu");
}
