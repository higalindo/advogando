"use server";
import { revalidatePath } from "next/cache";
import { requireOffice } from "@/lib/auth";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";

/*
 * Preferências da pessoa ligadas ao Hoje (profiles.prefs). Não mexem em dados do escritório:
 * valem mesmo em modo leitura, mas não durante "ver como função" (nada é salvo na visualização).
 */

type R = { ok: true } | { ok: false; error: string };
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** "Agora não" no cartão "Leve com você" do Hoje: some para esta pessoa (profiles.prefs.leve_oculto). */
export async function ocultarLeveComVoce(): Promise<R> {
  const ctx = await requireOffice();
  if (ctx.preview) return { ok: false, error: PREVIEW_BLOCKED_MSG };
  const erro: R = { ok: false, error: "Não foi possível salvar agora." };
  try {
    const patch = { leve_oculto: true };
    const { error } = await ctx.supabase.rpc("profile_prefs_merge", { p_patch: patch, p_tip: null });
    if (error) {
      // Sem a função atômica (migração pendente): lê e grava.
      const { data: cur, error: e1 } = await ctx.supabase.from("profiles").select("prefs").eq("id", ctx.user.id).maybeSingle();
      if (e1) return erro;
      const prefs = { ...obj((cur as { prefs?: unknown } | null)?.prefs), ...patch };
      const { error: e2 } = await ctx.supabase.from("profiles").update({ prefs }).eq("id", ctx.user.id);
      if (e2) return erro;
    }
  } catch {
    return erro;
  }
  revalidatePath("/app/hoje");
  return { ok: true };
}
