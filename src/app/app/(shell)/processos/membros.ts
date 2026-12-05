import "server-only";
import type { requireOffice } from "@/lib/auth";

type SB = Awaited<ReturnType<typeof requireOffice>>["supabase"];
export type Membro = { id: string; nome: string; curto: string };

/** Equipe do escritório (para responsável): nome completo e nome curto ("Você" para quem está logado). */
export async function membrosDoEscritorio(supabase: SB, officeId: string, userId: string): Promise<Membro[]> {
  const { data: m } = await supabase.from("office_members").select("user_id").eq("office_id", officeId).limit(1000);
  const ids = (m ?? []).map((x: { user_id: string }) => String(x.user_id));
  if (!ids.length) return [];
  const { data: perfis } = await supabase.from("profiles").select("id, full_name, email").in("id", ids);
  const out: Membro[] = ((perfis ?? []) as { id: string; full_name: string | null; email: string | null }[]).map((p) => {
    const nome = p.full_name?.trim() || p.email || "Sem nome";
    const curto = p.id === userId ? "Você" : p.full_name?.trim().split(/\s+/)[0] || (p.email ?? "").split("@")[0] || "Sem nome";
    return { id: String(p.id), nome, curto };
  });
  return out.sort((a, b) => (a.id === userId ? -1 : b.id === userId ? 1 : a.nome.localeCompare(b.nome, "pt-BR")));
}
