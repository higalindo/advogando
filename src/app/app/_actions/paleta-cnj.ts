"use server";
import { z } from "zod";
import { requireOffice } from "@/lib/auth";

const cnjSchema = z.string().regex(/^\d{20}$/);

/**
 * Ctrl K: o número CNJ colado já está cadastrado neste escritório?
 * Só leitura, filtrada pelo escritório. `ok = false` quando a consulta falha (a paleta então não oferece o cadastro).
 * Compara pela coluna `numero` (só dígitos), então acha também processos sem `numero_mask`.
 */
export async function processoJaCadastrado(cnj: string): Promise<{ ok: boolean; existe: boolean }> {
  const p = cnjSchema.safeParse(cnj);
  if (!p.success) return { ok: false, existe: false };
  try {
    const ctx = await requireOffice();
    const { data, error } = await ctx.supabase.from("processes").select("id").eq("office_id", ctx.office.id).eq("numero", p.data).limit(1);
    if (error) return { ok: false, existe: false };
    return { ok: true, existe: (data ?? []).length > 0 };
  } catch {
    return { ok: false, existe: false };
  }
}
