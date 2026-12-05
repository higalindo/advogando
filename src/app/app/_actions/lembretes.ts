"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice } from "@/lib/auth";
import { ANTECEDENCIAS } from "@/lib/lembretes";

/*
 * Preferências pessoais de lembretes guardadas em profiles.prefs (sem coluna nova):
 * avisos de compromissos, antecedência, aviso de dia inteiro e se o resumo da manhã segue a hora do escritório.
 * Lidas pelo cron /api/cron/lembretes (src/lib/lembretes.ts). Valem só para a própria pessoa; nunca lançam.
 */

type Fail = { ok: false; error: string };
type R = { ok: true } | Fail;

const schema = z.object({
  lembrete_agenda: z.boolean(),
  lembrete_agenda_min: z.number().int().refine((n) => (ANTECEDENCIAS as readonly number[]).includes(n), "Antecedência inválida."),
  lembrete_dia_inteiro: z.boolean(),
  /** true: o resumo sai na hora do escritório; false: na hora escolhida pela pessoa; null: não mexe (escritório sem hora definida). */
  segue_escritorio: z.boolean().nullable(),
});
export type LembretesPrefsInput = z.infer<typeof schema>;

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export async function saveLembretesPrefs(input: LembretesPrefsInput): Promise<R> {
  const p = schema.safeParse(input);
  if (!p.success) return { ok: false, error: "Confira as opções de compromissos." };
  const ctx = await requireOffice();
  const patch: Record<string, unknown> = {
    lembrete_agenda: p.data.lembrete_agenda,
    lembrete_agenda_min: p.data.lembrete_agenda_min,
    lembrete_dia_inteiro: p.data.lembrete_dia_inteiro,
  };
  if (p.data.segue_escritorio !== null) patch.resumo_hora_propria = !p.data.segue_escritorio;
  const erro: Fail = { ok: false, error: "Não foi possível salvar os lembretes de compromissos agora." };
  try {
    // Junta às outras chaves de prefs de forma atômica; sem a função (migração pendente), lê e grava.
    const { error } = await ctx.supabase.rpc("profile_prefs_merge", { p_patch: patch, p_tip: null });
    if (error) {
      const { data: cur, error: e1 } = await ctx.supabase.from("profiles").select("prefs").eq("id", ctx.user.id).maybeSingle();
      if (e1) return erro;
      const next = { ...asObj((cur as { prefs?: unknown } | null)?.prefs), ...patch };
      const { error: e2 } = await ctx.supabase.from("profiles").update({ prefs: next }).eq("id", ctx.user.id);
      if (e2) return erro;
    }
  } catch {
    return erro;
  }
  revalidatePath("/app/notificacoes");
  return { ok: true };
}
