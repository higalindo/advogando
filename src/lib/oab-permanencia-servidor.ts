import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { mensagemPermanencia, podeRemoverOab, type OabPermanencia } from "@/lib/oab-permanencia";

/**
 * Confere a regra de 1 mês antes de pausar uma OAB do escritório. Devolve a mensagem de recusa ou null.
 * Lê com select("*") para funcionar antes e depois da coluna ativada_em existir (sem ela, vale created_at).
 */
export async function recusaPausarOab(officeId: string, oabId: string): Promise<string | null> {
  const { data, error } = await createAdminClient().from("oabs").select("*").eq("id", oabId).eq("office_id", officeId).maybeSingle();
  if (error || !data) return null; // a action já devolve "OAB não encontrada" pelo próprio update
  const r = podeRemoverOab(data as OabPermanencia);
  return r.pode ? null : mensagemPermanencia(r.liberaEm);
}

// Ao reativar, o mês de uso recomeça: o gatilho oabs_permanencia (migração 20261216000100_1) grava ativada_em.
