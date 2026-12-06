"use server";
import { createClient } from "@/lib/supabase/server";
import { rateLimitKey, sameOrigin } from "@/lib/security";
import { validarSenha } from "@/lib/senha";
import { logActivity } from "@/lib/auth";

export type SenhaResult = { ok: true; criada: boolean } | { ok: false; error: string; field?: "senha" | "confirmar" };

/**
 * Cria ou troca a senha da pessoa logada. Só para e-mail confirmado (código, Google ou link):
 * assim ninguém põe senha num e-mail que não é seu. A senha vai direto para o Supabase Auth (só o hash fica guardado).
 */
export async function definirSenhaAction(senha: string, confirmar: string): Promise<SenhaResult> {
  if (!(await sameOrigin())) return { ok: false, error: "Recarregue a página e tente de novo." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return { ok: false, error: "Sua sessão expirou. Entre de novo." };
  if (!user.email_confirmed_at) return { ok: false, error: "Confirme o e-mail (entre pelo código) antes de criar a senha." };
  if (!(await rateLimitKey("senha", user.id, 8, 3600, { failClosed: true }))) return { ok: false, error: "Muitas tentativas. Aguarde um pouco e tente de novo." };

  const erro = validarSenha(senha, user.email);
  if (erro) return { ok: false, error: erro, field: "senha" };
  if (senha !== confirmar) return { ok: false, error: "As duas senhas não são iguais.", field: "confirmar" };

  const tinha = !!user.user_metadata?.senha_definida_em;
  const { error } = await supabase.auth.updateUser({ password: senha, data: { senha_definida_em: new Date().toISOString() } });
  if (error) {
    const code = (error as { code?: string }).code;
    if (code === "same_password") return { ok: false, error: "A nova senha é igual à atual. Escolha outra.", field: "senha" };
    if (code === "weak_password") return { ok: false, error: "Senha fraca. Use mais caracteres, misturando letras e números.", field: "senha" };
    if (code === "reauthentication_needed") return { ok: false, error: "Por segurança, saia e entre de novo pelo código antes de trocar a senha." };
    return { ok: false, error: "Não foi possível salvar a senha agora. Tente de novo." };
  }
  await logActivity(null, user.id, tinha ? "senha.trocada" : "senha.criada", "user", user.id).catch(() => null);
  return { ok: true, criada: !tinha };
}
