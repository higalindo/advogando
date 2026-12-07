"use server";
/**
 * Possíveis publicações (achadas pelo nome do advogado ou do cliente, sem a OAB do escritório):
 * Aceitar (importa para Publicações pelo pipeline normal), Descartar e Desfazer o descarte.
 * Permissões: pub.ver + pub.triar. Todas devolvem { ok } e nunca lançam.
 */
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { can, type Perm } from "@/lib/permissions";
import { importarPossivel, faltaMigracao } from "@/lib/djen-monitor";

type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });
const idSchema = z.string().uuid();

const BLOCKED: Fail = fail("Seu escritório está em modo leitura. Assine um plano para continuar editando.");
const bloqueio = (ctx: { preview?: unknown }): Fail => (ctx.preview ? { ok: false, error: PREVIEW_BLOCKED_MSG } : BLOCKED);
const SEM_PERMISSAO = "Sua função não permite isso. Peça a um(a) sócio(a).";
type Ctx = Awaited<ReturnType<typeof requireOffice>>;

async function pode(ctx: Ctx, perm: Perm) {
  return ctx.role === "owner" || ctx.role === "admin" || (await can(ctx, perm));
}

function rethrowNext(e: unknown) {
  const digest = (e as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
}

async function preparar(id: string): Promise<{ ctx: Ctx } | Fail> {
  const ctx = await requireOffice();
  if (!officeHasAccess(ctx.office)) return bloqueio(ctx);
  if (!(await pode(ctx, "pub.ver")) || !(await pode(ctx, "pub.triar"))) return fail(SEM_PERMISSAO);
  if (!idSchema.safeParse(id).success) return fail("Possível publicação não encontrada.");
  return { ctx };
}

/** Aceitar: vira publicação do escritório (com resumo, prazo sugerido e vínculo ao processo). */
export async function aceitarPossivel(id: string): Promise<{ ok: true; publicationId: string | null } | Fail> {
  try {
    const p = await preparar(id);
    if ("ok" in p) return p;
    const { ctx } = p;
    // Confere pelo cliente da sessão (RLS) que a linha é do escritório e está pendente
    const { data: row, error } = await ctx.supabase.from("possible_publications")
      .select("id, status, origem, numero_processo_mask, tribunal").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (error) return fail(faltaMigracao(error) ? "Recurso ainda não ativado neste ambiente." : "Não foi possível abrir.");
    if (!row) return fail("Possível publicação não encontrada.");
    if (row.status !== "pendente") return fail("Esta possível publicação já foi tratada.");
    const r = await importarPossivel(ctx.office.id, id, ctx.user.id);
    if (!r.ok) return r;
    await logActivity(ctx.office.id, ctx.user.id, "possible_publication.accepted", "possible_publication", id, {
      origem: row.origem, processo: row.numero_processo_mask, tribunal: row.tribunal, publication_id: r.publicationId,
    });
    revalidatePath("/app", "layout");
    return { ok: true, publicationId: r.publicationId };
  } catch (e) {
    rethrowNext(e);
    console.error("possiveis.aceitar", (e as Error)?.message);
    return fail("Algo deu errado. Tente de novo em instantes.");
  }
}

async function mudarStatus(id: string, de: "pendente" | "descartada", para: "pendente" | "descartada", acao: string): Promise<{ ok: true } | Fail> {
  try {
    const p = await preparar(id);
    if ("ok" in p) return p;
    const { ctx } = p;
    const descartar = para === "descartada";
    const { data, error } = await ctx.supabase.from("possible_publications")
      .update({ status: para, decided_by: descartar ? ctx.user.id : null, decided_at: descartar ? new Date().toISOString() : null })
      .eq("id", id).eq("office_id", ctx.office.id).eq("status", de).select("id");
    if (error) return fail(faltaMigracao(error) ? "Recurso ainda não ativado neste ambiente." : "Não foi possível salvar.");
    if (!data?.length) return fail("Esta possível publicação já foi tratada.");
    await logActivity(ctx.office.id, ctx.user.id, acao, "possible_publication", id, {});
    revalidatePath("/app/publicacoes/possiveis");
    return { ok: true };
  } catch (e) {
    rethrowNext(e);
    console.error("possiveis.status", (e as Error)?.message);
    return fail("Algo deu errado. Tente de novo em instantes.");
  }
}

/** Descartar: não é do escritório (homônimo, outro advogado). */
export async function descartarPossivel(id: string) {
  return mudarStatus(id, "pendente", "descartada", "possible_publication.discarded");
}

/** Desfazer o descarte: volta para pendente. */
export async function reabrirPossivel(id: string) {
  return mudarStatus(id, "descartada", "pendente", "possible_publication.reopened");
}
