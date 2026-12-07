"use server";
/**
 * Ações dos avisos para a equipe (src/lib/controle-avisos.ts):
 *  - controle de prazos e processo parado do escritório (offices.settings.controle_prazos / processo_parado);
 *  - preferências pessoais desses avisos (profiles.prefs);
 *  - silenciar o aviso de um processo parado (processes.parado_silenciado_ate, migração 20261215000300_1).
 * Todas devolvem { ok:true } | { ok:false, error } e nunca lançam.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { can, type Perm } from "@/lib/permissions";
import { hojeBR } from "@/lib/sync";
import { DIAS_PARADO, HORAS_CONTROLE, SILENCIAR_DIAS, silenciarAte } from "@/lib/controle-avisos";

type Fail = { ok: false; error: string };
type R = { ok: true } | Fail;
const fail = (error: string): Fail => ({ ok: false, error });
const BLOCKED = "Seu escritório está em modo leitura. Assine um plano para continuar editando.";
const negado = (oque: string): Fail => fail(`Sua função não permite ${oque}. Fale com um(a) sócio(a).`);

async function ctxEscrita(perm: Perm | null, oque: string) {
  try {
    const ctx = await requireOffice();
    if ((ctx as { preview?: unknown }).preview) return { erro: fail(PREVIEW_BLOCKED_MSG) } as const;
    if (!officeHasAccess(ctx.office)) return { erro: fail(BLOCKED) } as const;
    if (perm && !(await can(ctx, perm))) return { erro: negado(oque) } as const;
    return { ctx } as const;
  } catch {
    return { erro: fail("Sessão expirada. Entre de novo.") } as const;
  }
}

/** Grava um bloco de offices.settings sem apagar os outros (lê o valor atual do banco). */
async function gravarBloco(officeId: string, bloco: "controle_prazos" | "processo_parado", valor: Record<string, unknown>): Promise<R> {
  const admin = createAdminClient(); // permissão conferida antes
  const { data: cur, error: rErr } = await admin.from("offices").select("settings").eq("id", officeId).maybeSingle();
  if (rErr) return fail("Preferências indisponíveis: atualização do banco pendente.");
  const settings = { ...((cur?.settings ?? {}) as Record<string, unknown>), [bloco]: valor };
  const { error } = await admin.from("offices").update({ settings }).eq("id", officeId);
  if (error) return fail("Não foi possível salvar.");
  return { ok: true };
}

const schemaControle = z.object({
  ativo: z.boolean(),
  /** null = sócios (padrão) */
  pessoas: z.array(z.string().uuid()).max(50).nullable(),
  hora: z.number().int().refine((h) => (HORAS_CONTROLE as readonly number[]).includes(h), "Horário inválido."),
});

/** Escritório › Preferências › Controle de prazos. */
export async function salvarControlePrazos(input: unknown): Promise<R> {
  const r = await ctxEscrita("preferencias.editar", "alterar preferências do escritório");
  if ("erro" in r) return r.erro!;
  const { ctx } = r;
  const p = schemaControle.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Valores inválidos.");
  let pessoas = p.data.pessoas;
  if (pessoas) {
    pessoas = [...new Set(pessoas)];
    if (pessoas.length) {
      const { data, error } = await ctx.supabase.from("office_members").select("user_id").eq("office_id", ctx.office.id).in("user_id", pessoas);
      if (error) return fail("Não foi possível conferir a equipe. Tente de novo.");
      const da = new Set(((data ?? []) as { user_id: string }[]).map((m) => m.user_id));
      if (pessoas.some((u) => !da.has(u))) return fail("Escolha só pessoas da equipe.");
    }
    if (p.data.ativo && !pessoas.length) return fail("Escolha ao menos uma pessoa, ou volte para \"Sócios\".");
  }
  const valor = { ativo: p.data.ativo, pessoas, hora: p.data.hora };
  const res = await gravarBloco(ctx.office.id, "controle_prazos", valor);
  if (!res.ok) return res;
  await logActivity(ctx.office.id, ctx.user.id, "office.settings", "office", ctx.office.id, { controle_prazos: { ativo: valor.ativo, pessoas: pessoas?.length ?? "socios", hora: valor.hora } });
  revalidatePath("/app/escritorio");
  return { ok: true };
}

const schemaParado = z.object({
  ativo: z.boolean(),
  dias: z.number().int().refine((d) => (DIAS_PARADO as readonly number[]).includes(d), "Limite inválido."),
});

/** Escritório › Preferências › Processo parado. */
export async function salvarProcessoParado(input: unknown): Promise<R> {
  const r = await ctxEscrita("preferencias.editar", "alterar preferências do escritório");
  if ("erro" in r) return r.erro!;
  const { ctx } = r;
  const p = schemaParado.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Valores inválidos.");
  const res = await gravarBloco(ctx.office.id, "processo_parado", p.data);
  if (!res.ok) return res;
  await logActivity(ctx.office.id, ctx.user.id, "office.settings", "office", ctx.office.id, { processo_parado: p.data });
  revalidatePath("/app/escritorio");
  return { ok: true };
}

const schemaPrefs = z.object({
  aviso_controle_push: z.boolean(), aviso_controle_email: z.boolean(),
  aviso_parado_push: z.boolean(), aviso_parado_email: z.boolean(),
});

/** Preferências pessoais dos avisos de controle e de processo parado (profiles.prefs da própria pessoa). */
export async function salvarPrefsAvisosEquipe(input: unknown): Promise<R> {
  let ctx: Awaited<ReturnType<typeof requireOffice>>;
  try { ctx = await requireOffice(); } catch { return fail("Sessão expirada. Entre de novo."); }
  if ((ctx as { preview?: unknown }).preview) return fail(PREVIEW_BLOCKED_MSG);
  const p = schemaPrefs.safeParse(input);
  if (!p.success) return fail("Valores inválidos.");
  const { data: cur, error: rErr } = await ctx.supabase.from("profiles").select("prefs").eq("id", ctx.user.id).maybeSingle();
  if (rErr) return fail("Preferências indisponíveis: atualização do banco pendente.");
  const prefs = { ...((cur?.prefs ?? {}) as Record<string, unknown>), ...p.data };
  const { error } = await ctx.supabase.from("profiles").update({ prefs }).eq("id", ctx.user.id);
  if (error) return fail("Não foi possível salvar.");
  revalidatePath("/app/escritorio");
  return { ok: true };
}

/**
 * Silencia (dias = 30, 60, 90 ou 180) ou volta a avisar (dias = null) o aviso de processo parado de um processo.
 * Processo de outro escritório: "não encontrado". Sem a coluna (migração pendente): mensagem clara.
 */
export async function silenciarProcessoParado(processId: string, dias: number | null): Promise<R> {
  const r = await ctxEscrita("processo.silenciar_parado", "silenciar o aviso de processo parado");
  if ("erro" in r) return r.erro!;
  const { ctx } = r;
  if (!z.string().uuid().safeParse(processId).success) return fail("Processo não encontrado.");
  if (dias !== null && !(SILENCIAR_DIAS as readonly number[]).includes(dias)) return fail("Escolha por quantos dias.");
  const { data: proc } = await ctx.supabase.from("processes").select("id").eq("id", processId).eq("office_id", ctx.office.id).maybeSingle();
  if (!proc) return fail("Processo não encontrado.");
  const ate = dias === null ? null : silenciarAte(hojeBR(), dias);
  const admin = createAdminClient(); // permissão e escritório conferidos acima
  const { error } = await admin.from("processes")
    .update({ parado_silenciado_ate: ate, parado_silenciado_por: dias === null ? null : ctx.user.id, parado_silenciado_em: dias === null ? null : new Date().toISOString() })
    .eq("id", processId).eq("office_id", ctx.office.id);
  if (error) return fail(/parado_silenciado/.test(error.message) ? "Disponível após a atualização do sistema." : "Não foi possível salvar.");
  await logActivity(ctx.office.id, ctx.user.id, "process.parado_silenciado", "process", processId, { ate });
  revalidatePath(`/app/processos/${processId}`);
  return { ok: true };
}
