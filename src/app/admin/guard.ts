import "server-only";
import { createClient, createAdminClient } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/admin-plataforma";

export type AdminCtx = { user: { id: string; email?: string | null } };

/**
 * Confere, a cada chamada e no servidor, se quem chama é admin da plataforma:
 * sessão válida, conta não bloqueada, flag `is_platform_admin` no banco E e-mail em PLATFORM_ADMIN_EMAILS
 * (regra em isPlatformAdmin, src/lib/admin-plataforma.ts). Só depois disso a action pode usar a service role.
 * Não redireciona: devolve null para a action responder {ok:false}.
 */
export async function adminGuard(): Promise<{ ctx: AdminCtx; sb: ReturnType<typeof createAdminClient> } | null> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || !(await isPlatformAdmin(user.id, user.email))) return null;
    return { ctx: { user: { id: user.id, email: user.email } }, sb: createAdminClient() };
  } catch {
    return null;
  }
}

export const SEM_PERMISSAO = "Sem permissão. Entre de novo com uma conta de administrador.";
