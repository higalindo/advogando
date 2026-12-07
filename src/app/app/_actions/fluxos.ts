"use server";
/**
 * Fluxos de trabalho por tipo de ato (item 3.2): ações da tela Escritório › Fluxos de trabalho
 * (salvar, ligar/desligar, excluir modelo) e do aviso do Board (o que fazer com as tarefas quando o
 * prazo muda ou é dispensado). Todas devolvem { ok } e nunca lançam.
 * Regras puras em src/lib/fluxos.ts; banco em src/lib/fluxos-servidor.ts e na migração 20261215000500_1.
 */
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { can, type Perm } from "@/lib/permissions";
import { hojeBR } from "@/lib/sync";
import { MODELOS_SUGERIDOS, dataAncora, linhaDoModelo, reajustarDatas, validarModelo, type Ancora } from "@/lib/fluxos";
import { feriadosDoTribunal, prazoParaReajuste, semMigracao } from "@/lib/fluxos-servidor";

type Fail = { ok: false; error: string; field?: string };
type R = { ok: true } | Fail;
const fail = (error: string, field?: string): Fail => (field ? { ok: false, error, field } : { ok: false, error });
const uuid = z.string().uuid();

const BLOCKED: Fail = { ok: false, error: "Seu escritório está em modo leitura. Assine um plano para continuar editando." };
const bloqueio = (ctx: { preview?: unknown }): Fail => (ctx.preview ? { ok: false, error: PREVIEW_BLOCKED_MSG } : BLOCKED);
async function ctxWithAccess() {
  const ctx = await requireOffice();
  return { ...ctx, blocked: !officeHasAccess(ctx.office) };
}
type Ctx = Awaited<ReturnType<typeof requireOffice>>;
const isSocio = (ctx: Ctx) => ctx.role === "owner" || ctx.role === "admin";
async function pode(ctx: Ctx, perm: Perm) {
  return isSocio(ctx) || (await can(ctx, perm));
}

const SEM_EDITAR = "Sua função não cria nem muda fluxos de trabalho. Fale com um(a) sócio(a).";
const SEM_MIGRACAO = "Os fluxos de trabalho ainda não estão disponíveis neste escritório. Tente de novo mais tarde.";

/** Executa a ação devolvendo { ok:false } em vez de lançar. */
async function safe<T>(nome: string, fn: () => Promise<T | Fail>): Promise<T | Fail> {
  try {
    return await fn();
  } catch (e) {
    unstable_rethrow(e);
    console.error(`fluxos.${nome}`, (e as Error).message);
    return fail("Não foi possível concluir agora. Tente de novo.");
  }
}

async function idsDaEquipe(ctx: Ctx) {
  const { data } = await ctx.supabase.from("office_members").select("user_id").eq("office_id", ctx.office.id).limit(1000);
  return (data ?? []).map((m) => String(m.user_id));
}

const revalidar = () => { revalidatePath("/app/escritorio"); revalidatePath("/app/board"); };

export type FluxoInput = {
  id?: string | null;
  /** Ao salvar um modelo sugerido pela primeira vez. */
  sugestaoKey?: string | null;
  nome: string; ativo: boolean; gatilhoAto: string; gatilhoCategoria: string | null; ancora: Ancora;
  passos: { titulo: string; dias: number | string; responsavel: string; pessoa: string | null; coluna: string; checklist: string[] | string; prioridade: string }[];
};

/** Cria ou altera um modelo. Exige "fluxos.editar". */
export async function salvarFluxo(input: FluxoInput): Promise<{ ok: true; id: string } | Fail> {
  return safe("salvar", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await pode(ctx, "fluxos.editar"))) return fail(SEM_EDITAR);
    const v = validarModelo(input, await idsDaEquipe(ctx));
    if (!v.ok) return v;
    const id = input?.id ?? null;
    if (id && !uuid.safeParse(id).success) return fail("Fluxo não encontrado.");
    const sugestao = !id && typeof input?.sugestaoKey === "string" && MODELOS_SUGERIDOS.some((s) => s.sugestaoKey === input.sugestaoKey) ? input.sugestaoKey : null;
    const linha = linhaDoModelo({ ...v.modelo, sugestaoKey: sugestao });

    if (id) {
      const { sugestao_key: _s, ...semChave } = linha;
      const { data, error } = await ctx.supabase.from("fluxo_modelos").update({ ...semChave, updated_by: ctx.user.id })
        .eq("id", id).eq("office_id", ctx.office.id).is("excluido_em", null).select("id");
      if (error) return fail(semMigracao(error) ? SEM_MIGRACAO : "Não foi possível salvar o fluxo.");
      if (!data?.length) return fail("Fluxo não encontrado. Atualize a página.");
      await logActivity(ctx.office.id, ctx.user.id, "fluxo.salvo", "fluxo", id, { nome: v.modelo.nome, ativo: v.modelo.ativo });
      revalidar();
      return { ok: true as const, id };
    }
    const { data, error } = await ctx.supabase.from("fluxo_modelos")
      .insert({ ...linha, office_id: ctx.office.id, created_by: ctx.user.id, updated_by: ctx.user.id }).select("id").single();
    if (error?.code === "23505") return fail("Este modelo sugerido já foi salvo. Atualize a página.");
    if (error || !data) return fail(semMigracao(error) ? SEM_MIGRACAO : "Não foi possível salvar o fluxo.");
    await logActivity(ctx.office.id, ctx.user.id, "fluxo.criado", "fluxo", String(data.id), { nome: v.modelo.nome, ativo: v.modelo.ativo, sugestao });
    revalidar();
    return { ok: true as const, id: String(data.id) };
  });
}

/**
 * Liga ou desliga um modelo. Para um sugerido ainda não salvo (`sugestaoKey`), salva com os passos
 * sugeridos. Exige "fluxos.editar".
 */
export async function ligarFluxo(ref: { id?: string | null; sugestaoKey?: string | null }, ativo: boolean): Promise<{ ok: true; id: string } | Fail> {
  return safe("ligar", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await pode(ctx, "fluxos.editar"))) return fail(SEM_EDITAR);
    if (ref?.id) {
      if (!uuid.safeParse(ref.id).success) return fail("Fluxo não encontrado.");
      const { data, error } = await ctx.supabase.from("fluxo_modelos").update({ ativo: !!ativo, updated_by: ctx.user.id })
        .eq("id", ref.id).eq("office_id", ctx.office.id).is("excluido_em", null).select("id, nome");
      if (error) return fail(semMigracao(error) ? SEM_MIGRACAO : "Não foi possível mudar o fluxo.");
      if (!data?.length) return fail("Fluxo não encontrado. Atualize a página.");
      await logActivity(ctx.office.id, ctx.user.id, ativo ? "fluxo.ligado" : "fluxo.desligado", "fluxo", ref.id, { nome: String(data[0].nome) });
      revalidar();
      return { ok: true as const, id: ref.id };
    }
    const s = MODELOS_SUGERIDOS.find((m) => m.sugestaoKey === ref?.sugestaoKey);
    if (!s) return fail("Modelo sugerido não encontrado.");
    const { resumo: _r, ...modelo } = s;
    const { data, error } = await ctx.supabase.from("fluxo_modelos")
      .insert({ ...linhaDoModelo({ ...modelo, ativo: !!ativo }), office_id: ctx.office.id, created_by: ctx.user.id, updated_by: ctx.user.id })
      .select("id").single();
    if (error?.code === "23505") return fail("Este modelo sugerido já foi salvo. Atualize a página.");
    if (error || !data) return fail(semMigracao(error) ? SEM_MIGRACAO : "Não foi possível ligar o fluxo.");
    await logActivity(ctx.office.id, ctx.user.id, ativo ? "fluxo.ligado" : "fluxo.criado", "fluxo", String(data.id), { nome: s.nome, sugestao: s.sugestaoKey });
    revalidar();
    return { ok: true as const, id: String(data.id) };
  });
}

/** Tira o modelo da lista (exclusão lógica). As tarefas já criadas ficam no Board. */
export async function excluirFluxo(id: string): Promise<R> {
  return safe("excluir", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await pode(ctx, "fluxos.editar"))) return fail(SEM_EDITAR);
    if (!uuid.safeParse(id).success) return fail("Fluxo não encontrado.");
    const { data, error } = await ctx.supabase.from("fluxo_modelos")
      .update({ excluido_em: new Date().toISOString(), ativo: false, updated_by: ctx.user.id })
      .eq("id", id).eq("office_id", ctx.office.id).is("excluido_em", null).select("id, nome");
    if (error) return fail(semMigracao(error) ? SEM_MIGRACAO : "Não foi possível excluir o fluxo.");
    if (!data?.length) return fail("Fluxo não encontrado. Atualize a página.");
    await logActivity(ctx.office.id, ctx.user.id, "fluxo.excluido", "fluxo", id, { nome: String(data[0].nome) });
    revalidar();
    return { ok: true as const };
  });
}

export type DecisaoFluxo = "ajustar" | "manter" | "arquivar";

/**
 * O prazo mudou (ou foi dispensado) depois de o fluxo criar as tarefas:
 *  - "ajustar": recalcula as datas das tarefas ainda abertas a partir do novo vencimento/meta;
 *  - "manter": deixa as tarefas como estão;
 *  - "arquivar": arquiva as tarefas abertas (dá para restaurar em Tarefas › Arquivadas).
 * Exige mexer em tarefas de outras pessoas ("tarefa.editar" + "tarefa.outros", ou "fluxos.editar").
 */
export async function decidirFluxo(execucaoId: string, acao: DecisaoFluxo): Promise<{ ok: true; tarefas: number } | Fail> {
  return safe("decidir", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!uuid.safeParse(execucaoId).success) return fail("Fluxo não encontrado.");
    if (acao !== "ajustar" && acao !== "manter" && acao !== "arquivar") return fail("Escolha o que fazer com as tarefas.");
    if (!(await pode(ctx, "tarefa.editar")) || !((await pode(ctx, "tarefa.outros")) || (await pode(ctx, "fluxos.editar")))) {
      return fail("Sua função não muda tarefas de outras pessoas. Peça a quem cuida do prazo.");
    }
    const { data: ex, error: exErr } = await ctx.supabase.from("fluxo_execucoes")
      .select("id, deadline_id, ancora, base_data, pendente, modelo_nome").eq("id", execucaoId).eq("office_id", ctx.office.id).maybeSingle();
    if (exErr) return fail(semMigracao(exErr) ? SEM_MIGRACAO : "Não foi possível ler o fluxo.");
    if (!ex) return fail("Fluxo não encontrado.");
    if (!ex.pendente) return { ok: true as const, tarefas: 0 }; // outra pessoa já decidiu
    if (acao === "arquivar" && ex.pendente !== "dispensa") return fail("Só dá para arquivar as tarefas quando o prazo foi dispensado.");
    if (acao === "ajustar" && ex.pendente !== "reajuste") return fail("O prazo foi dispensado: não há nova data para ajustar.");

    const deadlineId = String(ex.deadline_id);
    const ancora: Ancora = ex.ancora === "meta" ? "meta" : "fim";
    const prazo = await prazoParaReajuste(ctx.supabase, ctx.office.id, deadlineId);
    const novaBase = prazo?.dataFim ? dataAncora(ancora, { dataFim: prazo.dataFim, metaInterna: prazo.metaInterna }) : null;

    const { data: ligs } = await ctx.supabase.from("fluxo_tarefas").select("task_id, dias, tasks(id, col, due_date, archived_at)")
      .eq("execucao_id", execucaoId).eq("office_id", ctx.office.id).limit(100);
    const tarefas = (ligs ?? []).flatMap((l) => {
      const t = (Array.isArray(l.tasks) ? l.tasks[0] : l.tasks) as { id: string; col: string; due_date: string | null; archived_at: string | null } | null;
      return t && !t.archived_at ? [{ id: String(t.id), dias: Number(l.dias), due: t.due_date, concluida: t.col === "feito" }] : [];
    });

    let mexidas = 0;
    if (acao === "ajustar") {
      if (!prazo?.dataFim || !novaBase || (prazo.status !== "sugerido" && prazo.status !== "confirmado")) return fail("O prazo não está mais em aberto. Atualize a página.");
      const mudancas = reajustarDatas({ tarefas, ancora, prazo: { dataFim: prazo.dataFim, metaInterna: prazo.metaInterna }, feriados: await feriadosDoTribunal(prazo.tribunal), hoje: hojeBR() });
      for (const m of mudancas) {
        const { error } = await ctx.supabase.from("tasks").update({ due_date: m.para }).eq("id", m.id).eq("office_id", ctx.office.id).neq("col", "feito");
        if (!error) mexidas++;
      }
    } else if (acao === "arquivar") {
      const abertas = tarefas.filter((t) => !t.concluida).map((t) => t.id);
      if (abertas.length) {
        const { data, error } = await ctx.supabase.from("tasks").update({ archived_at: new Date().toISOString(), archived_by: ctx.user.id })
          .in("id", abertas).eq("office_id", ctx.office.id).is("archived_at", null).neq("col", "feito").select("id");
        if (error) return fail("Não foi possível arquivar as tarefas.");
        mexidas = data?.length ?? 0;
      }
    }

    const { error: upErr } = await ctx.supabase.from("fluxo_execucoes").update({
      pendente: null, pendente_desde: null, decisao: acao, decidido_por: ctx.user.id, decidido_em: new Date().toISOString(),
      ...(novaBase && acao !== "arquivar" ? { base_data: novaBase } : {}),
    }).eq("id", execucaoId).eq("office_id", ctx.office.id);
    if (upErr) return fail("Não foi possível registrar a decisão.");
    await logActivity(ctx.office.id, ctx.user.id, `fluxo.${acao}`, "deadline", deadlineId, { modelo: String(ex.modelo_nome), tarefas: mexidas });
    revalidatePath("/app", "layout");
    return { ok: true as const, tarefas: mexidas };
  });
}
