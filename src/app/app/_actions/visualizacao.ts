"use server";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice, requireUser, logActivity, previewFunction } from "@/lib/auth";
import { PREVIEW_COOKIE, PREVIEW_KEY_RE, PREVIEW_TTL_S, signPreview, verifyPreview } from "@/lib/preview";

/**
 * "Ver o app como esta função" (Escritório › Funções). Ver src/lib/preview.ts.
 * Só titular e sócios ligam. A visualização dura 30 minutos e não grava nada.
 */

type Fail = { ok: false; error: string };
type R = { ok: true } | Fail;
const fail = (error: string): Fail => ({ ok: false, error });

const keySchema = z.string().trim().regex(PREVIEW_KEY_RE);

export async function iniciarVisualizacao(key: string): Promise<R> {
  try {
    const k = keySchema.safeParse(key);
    if (!k.success) return fail("Função inválida.");
    const ctx = await requireOffice();
    // Em visualização, o papel do contexto já é o da função: vale o papel real.
    const real = ctx.preview?.realRole ?? ctx.role;
    if (real !== "owner" && real !== "admin") return fail("Só sócios podem ver o app como outra função.");
    const fn = await previewFunction(ctx.supabase, ctx.office.id, k.data);
    if (!fn) return fail("Função não encontrada.");
    const exp = Date.now() + PREVIEW_TTL_S * 1000;
    const token = signPreview({ o: ctx.office.id, u: ctx.user.id, k: fn.key, exp });
    if (!token) return fail("A visualização não está disponível agora.");
    (await cookies()).set(PREVIEW_COOKIE, token, {
      httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: PREVIEW_TTL_S,
    });
    await logActivity(ctx.office.id, ctx.user.id, "role.preview_started", "role", fn.key, { nome: fn.name });
    // Sem revalidatePath aqui: a tela navega para o Hoje e recarrega (render novo, já com a visualização).
    return { ok: true };
  } catch (e) {
    const digest = (e as { digest?: unknown } | null)?.digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
    console.error("iniciarVisualizacao", (e as Error).message);
    return fail("Não foi possível abrir a visualização.");
  }
}

/** Sai da visualização. Não depende de requireOffice (que estaria no modo visualização). */
export async function sairDaVisualizacao(): Promise<R> {
  try {
    const ctx = await requireUser();
    const jar = await cookies();
    const p = verifyPreview(jar.get(PREVIEW_COOKIE)?.value);
    jar.delete(PREVIEW_COOKIE);
    if (p && p.u === ctx.user.id) await logActivity(p.o, ctx.user.id, "role.preview_ended", "role", p.k, {});
    revalidatePath("/app", "layout");
    return { ok: true };
  } catch (e) {
    const digest = (e as { digest?: unknown } | null)?.digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
    return fail("Não foi possível sair da visualização. Saia da conta e entre de novo.");
  }
}
