"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice, logActivity } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { can } from "@/lib/permissions";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";

/** Versão das regras do programa (muda quando o texto das regras mudar: o aceite registra qual foi). */
const REGRAS_VERSAO = "2026-12";

type Fail = { ok: false; error: string };
type R = { ok: true } | Fail;
const fail = (error: string): Fail => ({ ok: false, error });

/**
 * Indique um colega: aceite das regras do programa (antes de mostrar ou gerar o link).
 * Quem pode aceitar: titular, sócios ou quem vê o plano ("plano.ver"). Vale para o escritório.
 * Grava offices.referral_terms_accepted_at/by (migração 20261208000600_1) e sempre registra na trilha.
 */
export async function aceitarRegrasIndicacao(input: { aceito: boolean }): Promise<R> {
  const p = z.object({ aceito: z.literal(true) }).safeParse(input);
  if (!p.success) return fail("Marque que leu e aceita as regras.");
  try {
    const ctx = await requireOffice();
    if (ctx.preview) return fail(PREVIEW_BLOCKED_MSG);
    const socio = ctx.role === "owner" || ctx.role === "admin";
    if (!socio && !(await can(ctx, "plano.ver"))) return fail("Peça a um(a) sócio(a) para aceitar as regras do programa.");
    const admin = createAdminClient(); // permissão conferida acima; grava só no próprio escritório
    const agora = new Date().toISOString();
    const { error } = await admin.from("offices")
      .update({ referral_terms_accepted_at: agora, referral_terms_accepted_by: ctx.user.id })
      .eq("id", ctx.office.id).is("referral_terms_accepted_at", null);
    // Sem a coluna (migração pendente), o aceite fica registrado só na trilha de auditoria (lido de lá).
    if (error && !/column|schema cache/i.test(error.message)) return fail("Não foi possível registrar o aceite agora.");
    await logActivity(ctx.office.id, ctx.user.id, "referral.terms_accepted", "referral", ctx.office.id, { versao: REGRAS_VERSAO });
    revalidatePath("/app/escritorio");
    return { ok: true };
  } catch (e) {
    const digest = (e as { digest?: unknown } | null)?.digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
    console.error("aceitarRegrasIndicacao", (e as Error).message);
    return fail("Não foi possível registrar o aceite agora.");
  }
}
