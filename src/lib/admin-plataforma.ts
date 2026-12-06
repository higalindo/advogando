import "server-only";
import { createAdminClient } from "@/lib/supabase/server";

/** E-mails liberados como admin da plataforma (variável de ambiente PLATFORM_ADMIN_EMAILS, separados por vírgula). */
function emailsPermitidos() {
  return (process.env.PLATFORM_ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/**
 * Admin da plataforma? Regra única (usada pelo adminGuard das actions e pelo selo ADMIN do painel):
 * e-mail em PLATFORM_ADMIN_EMAILS E profiles.is_platform_admin = true E conta não bloqueada.
 * A flag é lida pela service role (fonte de verdade, sem depender de RLS). Quem não está na lista de
 * e-mails nem chega a consultar o banco. Qualquer falha devolve false.
 */
export async function isPlatformAdmin(userId: string | null | undefined, email: string | null | undefined): Promise<boolean> {
  try {
    if (!userId || !email) return false;
    if (!emailsPermitidos().includes(email.trim().toLowerCase())) return false;
    const { data: profile, error } = await createAdminClient()
      .from("profiles").select("is_platform_admin, is_blocked").eq("id", userId).maybeSingle();
    return !error && !!profile && !profile.is_blocked && profile.is_platform_admin === true;
  } catch {
    return false;
  }
}
