"use server";
import { createClient } from "@/lib/supabase/server";
import { rateLimitKey, sameOrigin } from "@/lib/security";
import { validarSenha } from "@/lib/senha";
import { senhaAtualConfere } from "@/lib/reautenticar";
import { logActivity } from "@/lib/auth";
import { exigeSenhaAtual, limparSenhaDescartada } from "@/lib/conta-avisos";

export type SenhaResult =
  | { ok: true; criada: boolean; outrasEncerradas: boolean }
  | { ok: false; error: string; field?: "atual" | "senha" | "confirmar" };

/**
 * Cria ou troca a senha da pessoa logada. Só para e-mail confirmado (link do e-mail ou Google):
 * assim ninguém põe senha num e-mail que não é seu. A senha vai direto para o Supabase Auth (só o hash fica guardado).
 * Quem já tem senha precisa informar a atual (uma sessão esquecida aberta não basta para tomar a conta)
 * e, depois da troca, as outras sessões são encerradas.
 */
export async function definirSenhaAction(senha: string, confirmar: string, atual?: string, captchaToken?: string): Promise<SenhaResult> {
  if (!(await sameOrigin())) return { ok: false, error: "Recarregue a página e tente de novo." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return { ok: false, error: "Sua sessão expirou. Entre de novo." };
  if (!user.email_confirmed_at) return { ok: false, error: "Confirme o e-mail pelo link que enviamos antes de criar a senha." };
  if (!(await rateLimitKey("senha", user.id, 8, 3600, { failClosed: true }))) return { ok: false, error: "Muitas tentativas. Aguarde um pouco e tente de novo." };

  // Quem já tem senha é decidido aqui no servidor, nunca pelo formulário nem pelo user_metadata (que o próprio
  // usuário grava com a sessão): senha conferida no banco. Senha descartada pelo sistema (proteção do dono, marca em
  // app_metadata) não é pedida: o dono não a conhece.
  const tinha = await exigeSenhaAtual(user);
  if (tinha) {
    if (typeof atual !== "string" || !atual) return { ok: false, error: "Digite a sua senha atual.", field: "atual" };
    const conferida = await senhaAtualConfere(user.email, atual, captchaToken);
    if (conferida === "captcha") return { ok: false, error: "Confirme a verificação anti-robô e tente de novo." };
    if (conferida === "limite") return { ok: false, error: "Muitas tentativas. Aguarde alguns minutos e tente de novo." };
    if (conferida !== "ok") {
      return { ok: false, error: "A senha atual não confere. Se não lembra, saia e use Esqueci a senha na tela de entrar.", field: "atual" };
    }
  }

  const erro = validarSenha(senha, user.email);
  if (erro) return { ok: false, error: erro, field: "senha" };
  if (senha !== confirmar) return { ok: false, error: "As duas senhas não são iguais.", field: "confirmar" };
  if (tinha && senha === atual) return { ok: false, error: "A nova senha é igual à atual. Escolha outra.", field: "senha" };

  const { error } = await supabase.auth.updateUser({ password: senha, data: { senha_definida_em: new Date().toISOString() } });
  if (error) {
    const code = (error as { code?: string }).code;
    if (code === "same_password") return { ok: false, error: "A nova senha é igual à atual. Escolha outra.", field: "senha" };
    if (code === "weak_password") return { ok: false, error: "Senha fraca. Use mais caracteres, misturando letras e números.", field: "senha" };
    if (code === "reauthentication_needed") return { ok: false, error: "Por segurança, saia e entre de novo antes de trocar a senha." };
    return { ok: false, error: "Não foi possível salvar a senha agora. Tente de novo." };
  }

  await limparSenhaDescartada(user);
  // Troca de senha (ex.: aparelho perdido): encerra as sessões nos outros aparelhos; esta continua aberta.
  let outrasEncerradas = false;
  if (tinha) {
    const { error: sairErr } = await supabase.auth.signOut({ scope: "others" }).catch((e: unknown) => ({ error: e }));
    outrasEncerradas = !sairErr;
  }
  await logActivity(null, user.id, tinha ? "senha.trocada" : "senha.criada", "user", user.id).catch(() => null);
  return { ok: true, criada: !tinha, outrasEncerradas };
}
