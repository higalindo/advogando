"use server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { appUrl } from "@/lib/site";
import { caminhoDeRetorno } from "@/lib/cadastro";
import { revalidatePath } from "next/cache";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { calcularPrazo, fromISO, toISO, isRecesso, type Holiday } from "@/lib/prazos";
import { META_DIAS_PADRAO } from "@/lib/meta-interna";
import { holidaysFor, hojeBR, syncDjen, syncProcessoPorNumero } from "@/lib/sync";
import { validarOab } from "@/lib/oab";
import { decidirInclusaoOab, reservarTesteOab, liberarTesteOab, OAB_CORRIDA_MSG } from "@/lib/teste-oab";
import { isValidCNJ, maskCNJ, tribunalFromCNJ } from "@/lib/cnj";
import { validarDocumento, onlyDigits, normalizeBusca, formatDoc } from "@/lib/doc";
import { UFS } from "@/lib/plans";
import { sha256 } from "@/lib/security";
import { setOnboardingStep } from "@/lib/onboarding";
import { recusaPausarOab } from "@/lib/oab-permanencia-servidor";
import { sendPush } from "@/lib/push";
import { can, type Perm } from "@/lib/permissions";
import { aplicarFluxoAoConfirmar } from "@/lib/fluxos-servidor";
import { colunaAutoAusente, motivoDescarteValido, type MotivoDescarteAuto } from "@/lib/prazos-modo";

type Fail = { ok: false; error: string; field?: string };
type R = { ok: true } | Fail;
const fail = (error: string, field?: string): Fail => (field ? { ok: false, error, field } : { ok: false, error });
const uuid = z.string().uuid();

// Erros lançados em server actions chegam genéricos ao navegador em produção; por isso devolvemos { ok:false }.
const BLOCKED: Fail = { ok: false, error: "Seu escritório está em modo leitura. Assine um plano para continuar editando." };
const bloqueio = (ctx: { preview?: unknown }): Fail => (ctx.preview ? { ok: false, error: PREVIEW_BLOCKED_MSG } : BLOCKED);
async function ctxWithAccess() {
  const ctx = await requireOffice();
  return { ...ctx, blocked: !officeHasAccess(ctx.office) };
}
type Ctx = Awaited<ReturnType<typeof requireOffice>>;

/** Sócio = titular (owner) ou administrador (admin). Só eles confirmam e dão baixa em prazo. */
const isSocio = (ctx: Ctx) => ctx.role === "owner" || ctx.role === "admin";

/**
 * Permissão por função (src/lib/permissions.ts). Sócio (titular ou admin) sempre pode;
 * os demais dependem da função e das exceções da pessoa.
 */
async function pode(ctx: Ctx, perm: Perm) {
  return isSocio(ctx) || (await can(ctx, perm));
}
const SEM_PERMISSAO = "Sua função não permite isso. Peça a um(a) sócio(a).";

/** Meta interna do escritório em dias úteis (offices.meta_dias; sem a coluna, META_DIAS_PADRAO). */
function metaDias(ctx: Ctx) {
  const n = ctx.office.meta_dias;
  return Number.isInteger(n) && n >= 0 && n <= 10 ? n : META_DIAS_PADRAO;
}

/** Data ISO (yyyy-mm-dd) que existe no calendário. */
const isISODate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && toISO(fromISO(s)) === s;

/** Postgres/PostgREST: coluna inexistente (migração ainda não aplicada). */
const missingColumn = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42703" || e.code === "PGRST204" || /column .* does not exist|could not find .* column/i.test(e.message ?? ""));

/** Postgres/PostgREST: tabela inexistente (migração ainda não aplicada). */
const missingTable = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42P01" || e.code === "PGRST205" || /relation .* does not exist|could not find the table/i.test(e.message ?? ""));

/** RLS recusou a escrita (ex.: pessoa sem acesso ao financeiro). */
const rlsDenied = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42501" || /row-level security/i.test(e.message ?? ""));

/**
 * Valor em reais digitado pelo usuário → centavos.
 * Aceita "1.234,56", "1234,56", "1234.56", "R$ 1.234" e "1234". Devolve NaN se não entender.
 */
function reaisParaCentavos(input: string) {
  let s = String(input ?? "").replace(/R\$|\s/gi, "");
  if (!s || !/^[\d.,]+$/.test(s)) return NaN;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (!/^\d+\.\d{1,2}$/.test(s)) s = s.replace(/\./g, ""); // ponto como milhar
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(Number(s) * 100);
}

/** Meta interna: N dias úteis antes do fatal (mesma regra do motor: fim de semana, feriado e recesso não contam). */
function metaFromFim(fimISO: string, holidays: Holiday[], n: number, inicioISO?: string | null) {
  const hs = new Set(holidays.map((h) => h.day));
  let meta = fromISO(fimISO);
  for (let k = 0; k < n; ) {
    meta = new Date(meta.getTime() - 86_400_000);
    const dow = meta.getUTCDay();
    if (dow !== 0 && dow !== 6 && !hs.has(toISO(meta)) && !isRecesso(meta)) k++;
  }
  if (inicioISO && meta < fromISO(inicioISO)) meta = fromISO(inicioISO);
  return toISO(meta);
}

/** Garante que um id referenciado pertence ao escritório atual. */
async function belongs(ctx: Ctx, table: "clients" | "publications" | "processes" | "oabs" | "deadlines" | "tasks", id: string) {
  if (!uuid.safeParse(id).success) return false;
  const { data } = await ctx.supabase.from(table).select("id").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  return !!data;
}
async function isMember(ctx: Ctx, userId: string) {
  if (!uuid.safeParse(userId).success) return false;
  const { data } = await ctx.supabase.from("office_members").select("user_id").eq("office_id", ctx.office.id).eq("user_id", userId).maybeSingle();
  return !!data;
}

/** Avisa (sino + push) os sócios do escritório, exceto quem fez a ação. Nunca lança. */
async function notifySocios(ctx: Ctx, title: string, body: string, link: string) {
  try {
    const admin = createAdminClient();
    const { data: socios } = await admin.from("office_members").select("user_id").eq("office_id", ctx.office.id).in("role", ["owner", "admin"]);
    const ids = (socios ?? []).map((m) => String(m.user_id)).filter((u) => u !== ctx.user.id);
    if (!ids.length) return;
    await admin.from("notifications").insert(ids.map((user_id) => ({ user_id, office_id: ctx.office.id, title, body, link })));
    await sendPush(ids, { title, body, url: link });
  } catch (e) {
    console.error("notifySocios", (e as Error).message);
  }
}

/** Liga ao processo todas as publicações/prazos do escritório com o mesmo número. */
async function linkProcess(ctx: Ctx, processId: string, numero: string) {
  const { data: pubs } = await ctx.supabase.from("publications").update({ process_id: processId })
    .eq("office_id", ctx.office.id).eq("numero_processo", numero).select("id");
  const ids = (pubs ?? []).map((p) => p.id);
  if (ids.length) {
    await ctx.supabase.from("deadlines").update({ process_id: processId }).eq("office_id", ctx.office.id).in("publication_id", ids);
    const { data: dls } = await ctx.supabase.from("deadlines").select("id").eq("office_id", ctx.office.id).in("publication_id", ids);
    const dlIds = (dls ?? []).map((d) => d.id);
    if (dlIds.length) await ctx.supabase.from("events").update({ process_id: processId }).eq("office_id", ctx.office.id).in("deadline_id", dlIds);
  }
}

/* ---------- Publicações e prazos ---------- */

export async function markPublicationRead(id: string, semProvidencia = false): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "pub.ver")) || !(await pode(ctx, "pub.triar"))) return fail(SEM_PERMISSAO);
  if (!uuid.safeParse(id).success) return fail("Publicação não encontrada.");
  const { data: upd, error } = await ctx.supabase.from("publications")
    .update({ status: semProvidencia ? "arquivada" : "lida", read_at: new Date().toISOString(), read_by: ctx.user.id })
    .eq("id", id).eq("office_id", ctx.office.id).select("id");
  if (error) return fail("Não foi possível marcar.");
  if (!upd?.length) return fail("Publicação não encontrada.");
  if (semProvidencia) await descartarPendentesDaPublicacao(ctx, id);
  await logActivity(ctx.office.id, ctx.user.id, semProvidencia ? "publication.dismissed" : "publication.read", "publication", id);
  revalidatePath("/app", "layout");
  return { ok: true };
}

/**
 * "Sem providência": descarta só os prazos "sugeridos" (a confirmar) da publicação e tira os eventos
 * provisórios deles da Agenda. Prazo agendado automaticamente (confirmado, com lembretes) NÃO é tocado:
 * ele só sai por descarte explícito com motivo (Descartar na tela Hoje, discardDeadlineAuto). Devolve os ids.
 */
async function descartarPendentesDaPublicacao(ctx: Ctx, publicationId: string): Promise<string[]> {
  const { data: sug } = await ctx.supabase.from("deadlines").update({ status: "descartado" })
    .eq("publication_id", publicationId).eq("office_id", ctx.office.id).eq("status", "sugerido").select("id");
  const ids = (sug ?? []).map((d) => String(d.id));
  // prazo descartado não pode continuar na Agenda
  if (ids.length) await ctx.supabase.from("events").delete().in("deadline_id", ids).eq("office_id", ctx.office.id);
  return ids;
}

/** Cadastra o processo a partir da publicação (número, tribunal e órgão pré-preenchidos). Não sobrescreve processo existente. */
/** `podeCriar = false`: só vincula a um processo já cadastrado; não cadastra um novo. */
async function ensureProcessFromPublication(ctx: Ctx, publicationId: string, podeCriar = true): Promise<{ ok: true; processId: string } | Fail> {
  const { data: p } = await ctx.supabase.from("publications").select("numero_processo, numero_processo_mask, tribunal, classe, orgao")
    .eq("id", publicationId).eq("office_id", ctx.office.id).maybeSingle();
  if (!p?.numero_processo) return fail("Publicação sem número de processo.");
  let { data: proc } = await ctx.supabase.from("processes").select("id").eq("office_id", ctx.office.id).eq("numero", p.numero_processo).maybeSingle();
  if (!proc) {
    if (!podeCriar) return fail("Sua função não cadastra processos. Peça a quem pode cadastrar este processo e depois confirme o prazo.");
    const ins = await ctx.supabase.from("processes")
      .insert({ office_id: ctx.office.id, numero: p.numero_processo, numero_mask: p.numero_processo_mask, tribunal: p.tribunal, classe: p.classe, orgao: p.orgao, responsible_id: ctx.user.id })
      .select("id").single();
    if (ins.error || !ins.data) return fail("Não foi possível cadastrar o processo.");
    proc = ins.data;
    await logActivity(ctx.office.id, ctx.user.id, "process.created", "process", proc.id, { from: "publication" });
    await setOnboardingStep(ctx.office.id, "processos");
  }
  await linkProcess(ctx, proc.id, p.numero_processo);
  return { ok: true, processId: proc.id };
}

export async function createProcessFromPublication(publicationId: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.criar")) || !(await pode(ctx, "pub.ver"))) return fail(SEM_PERMISSAO);
  if (!uuid.safeParse(publicationId).success) return fail("Publicação não encontrada.");
  const r = await ensureProcessFromPublication(ctx, publicationId);
  if (!r.ok) return r;
  revalidatePath("/app", "layout");
  return { ok: true };
}

export async function confirmDeadline(id: string, assignedTo?: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "prazo.confirmar"))) return fail("Sua função não confirma prazos. O prazo fica aguardando confirmação de quem tem essa permissão.");
  return confirmCore(ctx, id, assignedTo);
}

/**
 * "Cadastrar e confirmar": cadastra o processo da publicação de origem (se ainda não houver)
 * e confirma o prazo na mesma ação.
 */
export async function createProcessAndConfirmDeadline(deadlineId: string, assignedTo?: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "prazo.confirmar"))) return fail("Sua função não confirma prazos.");
  const { data: d } = await ctx.supabase.from("deadlines").select("id, process_id, publication_id, status")
    .eq("id", deadlineId).eq("office_id", ctx.office.id).maybeSingle();
  if (!d) return fail("Prazo não encontrado.");
  if (d.status !== "sugerido") return fail(naoConfirmavel(String(d.status)));
  if (!d.process_id) {
    if (!d.publication_id) return fail("Prazo sem publicação de origem. Cadastre o processo antes de confirmar.");
    // Cadastrar o processo exige processo.criar; se ele já existe, só vincula.
    const r = await ensureProcessFromPublication(ctx, d.publication_id, await pode(ctx, "processo.criar"));
    if (!r.ok) return r;
    await ctx.supabase.from("deadlines").update({ process_id: r.processId }).eq("id", deadlineId).eq("office_id", ctx.office.id).is("process_id", null);
    await ctx.supabase.from("events").update({ process_id: r.processId }).eq("deadline_id", deadlineId).eq("office_id", ctx.office.id).is("process_id", null);
  }
  return confirmCore(ctx, deadlineId, assignedTo);
}

/** Mensagem para quem tenta confirmar um prazo que não está mais "a confirmar". */
function naoConfirmavel(status: string) {
  return status === "cancelado" ? "Este prazo foi cancelado no DJEN e não pode ser confirmado."
    : status === "descartado" ? "Este prazo foi descartado."
    : status === "cumprido" ? "Este prazo já foi cumprido."
    : "Este prazo já foi confirmado.";
}

async function confirmCore(ctx: Ctx, id: string, assignedTo?: string): Promise<R> {
  if (!uuid.safeParse(id).success) return fail("Prazo não encontrado.");
  const { data: d } = await ctx.supabase.from("deadlines").select("id, title, data_fim, process_id, publication_id, status, assigned_to").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  if (!d) return fail("Prazo não encontrado.");
  // Sem responsável escolhido, mantém o que já estava no prazo (ex.: dono da OAB); senão, quem confirma.
  const atual = d.assigned_to ? String(d.assigned_to) : null;
  const who = assignedTo && (await isMember(ctx, assignedTo)) ? assignedTo : (atual ?? ctx.user.id);
  if (d.status !== "sugerido") return fail(naoConfirmavel(String(d.status)));
  if (!d.process_id) return fail("Cadastre o processo antes de confirmar o prazo.");
  // só confirma se ainda estiver "sugerido" (evita duplo clique gerar duas tarefas)
  const { data: upd } = await ctx.supabase.from("deadlines")
    .update({ status: "confirmado", confirmed_by: ctx.user.id, confirmed_at: new Date().toISOString(), assigned_to: who })
    .eq("id", id).eq("office_id", ctx.office.id).eq("status", "sugerido").select("id");
  if (!upd?.length) return fail("Este prazo já foi confirmado.");
  await posConfirmacao(ctx, { id, publication_id: d.publication_id ? String(d.publication_id) : null }, { assignedTo: who, acao: "deadline.confirmed" });
  return { ok: true };
}

/**
 * O que acontece depois que um prazo passa a valer (Confirmar, ou Manter um agendado automaticamente):
 * evento da Agenda deixa de ser provisório, a publicação fica "lida", etapa do onboarding, histórico
 * e fluxo de trabalho do tipo do ato. Interna (não é server action).
 */
async function posConfirmacao(
  ctx: Ctx,
  d: { id: string; publication_id: string | null },
  o: { assignedTo?: string; acao: string; meta?: Record<string, unknown> },
) {
  await ctx.supabase.from("events").update(o.assignedTo ? { provisional: false, assigned_to: o.assignedTo } : { provisional: false })
    .eq("deadline_id", d.id).eq("office_id", ctx.office.id);
  // O prazo aparece no Board pela própria tabela deadlines (etapas); não se cria mais tarefa ligada a prazo
  // (o gatilho tasks_sem_duplicar_prazo da 20261206000005 descartaria a linha de qualquer forma).
  if (d.publication_id) await ctx.supabase.from("publications").update({ status: "lida", read_at: new Date().toISOString(), read_by: ctx.user.id }).eq("id", d.publication_id).eq("office_id", ctx.office.id);
  await setOnboardingStep(ctx.office.id, "primeiro_prazo");
  await logActivity(ctx.office.id, ctx.user.id, o.acao, "deadline", d.id, o.meta);
  // Fluxo de trabalho do tipo do ato (Escritório › Fluxos de trabalho): cria as tarefas no Board.
  // Idempotente (uma execução por prazo) e nunca lança; sem modelo ligado, não faz nada.
  await aplicarFluxoAoConfirmar(ctx.supabase, { officeId: ctx.office.id, deadlineId: d.id, userId: ctx.user.id });
  revalidatePath("/app", "layout");
}

/**
 * "Manter" um prazo agendado automaticamente (modo automático, src/lib/prazos-modo.ts): marca como revisado
 * (revisado_em/revisado_por; confirmed_by fica com quem manteve, se estava vazio) e roda a pós-confirmação.
 * Idempotente: já mantido, ou não automático, devolve ok sem mudar nada. Não cadastra processo.
 * Use pelo contrato em ./_actions/prazo-auto (manterPrazoAuto).
 */
export async function manterDeadlineAuto(id: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "prazo.confirmar"))) return fail("Sua função não confirma prazos.");
  if (!uuid.safeParse(id).success) return fail("Prazo não encontrado.");
  const { data: d, error } = await ctx.supabase.from("deadlines")
    .select("id, status, publication_id, confirmed_by, auto_agendado, revisado_em")
    .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  if (error) return fail(colunaAutoAusente(error) ? "Recurso ainda não disponível: atualização do banco pendente." : "Não foi possível ler o prazo.");
  if (!d) return fail("Prazo não encontrado.");
  const status = String(d.status);
  if (status === "sugerido") return fail("Este prazo ainda está a confirmar. Use Confirmar.");
  if (status !== "confirmado") return fail(naoConfirmavel(status));
  if (!d.auto_agendado || d.revisado_em) return { ok: true };
  const agora = new Date().toISOString();
  const { data: upd, error: uErr } = await ctx.supabase.from("deadlines")
    .update({ revisado_em: agora, revisado_por: ctx.user.id, confirmed_by: d.confirmed_by ? String(d.confirmed_by) : ctx.user.id })
    .eq("id", id).eq("office_id", ctx.office.id).eq("status", "confirmado").eq("auto_agendado", true).is("revisado_em", null).select("id");
  if (uErr) return fail("Não foi possível manter o prazo.");
  if (!upd?.length) {
    // Outra pessoa agiu nesse meio-tempo: só é ok se ela também manteve; descartado não pode parecer mantido.
    const { data: agoraD } = await ctx.supabase.from("deadlines").select("status, revisado_em").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (agoraD?.status === "confirmado" && agoraD.revisado_em) return { ok: true };
    return fail("Este prazo foi descartado por outra pessoa. Atualize a página.");
  }
  await posConfirmacao(ctx, { id, publication_id: d.publication_id ? String(d.publication_id) : null }, { acao: "deadline.auto_mantido" });
  return { ok: true };
}

export async function markDeadlineDone(id: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "prazo.baixar"))) return fail("Sua função não dá baixa em prazo. Mova o prazo para a conferência no Board.");
  if (!uuid.safeParse(id).success) return fail("Prazo não encontrado.");
  const { data: upd, error } = await ctx.supabase.from("deadlines").update({ status: "cumprido", done_at: new Date().toISOString() })
    .eq("id", id).eq("office_id", ctx.office.id).in("status", ["sugerido", "confirmado"]).select("id");
  // P0001: regra do Board (conferência por outra pessoa antes da baixa) recusou; a mensagem já vem pronta.
  if (error?.code === "P0001" && error.message) return fail(error.message);
  if (error) return fail("Não foi possível marcar.");
  if (!upd?.length) return fail("Prazo não encontrado ou já baixado.");
  await ctx.supabase.from("tasks").update({ col: "feito" }).eq("deadline_id", id).eq("office_id", ctx.office.id);
  await logActivity(ctx.office.id, ctx.user.id, "deadline.done", "deadline", id);
  revalidatePath("/app", "layout");
  return { ok: true };
}

/**
 * Descarta um prazo (não vale para este caso). Tira da Agenda os eventos ligados e
 * apaga as tarefas abertas dele. Exige "prazo.descartar" em qualquer situação (sugerido ou
 * confirmado), a mesma regra que a tela usa para mostrar o botão.
 */
export async function discardDeadline(id: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  return discardCore(ctx, id);
}

/**
 * Descarte de um prazo agendado automaticamente, com o motivo (MOTIVOS_DESCARTE_AUTO) no histórico.
 * Mesmas regras de permissão de discardDeadline, mas o update é condicional: só descarta se o prazo ainda
 * for automático e não revisado (confirmado + auto_agendado + revisado_em nulo). Se outra pessoa já
 * manteve ou descartou, devolve erro e não mexe em eventos nem tarefas.
 * Use pelo contrato em ./_actions/prazo-auto (descartarPrazoAuto).
 */
export async function discardDeadlineAuto(id: string, motivo: MotivoDescarteAuto): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!motivoDescarteValido(motivo)) return fail("Escolha o motivo do descarte.", "motivo");
  return discardCore(ctx, id, motivo);
}

const AUTO_JA_DECIDIDO = "Este prazo já foi mantido ou descartado por outra pessoa. Atualize a página.";

async function discardCore(ctx: Ctx, id: string, motivoAuto?: MotivoDescarteAuto): Promise<R> {
  if (!uuid.safeParse(id).success) return fail("Prazo não encontrado.");
  const { data: d } = await ctx.supabase.from("deadlines").select("id, status, publication_id, explanation").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  if (!d) return fail("Prazo não encontrado.");
  if (!motivoAuto && d.status === "descartado") return { ok: true };
  if (!(await pode(ctx, "prazo.descartar"))) return fail(d.status === "sugerido" ? "Sua função não descarta prazo." : "Sua função não descarta prazo já confirmado.");
  if (motivoAuto) {
    // Descarte de automático: só se ainda estiver confirmado, automático e sem revisão (evita corrida com Manter).
    const { data: upd, error } = await ctx.supabase.from("deadlines").update({ status: "descartado" })
      .eq("id", id).eq("office_id", ctx.office.id).eq("status", "confirmado").eq("auto_agendado", true).is("revisado_em", null).select("id");
    if (error) return fail(colunaAutoAusente(error) ? "Recurso ainda não disponível: atualização do banco pendente." : "Não foi possível descartar.");
    if (!upd?.length) return fail(AUTO_JA_DECIDIDO);
  } else {
    const { error } = await ctx.supabase.from("deadlines").update({ status: "descartado" }).eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível descartar.");
  }
  await ctx.supabase.from("events").delete().eq("deadline_id", id).eq("office_id", ctx.office.id);
  await ctx.supabase.from("tasks").delete().eq("deadline_id", id).eq("office_id", ctx.office.id).neq("col", "feito");
  // Era o único prazo em aberto da publicação: ela volta para a categoria de antes do prazo manual
  // (guardada em explanation.categoria_anterior) ou, sem ela, para "Leia e decida" (categoria da 20261206000008).
  if (d.publication_id) {
    const exp = (d.explanation && typeof d.explanation === "object" && !Array.isArray(d.explanation) ? d.explanation : {}) as Record<string, unknown>;
    const volta = "categoria_anterior" in exp && (exp.categoria_anterior === null || typeof exp.categoria_anterior === "string")
      ? (exp.categoria_anterior as string | null) : "leia_decida";
    const { count } = await ctx.supabase.from("deadlines").select("id", { count: "exact", head: true })
      .eq("office_id", ctx.office.id).eq("publication_id", d.publication_id).in("status", ["sugerido", "confirmado", "cumprido"]);
    if (count === 0) {
      const { error: cErr } = await ctx.supabase.from("publications").update({ categoria: volta })
        .eq("id", d.publication_id).eq("office_id", ctx.office.id).eq("categoria", "prazo");
      if (cErr && !missingColumn(cErr)) console.error("discardDeadline categoria", cErr.message);
    }
  }
  await logActivity(ctx.office.id, ctx.user.id, "deadline.discarded", "deadline", id, { from: d.status, ...(motivoAuto ? { motivo: motivoAuto, auto: true } : {}) });
  revalidatePath("/app", "layout");
  return { ok: true };
}

// setDeadlineConferido e recalcDeadline saíram daqui: não conferiam permissão e não tinham uso.
// Use marcarConferido e recalcularPrazo de ./_actions/publicacoes, que conferem as permissões.

/**
 * Quando a IA não achou prazo: informa a data fatal manualmente.
 * Sempre nasce "sugerido" (a confirmar); se quem lançou não tem "prazo.confirmar", os sócios são avisados.
 */
export async function setManualDeadline(publicationId: string, dataFim: string, title: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "prazo.lancar")) || !(await pode(ctx, "pub.ver"))) return fail(SEM_PERMISSAO);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataFim) || toISO(fromISO(dataFim)) !== dataFim) return fail("Data inválida.", "dataFim");
  if (!uuid.safeParse(publicationId).success) return fail("Publicação não encontrada.");
  const { data: pub } = await ctx.supabase.from("publications").select("process_id, tribunal, numero_processo_mask").eq("id", publicationId).eq("office_id", ctx.office.id).maybeSingle();
  if (!pub) return fail("Publicação não encontrada.");
  const name = title.trim().slice(0, 200) || "Prazo";
  const meta = metaFromFim(dataFim, await holidaysFor(pub.tribunal), metaDias(ctx));
  // Categoria antes do prazo (ex.: Pauta), para voltar a ela se o prazo for descartado. Sem a coluna, segue sem.
  const cat = await ctx.supabase.from("publications").select("categoria").eq("id", publicationId).eq("office_id", ctx.office.id).maybeSingle();
  const categoriaAnterior = cat.error ? undefined : ((cat.data as { categoria?: string | null } | null)?.categoria ?? null);
  const { data: dl, error } = await ctx.supabase.from("deadlines").insert({
    office_id: ctx.office.id, publication_id: publicationId, process_id: pub.process_id, title: name,
    data_fim: dataFim, meta_interna: meta, status: "sugerido",
    explanation: {
      resumo: "Data informada manualmente pelo escritório.", steps: [], avisos: [], lancado_por: ctx.user.id,
      ...(categoriaAnterior !== undefined && categoriaAnterior !== "prazo" ? { categoria_anterior: categoriaAnterior } : {}),
    },
  }).select("id").single();
  if (error || !dl) return fail("Não foi possível criar o prazo.");
  // A publicação passa a ter prazo (categoria da 20261206000008; sem a coluna, segue sem erro).
  const { error: cErr } = await ctx.supabase.from("publications").update({ categoria: "prazo" }).eq("id", publicationId).eq("office_id", ctx.office.id);
  if (cErr && !missingColumn(cErr)) console.error("setManualDeadline categoria", cErr.message);
  await ctx.supabase.from("events").insert({ office_id: ctx.office.id, title: `Prazo: ${name}`, kind: "prazo", starts_at: `${dataFim}T12:00:00-03:00`, all_day: true, provisional: true, deadline_id: dl.id, process_id: pub.process_id, created_by: ctx.user.id });
  await logActivity(ctx.office.id, ctx.user.id, "deadline.manual", "deadline", dl.id, { data_fim: dataFim });
  if (!(await pode(ctx, "prazo.confirmar"))) {
    const quem = (ctx.profile as unknown as { full_name?: string | null } | null)?.full_name || ctx.user.email || "Um membro";
    await notifySocios(ctx, `Prazo a confirmar · ${pub.numero_processo_mask ?? name}`,
      `${quem} lançou "${name}" com vencimento em ${dataFim.split("-").reverse().join("/")}. Confira e confirme.`,
      `/app/publicacoes/${publicationId}`);
  }
  revalidatePath("/app", "layout");
  return { ok: true };
}

/**
 * Meta interna do escritório: quantos dias úteis antes do vencimento (0 a 10). Só sócio.
 * Recalcula a meta dos prazos em aberto que ainda não venceram.
 */
export async function updateMetaDias(n: number): Promise<{ ok: true; atualizados: number } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "preferencias.editar"))) return fail("Sua função não altera a meta interna.");
  const p = z.number().int().min(0).max(10).safeParse(n);
  if (!p.success) return fail("Escolha de 0 a 10 dias úteis.", "meta_dias");
  // A RLS de offices só deixa sócio gravar: depois da checagem de permissão, grava pela service role.
  const { error } = await createAdminClient().from("offices").update({ meta_dias: p.data }).eq("id", ctx.office.id);
  if (error) return fail("Não foi possível salvar.");

  const { data: open } = await ctx.supabase.from("deadlines")
    .select("id, data_fim, data_inicio, publications(tribunal), processes(tribunal)")
    .eq("office_id", ctx.office.id).in("status", ["sugerido", "confirmado"]).gte("data_fim", hojeBR()).limit(1000);
  const cache = new Map<string, Holiday[]>();
  let atualizados = 0;
  const rows = (open ?? []).filter((d) => !!d.data_fim);
  for (let i = 0; i < rows.length; i += 20) {
    await Promise.all(rows.slice(i, i + 20).map(async (d) => {
      const trib = (d.publications as unknown as { tribunal: string | null } | null)?.tribunal
        ?? (d.processes as unknown as { tribunal: string | null } | null)?.tribunal ?? "";
      if (!cache.has(trib)) cache.set(trib, await holidaysFor(trib || null));
      const meta = metaFromFim(String(d.data_fim), cache.get(trib) ?? [], p.data, d.data_inicio as string | null);
      const { error: e } = await ctx.supabase.from("deadlines").update({ meta_interna: meta }).eq("id", d.id).eq("office_id", ctx.office.id);
      if (!e) atualizados++;
    }));
  }
  await logActivity(ctx.office.id, ctx.user.id, "office.meta_dias", "office", ctx.office.id, { meta_dias: p.data, atualizados });
  revalidatePath("/app", "layout");
  return { ok: true, atualizados };
}

/* ---------- Cadastros ---------- */

const clientSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome (mínimo 2 letras).").max(160, "Nome muito longo."),
  document: z.string().max(30, "Documento muito longo.").optional(),
  email: z.string().trim().max(200, "E-mail muito longo.").email("E-mail inválido.").optional().or(z.literal("")),
  phone: z.string().max(30, "Telefone muito longo.").optional(),
  notes: z.string().max(2000, "Observações muito longas (máx. 2.000 caracteres).").optional(),
});

type ClientData = { name: string; document: string | null; email: string | null; phone: string | null; notes: string | null };

/** Valida o formulário de cliente e devolve o erro do primeiro campo com problema. */
function parseClientForm(form: FormData): { ok: true; data: ClientData } | Fail {
  const p = clientSchema.safeParse(Object.fromEntries(form));
  if (!p.success) {
    const issue = p.error.issues[0];
    return fail(issue?.message || "Confira os dados do cliente.", issue?.path?.[0] != null ? String(issue.path[0]) : undefined);
  }
  const doc = validarDocumento(p.data.document);
  if (!doc.ok) return fail(doc.error, "document");
  // Telefone vai para o banco só com dígitos (a máscara é aplicada na tela com maskPhone).
  const phone = onlyDigits(p.data.phone) || null;
  if (phone && (phone.length < 8 || phone.length > 13)) return fail("Telefone inválido. Use DDD + número.", "phone");
  return { ok: true, data: { name: p.data.name, document: doc.valor, email: p.data.email?.trim().toLowerCase() || null, phone, notes: p.data.notes?.trim() || null } };
}

/** CPF/CNPJ já usado por outro cliente do escritório (índice único em 20261206000007_shell.sql). */
async function documentoEmUso(ctx: Ctx, document: string | null, exceptId?: string) {
  if (!document) return false;
  // Registros antigos podem estar com máscara: compara normalizado e mascarado até a migração normalizar a coluna.
  const formas = [...new Set([document, formatDoc(document)].filter(Boolean))];
  let q = ctx.supabase.from("clients").select("id").eq("office_id", ctx.office.id).in("document", formas);
  if (exceptId) q = q.neq("id", exceptId);
  const { data } = await q.limit(1);
  return !!data?.length;
}
const DOC_DUPLICADO = "Já existe um cliente com esse CPF/CNPJ.";

export async function createClientAction(form: FormData): Promise<{ ok: true; id: string } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "cliente.editar"))) return fail(SEM_PERMISSAO);
  const p = parseClientForm(form);
  if (!p.ok) return p;
  if (await documentoEmUso(ctx, p.data.document)) return fail(DOC_DUPLICADO, "document");
  const { data, error } = await ctx.supabase.from("clients").insert({ ...p.data, office_id: ctx.office.id, created_by: ctx.user.id }).select("id").single();
  if (error?.code === "23505") return fail(DOC_DUPLICADO, "document");
  if (error || !data) return fail("Não foi possível salvar.");
  await logActivity(ctx.office.id, ctx.user.id, "client.created", "client", data.id);
  revalidatePath("/app/clientes");
  return { ok: true, id: data.id };
}

export async function updateClientAction(id: string, form: FormData): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "cliente.editar"))) return fail(SEM_PERMISSAO);
  if (!(await belongs(ctx, "clients", id))) return fail("Cliente não encontrado.");
  const p = parseClientForm(form);
  if (!p.ok) return p;
  if (await documentoEmUso(ctx, p.data.document, id)) return fail(DOC_DUPLICADO, "document");
  const { error } = await ctx.supabase.from("clients").update(p.data).eq("id", id).eq("office_id", ctx.office.id);
  if (error?.code === "23505") return fail(DOC_DUPLICADO, "document");
  if (error) return fail("Não foi possível salvar.");
  await logActivity(ctx.office.id, ctx.user.id, "client.updated", "client", id);
  revalidatePath("/app/clientes");
  revalidatePath(`/app/clientes/${id}`);
  return { ok: true };
}

/**
 * Exclui o cliente (só sócio). Se houver processos ou lançamentos ligados, recusa e devolve as contagens;
 * com `desvincular: true` exclui mesmo assim — processos e lançamentos ficam sem cliente (FK on delete set null).
 */
export async function deleteClientAction(id: string, desvincular = false): Promise<
  { ok: true } | { ok: false; error: string; field?: string; processos?: number; lancamentos?: number; precisaConfirmar?: boolean }
> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "cliente.excluir"))) return fail("Sua função não exclui clientes.");
  if (!(await belongs(ctx, "clients", id))) return fail("Cliente não encontrado.");
  const [procs, fins] = await Promise.all([
    ctx.supabase.from("processes").select("id", { count: "exact", head: true }).eq("office_id", ctx.office.id).eq("client_id", id),
    ctx.supabase.from("financial_entries").select("id", { count: "exact", head: true }).eq("office_id", ctx.office.id).eq("client_id", id),
  ]);
  if (procs.error || fins.error) return fail("Não foi possível conferir os vínculos do cliente.");
  const processos = procs.count ?? 0, lancamentos = fins.count ?? 0;
  if ((processos || lancamentos) && !desvincular) {
    const partes = [processos ? `${processos} processo${processos > 1 ? "s" : ""}` : "", lancamentos ? `${lancamentos} lançamento${lancamentos > 1 ? "s" : ""}` : ""].filter(Boolean).join(" e ");
    return { ok: false, error: `Este cliente tem ${partes}. Confirme para excluir e deixar esses itens sem cliente.`, processos, lancamentos, precisaConfirmar: true };
  }
  const { error } = await ctx.supabase.from("clients").delete().eq("id", id).eq("office_id", ctx.office.id);
  if (error) return fail("Não foi possível excluir.");
  await logActivity(ctx.office.id, ctx.user.id, "client.deleted", "client", id, { processos, lancamentos });
  revalidatePath("/app", "layout");
  return { ok: true };
}

/** Texto de busca de cliente no mesmo formato de clients.search_text (sem acento, documento/telefone só caracteres). */
function clientNeedle(q: string) {
  const term = String(q ?? "").trim().slice(0, 60);
  const digits = onlyDigits(term);
  const letters = term.replace(/[\d\s().\-/+]/g, "");
  // só números (CPF, telefone): compara só os dígitos
  if (digits.length >= 3 && letters.length === 0) return digits;
  // documento mascarado com letras (CNPJ alfanumérico): tira a pontuação
  if (!/\s|@/.test(term) && /[./-]/.test(term) && digits.length >= 3) return normalizeBusca(term).replace(/[^0-9a-z]/g, "");
  return normalizeBusca(term).replace(/[%_,()\\]/g, " ").replace(/\s+/g, " ").trim();
}

type ClientHit = { id: string; name: string; document: string | null; phone: string | null; email: string | null };

/**
 * Procura clientes do escritório. Usa clients.search_text (migração 20261205000002);
 * se a coluna ainda não existir, cai para nome / documento / telefone diretos.
 */
async function findClients(ctx: Ctx, q: string, limit: number): Promise<ClientHit[]> {
  const needle = clientNeedle(q);
  if (needle.length < 2) return [];
  const cols = "id, name, document, phone, email";
  const r = await ctx.supabase.from("clients").select(cols)
    .eq("office_id", ctx.office.id).ilike("search_text", `%${needle}%`).order("name").limit(limit);
  if (!r.error) return (r.data ?? []) as unknown as ClientHit[];
  if (!missingColumn(r.error)) { console.error("findClients", r.error.message); return []; }
  const base = ctx.supabase.from("clients").select(cols).eq("office_id", ctx.office.id);
  const fb = /^[0-9a-z]+$/.test(needle) && /\d/.test(needle)
    ? await base.or(`document.ilike.%${needle.toUpperCase()}%,phone.ilike.%${needle}%`).order("name").limit(limit)
    : await base.ilike("name", `%${String(q ?? "").trim().slice(0, 60).replace(/[%_,()\\]/g, " ")}%`).order("name").limit(limit);
  return (fb.data ?? []) as unknown as ClientHit[];
}

/** Busca de clientes por nome sem acento, CPF/CNPJ ou telefone parciais. */
export async function searchClients(q: string): Promise<ClientHit[]> {
  const ctx = await requireOffice();
  // cliente.ver: sem a permissão, a busca não devolve clientes (nem documento e telefone).
  if (!(await pode(ctx, "cliente.ver"))) return [];
  return findClients(ctx, q, 20);
}

export async function createProcessAction(form: FormData): Promise<{ ok: true; id: string; inseridas: number } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.criar"))) return fail(SEM_PERMISSAO);
  const p = z.object({ numero: z.string().min(15).max(30), tribunal: z.string().max(20).optional(), classe: z.string().max(120).optional(), client_id: z.string().uuid().optional().or(z.literal("")), polo: z.string().max(20).optional(), notes: z.string().max(4000).optional() })
    .safeParse(Object.fromEntries(form));
  if (!p.success) return fail("Confira os dados do processo.", p.error.issues[0]?.path?.[0] != null ? String(p.error.issues[0].path[0]) : undefined);
  const numero = p.data.numero.replace(/\D/g, "");
  if (!isValidCNJ(numero)) return fail("Número CNJ inválido (dígito verificador não confere).", "numero");
  if (p.data.client_id && !(await belongs(ctx, "clients", p.data.client_id))) return fail("Cliente inválido.", "client_id");
  const tribunal = p.data.tribunal?.trim().toUpperCase() || tribunalFromCNJ(numero);
  const { data: proc, error } = await ctx.supabase.from("processes").insert({ office_id: ctx.office.id, numero, numero_mask: maskCNJ(numero), tribunal, classe: p.data.classe || null, client_id: p.data.client_id || null, polo: p.data.polo || null, notes: p.data.notes || null, responsible_id: ctx.user.id }).select("id").single();
  if (error || !proc) return fail(error?.code === "23505" ? "Esse processo já está cadastrado." : "Não foi possível salvar.", error?.code === "23505" ? "numero" : undefined);
  await linkProcess(ctx, proc.id, numero);
  await setOnboardingStep(ctx.office.id, "processos");
  await logActivity(ctx.office.id, ctx.user.id, "process.created", "process", proc.id);

  // Traz as publicações dos últimos 30 dias desse número. Falha no DJEN não desfaz o cadastro.
  let inseridas = 0;
  try {
    const r = await syncProcessoPorNumero(ctx.office.id, numero, 30);
    inseridas = r.ok ? r.inseridas : 0;
    if (!r.ok && r.error) console.error("syncProcessoPorNumero", r.error);
    if (inseridas > 0) await linkProcess(ctx, proc.id, numero);
  } catch (e) {
    console.error("syncProcessoPorNumero", (e as Error).message);
  }

  revalidatePath("/app", "layout");
  return { ok: true, id: proc.id, inseridas };
}

export async function updateProcess(id: string, input: { status?: string; client_id?: string | null; notes?: string }): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return fail(SEM_PERMISSAO);
  const p = z.object({ status: z.enum(["ativo", "suspenso", "arquivado"]).optional(), client_id: z.string().uuid().nullable().optional(), notes: z.string().max(4000).optional() }).safeParse(input);
  if (!p.success) return fail("Dados inválidos.");
  if (!(await belongs(ctx, "processes", id))) return fail("Processo não encontrado.");
  if (p.data.client_id && !(await belongs(ctx, "clients", p.data.client_id))) return fail("Cliente inválido.", "client_id");
  const { error } = await ctx.supabase.from("processes").update(p.data).eq("id", id).eq("office_id", ctx.office.id);
  if (error) return fail("Não foi possível salvar.");
  await logActivity(ctx.office.id, ctx.user.id, "process.updated", "process", id, p.data);
  revalidatePath(`/app/processos/${id}`);
  revalidatePath("/app/processos");
  if (p.data.client_id !== undefined) revalidatePath("/app/clientes", "layout");
  return { ok: true };
}

export async function createEventAction(form: FormData): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "agenda.editar"))) return fail(SEM_PERMISSAO);
  const p = z.object({ title: z.string().trim().min(2, "Informe o título (mínimo 2 letras).").max(200, "Título muito longo."), kind: z.enum(["audiencia", "reuniao", "pericia", "outro"]), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe a data."), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Horário inválido.").optional().or(z.literal("")), description: z.string().max(2000, "Descrição muito longa.").optional() })
    .safeParse(Object.fromEntries(form));
  if (!p.success) {
    const issue = p.error.issues[0];
    const field = issue?.path?.[0] != null ? String(issue.path[0]) : undefined;
    const proprio = field === "title" || field === "date" || field === "time" || field === "description";
    return fail(proprio && issue?.message ? issue.message : "Confira os dados do compromisso.", field);
  }
  if (!isISODate(p.data.date)) return fail("Data inválida.", "date");
  const allDay = !p.data.time;
  const { error } = await ctx.supabase.from("events").insert({ office_id: ctx.office.id, title: p.data.title, kind: p.data.kind, description: p.data.description || null, all_day: allDay, starts_at: `${p.data.date}T${p.data.time || "12:00"}:00-03:00`, created_by: ctx.user.id, assigned_to: ctx.user.id });
  if (error) return fail("Não foi possível salvar.");
  revalidatePath("/app/agenda");
  return { ok: true };
}

export async function createTaskAction(form: FormData): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "tarefa.editar"))) return fail(SEM_PERMISSAO);
  const p = z.object({ title: z.string().trim().min(2).max(200), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")), priority: z.enum(["baixa", "normal", "alta"]).default("normal") }).safeParse(Object.fromEntries(form));
  if (!p.success) return fail("Confira a tarefa.", p.error.issues[0]?.path?.[0] != null ? String(p.error.issues[0].path[0]) : undefined);
  if (p.data.due_date && !isISODate(p.data.due_date)) return fail("Data inválida.", "due_date");
  const { error } = await ctx.supabase.from("tasks").insert({ office_id: ctx.office.id, title: p.data.title, due_date: p.data.due_date || null, priority: p.data.priority, created_by: ctx.user.id, assigned_to: ctx.user.id, position: Date.now() });
  if (error) return fail("Não foi possível salvar.");
  revalidatePath("/app/board");
  return { ok: true };
}

/**
 * Move a tarefa no Board. Ir para "feito" dá baixa no prazo ligado (só sócio);
 * sair de "feito" reabre o prazo (cumprido → confirmado).
 */
export async function moveTask(id: string, col: "a_fazer" | "fazendo" | "revisao" | "feito"): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!["a_fazer", "fazendo", "revisao", "feito"].includes(col)) return fail("Coluna inválida.");
  if (!(await pode(ctx, "tarefa.editar"))) return fail(SEM_PERMISSAO);
  if (!uuid.safeParse(id).success) return fail("Tarefa não encontrada.");
  const { data: cur } = await ctx.supabase.from("tasks").select("col, deadline_id").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  if (!cur) return fail("Tarefa não encontrada.");
  if (cur.col === col) return { ok: true };
  if (col === "feito" && cur.deadline_id && !(await pode(ctx, "prazo.baixar"))) return fail("Sua função não dá baixa em prazo. Mova para Revisão para alguém conferir.");
  const { error } = await ctx.supabase.from("tasks").update({ col, position: Date.now() }).eq("id", id).eq("office_id", ctx.office.id);
  if (error) return fail("Não foi possível mover.");
  if (cur.deadline_id) {
    if (col === "feito") {
      await ctx.supabase.from("deadlines").update({ status: "cumprido", done_at: new Date().toISOString() })
        .eq("id", cur.deadline_id).eq("office_id", ctx.office.id).eq("status", "confirmado");
    } else if (cur.col === "feito") {
      await ctx.supabase.from("deadlines").update({ status: "confirmado", done_at: null })
        .eq("id", cur.deadline_id).eq("office_id", ctx.office.id).eq("status", "cumprido");
    }
  }
  await logActivity(ctx.office.id, ctx.user.id, "task.moved", "task", id, { from: cur.col, to: col, deadline_id: cur.deadline_id ?? null });
  if (cur.deadline_id) revalidatePath("/app", "layout"); // prazo aparece em Hoje, Agenda e Publicações
  else revalidatePath("/app/board");
  return { ok: true };
}

export async function createFinancialAction(form: FormData): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "fin.lancar"))) return fail(SEM_PERMISSAO);
  const p = z.object({ kind: z.enum(["receita", "despesa"]), description: z.string().trim().min(2).max(200), amount: z.string(), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")), category: z.string().max(60).optional(), client_id: z.string().uuid().optional().or(z.literal("")) })
    .safeParse(Object.fromEntries(form));
  if (!p.success) return fail("Confira o lançamento.", p.error.issues[0]?.path?.[0] != null ? String(p.error.issues[0].path[0]) : undefined);
  const cents = reaisParaCentavos(p.data.amount);
  if (!Number.isFinite(cents) || cents <= 0) return fail("Valor inválido. Use, por exemplo, 1.500,00.", "amount");
  if (cents > 100_000_000_000) return fail("Valor alto demais. Confira.", "amount");
  if (p.data.due_date && !isISODate(p.data.due_date)) return fail("Data inválida.", "due_date");
  if (p.data.client_id && !(await belongs(ctx, "clients", p.data.client_id))) return fail("Cliente inválido.", "client_id");
  const { error } = await ctx.supabase.from("financial_entries").insert({ office_id: ctx.office.id, kind: p.data.kind, description: p.data.description, amount_cents: cents, due_date: p.data.due_date || null, category: p.data.category || null, client_id: p.data.client_id || null, created_by: ctx.user.id });
  if (rlsDenied(error)) return fail(SEM_FINANCEIRO);
  if (error) return fail("Não foi possível salvar.");
  revalidatePath("/app/financeiro");
  return { ok: true };
}

const SEM_FINANCEIRO = "Você não tem acesso ao financeiro. Peça a um(a) sócio(a).";

/**
 * Baixa total do lançamento. Com o financeiro completo (20261206000001), paid_at/paid_cents só mudam
 * por pagamentos (fin_payments + trigger); por isso registra um pagamento com o saldo em aberto.
 * Sem essa migração, marca paid_at direto (comportamento antigo).
 */
export async function markPaid(id: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "fin.baixar"))) return fail("Sua função não registra pagamentos.");
  if (!uuid.safeParse(id).success) return fail("Lançamento não encontrado.");
  const cur = await ctx.supabase.from("financial_entries").select("id, amount_cents, paid_cents, paid_at, canceled_at")
    .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  let legado = missingColumn(cur.error);
  if (cur.error && !legado) return fail("Não foi possível marcar.");
  let valor = 0;
  if (!legado) {
    const e = cur.data as unknown as { amount_cents: number; paid_cents: number | null; paid_at: string | null; canceled_at: string | null } | null;
    if (!e) {
      // Sem can_finance o RLS esconde o lançamento: diz o motivo certo em vez de "não encontrado".
      const { data: pode, error: fErr } = await ctx.supabase.rpc("can_finance", { o: ctx.office.id });
      return fail(!fErr && pode === false ? SEM_FINANCEIRO : "Lançamento não encontrado.");
    }
    if (e.canceled_at) return fail("Este lançamento foi cancelado.");
    if (e.paid_at) return fail("Este lançamento já foi baixado.");
    valor = Number(e.amount_cents) - Number(e.paid_cents ?? 0);
    if (!(valor > 0)) return fail("Este lançamento já foi baixado.");
    const { error: pErr } = await ctx.supabase.from("fin_payments").insert({
      office_id: ctx.office.id, entry_id: id, amount_cents: valor, paid_on: hojeBR(), method: "outro",
      notes: "Baixa pelo botão Recebido/Pago", created_by: ctx.user.id,
    });
    if (missingTable(pErr)) legado = true;
    else if (rlsDenied(pErr)) return fail(SEM_FINANCEIRO);
    else if (pErr) return fail("Não foi possível marcar.");
  }
  if (legado) {
    const { data: upd, error } = await ctx.supabase.from("financial_entries").update({ paid_at: hojeBR() })
      .eq("id", id).eq("office_id", ctx.office.id).is("paid_at", null).select("id");
    if (rlsDenied(error)) return fail(SEM_FINANCEIRO);
    if (error) return fail("Não foi possível marcar.");
    if (!upd?.length) return fail("Lançamento não encontrado ou já baixado.");
  }
  await logActivity(ctx.office.id, ctx.user.id, "financial.paid", "financial_entry", id, valor ? { amount_cents: valor } : {});
  revalidatePath("/app/financeiro");
  revalidatePath("/app/clientes", "layout");
  return { ok: true };
}

/* ---------- Escritório ---------- */

export async function addOabAction(form: FormData): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "oab.gerenciar"))) return fail("Sua função não inclui OABs.");
  const p = z.object({ uf: z.enum(UFS, { message: "Escolha a UF." }), number: z.string().trim().min(1, "Informe o número.").max(14, "Número muito longo.") }).safeParse(Object.fromEntries(form));
  if (!p.success) return fail(p.error.issues[0]?.message || "OAB inválida.", p.error.issues[0]?.path?.[0] != null ? String(p.error.issues[0].path[0]) : undefined);
  const check = await validarOab(p.data.uf, p.data.number);
  if (!check.ok) return fail(check.message, "number");
  // Guarda sem zeros à esquerda e sem pontuação; mantém a letra de suplementar/estagiário se houver.
  const digitos = check.numero ?? onlyDigits(p.data.number).replace(/^0+/, "");
  const sufixo = /([A-Z])$/.exec(p.data.number.toUpperCase().replace(/[^0-9A-Z]/g, ""))?.[1] ?? "";
  const number = `${digitos}${sufixo}`;
  const { data: existentes } = await ctx.supabase.from("oabs").select("number").eq("office_id", ctx.office.id).eq("uf", p.data.uf).limit(200);
  if ((existentes ?? []).some((o) => onlyDigits(String(o.number)).replace(/^0+/, "") === digitos)) return fail("Essa OAB já está cadastrada.", "number");
  // Teste grátis por OAB: a que já teve o teste em outra conta, com o escritório em teste, só entra por
  // Escritório › Captura, onde quem gerencia o plano concorda com o fim do teste e a cobrança na hora.
  const admin = createAdminClient();
  const decisao = await decidirInclusaoOab(admin, ctx.office, p.data.uf, digitos, { confirmou: false, podeCobrar: false }).catch(() => null);
  if (!decisao) return fail("Não foi possível conferir o teste grátis desta OAB agora. Tente de novo.");
  if (decisao.tipo !== "livre") return fail("Esta OAB já teve o teste grátis em outra conta. Inclua em Escritório › Captura: o teste deste escritório termina e a mensalidade é cobrada na hora.", "number");
  // Teste correndo: a OAB fica registrada com este escritório ANTES de entrar.
  let reservou = false;
  if (decisao.reservar) {
    const r = await reservarTesteOab(admin, p.data.uf, digitos, ctx.office.id).catch(() => null);
    if (!r) return fail("Não foi possível conferir o teste grátis desta OAB agora. Tente de novo.");
    if (r.r === "outro") return fail(OAB_CORRIDA_MSG, "number");
    reservou = r.inserida;
  }
  // insert via service role (RLS não permite insert direto de OAB), com o trigger de limite do plano
  const { error } = await admin.from("oabs").insert({ office_id: ctx.office.id, uf: p.data.uf, number, holder_name: check.holderName, verified: check.verified, verified_source: check.source });
  if (error && reservou) await liberarTesteOab(admin, p.data.uf, digitos, ctx.office.id);
  if (error) {
    if (error.message.includes("Limite")) return fail(error.message);
    if (error.code === "23505") return fail("Essa OAB já está cadastrada.", "number");
    console.error("addOabAction", error.message);
    return fail("Não foi possível incluir a OAB. Tente de novo.");
  }
  await logActivity(ctx.office.id, ctx.user.id, "oab.added", "oab", `${p.data.uf}${number}`, { verified: check.verified });
  revalidatePath("/app", "layout");
  return { ok: true };
}

export async function toggleOab(id: string, active: boolean): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "oab.gerenciar"))) return fail("Sua função não ativa nem pausa OABs.");
  if (!(await belongs(ctx, "oabs", id))) return fail("OAB não encontrada.");
  // Regra de permanência: cada OAB fica pelo menos 1 mês depois de incluída ou reativada (src/lib/oab-permanencia.ts).
  if (!active) { const recusa = await recusaPausarOab(ctx.office.id, id); if (recusa) return fail(recusa); }
  // RLS de oabs só deixa sócio gravar: depois da checagem, grava pela service role (o gatilho de limite do plano vale).
  const { data: upd, error } = await createAdminClient().from("oabs").update({ active: !!active }).eq("id", id).eq("office_id", ctx.office.id).select("id");
  if (error) return fail(error.message.includes("Limite") ? error.message : "Não foi possível alterar.");
  if (!upd?.length) return fail("OAB não encontrada.");
  await logActivity(ctx.office.id, ctx.user.id, active ? "oab.reactivated" : "oab.paused", "oab", id);
  revalidatePath("/app/escritorio");
  return { ok: true };
}

/**
 * "Buscar agora": consulta o DJEN na hora para uma OAB (ou todas as ativas do escritório).
 * Limite de 1 busca manual por dia (dia de Brasília) por escritório/assinatura, contando "Buscar agora" e "Buscar esta".
 * Se o DJEN falhar, a busca do dia é devolvida. A busca automática segue normal.
 */
export async function syncOabNowAction(oabId?: string): Promise<{ ok: true; novas: number } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "captura.buscar"))) return fail("Sua função não busca publicações agora. A busca automática continua.");
  const admin = createAdminClient();
  const one = oabId ? String(oabId) : undefined;
  if (one) {
    if (!(await belongs(ctx, "oabs", one))) return fail("OAB não encontrada.");
    const { data: o } = await ctx.supabase.from("oabs").select("active").eq("id", one).eq("office_id", ctx.office.id).maybeSingle();
    if (!o?.active) return fail("Esta OAB está pausada. Reative para buscar.");
  } else {
    const { count } = await ctx.supabase.from("oabs").select("id", { count: "exact", head: true }).eq("office_id", ctx.office.id).eq("active", true);
    if (!count) return fail("Nenhuma OAB ativa para buscar.");
  }
  // Chave com a data de Brasília: libera à meia-noite. A janela de 25h só garante que a chave de ontem não conte.
  const bucket = `djen-manual-dia:${ctx.office.id}:${hojeBR()}`;
  const { data: allowed, error: rlErr } = await admin.rpc("hit_rate_limit", { p_bucket: bucket, p_max: 1, p_window_seconds: 90_000 });
  if (rlErr) return fail("Não foi possível iniciar a busca agora. Tente de novo em instantes.");
  if (allowed !== true) return fail("A busca manual de hoje já foi usada (1 por dia no escritório). Amanhã ela libera de novo, e a busca automática diária continua normalmente.");

  let novas = 0;
  try {
    const res = await syncDjen("manual", { officeId: ctx.office.id, oabId: one });
    const created = (res as unknown as { created?: unknown } | null | undefined)?.created;
    novas = typeof created === "number" ? created : 0;
  } catch (e) {
    console.error("syncOabNowAction", (e as Error).message);
    // Falha do DJEN não gasta a busca do dia.
    await admin.from("rate_limits").delete().eq("bucket", bucket).then(() => {}, () => {});
    return fail("O DJEN não respondeu agora. A busca de hoje não foi gasta: tente de novo mais tarde.");
  }
  let mark = admin.from("oabs").update({ last_manual_sync_at: new Date().toISOString() }).eq("office_id", ctx.office.id).eq("active", true);
  if (one) mark = mark.eq("id", one);
  await mark;
  await logActivity(ctx.office.id, ctx.user.id, "oab.sync_manual", "oab", one ?? "todas", { novas });
  revalidatePath("/app", "layout");
  return { ok: true, novas };
}

/**
 * Nome, cidade e IA do escritório (só sócio). Campo ausente não muda;
 * cidade vazia apaga a cidade; nome precisa de ao menos 2 letras.
 */
export async function updateOfficeSettings(input: { name?: string; city?: string | null; aiDisabled?: boolean }): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  const querDados = input.name !== undefined || input.city !== undefined;
  if (querDados && !(await pode(ctx, "preferencias.editar"))) return fail("Sua função não altera os dados do escritório.");
  if (input.aiDisabled !== undefined && !(await pode(ctx, "ia.configurar"))) return fail("Sua função não liga nem desliga a IA.");
  const patch: Record<string, unknown> = {};
  if (input.name !== undefined) {
    const name = String(input.name ?? "").trim().replace(/\s+/g, " ");
    if (name.length < 2) return fail("Informe o nome do escritório (mínimo 2 letras).", "name");
    if (name.length > 120) return fail("Nome muito longo (máx. 120 caracteres).", "name");
    patch.name = name;
  }
  if (input.city !== undefined) {
    const city = String(input.city ?? "").trim().replace(/\s+/g, " ");
    if (city.length > 80) return fail("Cidade muito longa (máx. 80 caracteres).", "city");
    patch.city = city || null;
  }
  if (input.aiDisabled !== undefined) {
    // onboarding.ai_disabled é o que a fila de IA lê; ai_settings (20261206000002_equipe) é o que a tela nova mostra.
    patch.onboarding = { ...(ctx.office.onboarding ?? {}), ai_disabled: !!input.aiDisabled };
    const atual = ctx.office.ai_settings && typeof ctx.office.ai_settings === "object" ? ctx.office.ai_settings : {};
    patch.ai_settings = { resumo_processo: true, ...atual, resumo_publicacao: !input.aiDisabled };
  }
  if (!Object.keys(patch).length) return { ok: true };
  // RLS de offices só deixa sócio gravar; a permissão já foi conferida acima.
  const admin = createAdminClient();
  let { error } = await admin.from("offices").update(patch).eq("id", ctx.office.id);
  if (error && "ai_settings" in patch && missingColumn(error)) {
    delete patch.ai_settings;
    ({ error } = await admin.from("offices").update(patch).eq("id", ctx.office.id));
  }
  if (error) return fail("Não foi possível salvar.");
  await logActivity(ctx.office.id, ctx.user.id, "office.updated", "office", ctx.office.id, { ...patch, onboarding: undefined, ai_settings: undefined, aiDisabled: input.aiDisabled });
  revalidatePath("/app", "layout");
  return { ok: true };
}

/**
 * Convite seguro: cria um convite com token (só o hash fica no banco) e devolve o link.
 * Ninguém é vinculado sem aceitar — e o aceite exige estar logado com o MESMO e-mail convidado.
 * Para e-mails sem conta, o Supabase também envia o e-mail de convite apontando para o link.
 */
export async function inviteMemberAction(form: FormData): Promise<{ ok: true; link: string } | { ok: false; error: string }> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx) as { ok: false; error: string };
  if (!(await pode(ctx, "equipe.convidar"))) return { ok: false, error: "Sua função não convida pessoas." };
  const p = z.object({ email: z.string().trim().email(), role: z.enum(["admin", "member"]) }).safeParse(Object.fromEntries(form));
  if (!p.success) return { ok: false, error: "E-mail inválido." };
  // Convidar alguém como sócio exige ser sócio.
  if (p.data.role === "admin" && !isSocio(ctx)) return { ok: false, error: "Só sócios convidam outro sócio." };
  const email = p.data.email.toLowerCase();
  if (email === (ctx.user.email ?? "").toLowerCase()) return { ok: false, error: "Você já faz parte do escritório." };
  const token = randomBytes(24).toString("base64url");
  const admin = createAdminClient();
  const { data: existing } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
  if (existing) {
    const { data: jaMembro } = await admin.from("office_members").select("user_id").eq("office_id", ctx.office.id).eq("user_id", existing.id).maybeSingle();
    if (jaMembro) return { ok: false, error: "Essa pessoa já faz parte do escritório." };
  }
  const { error } = await admin.from("office_invites").insert({ office_id: ctx.office.id, email, role: p.data.role, token_hash: sha256(token), invited_by: ctx.user.id });
  if (error) return { ok: false, error: "Não foi possível criar o convite." };
  const link = appUrl(`/convite/${token}`);
  // O link do e-mail passa pelo /auth/callback (confirma o convite, pede a senha) e volta ao convite.
  if (!existing) await admin.auth.admin.inviteUserByEmail(email, { redirectTo: appUrl(caminhoDeRetorno(`/convite/${token}`, undefined, "email")) }).catch(() => null);
  await setOnboardingStep(ctx.office.id, "equipe");
  await logActivity(ctx.office.id, ctx.user.id, "member.invited", "invite", email, { role: p.data.role });
  revalidatePath("/app/escritorio");
  return { ok: true, link };
}

export async function markNotificationsRead(): Promise<R> {
  const ctx = await requireOffice();
  await ctx.supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("user_id", ctx.user.id).is("read_at", null);
  revalidatePath("/app", "layout");
  return { ok: true };
}

/** Busca global (Ctrl K): processos, clientes e publicações do escritório atual. */
export type SearchHit = { type: "Processo" | "Cliente" | "Publicação"; label: string; sub: string; href: string };

export async function searchAll(q: string): Promise<SearchHit[]> {
  const ctx = await requireOffice();
  const term = String(q ?? "").trim().slice(0, 60).replace(/[%_,()\\*"]/g, " ").replace(/\s+/g, " ").trim();
  if (term.length < 2) return [];
  const digits = onlyDigits(term);
  // "só número" = CNJ (com ou sem máscara), CPF, telefone…
  const soNumero = digits.length >= 4 && !/[a-z]/i.test(term);
  const oid = ctx.office.id;
  try {
    const [verClientes, verPubs] = await Promise.all([pode(ctx, "cliente.ver"), pode(ctx, "pub.ver")]);
    const semPubs = Promise.resolve({ data: [] as { id: string; ai_title: string | null; numero_processo_mask: string | null; tribunal: string | null }[], error: null });
    const [procs, clients, pubs] = await Promise.all([
      soNumero
        ? ctx.supabase.from("processes").select("id, numero_mask, classe, tribunal").eq("office_id", oid).ilike("numero", `%${digits}%`).limit(5)
        : ctx.supabase.from("processes").select("id, numero_mask, classe, tribunal").eq("office_id", oid).or(`classe.ilike.%${term}%,orgao.ilike.%${term}%`).limit(5),
      verClientes ? findClients(ctx, term, 5) : Promise.resolve([] as ClientHit[]),
      !verPubs ? semPubs : soNumero && digits.length >= 7
        ? ctx.supabase.from("publications").select("id, ai_title, numero_processo_mask, tribunal").eq("office_id", oid).ilike("numero_processo", `%${digits}%`).order("data_disponibilizacao", { ascending: false }).limit(5)
        : ctx.supabase.from("publications").select("id, ai_title, numero_processo_mask, tribunal").eq("office_id", oid).ilike("texto", `%${term}%`).order("data_disponibilizacao", { ascending: false }).limit(5),
    ]);
    if (procs.error) console.error("searchAll processes", procs.error.message);
    if (pubs.error) console.error("searchAll publications", pubs.error.message);
    return [
      ...(procs.data ?? []).map((p): SearchHit => ({ type: "Processo", label: String(p.numero_mask ?? ""), sub: [p.classe, p.tribunal].filter(Boolean).join(" · "), href: `/app/processos/${p.id}` })),
      ...clients.map((c): SearchHit => ({ type: "Cliente", label: c.name, sub: c.document ? formatDoc(c.document) : "", href: `/app/clientes/${c.id}` })),
      ...(pubs.data ?? []).map((p): SearchHit => ({ type: "Publicação", label: String(p.ai_title ?? p.numero_processo_mask ?? "Publicação"), sub: String(p.tribunal ?? ""), href: `/app/publicacoes/${p.id}` })),
    ];
  } catch (e) {
    console.error("searchAll", (e as Error).message);
    return [];
  }
}

// Assinatura de push: agora em /app/notificacoes (savePushDevice). O antigo savePushSubscription saiu com o PushToggle.
