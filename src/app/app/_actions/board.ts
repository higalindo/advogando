"use server";
/**
 * Ações do Board (prazos por etapa, conferência, tarefas completas, processos por etapa,
 * configuração do quadro, etiquetas e modelos de checklist).
 * Todas devolvem { ok:true, ... } | { ok:false, error, field? } e nunca lançam.
 */
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { sendPush } from "@/lib/push";
import { hojeBR } from "@/lib/sync";
import { fromISO, toISO } from "@/lib/prazos";
import { aiChat, parseJsonLoose } from "@/lib/openrouter";
import { can } from "@/lib/permissions";
import { iaProcessoLigada } from "../(shell)/processos/dados";
import {
  normalizeConfig, bloqueioConclusao, podeConferir, isEtapaPrazo, isTaskCol, isEtapaProcesso, isLabelColor,
  TIPO_KEYS, RECORRENCIA_KEYS, AREA_KEYS, LABEL_COLORS, MAX_LABELS_POR_TAREFA, MAX_CHECKLIST, ROTULO_MAX, MAX_APOIOS,
  ETAPAS_PROCESSO, ETAPA_PROCESSO_KEYS,
  type BoardConfig, type ChecklistItem, type EtapaPrazo, type TaskCol, type EtapaProcesso, type TaskInput,
} from "../(shell)/board/board-config";

/* ---------- Helpers (não exportados: arquivo "use server" só exporta ações) ---------- */

type Fail = { ok: false; error: string; field?: string };
type R = { ok: true } | Fail;
const fail = (error: string, field?: string): Fail => (field ? { ok: false, error, field } : { ok: false, error });
const uuid = z.string().uuid();
const DAY = 86_400_000;

const BLOCKED: Fail = { ok: false, error: "Seu escritório está em modo leitura. Assine um plano para continuar editando." };
const bloqueio = (ctx: { preview?: unknown }): Fail => (ctx.preview ? { ok: false, error: PREVIEW_BLOCKED_MSG } : BLOCKED);
async function ctxWithAccess() {
  const ctx = await requireOffice();
  return { ...ctx, blocked: !officeHasAccess(ctx.office) };
}
type Ctx = Awaited<ReturnType<typeof requireOffice>>;
const isSocio = (ctx: Ctx) => ctx.role === "owner" || ctx.role === "admin";

type Tabela = "clients" | "processes" | "deadlines" | "tasks" | "task_labels" | "checklist_templates";
async function belongs(ctx: Ctx, table: Tabela, id: string) {
  if (!uuid.safeParse(id).success) return false;
  const { data } = await ctx.supabase.from(table).select("id").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  return !!data;
}
async function isMember(ctx: Ctx, userId: string) {
  if (!uuid.safeParse(userId).success) return false;
  const { data } = await ctx.supabase.from("office_members").select("user_id").eq("office_id", ctx.office.id).eq("user_id", userId).maybeSingle();
  return !!data;
}
async function loadConfig(ctx: Ctx): Promise<BoardConfig> {
  const { data } = await ctx.supabase.from("board_settings").select("config").eq("office_id", ctx.office.id).maybeSingle();
  return normalizeConfig(data?.config);
}
async function equipeDeUm(ctx: Ctx) {
  const { count } = await ctx.supabase.from("office_members").select("user_id", { count: "exact", head: true }).eq("office_id", ctx.office.id);
  return (count ?? 0) <= 1;
}
const isISODate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && toISO(fromISO(s)) === s;
const nomeDe = (ctx: Ctx) => (ctx.profile as unknown as { full_name?: string | null } | null)?.full_name?.trim() || ctx.user.email || "Alguém da equipe";

/* Permissões da função da pessoa (Escritório › Equipe). O titular pode tudo. */
const SEM_TAREFA = "Sua função no escritório não permite criar ou mover tarefas. Fale com um(a) sócio(a).";
const SEM_BAIXA = "Sua função no escritório não permite dar baixa em prazo. Peça a quem pode.";
const SEM_PROCESSO = "Sua função no escritório não permite editar processos. Fale com um(a) sócio(a).";
const SEM_OUTROS = "Sua função no escritório não permite mudar tarefas de outras pessoas. Fale com um(a) sócio(a).";
const SEM_CONFERIR = "Sua função no escritório não permite conferir prazos. Peça para quem pode.";

/** A tarefa é da pessoa (responsável, apoio ou quem criou)? Tarefa de outra pessoa exige "tarefa.outros" (sócio sempre pode). */
async function podeMexerTarefa(ctx: Ctx, t: { assigned_to?: unknown; created_by?: unknown; apoio_id?: unknown; apoio_ids?: unknown }) {
  const eu = ctx.user.id;
  const apoios = Array.isArray(t.apoio_ids) ? t.apoio_ids.map(String) : t.apoio_id ? [String(t.apoio_id)] : [];
  if (t.assigned_to === eu || t.created_by === eu || apoios.includes(eu)) return true;
  return isSocio(ctx) || (await can(ctx, "tarefa.outros"));
}

/**
 * Sino + push para as pessoas indicadas (nunca para quem fez a ação). Nunca lança.
 * `tarefa`: aviso de tarefa; respeita a preferência "Tarefas" da pessoa (profiles.notify_tasks).
 * Avisos de prazo (conferência, responsável) sempre chegam.
 */
async function avisar(ctx: Ctx, userIds: (string | null | undefined)[], title: string, body: string, link: string, tarefa = false) {
  try {
    const ids = [...new Set(userIds.filter((u): u is string => !!u && u !== ctx.user.id))];
    if (!ids.length) return;
    const admin = createAdminClient();
    // só membros do escritório atual
    const { data: membros } = await admin.from("office_members").select("user_id").eq("office_id", ctx.office.id).in("user_id", ids);
    const ok = (membros ?? []).map((m) => String(m.user_id));
    if (!ok.length) return;
    // A preferência "Tarefas" desliga só o push; o sino recebe tudo.
    let pushIds = ok;
    if (tarefa) {
      // sem a coluna (migração de Notificações não aplicada) o filtro é ignorado
      const { data: prefs, error } = await admin.from("profiles").select("id, notify_tasks").in("id", ok);
      if (!error) {
        const desligou = new Set((prefs ?? []).filter((p) => p.notify_tasks === false).map((p) => String(p.id)));
        pushIds = ok.filter((id) => !desligou.has(id));
      }
    }
    await admin.from("notifications").insert(ok.map((user_id) => ({ user_id, office_id: ctx.office.id, title, body, link })));
    if (pushIds.length) await sendPush(pushIds, { title, body, url: link });
  } catch (e) {
    unstable_rethrow(e);
    console.error("board.avisar", (e as Error).message);
  }
}
async function sociosExceto(ctx: Ctx, exceto: (string | null)[]) {
  const { data } = await ctx.supabase.from("office_members").select("user_id, role").eq("office_id", ctx.office.id);
  const todos = (data ?? []).map((m) => ({ id: String(m.user_id), socio: m.role === "owner" || m.role === "admin" }));
  const fora = new Set([ctx.user.id, ...exceto.filter(Boolean)]);
  const socios = todos.filter((m) => m.socio && !fora.has(m.id)).map((m) => m.id);
  // sem sócio disponível para conferir: avisa os demais membros
  return socios.length ? socios : todos.filter((m) => !fora.has(m.id)).map((m) => m.id);
}
const linkCard = (tipo: "t" | "d" | "p", id: string) =>
  `/app/board?tab=${tipo === "t" ? "tarefas" : tipo === "d" ? "prazos" : "processos"}&card=${tipo}.${id}`;

/* =====================================================================
 * Tarefas
 * ===================================================================== */

async function validarTarefa(ctx: Ctx, i: TaskInput): Promise<{ ok: true; row: Record<string, unknown> } | Fail> {
  const title = String(i.title ?? "").trim();
  if (title.length < 2) return fail("Descreva a tarefa (mínimo 2 letras).", "title");
  if (title.length > 200) return fail("Título com até 200 caracteres.", "title");
  const description = String(i.description ?? "").trim();
  if (description.length > 4000) return fail("Detalhes com até 4.000 caracteres.", "description");
  const tipo = i.tipo?.trim() || null;
  if (tipo && !TIPO_KEYS.includes(tipo)) return fail("Escolha um tipo da lista.", "tipo");
  const priority = i.priority?.trim() || "normal";
  if (!["baixa", "normal", "alta"].includes(priority)) return fail("Prioridade inválida.", "priority");
  const due = i.due_date?.trim() || null;
  if (due && !isISODate(due)) return fail("Data de vencimento inválida.", "due_date");
  const rec = i.recorrencia?.trim() || null;
  if (rec && !RECORRENCIA_KEYS.includes(rec)) return fail("Repetição inválida.", "recorrencia");
  if (rec && !due) return fail("Para repetir, informe o vencimento.", "recorrencia");

  const assigned = i.assigned_to?.trim() || null;
  // apoio: lista (até MAX_APOIOS); sem lista, vale o campo antigo de um apoio só
  const apoiosBrutos = Array.isArray(i.apoio_ids) ? i.apoio_ids : i.apoio_id ? [i.apoio_id] : [];
  const apoios = [...new Set(apoiosBrutos.map((a) => String(a ?? "").trim()).filter(Boolean))];
  const pediu = i.requested_by?.trim() || null;
  if (assigned && !(await isMember(ctx, assigned))) return fail("Responsável não faz parte da equipe.", "assigned_to");
  if (apoios.length > MAX_APOIOS) return fail(`Apoio: até ${MAX_APOIOS} pessoas.`, "apoio_ids");
  for (const a of apoios) if (!(await isMember(ctx, a))) return fail("Uma das pessoas de apoio não faz parte da equipe.", "apoio_ids");
  if (assigned && apoios.includes(assigned)) return fail("O apoio precisa ser outra pessoa, não o responsável.", "apoio_ids");
  if (pediu && !(await isMember(ctx, pediu))) return fail("Quem pediu não faz parte da equipe.", "requested_by");

  const process = i.process_id?.trim() || null;
  if (process && !(await belongs(ctx, "processes", process))) return fail("Processo inválido.", "process_id");
  const client = i.client_id?.trim() || null;
  if (client && !(await belongs(ctx, "clients", client))) return fail("Cliente inválido.", "client_id");

  const labels = [...new Set((i.labels ?? []).map((l) => String(l).trim()).filter(Boolean))];
  if (labels.length > MAX_LABELS_POR_TAREFA) return fail(`Até ${MAX_LABELS_POR_TAREFA} etiquetas por tarefa.`, "labels");
  if (labels.some((l) => !uuid.safeParse(l).success)) return fail("Etiqueta inválida.", "labels");
  if (labels.length) {
    const { data } = await ctx.supabase.from("task_labels").select("id").eq("office_id", ctx.office.id).in("id", labels).is("archived_at", null);
    if ((data ?? []).length !== labels.length) return fail("Uma das etiquetas não existe mais ou foi aposentada.", "labels");
  }
  return {
    ok: true,
    row: {
      title, description: description || null, tipo, priority, due_date: due, recorrencia: rec,
      assigned_to: assigned, apoio_id: apoios[0] ?? null, apoio_ids: apoios, requested_by: pediu, process_id: process, client_id: client, labels,
    },
  };
}

/** Banco sem a migração 20261210000400_1 (coluna apoio_ids): grava só o primeiro apoio. */
const semColunaApoios = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === "42703" || e.code === "PGRST204") && /apoio_ids/.test(e.message ?? "");
function semApoios(row: Record<string, unknown>) {
  const { apoio_ids: _fora, ...resto } = row;
  void _fora;
  return resto;
}
/** Check antigo do banco recusando um valor novo (tipo "cliente"/"documento", etapa "instrucao"/"sentenca"). */
const checkAntigo = (e: { code?: string; message?: string } | null, coluna: RegExp) => !!e && e.code === "23514" && coluna.test(e.message ?? "");
const MSG_ATUALIZAR_BANCO = "Essa opção fica disponível depois da atualização do banco. Escolha outra por enquanto.";

function checklistDeTexto(texto: string): ChecklistItem[] {
  return texto.split(/\r?\n/).map((l) => l.replace(/^\s*[-*•]\s*/, "").trim()).filter(Boolean)
    .slice(0, MAX_CHECKLIST).map((text) => ({ id: randomUUID(), text: text.slice(0, 200), done: false }));
}

/** Cria (ou reaproveita) etiquetas digitadas na hora. Devolve os ids na ordem. */
async function etiquetasNovas(ctx: Ctx, nomes: string[]): Promise<{ ok: true; ids: string[] } | Fail> {
  if (!nomes.length) return { ok: true, ids: [] };
  for (const n of nomes) if (n.length > 30) return fail(`Etiqueta "${n.slice(0, 20)}…" passa de 30 caracteres.`, "labels");
  const { data: todas } = await ctx.supabase.from("task_labels").select("id, name, archived_at").eq("office_id", ctx.office.id).limit(1000);
  const ids: string[] = [];
  let cor = (todas ?? []).length;
  for (const nome of nomes) {
    const ja = (todas ?? []).find((l) => String(l.name).toLowerCase() === nome.toLowerCase());
    if (ja) {
      if (ja.archived_at) return fail(`A etiqueta "${ja.name}" está aposentada. Peça a um(a) sócio(a) para reativar.`, "labels");
      ids.push(String(ja.id));
      continue;
    }
    const { data, error } = await ctx.supabase.from("task_labels")
      .insert({ office_id: ctx.office.id, name: nome, color: LABEL_COLORS[cor++ % LABEL_COLORS.length], created_by: ctx.user.id })
      .select("id").single();
    if (error || !data) return fail("Não foi possível criar a etiqueta.", "labels");
    ids.push(String(data.id));
  }
  return { ok: true, ids };
}

/**
 * Formulário completo de tarefa. Campos: title, tipo, assigned_to, due_date, process_id, client_id,
 * description, priority, labels (vários), new_label (vários), apoio_id, requested_by, checklist (uma linha por passo), recorrencia.
 */
export async function createTaskV2(form: FormData): Promise<{ ok: true; id: string } | Fail> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await can(ctx, "tarefa.editar"))) return fail(SEM_TAREFA);
    const s = (k: string) => { const v = form.get(k); return typeof v === "string" ? v.trim() : ""; };
    const all = (k: string) => form.getAll(k).filter((v): v is string => typeof v === "string").map((v) => v.trim()).filter(Boolean);
    const novas = [...new Set(all("new_label"))];
    const labels = all("labels");
    if (labels.length + novas.length > MAX_LABELS_POR_TAREFA) return fail(`Até ${MAX_LABELS_POR_TAREFA} etiquetas por tarefa.`, "labels");

    // apoio: vários campos "apoio_ids" (novo) ou um "apoio_id" (formulário antigo)
    const apoioIds = all("apoio_ids");
    const v = await validarTarefa(ctx, {
      title: s("title"), description: s("description"), tipo: s("tipo"), assigned_to: s("assigned_to") || ctx.user.id,
      apoio_ids: apoioIds.length ? apoioIds : s("apoio_id") ? [s("apoio_id")] : [],
      requested_by: s("requested_by"), due_date: s("due_date"), priority: s("priority"),
      process_id: s("process_id"), client_id: s("client_id"), labels, recorrencia: s("recorrencia"),
    });
    if (!v.ok) return v;
    const checklist = checklistDeTexto(s("checklist"));
    const criadas = await etiquetasNovas(ctx, novas);
    if (!criadas.ok) return criadas;
    const finalLabels = [...new Set([...(v.row.labels as string[]), ...criadas.ids])].slice(0, MAX_LABELS_POR_TAREFA);

    const linha = { ...v.row, labels: finalLabels, checklist, office_id: ctx.office.id, created_by: ctx.user.id, col: "a_fazer", position: Date.now() };
    let { data, error } = await ctx.supabase.from("tasks").insert(linha).select("id").single();
    if (semColunaApoios(error)) ({ data, error } = await ctx.supabase.from("tasks").insert(semApoios(linha)).select("id").single());
    if (checkAntigo(error, /tipo/)) return fail(MSG_ATUALIZAR_BANCO, "tipo");
    if (error || !data) return fail("Não foi possível salvar a tarefa.");
    await logActivity(ctx.office.id, ctx.user.id, "task.created", "task", String(data.id), { tipo: v.row.tipo, assigned_to: v.row.assigned_to });
    if (v.row.assigned_to && v.row.assigned_to !== ctx.user.id) {
      await avisar(ctx, [v.row.assigned_to as string], "Nova tarefa para você", `${nomeDe(ctx)}: ${String(v.row.title)}`, linkCard("t", String(data.id)), true);
    }
    const apoiosAvisar = (v.row.apoio_ids as string[]).filter((a) => a !== ctx.user.id);
    if (apoiosAvisar.length) {
      await avisar(ctx, apoiosAvisar, "Você está no apoio de uma tarefa", `${nomeDe(ctx)}: ${String(v.row.title)}`, linkCard("t", String(data.id)), true);
    }
    revalidatePath("/app/board");
    return { ok: true, id: String(data.id) };
  } catch (e) {
    unstable_rethrow(e);
    console.error("createTaskV2", (e as Error).message);
    return fail("Não foi possível salvar a tarefa.");
  }
}

export async function updateTaskV2(id: string, input: TaskInput): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await can(ctx, "tarefa.editar"))) return fail(SEM_TAREFA);
    if (!uuid.safeParse(id).success) return fail("Tarefa não encontrada.");
    // "*": inclui apoio_ids quando a migração 20261210000400_1 já rodou
    const { data: cur } = await ctx.supabase.from("tasks").select("*").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!cur) return fail("Tarefa não encontrada.");
    if (!(await podeMexerTarefa(ctx, cur))) return fail(SEM_OUTROS);
    const v = await validarTarefa(ctx, input);
    if (!v.ok) return v;
    if (cur.deadline_id && (v.row.due_date !== cur.due_date || v.row.title !== cur.title)) {
      return fail("Esta tarefa vem de um prazo. Para mudar título ou data, ajuste o prazo.");
    }
    let { error } = await ctx.supabase.from("tasks").update(v.row).eq("id", id).eq("office_id", ctx.office.id);
    if (semColunaApoios(error)) ({ error } = await ctx.supabase.from("tasks").update(semApoios(v.row)).eq("id", id).eq("office_id", ctx.office.id));
    if (checkAntigo(error, /tipo/)) return fail(MSG_ATUALIZAR_BANCO, "tipo");
    if (error) return fail("Não foi possível salvar.");
    await logActivity(ctx.office.id, ctx.user.id, "task.updated", "task", id);
    if (v.row.assigned_to && v.row.assigned_to !== cur.assigned_to) {
      await avisar(ctx, [v.row.assigned_to as string], "Tarefa passada para você", `${nomeDe(ctx)}: ${String(v.row.title)}`, linkCard("t", id), true);
    }
    revalidatePath("/app/board");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("updateTaskV2", (e as Error).message);
    return fail("Não foi possível salvar.");
  }
}

/** Próxima data de uma tarefa que se repete (sempre a partir de hoje, nunca no passado). */
function proximaData(iso: string, rec: string, hoje: string) {
  const passo = (s: string) => {
    const d = fromISO(s);
    if (rec === "semanal") return toISO(new Date(d.getTime() + 7 * DAY));
    if (rec === "quinzenal") return toISO(new Date(d.getTime() + 14 * DAY));
    const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, day = d.getUTCDate();
    const ultimo = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return toISO(new Date(Date.UTC(y, m, Math.min(day, ultimo))));
  };
  let next = passo(iso);
  for (let i = 0; i < 120 && next < hoje; i++) next = passo(next);
  return next;
}

/**
 * Move a tarefa. Tarefa de prazo não se move aqui (o prazo tem a própria aba).
 * Ao concluir uma tarefa que se repete, cria a próxima (uma vez só).
 */
export async function moveTaskV2(id: string, col: TaskCol): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!isTaskCol(col)) return fail("Coluna inválida.");
    if (!(await can(ctx, "tarefa.editar"))) return fail(SEM_TAREFA);
    if (!uuid.safeParse(id).success) return fail("Tarefa não encontrada.");
    const { data: cur } = await ctx.supabase.from("tasks")
      .select("*") // "*": inclui apoio_ids quando a migração 20261210000400_1 já rodou
      .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!cur) return fail("Tarefa não encontrada.");
    if (!(await podeMexerTarefa(ctx, cur))) return fail(SEM_OUTROS);
    if (cur.archived_at) return fail("Restaure a tarefa antes de mover.");
    if (cur.deadline_id) return fail("Esta tarefa é de um prazo. Mova o prazo na aba Prazos.");
    if (cur.col === col) return { ok: true };
    const { error } = await ctx.supabase.from("tasks").update({ col, position: Date.now() }).eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível mover.");

    if (col === "feito" && cur.recorrencia && cur.due_date) {
      const { data: filha } = await ctx.supabase.from("tasks").select("id").eq("office_id", ctx.office.id).eq("recorrencia_de", id).limit(1).maybeSingle();
      if (!filha) {
        const checklist = (Array.isArray(cur.checklist) ? (cur.checklist as ChecklistItem[]) : []).map((c) => ({ id: randomUUID(), text: c.text, done: false }));
        const { error: e2 } = await ctx.supabase.from("tasks").insert({
          office_id: ctx.office.id, title: cur.title, description: cur.description, tipo: cur.tipo, priority: cur.priority,
          assigned_to: cur.assigned_to, apoio_id: cur.apoio_id, ...(Array.isArray(cur.apoio_ids) ? { apoio_ids: cur.apoio_ids } : {}), requested_by: cur.requested_by, process_id: cur.process_id,
          client_id: cur.client_id, labels: cur.labels ?? [], checklist, recorrencia: cur.recorrencia, recorrencia_de: id,
          due_date: proximaData(String(cur.due_date), String(cur.recorrencia), hojeBR()), col: "a_fazer", position: Date.now(), created_by: ctx.user.id,
        });
        if (e2) console.error("moveTaskV2 recorrência", e2.message);
      }
    }
    await logActivity(ctx.office.id, ctx.user.id, "task.moved", "task", id, { from: cur.col, to: col });
    revalidatePath("/app/board");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("moveTaskV2", (e as Error).message);
    return fail("Não foi possível mover.");
  }
}

/** Arquivar tira a tarefa do quadro sem apagar; restaurar devolve à coluna em que estava. */
export async function archiveTask(id: string, arquivar: boolean): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await can(ctx, "tarefa.editar"))) return fail(SEM_TAREFA);
    if (!uuid.safeParse(id).success) return fail("Tarefa não encontrada.");
    const { data: cur } = await ctx.supabase.from("tasks").select("*").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!cur) return fail("Tarefa não encontrada.");
    if (!(await podeMexerTarefa(ctx, cur))) return fail(SEM_OUTROS);
    const { error } = await ctx.supabase.from("tasks")
      .update(arquivar ? { archived_at: new Date().toISOString(), archived_by: ctx.user.id } : { archived_at: null, archived_by: null })
      .eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail(arquivar ? "Não foi possível arquivar." : "Não foi possível restaurar.");
    await logActivity(ctx.office.id, ctx.user.id, arquivar ? "task.archived" : "task.restored", "task", id);
    revalidatePath("/app/board");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("archiveTask", (e as Error).message);
    return fail("Não foi possível concluir.");
  }
}

/**
 * Exclui a tarefa de vez (não dá para desfazer). Exige "tarefa.excluir" (Escritório › Equipe);
 * o banco confere a mesma permissão (política "tasks: função permite excluir").
 * Tarefa antiga ligada a prazo não se exclui aqui: ela segue o prazo.
 */
export async function deleteTask(id: string, opts?: { semRecarregar?: boolean }): Promise<R> {
  try {
    const semRecarregar = z.object({ semRecarregar: z.boolean().optional() }).optional().safeParse(opts).data?.semRecarregar === true;
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!uuid.safeParse(id).success) return fail("Tarefa não encontrada.");
    if (!(await can(ctx, "tarefa.excluir"))) return fail("Sua função no escritório não permite excluir tarefas. Arquive a tarefa ou fale com um(a) sócio(a).");
    const { data: cur } = await ctx.supabase.from("tasks").select("id, title, col, deadline_id, archived_at, process_id")
      .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!cur) return fail("Tarefa não encontrada.");
    if (cur.deadline_id) return fail("Esta tarefa é de um prazo e segue o prazo. Arquive a tarefa se não quiser vê-la.");
    const { data: apagadas, error } = await ctx.supabase.from("tasks").delete().eq("id", id).eq("office_id", ctx.office.id).select("id");
    if (error) return fail("Não foi possível excluir.");
    if (!apagadas?.length) return fail("Sua função no escritório não permite excluir tarefas.");
    await logActivity(ctx.office.id, ctx.user.id, "task.deleted", "task", id, {
      title: String(cur.title).slice(0, 200), col: cur.col, arquivada: !!cur.archived_at, process_id: cur.process_id ?? null,
    });
    if (!semRecarregar) revalidatePath("/app/board");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("deleteTask", (e as Error).message);
    return fail("Não foi possível excluir.");
  }
}

/** Grava o checklist inteiro (marcar, desmarcar, incluir, remover passos). */
export async function setChecklist(id: string, items: ChecklistItem[]): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    const p = z.array(z.object({ id: z.string().min(1).max(64), text: z.string().trim().min(1).max(200), done: z.boolean() })).max(MAX_CHECKLIST).safeParse(items);
    if (!p.success) return fail(`O checklist aceita até ${MAX_CHECKLIST} passos de até 200 caracteres.`);
    if (!(await can(ctx, "tarefa.editar"))) return fail(SEM_TAREFA);
    if (!uuid.safeParse(id).success) return fail("Tarefa não encontrada.");
    const { data: cur } = await ctx.supabase.from("tasks").select("*").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!cur) return fail("Tarefa não encontrada.");
    if (!(await podeMexerTarefa(ctx, cur))) return fail(SEM_OUTROS);
    const { error } = await ctx.supabase.from("tasks").update({ checklist: p.data }).eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível salvar o checklist.");
    revalidatePath("/app/board");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("setChecklist", (e as Error).message);
    return fail("Não foi possível salvar o checklist.");
  }
}

/* =====================================================================
 * Prazos por etapa e conferência
 * ===================================================================== */

/**
 * Move um prazo confirmado entre as etapas. Ir para "concluido" marca o prazo como cumprido
 * e respeita a regra de conferência (também garantida no banco). Sair de "concluido" reabre (só sócio).
 */
export async function moveDeadlineEtapa(id: string, etapa: EtapaPrazo): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!isEtapaPrazo(etapa)) return fail("Coluna inválida.");
    if (!uuid.safeParse(id).success) return fail("Prazo não encontrado.");
    const { data: d } = await ctx.supabase.from("deadlines")
      .select("id, title, status, etapa, assigned_to, conferido_por, enviado_conferencia_por, publication_id")
      .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!d) return fail("Prazo não encontrado.");
    if (d.status === "sugerido") return fail("Confirme o prazo antes de movê-lo. Abra a publicação e confira a contagem.");
    if (d.status !== "confirmado" && d.status !== "cumprido") return fail("Este prazo foi descartado ou cancelado.");
    if (d.etapa === etapa) return { ok: true };
    const cfg = await loadConfig(ctx);
    if (cfg.prazos.ocultas.includes(etapa)) return fail("Esta coluna está oculta na configuração do quadro.");

    if (etapa === "concluido") {
      if (!(await can(ctx, "prazo.baixar"))) return fail(SEM_BAIXA);
      const motivo = bloqueioConclusao({
        exigir: cfg.exigirConferencia, sociosDispensam: cfg.sociosDispensam, souSocio: isSocio(ctx), equipeDeUm: await equipeDeUm(ctx),
        protocolarDireto: isSocio(ctx) || (await can(ctx, "board.protocolar_direto")),
        conferidoPor: d.conferido_por as string | null, enviadoPor: d.enviado_conferencia_por as string | null, responsavel: d.assigned_to as string | null,
      });
      if (motivo) return fail(motivo);
      const { data: upd, error } = await ctx.supabase.from("deadlines")
        .update({ status: "cumprido", etapa: "concluido", done_at: new Date().toISOString() })
        .eq("id", id).eq("office_id", ctx.office.id).eq("status", "confirmado").select("id");
      if (error) return fail(error.code === "P0001" ? error.message : "Não foi possível concluir o prazo.");
      if (!upd?.length) return fail("O prazo mudou enquanto você olhava. Atualize a página.");
      // tarefas antigas ligadas ao prazo acompanham
      await ctx.supabase.from("tasks").update({ col: "feito", position: Date.now() }).eq("deadline_id", id).eq("office_id", ctx.office.id).neq("col", "feito");
    } else {
      const reabrindo = d.status === "cumprido";
      if (reabrindo && !isSocio(ctx) && !(await can(ctx, "prazo.reabrir"))) return fail("Sua função não permite reabrir um prazo cumprido.");
      const patch: Record<string, unknown> = { etapa };
      if (reabrindo) { patch.status = "confirmado"; patch.done_at = null; }
      if (etapa === "conferir") { patch.enviado_conferencia_por = ctx.user.id; patch.conferido_por = null; patch.conferido_em = null; }
      const { data: upd, error } = await ctx.supabase.from("deadlines").update(patch)
        .eq("id", id).eq("office_id", ctx.office.id).eq("status", String(d.status)).select("id");
      if (error) return fail(error.code === "P0001" ? error.message : "Não foi possível mover.");
      if (!upd?.length) return fail("O prazo mudou enquanto você olhava. Atualize a página.");
      if (reabrindo) await ctx.supabase.from("tasks").update({ col: "fazendo", position: Date.now() }).eq("deadline_id", id).eq("office_id", ctx.office.id).eq("col", "feito");
      if (etapa === "conferir") {
        const para = await sociosExceto(ctx, [d.assigned_to as string | null]);
        await avisar(ctx, para, "Prazo para conferir", `${nomeDe(ctx)} pediu conferência: ${d.title}`, linkCard("d", id));
      }
    }
    await logActivity(ctx.office.id, ctx.user.id, "deadline.etapa", "deadline", id, { from: d.etapa, to: etapa });
    if (etapa === "concluido" || d.status === "cumprido") revalidatePath("/app", "layout"); // Hoje, Agenda e Publicações
    else revalidatePath("/app/board");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("moveDeadlineEtapa", (e as Error).message);
    return fail("Não foi possível mover.");
  }
}

/**
 * Conferência por outra pessoa. aprovado=true assina a conferência; false devolve para "Em andamento" com a observação.
 */
export async function conferirPrazo(id: string, aprovado: boolean, observacao = ""): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!uuid.safeParse(id).success) return fail("Prazo não encontrado.");
    const obs = String(observacao ?? "").trim().slice(0, 500);
    if (!aprovado && obs.length < 3) return fail("Diga o que precisa ser corrigido.", "observacao");
    if (!isSocio(ctx) && !(await can(ctx, "board.conferir"))) return fail(SEM_CONFERIR);
    const { data: d } = await ctx.supabase.from("deadlines")
      .select("id, title, status, etapa, assigned_to, enviado_conferencia_por, conferido_por")
      .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!d) return fail("Prazo não encontrado.");
    if (d.status !== "confirmado" || d.etapa !== "conferir") return fail("O prazo não está na conferência.");
    if (!podeConferir(ctx.user.id, d.enviado_conferencia_por as string | null, d.assigned_to as string | null, await equipeDeUm(ctx))) {
      return fail("Quem fez o trabalho não confere o próprio prazo. Peça para outra pessoa da equipe.");
    }
    const patch = aprovado ? { conferido_por: ctx.user.id, conferido_em: new Date().toISOString() } : { etapa: "fazendo" };
    const { data: upd, error } = await ctx.supabase.from("deadlines").update(patch)
      .eq("id", id).eq("office_id", ctx.office.id).eq("etapa", "conferir").select("id");
    if (error) return fail(error.code === "P0001" ? error.message : "Não foi possível registrar a conferência.");
    if (!upd?.length) return fail("O prazo mudou enquanto você olhava. Atualize a página.");
    const para = [d.assigned_to as string | null, d.enviado_conferencia_por as string | null];
    if (aprovado) await avisar(ctx, para, "Prazo conferido", `${nomeDe(ctx)} conferiu: ${d.title}. Pode protocolar.`, linkCard("d", id));
    else await avisar(ctx, para, "Prazo devolvido na conferência", `${nomeDe(ctx)}: ${obs}`, linkCard("d", id));
    // nomes próprios: "deadline.conferido" já é a conferência da data no tribunal (Publicações)
    await logActivity(ctx.office.id, ctx.user.id, aprovado ? "deadline.conferencia_ok" : "deadline.conferencia_devolvida", "deadline", id, aprovado ? {} : { observacao: obs });
    revalidatePath("/app/board");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("conferirPrazo", (e as Error).message);
    return fail("Não foi possível registrar a conferência.");
  }
}

/** Troca o responsável do prazo (sócio ou o responsável atual). Leva junto o evento da Agenda. */
export async function setDeadlineResponsavel(id: string, userId: string | null): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!uuid.safeParse(id).success) return fail("Prazo não encontrado.");
    const { data: d } = await ctx.supabase.from("deadlines").select("id, title, status, assigned_to").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!d) return fail("Prazo não encontrado.");
    if (!isSocio(ctx) && d.assigned_to !== ctx.user.id && !(await can(ctx, "prazo.passar"))) return fail("Só sócios, o responsável atual ou quem tem a permissão passam o prazo para outra pessoa.");
    if (userId && !(await isMember(ctx, userId))) return fail("Escolha alguém da equipe.", "assigned_to");
    const { error } = await ctx.supabase.from("deadlines").update({ assigned_to: userId }).eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível salvar.");
    await ctx.supabase.from("events").update({ assigned_to: userId }).eq("deadline_id", id).eq("office_id", ctx.office.id);
    await ctx.supabase.from("tasks").update({ assigned_to: userId }).eq("deadline_id", id).eq("office_id", ctx.office.id);
    if (userId) await avisar(ctx, [userId], "Prazo passado para você", `${nomeDe(ctx)}: ${d.title}`, linkCard("d", id));
    await logActivity(ctx.office.id, ctx.user.id, "deadline.assigned", "deadline", id, { to: userId });
    revalidatePath("/app", "layout");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("setDeadlineResponsavel", (e as Error).message);
    return fail("Não foi possível salvar.");
  }
}

/* =====================================================================
 * Processos por etapa
 * ===================================================================== */

export async function setProcessEtapa(id: string, etapa: EtapaProcesso): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!isEtapaProcesso(etapa)) return fail("Etapa inválida.");
    if (!(await can(ctx, "processo.editar"))) return fail(SEM_PROCESSO);
    if (!uuid.safeParse(id).success) return fail("Processo não encontrado.");
    const { data: cur } = await ctx.supabase.from("processes").select("etapa").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!cur) return fail("Processo não encontrado.");
    if (cur.etapa === etapa) return { ok: true };
    const { error } = await ctx.supabase.from("processes").update({ etapa }).eq("id", id).eq("office_id", ctx.office.id);
    // "instrucao"/"sentenca" recusadas pelo check antigo: migração 20261210000400_1 pendente
    if (checkAntigo(error, /etapa/)) return fail(MSG_ATUALIZAR_BANCO);
    if (error) return fail("Não foi possível mover.");
    await logActivity(ctx.office.id, ctx.user.id, "process.etapa", "process", id, { from: cur.etapa, to: etapa });
    revalidatePath("/app/board");
    revalidatePath(`/app/processos/${id}`);
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("setProcessEtapa", (e as Error).message);
    return fail("Não foi possível mover.");
  }
}

/**
 * "Aceitar todas" em Revisar etapas: move cada processo para a etapa sugerida (até 200 por vez).
 * Mesma permissão e mesmo registro no histórico do mover um a um. Devolve quantos mudaram e quantos falharam.
 */
export async function aceitarSugestoesEtapa(itens: { id: string; etapa: EtapaProcesso }[]): Promise<{ ok: true; movidos: number; falhas: number; falhaIds: string[] } | Fail> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    const p = z.array(z.object({ id: z.string().uuid(), etapa: z.string() })).min(1).max(200).safeParse(itens);
    if (!p.success) return fail("Nenhuma sugestão para aceitar.");
    if (p.data.some((i) => !isEtapaProcesso(i.etapa))) return fail("Etapa inválida.");
    if (!(await can(ctx, "processo.editar"))) return fail(SEM_PROCESSO);
    const porId = new Map(p.data.map((i) => [i.id.toLowerCase(), i.etapa as EtapaProcesso]));
    const { data: atuais } = await ctx.supabase.from("processes").select("id, etapa").eq("office_id", ctx.office.id).in("id", [...porId.keys()]);
    const achados = new Set((atuais ?? []).map((a) => String(a.id).toLowerCase()));
    // não encontrados no escritório também contam como falha (e continuam na lista de quem pediu)
    const falhaIds = [...porId.keys()].filter((id) => !achados.has(id));
    let movidos = 0;
    let precisaBanco = false;
    for (const cur of atuais ?? []) {
      const id = String(cur.id), etapa = porId.get(id.toLowerCase())!;
      if (cur.etapa === etapa) continue;
      const { error } = await ctx.supabase.from("processes").update({ etapa }).eq("id", id).eq("office_id", ctx.office.id).eq("etapa", String(cur.etapa));
      if (error) { falhaIds.push(id.toLowerCase()); if (checkAntigo(error, /etapa/)) precisaBanco = true; continue; }
      movidos++;
      await logActivity(ctx.office.id, ctx.user.id, "process.etapa", "process", id, { from: cur.etapa, to: etapa, lote: true });
    }
    if (!movidos && precisaBanco) return fail(MSG_ATUALIZAR_BANCO);
    revalidatePath("/app/board");
    return { ok: true, movidos, falhas: falhaIds.length, falhaIds };
  } catch (e) {
    unstable_rethrow(e);
    console.error("aceitarSugestoesEtapa", (e as Error).message);
    return fail("Não foi possível aceitar as sugestões.");
  }
}

export async function setProcessArea(id: string, area: string | null): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (area && !(AREA_KEYS as readonly string[]).includes(area)) return fail("Área inválida.");
    if (!(await can(ctx, "processo.editar"))) return fail(SEM_PROCESSO);
    if (!(await belongs(ctx, "processes", id))) return fail("Processo não encontrado.");
    const { error } = await ctx.supabase.from("processes").update({ area: area || null }).eq("id", id).eq("office_id", ctx.office.id);
    // Área nova ("imobiliario") recusada pelo check antigo: migração 20261208000500_1 pendente
    if (error?.code === "23514" && /area/i.test(error.message ?? "")) return fail("Essa área fica disponível depois da atualização do banco. Escolha outra por enquanto.");
    if (error) return fail("Não foi possível salvar.");
    await logActivity(ctx.office.id, ctx.user.id, "process.area", "process", id, { area });
    revalidatePath("/app/board");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("setProcessArea", (e as Error).message);
    return fail("Não foi possível salvar.");
  }
}

/** "Agora não" para uma sugestão de etapa: ela some até surgir uma sugestão diferente. */
export async function ignorarSugestaoEtapa(id: string, etapa: EtapaProcesso): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!isEtapaProcesso(etapa)) return fail("Etapa inválida.");
    if (!(await can(ctx, "processo.editar"))) return fail(SEM_PROCESSO);
    if (!(await belongs(ctx, "processes", id))) return fail("Processo não encontrado.");
    // a sugestão exibida é a da IA (quando houver) ou a das regras: as duas param de aparecer para essa etapa
    const { error } = await ctx.supabase.from("processes").update({ etapa_ignorada: etapa, etapa_sugerida: null }).eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível salvar.");
    revalidatePath("/app/board");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("ignorarSugestaoEtapa", (e as Error).message);
    return fail("Não foi possível salvar.");
  }
}

/* ---------- Sugerir etapas com IA (item 135): lê as publicações recentes; nunca move ---------- */

async function permitido(bucket: string, max: number, windowSeconds: number) {
  const { data, error } = await createAdminClient().rpc("hit_rate_limit", { p_bucket: bucket, p_max: max, p_window_seconds: windowSeconds });
  if (error) return true;
  return data === true;
}
const normTxt = (s: string) => s.normalize("NFC").replace(/[“”"]/g, "\"").replace(/\s+/g, " ").trim().toLowerCase();
/** A citação precisa existir no texto (anti-alucinação): compara até 160 caracteres. */
function citado(trecho: unknown, texto: string) {
  if (typeof trecho !== "string") return null;
  const t = normTxt(trecho);
  if (t.length < 6) return null;
  return normTxt(texto).includes(t.length > 160 ? t.slice(0, 160) : t) ? trecho.replace(/\s+/g, " ").trim().slice(0, 400) : null;
}

const SYSTEM_ETAPA = `Você ajuda advogados brasileiros a manter em dia a etapa de cada processo, lendo as publicações mais recentes do DJEN.
Responda SOMENTE com JSON válido. Etapas possíveis:
- conhecimento: fase inicial (petição inicial, citação, contestação, réplica), antes da produção de provas;
- instrucao: produção de provas (especificação de provas, perícia, laudo, audiência de instrução, oitiva de testemunhas);
- sentenca: sentença publicada e prazo de recurso em aberto, ainda sem recurso interposto;
- recursal: recurso pendente de julgamento (apelação, agravo, recurso especial, recurso ordinário, recurso inominado);
- cumprimento: cumprimento de sentença ou execução;
- encerrado: arquivado, baixado ou extinto, sem nada pendente.
Regras:
- Só sugira etapa diferente da atual quando o texto deixar claro. Na dúvida, "etapa": null.
- "trecho": cópia LITERAL de uma frase curta da publicação que comprova a etapa.
- "motivo": uma frase curta, em português simples, sem jargão.
- Nunca invente.`;

const ETAPA_IA_LOTE = 6;

/**
 * Lê com IA as publicações mais recentes dos processos que receberam novidade desde a última leitura
 * (até 6 por vez) e grava a etapa sugerida. Nada é movido: a sugestão aparece em "Revisar etapas".
 * Limite: 10 leituras por hora por escritório.
 */
export async function sugerirEtapasComIA(): Promise<{ ok: true; analisados: number; sugestoes: number } | Fail> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!iaProcessoLigada(ctx.office)) return fail("A IA está desligada nas preferências do escritório.");
    if (!(await can(ctx, "processo.editar"))) return fail(SEM_PROCESSO);

    // processos com publicação nos últimos 180 dias (a mais recente primeiro)
    const desde = toISO(new Date(fromISO(hojeBR()).getTime() - 180 * DAY));
    const { data: recentes } = await ctx.supabase.from("publications").select("process_id, created_at")
      .eq("office_id", ctx.office.id).eq("ativo", true).not("process_id", "is", null).gte("data_disponibilizacao", desde)
      .order("created_at", { ascending: false }).limit(1000);
    const ultimaPub = new Map<string, string>();
    for (const r of recentes ?? []) {
      const k = String(r.process_id);
      if (!ultimaPub.has(k)) ultimaPub.set(k, String(r.created_at));
    }
    if (!ultimaPub.size) return { ok: true, analisados: 0, sugestoes: 0 };

    const candidatosIds = [...ultimaPub.keys()].slice(0, 120);
    const { data: procs } = await ctx.supabase.from("processes").select("id, numero_mask, classe, etapa, etapa_ia_em")
      .eq("office_id", ctx.office.id).in("id", candidatosIds).neq("etapa", "encerrado");
    const fila = (procs ?? [])
      .filter((p) => !p.etapa_ia_em || String(ultimaPub.get(String(p.id))) > String(p.etapa_ia_em))
      .sort((a, b) => String(ultimaPub.get(String(b.id))).localeCompare(String(ultimaPub.get(String(a.id)))))
      .slice(0, ETAPA_IA_LOTE);
    if (!fila.length) return { ok: true, analisados: 0, sugestoes: 0 };
    if (!(await permitido(`ia-etapas:${ctx.office.id}`, 10, 3600))) return fail("Limite de 10 leituras com IA por hora atingido. Tente mais tarde.");

    const ids = fila.map((p) => String(p.id));
    const { data: pubs } = await ctx.supabase.from("publications").select("process_id, data_disponibilizacao, classe, texto")
      .eq("office_id", ctx.office.id).eq("ativo", true).in("process_id", ids).not("texto", "is", null)
      .order("data_disponibilizacao", { ascending: false }).limit(60);
    type Fonte = { ref: string; data: string; texto: string; classe: string | null };
    const fontes = new Map<string, Fonte[]>();
    for (const x of pubs ?? []) {
      const k = String(x.process_id);
      const arr = fontes.get(k) ?? [];
      if (arr.length < 2 && typeof x.texto === "string" && x.texto.trim()) {
        arr.push({ ref: "", data: String(x.data_disponibilizacao).slice(0, 10), texto: x.texto, classe: (x.classe as string | null) ?? null });
      }
      fontes.set(k, arr);
    }

    const refs = new Map<string, { id: string; atual: EtapaProcesso; fontes: Fonte[] }>();
    const blocos: string[] = [];
    fila.forEach((p, i) => {
      const fs = fontes.get(String(p.id)) ?? [];
      if (!fs.length) return;
      const ref = `X${i + 1}`;
      const atual: EtapaProcesso = isEtapaProcesso(p.etapa) ? p.etapa : "conhecimento";
      fs.forEach((f, j) => { f.ref = `${ref}-P${j + 1}`; });
      refs.set(ref, { id: String(p.id), atual, fontes: fs });
      blocos.push(`[${ref}] Processo ${p.numero_mask ?? "sem número"} · Classe: ${p.classe ?? "-"} · Etapa atual: ${atual}\n`
        + fs.map((f) => `[${f.ref}] Disponibilizada em ${f.data} · Classe: ${f.classe ?? "-"}\n"""\n${f.texto.slice(0, 1_800)}\n"""`).join("\n"));
    });

    const agora = new Date().toISOString();
    // processos sem texto para ler também contam como lidos (não voltam para a fila até chegar publicação nova)
    const marcarLidos = () => ctx.supabase.from("processes").update({ etapa_ia_em: agora }).eq("office_id", ctx.office.id).in("id", ids);
    if (!blocos.length) { await marcarLidos(); return { ok: true, analisados: 0, sugestoes: 0 }; }

    const user = `${blocos.join("\n\n")}

Devolva o JSON:
{"processos":[{"ref":"X1","etapa":${ETAPAS_PROCESSO.map((e) => `"${e.key}"`).join("|")}|null,"motivo":string,"trecho":string,"fonte":"X1-P1"}]}`;

    type Item = { ref?: unknown; etapa?: unknown; motivo?: unknown; trecho?: unknown; fonte?: unknown } | null;
    let parsed: { processos?: Item[] } | null = null;
    try {
      const { content } = await aiChat({
        feature: "sugerir_etapas", officeId: ctx.office.id, userId: ctx.user.id, json: true, maxTokens: 1_200, temperature: 0.1,
        messages: [{ role: "system", content: SYSTEM_ETAPA }, { role: "user", content: user }],
      });
      parsed = parseJsonLoose<{ processos?: Item[] }>(content);
    } catch (e) {
      console.error("sugerirEtapasComIA", (e as Error).message);
      return fail("A IA não respondeu agora. Tente de novo em instantes.");
    }
    if (!parsed) return fail("A IA devolveu uma resposta que não conseguimos ler. Tente de novo.");

    let sugestoes = 0;
    for (const it of Array.isArray(parsed.processos) ? parsed.processos.slice(0, ETAPA_IA_LOTE) : []) {
      const alvo = refs.get(String(it?.ref ?? "").trim().toUpperCase());
      const etapa = String(it?.etapa ?? "").trim().toLowerCase();
      if (!alvo || !(ETAPA_PROCESSO_KEYS as string[]).includes(etapa) || etapa === alvo.atual) continue;
      // a citação tem de estar na publicação indicada (ou em outra do mesmo processo)
      const indicada = alvo.fontes.find((f) => f.ref === String(it?.fonte ?? "").trim().toUpperCase());
      const trecho = (indicada && citado(it?.trecho, indicada.texto)) || alvo.fontes.map((f) => citado(it?.trecho, f.texto)).find(Boolean) || null;
      if (!trecho) continue;
      const fonte = alvo.fontes.find((f) => citado(trecho, f.texto)) ?? alvo.fontes[0];
      const motivo = typeof it?.motivo === "string" && it.motivo.trim() ? it.motivo.replace(/\s+/g, " ").trim().slice(0, 240) : "A publicação indica mudança de etapa.";
      const { error } = await ctx.supabase.from("processes").update({
        etapa_sugerida: etapa, etapa_sugerida_motivo: `${motivo} (publicação de ${fonte.data.split("-").reverse().join("/")})`.slice(0, 300),
        etapa_sugerida_trecho: trecho,
      }).eq("id", alvo.id).eq("office_id", ctx.office.id).neq("etapa", etapa);
      if (!error) sugestoes++;
    }
    await marcarLidos();
    await logActivity(ctx.office.id, ctx.user.id, "process.ai_etapas", "office", ctx.office.id, { analisados: refs.size, sugestoes });
    revalidatePath("/app/board");
    return { ok: true, analisados: refs.size, sugestoes };
  } catch (e) {
    unstable_rethrow(e);
    console.error("sugerirEtapasComIA", (e as Error).message);
    return fail("Não foi possível ler as publicações agora.");
  }
}

/* =====================================================================
 * Configuração do quadro, etiquetas e modelos (sócios)
 * ===================================================================== */

export async function saveBoardConfig(input: BoardConfig): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!isSocio(ctx) && !(await can(ctx, "board.configurar"))) return fail("Sua função não permite configurar o quadro.");
    const n = input?.diasNoQuadro;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 30) return fail("Dias no quadro: de 1 a 30.", "diasNoQuadro");
    const w = input?.limiteAndamento;
    if (typeof w !== "number" || !Number.isInteger(w) || w < 0 || w > 50) return fail("Limite em andamento: de 0 (sem limite) a 50.", "limiteAndamento");
    const rot = [input?.prazos?.rotulos, input?.tarefas?.rotulos, input?.processos?.rotulos]
      .flatMap((r) => (r && typeof r === "object" ? Object.values(r) : []));
    if (rot.some((v) => typeof v === "string" && v.trim().length > ROTULO_MAX)) return fail(`Nomes de coluna com até ${ROTULO_MAX} caracteres.`);
    const config = normalizeConfig(input);
    const { error } = await ctx.supabase.from("board_settings")
      .upsert({ office_id: ctx.office.id, config, updated_by: ctx.user.id, updated_at: new Date().toISOString() }, { onConflict: "office_id" });
    if (error) return fail("Não foi possível salvar a configuração.");
    await logActivity(ctx.office.id, ctx.user.id, "board.config", "office", ctx.office.id, config as unknown as Record<string, unknown>);
    revalidatePath("/app/board");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("saveBoardConfig", (e as Error).message);
    return fail("Não foi possível salvar a configuração.");
  }
}

const nomeEtiqueta = z.string().trim().min(1, "Dê um nome à etiqueta.").max(30, "Etiqueta com até 30 caracteres.");

/** Qualquer membro cria etiqueta (também na hora de lançar a tarefa). */
export async function createLabel(name: string, color: string): Promise<{ ok: true; id: string } | Fail> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    const p = nomeEtiqueta.safeParse(name);
    if (!p.success) return fail(p.error.issues[0]?.message ?? "Nome inválido.", "name");
    if (!isLabelColor(color)) return fail("Cor inválida.", "color");
    const { data, error } = await ctx.supabase.from("task_labels").insert({ office_id: ctx.office.id, name: p.data, color, created_by: ctx.user.id }).select("id").single();
    if (error?.code === "23505") return fail("Já existe uma etiqueta com esse nome.", "name");
    if (error || !data) return fail("Não foi possível criar a etiqueta.");
    revalidatePath("/app/board");
    return { ok: true, id: String(data.id) };
  } catch (e) {
    unstable_rethrow(e);
    console.error("createLabel", (e as Error).message);
    return fail("Não foi possível criar a etiqueta.");
  }
}

export async function updateLabel(id: string, name: string, color: string): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!isSocio(ctx) && !(await can(ctx, "board.modelos"))) return fail("Sua função não permite editar etiquetas.");
    const p = nomeEtiqueta.safeParse(name);
    if (!p.success) return fail(p.error.issues[0]?.message ?? "Nome inválido.", "name");
    if (!isLabelColor(color)) return fail("Cor inválida.", "color");
    if (!(await belongs(ctx, "task_labels", id))) return fail("Etiqueta não encontrada.");
    const { error } = await ctx.supabase.from("task_labels").update({ name: p.data, color }).eq("id", id).eq("office_id", ctx.office.id);
    if (error?.code === "23505") return fail("Já existe uma etiqueta com esse nome.", "name");
    if (error) return fail("Não foi possível salvar.");
    revalidatePath("/app/board");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("updateLabel", (e as Error).message);
    return fail("Não foi possível salvar.");
  }
}

/** Aposentar: some das escolhas, mas continua nas tarefas antigas. */
export async function archiveLabel(id: string, aposentar: boolean): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!isSocio(ctx) && !(await can(ctx, "board.modelos"))) return fail("Sua função não permite aposentar etiquetas.");
    if (!(await belongs(ctx, "task_labels", id))) return fail("Etiqueta não encontrada.");
    const { error } = await ctx.supabase.from("task_labels").update({ archived_at: aposentar ? new Date().toISOString() : null }).eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível salvar.");
    revalidatePath("/app/board");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("archiveLabel", (e as Error).message);
    return fail("Não foi possível salvar.");
  }
}

export async function saveChecklistTemplate(input: { id?: string | null; name: string; steps: string[]; keywords: string[] }): Promise<{ ok: true; id: string } | Fail> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!isSocio(ctx) && !(await can(ctx, "board.modelos"))) return fail("Sua função não permite editar modelos de checklist.");
    const name = String(input?.name ?? "").trim();
    if (name.length < 2 || name.length > 60) return fail("Nome do modelo: de 2 a 60 caracteres.", "name");
    const steps = (Array.isArray(input?.steps) ? input.steps : []).map((s) => String(s).trim()).filter(Boolean);
    if (!steps.length) return fail("Inclua pelo menos um passo.", "steps");
    if (steps.length > MAX_CHECKLIST || steps.some((s) => s.length > 200)) return fail(`Até ${MAX_CHECKLIST} passos de até 200 caracteres.`, "steps");
    const keywords = [...new Set((Array.isArray(input?.keywords) ? input.keywords : []).map((s) => String(s).trim().toLowerCase()).filter(Boolean))];
    if (keywords.length > 10 || keywords.some((k) => k.length > 40)) return fail("Até 10 palavras de até 40 caracteres.", "keywords");
    if (input.id) {
      if (!(await belongs(ctx, "checklist_templates", input.id))) return fail("Modelo não encontrado.");
      const { error } = await ctx.supabase.from("checklist_templates").update({ name, steps, keywords }).eq("id", input.id).eq("office_id", ctx.office.id);
      if (error) return fail("Não foi possível salvar o modelo.");
      revalidatePath("/app/board");
      return { ok: true, id: input.id };
    }
    const { data, error } = await ctx.supabase.from("checklist_templates")
      .insert({ office_id: ctx.office.id, name, steps, keywords, created_by: ctx.user.id }).select("id").single();
    if (error || !data) return fail("Não foi possível criar o modelo.");
    revalidatePath("/app/board");
    return { ok: true, id: String(data.id) };
  } catch (e) {
    unstable_rethrow(e);
    console.error("saveChecklistTemplate", (e as Error).message);
    return fail("Não foi possível salvar o modelo.");
  }
}

export async function archiveChecklistTemplate(id: string, aposentar: boolean): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!isSocio(ctx) && !(await can(ctx, "board.modelos"))) return fail("Sua função não permite editar modelos de checklist.");
    if (!(await belongs(ctx, "checklist_templates", id))) return fail("Modelo não encontrado.");
    const { error } = await ctx.supabase.from("checklist_templates").update({ archived_at: aposentar ? new Date().toISOString() : null }).eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível salvar.");
    revalidatePath("/app/board");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    console.error("archiveChecklistTemplate", (e as Error).message);
    return fail("Não foi possível salvar.");
  }
}
