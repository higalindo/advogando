"use server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { rateLimitKey, sameOrigin } from "@/lib/security";
import { validarSenha } from "@/lib/senha";
import { logActivity } from "@/lib/auth";
import { RECUPERACAO_COOKIE, conferirRecuperacao, segredoRecuperacao } from "@/lib/recuperacao";
import { enviarAvisoSeguranca, lerEmailVerificado, limparAcessoAlheio, limparSenhaDescartada, marcarEmailVerificado } from "@/lib/conta-avisos";
import { identidadesAlheias } from "@/lib/verificacao-email";

export type NovaSenhaResult = { ok: true } | { ok: false; error: string; field?: "senha" | "confirmar"; expirou?: boolean };

/**
 * Define a senha depois de abrir o link de nova senha (ou do convite de equipe).
 * Só com o selo do /auth/callback (cookie httpOnly, 30 minutos, do mesmo usuário): uma sessão esquecida aberta
 * não basta para trocar a senha sem a atual. Depois da troca, as sessões nos outros aparelhos são encerradas
 * e o e-mail fica marcado como verificado (o link chegou na caixa de entrada): se alguém tinha criado a conta com
 * este e-mail, perde o acesso. Conta ainda não verificada: antes, saem as identidades que não provam o e-mail (ex.: o
 * Google de quem criou a conta e trocou o e-mail para o da vítima) e os fatores MFA; se não der, nada é salvo.
 */
export async function redefinirSenhaAction(senha: string, confirmar: string): Promise<NovaSenhaResult> {
  if (!(await sameOrigin())) return { ok: false, error: "Recarregue a página e tente de novo." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const jar = await cookies();
  if (!user?.email || !conferirRecuperacao(jar.get(RECUPERACAO_COOKIE)?.value, user.id, Date.now(), segredoRecuperacao())) {
    return { ok: false, error: "O link expirou. Peça um novo link de nova senha na tela de entrar.", expirou: true };
  }
  if (!(await rateLimitKey("auth-nova-senha", user.id, 8, 3600, { failClosed: true }))) return { ok: false, error: "Muitas tentativas. Aguarde um pouco e tente de novo." };
  if (typeof senha !== "string" || typeof confirmar !== "string") return { ok: false, error: "Digite a nova senha.", field: "senha" };

  const erro = validarSenha(senha, user.email);
  if (erro) return { ok: false, error: erro, field: "senha" };
  if (senha !== confirmar) return { ok: false, error: "As duas senhas não são iguais.", field: "confirmar" };

  // Mesma limpeza do login pelo Google (src/app/auth/callback/route.ts), antes de tudo.
  const verificadoEm = await lerEmailVerificado(user.id);
  if (typeof verificadoEm !== "string") {
    const limpo = await limparAcessoAlheio({ userId: user.id, email: user.email, alheias: identidadesAlheias(user.identities, user.email), sbDono: supabase });
    if (!limpo) return { ok: false, error: "Por segurança, não foi possível concluir agora. Tente de novo em alguns minutos ou fale com o suporte." };
  }

  const tinha = !!user.user_metadata?.senha_definida_em;
  const { error } = await supabase.auth.updateUser({ password: senha, data: { senha_definida_em: new Date().toISOString() } });
  if (error) {
    const code = (error as { code?: string }).code;
    if (code === "same_password") return { ok: false, error: "A nova senha é igual à anterior. Escolha outra.", field: "senha" };
    if (code === "weak_password") return { ok: false, error: "Senha fraca. Use mais caracteres, misturando letras e números.", field: "senha" };
    return { ok: false, error: "Não foi possível salvar a senha agora. Tente de novo." };
  }
  try { jar.delete(RECUPERACAO_COOKIE); } catch { /* ok */ }
  await limparSenhaDescartada(user);
  // Sempre encerra as outras sessões: quem criou a conta com este e-mail (pré-cadastro) pode ter outra aberta.
  const { error: sairErr } = await supabase.auth.signOut({ scope: "others" }).catch((e: unknown) => ({ error: e }));
  // Só conta como verificado se as outras sessões caíram (senão, o login pelo Google ainda refaz a proteção).
  if (!sairErr) await marcarEmailVerificado(user.id);
  if (tinha) await enviarAvisoSeguranca({ to: user.email, motivo: "senha-redefinida-link" }).catch(() => null);
  await logActivity(null, user.id, tinha ? "senha.redefinida" : "senha.criada", "user", user.id).catch(() => null);
  return { ok: true };
}
