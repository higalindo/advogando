import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { conferirVerificacao, usuarioDoSelo } from "@/lib/verificacao-email";
import { segredoRecuperacao } from "@/lib/recuperacao";
import type { IdentidadeAuth } from "@/lib/verificacao-email";

export type ContaDoSelo = { id: string; email: string; identidades: IdentidadeAuth[] };

/** Confere o selo do link "confirme que este e-mail é seu" e devolve a conta (ou null se inválido/expirado). */
export async function contaDoSelo(selo: string | null | undefined): Promise<ContaDoSelo | null> {
  const uid = usuarioDoSelo(selo);
  const segredo = segredoRecuperacao();
  if (!uid || !segredo) return null;
  try {
    const { data, error } = await createAdminClient().auth.admin.getUserById(uid);
    const u = data?.user;
    if (error || !u?.email || !conferirVerificacao(selo, uid, u.email, Date.now(), segredo)) return null;
    return { id: u.id, email: u.email, identidades: (u.identities ?? []) as IdentidadeAuth[] };
  } catch {
    return null;
  }
}
