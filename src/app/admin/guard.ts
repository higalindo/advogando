import "server-only";
import { createClient, createAdminClient } from "@/lib/supabase/server";

export type AdminCtx = { user: { id: string; email?: string | null } };

/**
 * Confere, a cada chamada e no servidor, se quem chama é admin da plataforma:
 * sessão válida, conta não bloqueada, flag `is_platform_admin` no banco E e-mail em PLATFORM_ADMIN_EMAILS.
 * Só depois disso a action pode usar a service role. Não redireciona: devolve null para a action responder {ok:false}.
 */
export async function adminGuard(): Promise<{ ctx: AdminCtx; sb: ReturnType<typeof createAdminClient> } | null> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const allow = (process.env.PLATFORM_ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!user.email || !allow.includes(user.email.toLowerCase())) return null;
    // Lê a flag pela service role (fonte de verdade), sem depender de RLS.
    const sb = createAdminClient();
    const { data: profile, error } = await sb.from("profiles").select("is_platform_admin, is_blocked").eq("id", user.id).maybeSingle();
    if (error || !profile || profile.is_blocked || profile.is_platform_admin !== true) return null;
    return { ctx: { user: { id: user.id, email: user.email } }, sb };
  } catch {
    return null;
  }
}

export const SEM_PERMISSAO = "Sem permissão. Entre de novo com uma conta de administrador.";
