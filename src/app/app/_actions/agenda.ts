"use server";
/**
 * Ações da Agenda e do Hoje: lançamento manual de prazo (com prévia), compromissos com
 * processo/término/local/link/responsável/repetição, assinatura ICS e preferências do onboarding.
 * Todas devolvem { ok } e nunca lançam.
 */
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { revalidatePath } from "next/cache";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { fromISO, toISO, type Holiday } from "@/lib/prazos";
import { META_DIAS_PADRAO } from "@/lib/meta-interna";
import { holidaysFor } from "@/lib/sync";
import { setOnboardingStep } from "@/lib/onboarding";
import { sendPush } from "@/lib/push";
import { sha256 } from "@/lib/security";
import { can, type Perm } from "@/lib/permissions";
import { aplicarFluxoAoConfirmar } from "@/lib/fluxos-servidor";
import { SITE } from "@/lib/site";
import {
  calcularPrazoManual, isISODate, fundamentoDobro, DOBRO_VALORES,
  type PrazoManualResult, type DobroPara, type Marco, type ModoPrazo,
} from "@/app/app/(shell)/agenda/prazo-manual";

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

/** redirect()/notFound() do Next lançam erros com digest "NEXT_...": não podem ser engolidos. */
function rethrowNext(e: unknown) {
  const digest = (e as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
}

const isSocio = (ctx: Ctx) => ctx.role === "owner" || ctx.role === "admin";

/** Permissão granular da função da pessoa (Escritório → Equipe). Sócio (titular ou admin) sempre pode. */
async function semPermissao(ctx: Ctx, perm: Perm, oQue: string): Promise<Fail | null> {
  if (isSocio(ctx) || (await can(ctx, perm))) return null;
  return fail(`Sua função não permite ${oQue}. Peça a um(a) sócio(a) para ajustar em Escritório → Equipe.`);
}

function metaDias(ctx: Ctx) {
  const n = (ctx.office as unknown as { meta_dias?: number | null }).meta_dias;
  return typeof n === "number" && n >= 0 && n <= 10 ? n : META_DIAS_PADRAO;
}

async function belongs(ctx: Ctx, table: "processes" | "events" | "deadlines" | "calendar_feeds" | "clients", id: string) {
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
    rethrowNext(e);
    console.error("agenda.notifySocios", (e as Error).message);
  }
}

const dmy = (iso: string) => iso.split("-").reverse().join("/");
const UFS_TRIB = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SE", "SP", "TO"];
/** Siglas de tribunal aceitas no prazo sem processo (mesmas que tribunalFromCNJ deduz do número). */
const TRIBUNAIS = new Set<string>([
  "STF", "CNJ", "STJ", "CJF", "TST", "TSE", "STM", "TJDFT", "TJMMG", "TJMRS", "TJMSP",
  ...[1, 2, 3, 4, 5, 6].map((n) => `TRF${n}`),
  ...Array.from({ length: 24 }, (_, i) => `TRT${i + 1}`),
  ...UFS_TRIB.filter((u) => u !== "DF").map((u) => `TJ${u}`),
  ...UFS_TRIB.map((u) => `TRE-${u}`),
]);

/** Normaliza a sigla digitada ("trt 02" → "TRT2", "TRESP" → "TRE-SP"); null se não for um tribunal conhecido. */
function siglaTribunal(raw: string): string | null {
  let t = raw.trim().toUpperCase().replace(/\s+/g, "");
  t = t.replace(/^(TRF|TRT)0+(\d)/, "$1$2");
  if (/^TRE[A-Z]{2}$/.test(t)) t = `TRE-${t.slice(3)}`;
  if (t === "TJDF") t = "TJDFT";
  return TRIBUNAIS.has(t) ? t : null;
}

/** Tribunal para os feriados: o do processo (se vier e for do escritório) ou o digitado. */
async function tribunalPara(ctx: Ctx, processId?: string | null, tribunal?: string | null): Promise<{ ok: true; processId: string | null; tribunal: string | null } | Fail> {
  if (processId) {
    if (!uuid.safeParse(processId).success) return fail("Processo inválido.", "process_id");
    const { data: p } = await ctx.supabase.from("processes").select("id, tribunal").eq("id", processId).eq("office_id", ctx.office.id).maybeSingle();
    if (!p) return fail("Processo não encontrado.", "process_id");
    return { ok: true, processId: p.id as string, tribunal: (p.tribunal as string | null) ?? null };
  }
  const raw = (tribunal ?? "").trim();
  if (!raw) return { ok: true, processId: null, tribunal: null };
  const t = siglaTribunal(raw);
  if (!t) return fail("Tribunal não reconhecido. Use a sigla, como TJSP, TRF3 ou TRT2, ou deixe em branco.", "tribunal");
  return { ok: true, processId: null, tribunal: t };
}

/* =====================================================================
   Prazo manual (item 34)
   ===================================================================== */

export type PrazoManualPreviewInput = {
  processId?: string | null;
  tribunal?: string | null;
  modo: ModoPrazo;
  marco: Marco;
  dataBase?: string | null;
  dias?: number | null;
  contagem?: "uteis" | "corridos";
  dobroPara: DobroPara;
  dataFim?: string | null;
};

const prazoSchema = z.object({
  modo: z.enum(["calcular", "data"]),
  marco: z.enum(["disponibilizacao", "intimacao"]).default("disponibilizacao"),
  dataBase: z.string().optional().nullable(),
  dias: z.coerce.number().optional().nullable(),
  contagem: z.enum(["uteis", "corridos"]).default("uteis"),
  dobroPara: z.enum(DOBRO_VALORES).default("nao"),
  dataFim: z.string().optional().nullable(),
});

function validarPrazo(raw: unknown): { ok: true; data: z.infer<typeof prazoSchema> } | Fail {
  const p = prazoSchema.safeParse(raw);
  if (!p.success) return fail("Confira os dados do prazo.");
  const d = p.data;
  if (d.modo === "data") {
    const e = erroData(d.dataFim, "Informe a data fatal.");
    if (e) return fail(e, "data_fim");
    // Data informada direto: não houve contagem, então não há dobro a registrar.
    d.dobroPara = "nao";
  } else {
    const e = erroData(d.dataBase, d.marco === "intimacao" ? "Informe a data da intimação." : "Informe a data de disponibilização.");
    if (e) return fail(e, "data_base");
    const n = d.dias;
    if (n === null || n === undefined || !Number.isFinite(n)) return fail("Informe o prazo em dias (de 1 a 365).", "dias");
    if (!Number.isInteger(n)) return fail("Use um número inteiro de dias, sem vírgula (ex.: 15).", "dias");
    if (n < 1) return fail("O prazo precisa ter pelo menos 1 dia.", "dias");
    if (n > 365) return fail("O prazo pode ter no máximo 365 dias.", "dias");
  }
  return { ok: true, data: d };
}

/** Mensagem para data vazia, inválida ou fora de 2000–2100; null se está certa. */
function erroData(s: string | null | undefined, vazia: string): string | null {
  if (!s) return vazia;
  if (isISODate(s)) return null;
  const y = Number(String(s).slice(0, 4));
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(s)) && (y < 2000 || y > 2100)) return "Use uma data entre 2000 e 2100.";
  return "Data inválida. Confira dia, mês e ano.";
}

async function calcular(ctx: Ctx, d: z.infer<typeof prazoSchema>, tribunal: string | null): Promise<PrazoManualResult> {
  const holidays: Holiday[] = await holidaysFor(tribunal);
  return calcularPrazoManual({
    modo: d.modo, marco: d.marco, dataBase: d.dataBase, dias: d.dias, contagem: d.contagem,
    dobroPara: d.dobroPara, dataFim: d.dataFim, holidays, metaDiasUteis: metaDias(ctx),
  });
}

/** Prévia ao vivo do vencimento (não grava nada). */
export async function previewPrazoManualAction(input: PrazoManualPreviewInput): Promise<{ ok: true; result: PrazoManualResult; tribunal: string | null } | Fail> {
  try {
    const ctx = await requireOffice();
    const v = validarPrazo(input);
    if (!v.ok) return v;
    const t = await tribunalPara(ctx, input.processId || null, input.tribunal || null);
    if (!t.ok) return t;
    return { ok: true, result: await calcular(ctx, v.data, t.tribunal), tribunal: t.tribunal };
  } catch (e) {
    rethrowNext(e);
    console.error("previewPrazoManual", (e as Error).message);
    return fail("Não foi possível calcular agora.");
  }
}

/**
 * Lança um prazo à mão. Sócio com processo pode confirmar na hora (vai para Agenda e Board);
 * quem não é sócio lança "a confirmar" e os sócios são avisados. Nunca cria evento solto.
 */
export async function createPrazoManualAction(form: FormData): Promise<{ ok: true; id: string; status: "confirmado" | "sugerido" } | Fail> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    const negado = await semPermissao(ctx, "prazo.lancar", "lançar prazo");
    if (negado) return negado;
    const g = (k: string) => { const v = form.get(k); return typeof v === "string" ? v : ""; };
    const title = g("title").trim().replace(/\s+/g, " ");
    if (title.length < 2) return fail("Dê um nome ao prazo, como \"Contestação\".", "title");
    if (title.length > 200) return fail("Nome muito longo (máximo 200 caracteres).", "title");
    const notes = g("notes").trim().slice(0, 2000) || null;

    const v = validarPrazo({
      modo: g("modo") || "calcular", marco: g("marco") || "disponibilizacao", dataBase: g("data_base") || null,
      dias: g("dias") || null, contagem: g("contagem") || "uteis", dobroPara: g("dobro_para") || "nao", dataFim: g("data_fim") || null,
    });
    if (!v.ok) return v;
    const t = await tribunalPara(ctx, g("process_id") || null, g("tribunal") || null);
    if (!t.ok) return t;

    const assignedRaw = g("assigned_to");
    if (assignedRaw && !(await isMember(ctx, assignedRaw))) return fail("Responsável não é do escritório.", "assigned_to");
    const who = assignedRaw || ctx.user.id;

    const calc = await calcular(ctx, v.data, t.tribunal);
    // Mesma regra de confirmDeadline (actions.ts): sócio ou função com "prazo.confirmar".
    const podeConfirmar = isSocio(ctx) || (await can(ctx, "prazo.confirmar"));
    const confirmar = podeConfirmar && g("confirmar") === "1" && !!t.processId;
    const status: "confirmado" | "sugerido" = confirmar ? "confirmado" : "sugerido";
    const now = new Date().toISOString();
    const fund = fundamentoDobro(v.data.dobroPara);

    const { data: dl, error } = await ctx.supabase.from("deadlines").insert({
      office_id: ctx.office.id, process_id: t.processId, publication_id: null, title,
      prazo_dias: v.data.modo === "calcular" ? v.data.dias : null,
      contagem: v.data.contagem, em_dobro: v.data.dobroPara !== "nao",
      data_inicio: calc.dataInicio, data_fim: calc.dataFim, meta_interna: calc.metaInterna,
      fundamento: fund || null,
      explanation: {
        origem: "manual", modo: v.data.modo, marco: v.data.marco, data_base: v.data.dataBase ?? null,
        dobro_para: v.data.dobroPara, tribunal: t.tribunal, lancado_por: ctx.user.id, observacoes: notes,
        steps: calc.steps, resumo: calc.resumo, avisos: calc.avisos,
      },
      status, assigned_to: who,
      ...(confirmar ? { confirmed_by: ctx.user.id, confirmed_at: now } : {}),
    }).select("id").single();
    if (error || !dl) return fail("Não foi possível lançar o prazo.");
    const id = dl.id as string;

    const ev = await ctx.supabase.from("events").insert({
      office_id: ctx.office.id, title: `Prazo: ${title}`, kind: "prazo", starts_at: `${calc.dataFim}T12:00:00-03:00`, all_day: true,
      provisional: !confirmar, deadline_id: id, process_id: t.processId, assigned_to: who, created_by: ctx.user.id,
    });
    if (ev.error) {
      await ctx.supabase.from("deadlines").delete().eq("id", id).eq("office_id", ctx.office.id);
      return fail("Não foi possível pôr o prazo na Agenda. Nada foi gravado; tente de novo.");
    }

    if (confirmar) {
      // O prazo aparece no Board pela tabela deadlines; não se cria tarefa ligada a prazo (gatilho tasks_sem_duplicar_prazo).
      await setOnboardingStep(ctx.office.id, "primeiro_prazo");
      // Fluxo de trabalho do tipo do ato (Escritório › Fluxos de trabalho); nunca lança.
      await aplicarFluxoAoConfirmar(ctx.supabase, { officeId: ctx.office.id, deadlineId: id, userId: ctx.user.id });
    } else if (!podeConfirmar) {
      const quem = (ctx.profile as unknown as { full_name?: string | null } | null)?.full_name || ctx.user.email || "Um membro";
      await notifySocios(ctx, `Prazo a confirmar · ${title}`, `${quem} lançou "${title}" com vencimento em ${dmy(calc.dataFim)}. Confira e confirme.`, `/app/agenda?abrir=prazo:${id}`);
    }
    await logActivity(ctx.office.id, ctx.user.id, "deadline.manual", "deadline", id, { data_fim: calc.dataFim, status, modo: v.data.modo, dobro_para: v.data.dobroPara });
    revalidatePath("/app", "layout");
    return { ok: true, id, status };
  } catch (e) {
    rethrowNext(e);
    console.error("createPrazoManual", (e as Error).message);
    return fail("Não foi possível lançar o prazo.");
  }
}

/* =====================================================================
   Compromissos (item 96)
   ===================================================================== */

const KINDS = ["audiencia", "reuniao", "pericia", "atendimento", "diligencia", "outro"] as const;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

const eventSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("")),
  title: z.string().trim().min(2, "Dê um título (mínimo 2 letras).").max(200, "Título muito longo."),
  kind: z.enum(KINDS, { errorMap: () => ({ message: "Escolha o tipo." }) }),
  date: z.string().refine(isISODate, "Informe a data."),
  all_day: z.string().optional(),
  time: z.string().regex(HM, "Hora inválida.").optional().or(z.literal("")),
  end_time: z.string().regex(HM, "Hora de término inválida.").optional().or(z.literal("")),
  process_id: z.string().uuid("Processo inválido.").optional().or(z.literal("")),
  // Cliente (events.client_id, migração 20261208000500_1). client_campo=1: o formulário mostrou o campo.
  client_id: z.string().uuid("Cliente inválido.").optional().or(z.literal("")),
  client_campo: z.literal("1").optional(),
  assigned_to: z.string().uuid("Responsável inválido.").optional().or(z.literal("")),
  location: z.string().trim().max(300, "Local muito longo.").optional(),
  link: z.string().trim().max(500, "Link muito longo.").refine((s) => !s || /^https?:\/\/\S+$/i.test(s), "O link precisa começar com http:// ou https://.").optional(),
  description: z.string().max(2000, "Observações muito longas.").optional(),
  recurrence: z.enum(["", "semanal", "quinzenal", "mensal", "anual"]).optional(),
  repeat_count: z.coerce.number().int().min(2, "Repita ao menos 2 vezes.").max(52, "No máximo 52 repetições.").optional(),
});

/** Ocorrências criadas quando "Quantas vezes" fica em branco, e o máximo por tipo de repetição. */
const REPETE_PADRAO: Record<string, number> = { semanal: 8, quinzenal: 8, mensal: 6, anual: 5 };
const REPETE_MAX: Record<string, number> = { semanal: 52, quinzenal: 52, mensal: 24, anual: 10 };

/** Soma meses mantendo o dia (31 → último dia do mês quando não existe). */
function addMonths(iso: string, n: number) {
  const d = fromISO(iso);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + n, day = d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return toISO(new Date(Date.UTC(y, m, Math.min(day, last))));
}
const addDaysISO = (iso: string, n: number) => toISO(new Date(fromISO(iso).getTime() + n * 86_400_000));

const missingColumn = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === "PGRST204" || e.code === "42703" || /column .* does not exist|Could not find the .* column/i.test(e.message ?? ""));

/** Cria ou edita um compromisso (não prazo). Com repetição, cria todas as ocorrências de uma vez. */
export async function saveEventAction(form: FormData): Promise<{ ok: true; id: string; criados: number } | Fail> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    const negado = await semPermissao(ctx, "agenda.editar", "criar ou editar compromissos");
    if (negado) return negado;
    const raw = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")) as Record<string, string>;
    if (raw.kind === "prazo") return fail("Prazo se lança em \"Lançar prazo\", com a contagem.", "kind");
    if (raw.repeat_count === "") delete raw.repeat_count;
    const p = eventSchema.safeParse(raw);
    if (!p.success) {
      const issue = p.error.issues[0];
      return fail(issue?.message ?? "Confira os dados do compromisso.", issue?.path?.[0] ? String(issue.path[0]) : undefined);
    }
    const d = p.data;
    const allDay = d.all_day === "1" || !d.time;
    if (!allDay && d.end_time && d.time && d.end_time <= d.time) return fail("O término precisa ser depois do início.", "end_time");
    if (d.kind === "audiencia" && !d.process_id) return fail("Audiência precisa de um processo. Escolha o processo ou cadastre-o antes.", "process_id");
    if (d.process_id && !(await belongs(ctx, "processes", d.process_id))) return fail("Processo não encontrado.", "process_id");
    if (d.assigned_to && !(await isMember(ctx, d.assigned_to))) return fail("Responsável não é do escritório.", "assigned_to");
    if (d.client_id && !(await belongs(ctx, "clients", d.client_id))) return fail("Cliente não encontrado.", "client_id");
    /**
     * Cliente gravado à parte: sem a coluna events.client_id (migração pendente), o compromisso salva sem ele.
     * O trigger events_client_same_office confere de novo que o cliente é do escritório.
     */
    const gravarCliente = async (ids: string[]) => {
      if (d.client_campo !== "1" || !ids.length) return;
      const r = await ctx.supabase.from("events").update({ client_id: d.client_id || null }).in("id", ids).eq("office_id", ctx.office.id);
      if (r.error && !missingColumn(r.error)) console.error("saveEvent client_id", r.error.code, r.error.message?.slice(0, 120));
    };

    const startOf = (date: string) => (allDay ? `${date}T12:00:00-03:00` : `${date}T${d.time}:00-03:00`);
    const endOf = (date: string) => (!allDay && d.end_time ? `${date}T${d.end_time}:00-03:00` : null);
    const extras = { location: d.location || null, link: d.link || null };
    const base = {
      title: d.title, kind: d.kind, description: d.description?.trim() || null, all_day: allDay,
      process_id: d.process_id || null, assigned_to: d.assigned_to || ctx.user.id,
    };

    // ---------- Edição de uma ocorrência ----------
    if (d.id) {
      const { data: cur } = await ctx.supabase.from("events").select("id, kind, deadline_id").eq("id", d.id).eq("office_id", ctx.office.id).maybeSingle();
      if (!cur) return fail("Compromisso não encontrado.");
      if (cur.kind === "prazo" || cur.deadline_id) return fail("Prazo se altera pelo próprio prazo (Ajustar o prazo).");
      const upd = { ...base, starts_at: startOf(d.date), ends_at: endOf(d.date) };
      let r = await ctx.supabase.from("events").update({ ...upd, ...extras, updated_at: new Date().toISOString() }).eq("id", d.id).eq("office_id", ctx.office.id);
      if (missingColumn(r.error) && !extras.location && !extras.link) r = await ctx.supabase.from("events").update(upd).eq("id", d.id).eq("office_id", ctx.office.id);
      if (r.error) return fail(r.error.code === "23514" ? "Tipo ou campo não aceito ainda. Atualize o banco (migração da Agenda)." : "Não foi possível salvar.");
      await gravarCliente([d.id]);
      await logActivity(ctx.office.id, ctx.user.id, "event.updated", "event", d.id, { kind: d.kind });
      revalidatePath("/app/agenda"); revalidatePath("/app/hoje");
      return { ok: true, id: d.id, criados: 0 };
    }

    // ---------- Criação (com ou sem repetição) ----------
    const rec = d.recurrence || "";
    // "Quantas vezes" é opcional: em branco, vale o padrão de cada repetição (todo ano: 5 anos; no máximo 10).
    const n = rec ? Math.min(d.repeat_count ?? REPETE_PADRAO[rec], REPETE_MAX[rec]) : 1;
    const dates = Array.from({ length: n }, (_, k) => (rec === "anual" ? addMonths(d.date, 12 * k) : rec === "mensal" ? addMonths(d.date, k) : addDaysISO(d.date, k * (rec === "quinzenal" ? 14 : 7))));
    const seriesId = rec ? randomUUID() : null;
    const rows = dates.map((date) => ({ office_id: ctx.office.id, ...base, starts_at: startOf(date), ends_at: endOf(date), created_by: ctx.user.id }));
    let ins = await ctx.supabase.from("events").insert(rows.map((r) => ({ ...r, ...extras, recurrence: rec || null, series_id: seriesId }))).select("id");
    if (missingColumn(ins.error) && !extras.location && !extras.link && !rec) ins = await ctx.supabase.from("events").insert(rows).select("id");
    if (ins.error || !ins.data?.length) {
      if (missingColumn(ins.error)) return fail("Local, link e repetição ainda não estão disponíveis. Atualize o banco (migração da Agenda).");
      if (ins.error?.code === "23514" && rec === "anual") return fail("Repetir todo ano ainda não está disponível. Atualize o banco (migração da Agenda).", "recurrence");
      return fail(ins.error?.code === "23514" ? "Tipo de compromisso não aceito ainda. Atualize o banco (migração da Agenda)." : "Não foi possível salvar.");
    }
    const id = String(ins.data[0].id);
    if (d.client_id) await gravarCliente(ins.data.map((r) => String(r.id)));
    await logActivity(ctx.office.id, ctx.user.id, "event.created", "event", id, { kind: d.kind, ocorrencias: n });
    revalidatePath("/app/agenda"); revalidatePath("/app/hoje");
    return { ok: true, id, criados: n };
  } catch (e) {
    rethrowNext(e);
    console.error("saveEvent", (e as Error).message);
    return fail("Não foi possível salvar.");
  }
}

/** Exclui um compromisso. `serie`: esta e as próximas ocorrências da repetição. Prazo não se exclui por aqui. */
export async function deleteEventAction(id: string, serie = false): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    const negado = await semPermissao(ctx, "agenda.editar", "excluir compromissos");
    if (negado) return negado;
    if (!uuid.safeParse(id).success) return fail("Compromisso inválido.");
    const full = await ctx.supabase.from("events").select("id, kind, deadline_id, starts_at, series_id").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    const cur = full.error
      ? (await ctx.supabase.from("events").select("id, kind, deadline_id, starts_at").eq("id", id).eq("office_id", ctx.office.id).maybeSingle()).data
      : full.data;
    if (!cur) return fail("Compromisso não encontrado.");
    if (cur.kind === "prazo" || cur.deadline_id) return fail("Prazo não se exclui pela Agenda. Abra o prazo e use Descartar.");
    const seriesId = (cur as unknown as { series_id?: string | null }).series_id ?? null;
    const q = serie && seriesId
      ? ctx.supabase.from("events").delete().eq("office_id", ctx.office.id).eq("series_id", seriesId).gte("starts_at", cur.starts_at as string).is("deadline_id", null)
      : ctx.supabase.from("events").delete().eq("id", id).eq("office_id", ctx.office.id);
    const { error } = await q;
    if (error) return fail("Não foi possível excluir.");
    await logActivity(ctx.office.id, ctx.user.id, "event.deleted", "event", id, { serie: !!(serie && seriesId) });
    revalidatePath("/app/agenda"); revalidatePath("/app/hoje");
    return { ok: true };
  } catch (e) {
    rethrowNext(e);
    console.error("deleteEvent", (e as Error).message);
    return fail("Não foi possível excluir.");
  }
}

const hmDe = (ts: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Sao_Paulo" }).format(new Date(ts));

/**
 * Remarca um compromisso arrastando na grade (nunca prazo). Com `hora`, vai para aquela hora
 * (deixa de ser dia inteiro); sem `hora`, muda só o dia e mantém o horário. A duração é mantida.
 */
export async function moveEventAction(id: string, date: string, hora?: number | null): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    const negado = await semPermissao(ctx, "agenda.editar", "remarcar compromissos");
    if (negado) return negado;
    if (!uuid.safeParse(id).success) return fail("Compromisso inválido.");
    if (!isISODate(date)) return fail("Data inválida.");
    const h = hora === null || hora === undefined ? null : Number(hora);
    if (h !== null && !(Number.isInteger(h) && h >= 0 && h <= 23)) return fail("Hora inválida.");
    const { data: cur } = await ctx.supabase.from("events").select("id, kind, deadline_id, starts_at, ends_at, all_day")
      .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!cur) return fail("Compromisso não encontrado.");
    if (cur.kind === "prazo" || cur.deadline_id) return fail("Prazo não se remarca arrastando. Abra o prazo e use Ajustar o prazo.");

    const allDay = h === null ? !!cur.all_day : false;
    // Solto numa hora: mantém os minutos de antes (14:30 solto às 10h vira 10:30, não 10:00).
    const hm = h !== null ? `${String(h).padStart(2, "0")}:${cur.all_day ? "00" : hmDe(cur.starts_at as string).slice(3, 5)}` : allDay ? "12:00" : hmDe(cur.starts_at as string);
    const inicio = new Date(`${date}T${hm}:00-03:00`);
    const dur = !cur.all_day && cur.ends_at ? new Date(cur.ends_at as string).getTime() - new Date(cur.starts_at as string).getTime() : null;
    const fim = !allDay && dur !== null && dur > 0 ? new Date(inicio.getTime() + dur).toISOString() : null;

    const upd = { starts_at: inicio.toISOString(), ends_at: fim, all_day: allDay };
    let r = await ctx.supabase.from("events").update({ ...upd, updated_at: new Date().toISOString() }).eq("id", id).eq("office_id", ctx.office.id);
    if (missingColumn(r.error)) r = await ctx.supabase.from("events").update(upd).eq("id", id).eq("office_id", ctx.office.id);
    if (r.error) return fail("Não foi possível remarcar.");
    await logActivity(ctx.office.id, ctx.user.id, "event.moved", "event", id, { de: cur.starts_at, para: upd.starts_at });
    revalidatePath("/app/agenda"); revalidatePath("/app/hoje");
    return { ok: true };
  } catch (e) {
    rethrowNext(e);
    console.error("moveEvent", (e as Error).message);
    return fail("Não foi possível remarcar.");
  }
}

/**
 * Liga um prazo lançado sem processo a um processo do escritório (para poder confirmar).
 * A data não muda; se o tribunal do processo tiver feriado diferente, ajuste o prazo depois.
 */
export async function linkDeadlineProcessAction(deadlineId: string, processId: string): Promise<R> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    const negado = await semPermissao(ctx, "prazo.lancar", "alterar prazo");
    if (negado) return negado;
    if (!(await belongs(ctx, "deadlines", deadlineId))) return fail("Prazo não encontrado.");
    if (!(await belongs(ctx, "processes", processId))) return fail("Escolha um processo do escritório.", "process_id");
    const { data: upd, error } = await ctx.supabase.from("deadlines").update({ process_id: processId })
      .eq("id", deadlineId).eq("office_id", ctx.office.id).is("process_id", null).in("status", ["sugerido", "confirmado"]).select("id");
    if (error) return fail("Não foi possível ligar ao processo.");
    if (!upd?.length) return fail("Este prazo já tem processo ou não está mais em aberto.");
    await ctx.supabase.from("events").update({ process_id: processId }).eq("deadline_id", deadlineId).eq("office_id", ctx.office.id).is("process_id", null);
    await ctx.supabase.from("tasks").update({ process_id: processId }).eq("deadline_id", deadlineId).eq("office_id", ctx.office.id).is("process_id", null);
    await logActivity(ctx.office.id, ctx.user.id, "deadline.process_linked", "deadline", deadlineId, { process_id: processId });
    revalidatePath("/app", "layout");
    return { ok: true };
  } catch (e) {
    rethrowNext(e);
    console.error("linkDeadlineProcess", (e as Error).message);
    return fail("Não foi possível ligar ao processo.");
  }
}

/* =====================================================================
   Assinatura de calendário ICS (item 98)
   ===================================================================== */

/** Gera um link novo (o anterior do mesmo tipo é revogado). O link só aparece agora; guardamos o hash. */
export async function createCalendarFeedAction(scope: "meus" | "escritorio"): Promise<{ ok: true; url: string; webcal: string } | Fail> {
  try {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (scope !== "meus" && scope !== "escritorio") return fail("Tipo de agenda inválido.");
    if (scope === "escritorio" && !isSocio(ctx)) return fail("Só sócios assinam a agenda do escritório inteiro.");
    const token = randomBytes(24).toString("base64url");
    await ctx.supabase.from("calendar_feeds").update({ revoked_at: new Date().toISOString() })
      .eq("office_id", ctx.office.id).eq("user_id", ctx.user.id).eq("scope", scope).is("revoked_at", null);
    const { data, error } = await ctx.supabase.from("calendar_feeds")
      .insert({ office_id: ctx.office.id, user_id: ctx.user.id, scope, token_hash: sha256(token), token_hint: token.slice(-4) })
      .select("id").single();
    if (error || !data) return fail("Não foi possível gerar o link agora.");
    await logActivity(ctx.office.id, ctx.user.id, "calendar_feed.created", "calendar_feed", String(data.id), { scope });
    revalidatePath("/app/agenda");
    const url = `${SITE.url}/api/ics/${token}.ics`;
    return { ok: true, url, webcal: url.replace(/^https?:\/\//, "webcal://") };
  } catch (e) {
    rethrowNext(e);
    console.error("createCalendarFeed", (e as Error).message);
    return fail("Não foi possível gerar o link agora.");
  }
}

export async function revokeCalendarFeedAction(id: string): Promise<R> {
  try {
    const ctx = await requireOffice();
    if (!(await belongs(ctx, "calendar_feeds", id))) return fail("Link não encontrado.");
    let q = ctx.supabase.from("calendar_feeds").update({ revoked_at: new Date().toISOString() }).eq("id", id).eq("office_id", ctx.office.id);
    if (!isSocio(ctx)) q = q.eq("user_id", ctx.user.id);
    const { data: alterados, error } = await q.select("id");
    if (error) return fail("Não foi possível revogar.");
    if (!alterados?.length) return fail("Só quem criou o link (ou um(a) sócio(a)) pode revogar.");
    await logActivity(ctx.office.id, ctx.user.id, "calendar_feed.revoked", "calendar_feed", id);
    revalidatePath("/app/agenda");
    return { ok: true };
  } catch (e) {
    rethrowNext(e);
    console.error("revokeCalendarFeed", (e as Error).message);
    return fail("Não foi possível revogar.");
  }
}

/* =====================================================================
   Hoje: ocultar boas-vindas / primeiros passos (itens 62 e 63) — por pessoa
   ===================================================================== */

export async function ocultarOnboardingAction(o: "passos" | "boas_vindas"): Promise<R> {
  try {
    const ctx = await requireOffice();
    if (o !== "passos" && o !== "boas_vindas") return fail("Opção inválida.");
    const key = o === "passos" ? "passos_ocultos" : "boas_vindas_ocultas";
    const admin = createAdminClient();
    const { data } = await admin.from("offices").select("onboarding").eq("id", ctx.office.id).single();
    const ob = (data?.onboarding ?? {}) as Record<string, unknown>;
    const lista = Array.isArray(ob[key]) ? (ob[key] as unknown[]).filter((x): x is string => typeof x === "string") : [];
    if (!lista.includes(ctx.user.id)) {
      const { error } = await admin.from("offices").update({ onboarding: { ...ob, [key]: [...lista, ctx.user.id].slice(-200) } }).eq("id", ctx.office.id);
      if (error) return fail("Não foi possível salvar.");
    }
    revalidatePath("/app/hoje");
    return { ok: true };
  } catch (e) {
    rethrowNext(e);
    console.error("ocultarOnboarding", (e as Error).message);
    return fail("Não foi possível salvar.");
  }
}
