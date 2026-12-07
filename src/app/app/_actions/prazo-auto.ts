"use server";
/**
 * Modo dos prazos das publicações (offices.settings.prazos_publicacao, src/lib/prazos-modo.ts):
 *  - escolherModoPrazos: a pergunta do 1º acesso ("confirmar" cada prazo ou "automatico");
 *  - Manter / Descartar os prazos agendados automaticamente que ainda ninguém revisou (tela Hoje),
 *    um a um ou em lote (até 30).
 * Manter e Descartar reusam o núcleo de actions.ts (manterDeadlineAuto / discardDeadlineAuto), com as
 * mesmas checagens de permissão, escritório e modo leitura. Todas devolvem { ok } e nunca lançam.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { can, type Perm } from "@/lib/permissions";
import { colunaAutoAusente, modoPrazos, motivoDescarteValido, type ModoPrazos, type MotivoDescarteAuto, type PrazosPublicacaoConfig } from "@/lib/prazos-modo";
import { manterDeadlineAuto, discardDeadlineAuto } from "../actions";
import { ligarFluxo } from "./fluxos";
import { MODELOS_SUGERIDOS } from "@/lib/fluxos";

type Fail = { ok: false; error: string };
type R = { ok: true } | Fail;
type RLote = { ok: true; feitos: number; falhas: number } | Fail;
const fail = (error: string): Fail => ({ ok: false, error });

const BLOCKED: Fail = { ok: false, error: "Seu escritório está em modo leitura. Assine um plano para continuar editando." };
type Ctx = Awaited<ReturnType<typeof requireOffice>>;
const bloqueio = (ctx: Ctx): Fail => (ctx.preview ? { ok: false, error: PREVIEW_BLOCKED_MSG } : BLOCKED);
const isSocio = (ctx: Ctx) => ctx.role === "owner" || ctx.role === "admin";
async function pode(ctx: Ctx, perm: Perm) {
  return isSocio(ctx) || (await can(ctx, perm));
}

/** redirect()/notFound() do Next lançam erros com digest "NEXT_...": não podem ser engolidos. */
function rethrowNext(e: unknown) {
  const digest = (e as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
}

/* ---------- Escolha do modo ---------- */

const escolhaSchema = z.object({
  modo: z.enum(["confirmar", "automatico"]),
  adiado: z.boolean().optional(),
  entendo: z.boolean().optional(),
  /** Só na tela do 1º acesso: com "automatico", liga também os fluxos de trabalho sugeridos. */
  ligarFluxos: z.boolean().optional(),
});

/**
 * Grava o modo do escritório. "automatico" exige sócio ou (preferencias.editar + prazo.confirmar) e
 * `entendo === true`; "confirmar" exige sócio ou preferencias.editar. `adiado` ("Decidir depois") só com "confirmar".
 * Preserva os outros blocos de offices.settings (lê o atual pela service role, como updateOfficeSettingsBlock).
 */
export async function escolherModoPrazos(input: { modo: ModoPrazos; adiado?: boolean; entendo?: boolean; ligarFluxos?: boolean }): Promise<R> {
  try {
    const p = escolhaSchema.safeParse(input ?? {});
    if (!p.success) return fail("Escolha como os prazos das publicações entram na Agenda.");
    const { modo, adiado, entendo, ligarFluxos } = p.data;
    if (adiado && modo !== "confirmar") return fail("\"Decidir depois\" mantém a confirmação de cada prazo.");
    const ctx = await requireOffice();
    if (ctx.preview || !officeHasAccess(ctx.office)) return bloqueio(ctx);
    const socio = isSocio(ctx);
    if (!socio && !(await can(ctx, "preferencias.editar"))) return fail("Sua função não altera as preferências do escritório. Peça a um(a) sócio(a).");
    if (modo === "automatico") {
      if (!socio && !(await can(ctx, "prazo.confirmar"))) return fail("Sua função não confirma prazos, então não pode ligar o agendamento automático.");
      if (entendo !== true) return fail("Marque que entendeu como funciona o agendamento automático.");
    }
    const admin = createAdminClient(); // permissão conferida acima
    if (modo === "automatico") {
      // Sem a migração 20261217000100_1 (deadlines.auto_agendado) o automático não funciona: não liga.
      const { error: colErr } = await admin.from("deadlines").select("auto_agendado").limit(1);
      if (colErr) return fail(colunaAutoAusente(colErr) ? "Recurso ainda não disponível: atualização do banco pendente. Tente mais tarde." : "Não foi possível salvar.");
    }
    const { data: cur, error: rErr } = await admin.from("offices").select("settings").eq("id", ctx.office.id).maybeSingle();
    if (rErr) return fail("Preferências indisponíveis: atualização do banco pendente.");
    const atual = (cur?.settings && typeof cur.settings === "object" && !Array.isArray(cur.settings) ? cur.settings : {}) as Record<string, unknown>;
    const bloco: PrazosPublicacaoConfig = {
      modo, escolhido_em: new Date().toISOString(), escolhido_por: ctx.user.id,
      ...(adiado ? { adiado: true } : {}),
    };
    const { error } = await admin.from("offices").update({ settings: { ...atual, prazos_publicacao: bloco } }).eq("id", ctx.office.id);
    if (error) return fail("Não foi possível salvar.");
    await logActivity(ctx.office.id, ctx.user.id, "office.prazos_modo", "office", ctx.office.id, { modo, de: modoPrazos(atual), ...(adiado ? { adiado: true } : {}) });
    // 1º acesso com agendamento automático: os fluxos sugeridos (tarefas no Board ao Manter/Confirmar) já vêm ligados.
    // Cada um confere a própria permissão (fluxos.editar); sugestão já salva antes fica como está.
    if (modo === "automatico" && ligarFluxos) {
      for (const sug of MODELOS_SUGERIDOS) {
        try { await ligarFluxo({ sugestaoKey: sug.sugestaoKey }, true); } catch { /* um fluxo que falha não desfaz a escolha */ }
      }
    }
    revalidatePath("/app", "layout");
    return { ok: true };
  } catch (e) {
    rethrowNext(e);
    console.error("prazo-auto.escolherModoPrazos", (e as Error)?.message);
    return fail("Algo deu errado. Tente de novo em instantes.");
  }
}

/* ---------- Manter / Descartar ---------- */

/** Manter um prazo agendado automaticamente (exige prazo.confirmar). Já mantido: ok, sem mudar nada. */
export async function manterPrazoAuto(id: string): Promise<R> {
  try {
    return await manterDeadlineAuto(id);
  } catch (e) {
    rethrowNext(e);
    console.error("prazo-auto.manterPrazoAuto", (e as Error)?.message);
    return fail("Não foi possível manter este prazo.");
  }
}

/** Descartar um prazo agendado automaticamente, com o motivo (exige prazo.descartar). */
export async function descartarPrazoAuto(id: string, motivo: MotivoDescarteAuto): Promise<R> {
  try {
    if (!motivoDescarteValido(motivo)) return fail("Escolha o motivo do descarte.");
    return await discardDeadlineAuto(id, motivo);
  } catch (e) {
    rethrowNext(e);
    console.error("prazo-auto.descartarPrazoAuto", (e as Error)?.message);
    return fail("Não foi possível descartar este prazo.");
  }
}

const LOTE_MAX = 30;
const loteSchema = z.array(z.string().uuid()).min(1).max(LOTE_MAX);

/** Valida o lote (até 30 ids, sem repetidos) e confere acesso e permissão antes de rodar um a um. */
async function prepararLote(ids: string[], perm: Perm, semPerm: string): Promise<{ ok: true; ids: string[]; ctx: Ctx } | Fail> {
  const unicos = Array.isArray(ids) ? [...new Set(ids)] : [];
  if (unicos.length > LOTE_MAX) return fail(`Selecione no máximo ${LOTE_MAX} prazos por vez.`);
  const p = loteSchema.safeParse(unicos);
  if (!p.success) return fail("Selecione ao menos um prazo.");
  const ctx = await requireOffice();
  if (!officeHasAccess(ctx.office)) return bloqueio(ctx);
  if (!(await pode(ctx, perm))) return fail(semPerm);
  return { ok: true, ids: p.data, ctx };
}

async function rodarLote(ids: string[], fn: (id: string) => Promise<R>) {
  let feitos = 0;
  let falhas = 0;
  // Um por vez: cada um marca a publicação, roda o fluxo de trabalho e registra a atividade.
  for (const id of ids) {
    try {
      const r = await fn(id);
      if (r.ok) feitos++; else falhas++;
    } catch (e) {
      rethrowNext(e);
      falhas++;
    }
  }
  return { feitos, falhas };
}

export async function manterPrazosAutoEmLote(ids: string[]): Promise<RLote> {
  try {
    const pre = await prepararLote(ids, "prazo.confirmar", "Sua função não confirma prazos.");
    if (!pre.ok) return pre;
    const { feitos, falhas } = await rodarLote(pre.ids, manterDeadlineAuto);
    if (feitos) await logActivity(pre.ctx.office.id, pre.ctx.user.id, "deadline.auto_mantido_lote", "deadline", undefined, { ids: pre.ids, feitos, falhas });
    return { ok: true, feitos, falhas };
  } catch (e) {
    rethrowNext(e);
    console.error("prazo-auto.manterPrazosAutoEmLote", (e as Error)?.message);
    return fail("Não foi possível manter os prazos agora.");
  }
}

export async function descartarPrazosAutoEmLote(ids: string[], motivo: MotivoDescarteAuto): Promise<RLote> {
  try {
    if (!motivoDescarteValido(motivo)) return fail("Escolha o motivo do descarte.");
    const pre = await prepararLote(ids, "prazo.descartar", "Sua função não descarta prazo.");
    if (!pre.ok) return pre;
    const { feitos, falhas } = await rodarLote(pre.ids, (id) => discardDeadlineAuto(id, motivo));
    if (feitos) await logActivity(pre.ctx.office.id, pre.ctx.user.id, "deadline.auto_descartado_lote", "deadline", undefined, { ids: pre.ids, motivo, feitos, falhas });
    return { ok: true, feitos, falhas };
  } catch (e) {
    rethrowNext(e);
    console.error("prazo-auto.descartarPrazosAutoEmLote", (e as Error)?.message);
    return fail("Não foi possível descartar os prazos agora.");
  }
}
