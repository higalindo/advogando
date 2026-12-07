"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice } from "@/lib/auth";
import { DIA_INTEIRO_MODOS } from "@/lib/lembretes";

/*
 * Preferências de aviso guardadas em profiles.prefs (sem coluna nova), lidas pelo cron de lembretes
 * e pela resposta do suporte (admin/suporte/actions.ts):
 *  - notify_support: push quando o suporte responde (o sino sempre recebe);
 *  - lembrete_dia_inteiro_modo: quando avisar os compromissos de dia inteiro (src/lib/lembretes.ts).
 * Valem só para a própria pessoa e funcionam em modo leitura (não mexem em dados do escritório). Nunca lançam.
 */

type R = { ok: true } | { ok: false; error: string };

const schema = z.object({
  notify_support: z.boolean(),
  lembrete_dia_inteiro_modo: z.enum(DIA_INTEIRO_MODOS),
});
export type AvisosExtras = z.infer<typeof schema>;

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export async function saveAvisosExtras(input: AvisosExtras): Promise<R> {
  const p = schema.safeParse(input);
  if (!p.success) return { ok: false, error: "Confira as opções." };
  const ctx = await requireOffice();
  const patch: Record<string, unknown> = {
    notify_support: p.data.notify_support,
    lembrete_dia_inteiro_modo: p.data.lembrete_dia_inteiro_modo,
    // compatibilidade com quem só lê o booleano antigo
    lembrete_dia_inteiro: p.data.lembrete_dia_inteiro_modo !== "nao",
  };
  const erro: R = { ok: false, error: "Não foi possível salvar as preferências agora." };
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

/**
 * "Receber o resumo da manhã por e-mail" (profiles.prefs.resumo_email, lido pelo cron de lembretes).
 * Sem escolha gravada, o padrão é ligado para quem não tem push ativo (src/lib/resumo-email.ts).
 */
export async function saveResumoEmail(ligado: boolean): Promise<R> {
  if (typeof ligado !== "boolean") return { ok: false, error: "Confira a opção." };
  const ctx = await requireOffice();
  const patch = { resumo_email: ligado };
  const erro: R = { ok: false, error: "Não foi possível salvar a preferência agora." };
  try {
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
