import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { createAdminClient } from "@/lib/supabase/server";
import { sendPush } from "@/lib/push";
import { hojeBR, holidaysFor } from "@/lib/sync";
import { fromISO, toISO, type Holiday } from "@/lib/prazos";
import {
  agendaPrefs, horaDoEscritorio, horaDoResumo, proximaRodadaAgenda, avisarAgora, JANELA_AGENDA_MS,
  avisoFeriado, feriadoAteOFatal, diaInteiroAvisa, avisoTarefa, HORA_DIA_INTEIRO, HORA_VESPERA_DIA_INTEIRO,
  TAREFA_VENCIDA_DIAS, fraseAutoRevisar, type TarefaAviso,
} from "@/lib/lembretes";
import { enviarResumosEmail } from "./resumo-email";
import { avisarControlePrazos } from "./controle-prazos";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Lembretes ativos de prazo confirmado (status 'confirmado', sem baixa).
 * Agenda (vercel.json, UTC = BRT+3):
 *  - 5h a 11h de Brasília, de hora em hora → "0 8-14 * * *" (manhã)
 *      · a cada hora: o resumo de quem escolheu essa hora (profiles.digest_hour, padrão 9h, depois da busca diária do DJEN das 08:24/08:44; digest_enabled liga/desliga);
 *      · às 7h: também os lembretes individuais (meta, véspera, fatal, vencido) de quem não recebe resumo.
 *  - 13h de Brasília → "0 16 * * *"  (tarde: reforço do dia fatal + o que a manhã não entregou)
 *  - 14h a 20h de Brasília, de hora em hora → "0 17-23 * * *" (só os avisos de compromisso da agenda)
 *
 * Quando avisa (cada aviso no máximo 1 vez por dia, controlado por deadline_reminders):
 *  - meta:        meta interna é hoje
 *  - vespera:     hoje é o dia útil anterior ao fatal (fins de semana e feriados do tribunal)
 *  - fatal:       o fatal é hoje (manhã)
 *  - fatal_tarde: o fatal é hoje e ainda não houve baixa (tarde)
 *  - vencido:     venceu há 1 a 5 dias e segue sem baixa
 * Quem recebe: responsável (assigned_to) → quem confirmou (confirmed_by) → sócios (owner/admin).
 * Prazo agendado automaticamente (auto_agendado, confirmed_by nulo) entra igual: sem responsável, vai aos sócios.
 * O resumo da manhã também conta os automáticos que esperam revisão ("N prazos agendados automaticamente esperam revisão").
 * De manhã, cada pessoa recebe UM resumo por escritório ("Hoje: N prazos, M a confirmar, K publicações novas"),
 * e não um push por prazo. profiles.reminders_enabled = false desliga resumo, meta e véspera;
 * o dia fatal e o vencido sem baixa continuam chegando.
 * Hora do resumo: a da pessoa (profiles.digest_hour) ou a do escritório (offices.settings.avisos.resumo_hora),
 * conforme profiles.prefs.resumo_hora_propria (regra em src/lib/lembretes.ts, horaDoResumo).
 * O resumo e a véspera citam o próximo feriado dos tribunais do escritório ("Amanhã (08/12) não conta prazo no TJPR").
 *
 * Compromissos da agenda (audiência, reunião, perícia, atendimento, diligência, outros; os de prazo ficam de fora):
 *  - antes:       em toda rodada, avisa quem tem compromisso cuja hora desejada (início − antecedência da pessoa)
 *                 cai antes da próxima rodada. O cron roda de hora em hora das 5h às 11h e das 13h às 20h, então o
 *                 aviso pode sair um pouco antes do pedido (ex.: os da noite saem às 20h), nunca depois do início.
 *  - dia_inteiro: compromisso de dia inteiro de hoje, na rodada da manhã da hora do resumo da pessoa.
 *  Quem recebe: o responsável (assigned_to); sem responsável, toda a equipe. Preferências em profiles.prefs
 *  (lembrete_agenda, lembrete_agenda_min, lembrete_dia_inteiro). Idempotência em event_reminders
 *  (migração 20261208000200_1; sem ela, os avisos de compromisso ficam desligados).
 * Aceita ?slot=manha|tarde para rodar manualmente (manhã manual: resumo de todos, como às 7h);
 * sem ele, decide pela hora de Brasília.
 *
 * Paridade (migração 20261210000900_1):
 *  - ?modo=agenda (vercel.json, de 10 em 10 min fora das horas cheias): só os avisos "antes" dos compromissos,
 *    para 10, 15 e 30 minutos de antecedência saírem na hora certa (proximaRodadaAgenda).
 *  - As preferências desligam só o PUSH: o sino recebe o aviso mesmo assim (meta, véspera, compromissos, tarefas).
 *    Exceções: "Não avisar" nos compromissos de dia inteiro não gera aviso nenhum.
 *  - Dia inteiro: no dia às 8h (padrão), no dia na hora do resumo, na véspera às 18h ou véspera e dia
 *    (profiles.prefs.lembrete_dia_inteiro_modo; event_reminders.kind 'vespera').
 *  - Tarefas: na rodada completa da manhã, aviso das tarefas abertas que vencem hoje, amanhã ou venceram há até
 *    5 dias, para o responsável (sem responsável, quem criou). Push conforme profiles.notify_tasks.
 *    Idempotência em task_reminders (sem a tabela, não avisa).
 *
 * Resumo da manhã por e-mail (./resumo-email.ts, migração 20261214000200_1): nas rodadas da manhã, para quem não tem
 * push ativo ou escolheu receber por e-mail (profiles.prefs.resumo_email). Só com RESEND_API_KEY e EMAIL_RESUMO_ATIVO=1;
 * no máximo 1 por pessoa por dia. Roda depois de tudo e nunca derruba o resto da rodada.
 */
const HORA_LEMBRETES = 7; // hora (Brasília) dos lembretes individuais da manhã e resumo padrão
const HORA_TARDE = 13; // hora (Brasília) da rodada completa da tarde; as de 14h a 20h só cuidam da agenda

type Kind = "meta" | "vespera" | "fatal" | "fatal_tarde" | "vencido";
type Slot = "manha" | "tarde";

type OfficeAccess = { status: string; trial_ends_at: string | null; settings?: unknown };
type EventRow = {
  id: string; office_id: string; title: string; kind: string; starts_at: string; all_day: boolean;
  assigned_to: string | null; location?: string | null; offices: OfficeAccess | null;
};
type EvItem = { e: EventRow; kind: "antes" | "dia_inteiro" | "vespera" };
type TaskRow = { id: string; office_id: string; title: string; due_date: string | null; assigned_to: string | null; created_by: string | null; offices: OfficeAccess | null };

const TIPO_EVENTO: Record<string, string> = {
  audiencia: "Audiência", reuniao: "Reunião", pericia: "Perícia", atendimento: "Atendimento", diligencia: "Diligência", outro: "Compromisso",
};
const diaBRT = (ts: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts));
function horaBRT(ts: string) {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ts)).split(":");
  return `${Number(h)}h${m === "00" ? "" : m}`;
}
type DeadlineRow = {
  id: string;
  office_id: string;
  title: string;
  data_fim: string | null;
  meta_interna: string | null;
  assigned_to: string | null;
  confirmed_by: string | null;
  publication_id: string | null;
  processes: { numero_mask: string | null; tribunal: string | null } | null;
  publications: { tribunal: string | null } | null;
  offices: OfficeAccess | null;
};
type MemberRow = { office_id: string; user_id: string; role: string; offices: OfficeAccess | null };
/** nota: complemento curto (ex.: "08/12 é feriado no TJPR" na véspera). */
type Item = { d: DeadlineRow; kind: Kind; nota?: string };
type Bucket = { userId: string; officeId: string; items: Item[] };

const PAGE = 1000;
const CHUNK = 500;
const ALWAYS_ON: Kind[] = ["fatal", "fatal_tarde", "vencido"]; // não podem ser desligados
const RANK: Record<Kind, number> = { fatal_tarde: 0, fatal: 0, vencido: 1, vespera: 2, meta: 3 };

const addDaysISO = (iso: string, n: number) => toISO(new Date(fromISO(iso).getTime() + n * 86_400_000));
const diffDays = (a: string, b: string) => Math.round((fromISO(a).getTime() - fromISO(b).getTime()) / 86_400_000);
const isWeekend = (iso: string) => { const w = fromISO(iso).getUTCDay(); return w === 0 || w === 6; };
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const short = (s: string, max = 70) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

function hasAccess(o: OfficeAccess | null, now: number) {
  if (!o) return false;
  return o.status === "active" || o.status === "past_due" ||
    (o.status === "trialing" && !!o.trial_ends_at && Date.parse(o.trial_ends_at) > now);
}

/** Dia útil anterior (pula sábado, domingo e feriados do tribunal). */
function prevBusinessDay(iso: string, holidays: Holiday[]) {
  const off = new Set(holidays.map((h) => String(h.day).slice(0, 10)));
  let d = addDaysISO(iso, -1);
  for (let i = 0; i < 30 && (isWeekend(d) || off.has(d)); i++) d = addDaysISO(d, -1);
  return d;
}

/** soAgenda: rodada de 10 em 10 minutos (?modo=agenda), só com os avisos "antes" dos compromissos. */
type Rodada = { slot: Slot; hora: number; manual: boolean; soAgenda?: boolean };

function slotFrom(req: Request): Rodada {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  const params = new URL(req.url).searchParams;
  const q = params.get("slot");
  if (q === "manha" || q === "tarde") return { slot: q, hora: h, manual: true };
  return { slot: h < 12 ? "manha" : "tarde", hora: h, manual: false, soAgenda: params.get("modo") === "agenda" };
}

/** "Tarefa vence hoje: X" / "3 tarefas pedem atenção". */
function taskMessage(items: { t: TaskRow; kind: TarefaAviso }[]) {
  const ROT: Record<TarefaAviso, string> = { vencida: "Tarefa vencida", hoje: "Tarefa vence hoje", amanha: "Tarefa vence amanhã" };
  const ORD: Record<TarefaAviso, number> = { vencida: 0, hoje: 1, amanha: 2 };
  const sorted = [...items].sort((a, b) => ORD[a.kind] - ORD[b.kind] || (a.t.due_date ?? "").localeCompare(b.t.due_date ?? ""));
  if (sorted.length === 1) {
    const it = sorted[0];
    return { title: `${ROT[it.kind]}: ${short(it.t.title, 60)}`, body: "Toque para abrir no Board.", link: `/app/board?tab=tarefas&card=t.${it.t.id}` };
  }
  const n = (k: TarefaAviso) => sorted.filter((x) => x.kind === k).length;
  const partes = [n("vencida") && plural(n("vencida"), "vencida", "vencidas"), n("hoje") && `${n("hoje")} para hoje`, n("amanha") && `${n("amanha")} para amanhã`].filter(Boolean);
  const lines = sorted.slice(0, 3).map((x) => short(x.t.title, 50));
  const rest = sorted.length - 3;
  return {
    title: `${plural(sorted.length, "tarefa pede", "tarefas pedem")} atenção: ${partes.join(", ")}`,
    body: lines.join("; ") + (rest > 0 ? `; e mais ${rest}.` : "."),
    link: "/app/board?tab=tarefas",
  };
}

/** Lê todas as páginas (o PostgREST devolve no máximo 1000 linhas por chamada). */
async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

function chunks<T>(arr: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function label(it: Item, hoje: string) {
  const fim = it.d.data_fim ?? hoje;
  switch (it.kind) {
    case "fatal": return "Vence hoje";
    case "fatal_tarde": return "Vence hoje, ainda sem baixa";
    case "vencido": { const n = diffDays(hoje, fim); return `Venceu há ${plural(n, "dia", "dias")}, sem baixa`; }
    case "vespera": return fim === addDaysISO(hoje, 1) ? "Vence amanhã" : `Vence ${ddmm(fim)} (${it.nota ?? "próximo dia útil"})`;
    case "meta": return "Meta interna hoje";
  }
}

const line = (it: Item, hoje: string) =>
  `${label(it, hoje)}: ${short(it.d.title, 60)}${it.d.processes?.numero_mask ? ` (${it.d.processes.numero_mask})` : ""}`;

/** Um item por prazo, o aviso mais urgente primeiro. */
function dedupe(items: Item[]) {
  const best = new Map<string, Item>();
  for (const it of items) {
    const cur = best.get(it.d.id);
    if (!cur || RANK[it.kind] < RANK[cur.kind]) best.set(it.d.id, it);
  }
  return [...best.values()].sort((a, b) => RANK[a.kind] - RANK[b.kind] || (a.d.data_fim ?? "").localeCompare(b.d.data_fim ?? ""));
}

function listBody(items: Item[], hoje: string, max = 3) {
  const lines = items.slice(0, max).map((it) => line(it, hoje));
  const rest = items.length - max;
  return lines.join("; ") + (rest > 0 ? `; e mais ${rest}.` : ".");
}

function alertMessage(raw: Item[], hoje: string) {
  const items = dedupe(raw);
  const urgent = items.some((it) => RANK[it.kind] <= 1);
  if (items.length === 1) {
    const it = items[0];
    return {
      title: `${label(it, hoje)}: ${short(it.d.title, 60)}`,
      body: `${it.d.processes?.numero_mask ? `Processo ${it.d.processes.numero_mask}. ` : ""}Toque para abrir.`,
      link: it.d.publication_id ? `/app/publicacoes/${it.d.publication_id}` : "/app/hoje",
      urgent,
    };
  }
  const hojeN = items.filter((it) => it.kind === "fatal" || it.kind === "fatal_tarde").length;
  return {
    title: hojeN ? `${plural(hojeN, "prazo vence", "prazos vencem")} hoje` : `${plural(items.length, "prazo pede", "prazos pedem")} atenção`,
    body: listBody(items, hoje),
    link: "/app/hoje",
    urgent,
  };
}

/** "Hoje às 14h30", "Amanhã às 9h", "Hoje, dia inteiro", "09/12 às 8h". */
function quandoEvento(it: EvItem, hoje: string) {
  if (it.e.all_day) return diaBRT(it.e.starts_at) === hoje ? "Hoje, dia inteiro" : "Amanhã, dia inteiro";
  const dia = diaBRT(it.e.starts_at);
  const quando = dia === hoje ? "Hoje" : dia === addDaysISO(hoje, 1) ? "Amanhã" : ddmm(dia);
  return `${quando} às ${horaBRT(it.e.starts_at)}`;
}
const tipoEv = (k: string) => TIPO_EVENTO[k] ?? "Compromisso";
const linkEvento = (id: string) => `/app/agenda?abrir=${encodeURIComponent(`evento:${id}`)}`;

function eventMessage(raw: EvItem[], hoje: string) {
  const items = [...raw].sort((a, b) => (a.e.all_day === b.e.all_day ? a.e.starts_at.localeCompare(b.e.starts_at) : a.e.all_day ? -1 : 1));
  if (items.length === 1) {
    const it = items[0];
    const local = it.e.location?.trim();
    return {
      title: `${quandoEvento(it, hoje)}: ${tipoEv(it.e.kind)} · ${short(it.e.title, 60)}`,
      body: local ? `Local: ${short(local, 90)}. Toque para abrir.` : "Toque para abrir.",
      link: linkEvento(it.e.id), tag: `evento:${it.e.id}`,
    };
  }
  const lines = items.slice(0, 3).map((it) => `${quandoEvento(it, hoje)} ${tipoEv(it.e.kind).toLowerCase()}: ${short(it.e.title, 50)}`);
  const rest = items.length - 3;
  return {
    title: `${plural(items.length, "compromisso chegando", "compromissos chegando")}`,
    body: lines.join("; ") + (rest > 0 ? `; e mais ${rest}.` : "."),
    link: "/app/agenda", tag: undefined,
  };
}

export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await run(slotFrom(req)));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message.slice(0, 300) }, { status: 500 });
  }
}

async function run({ slot, hora, manual, soAgenda = false }: Rodada) {
  const sb = createAdminClient();
  // Manhã: os lembretes individuais (e a reserva deles) só rodam às 7h ou numa rodada manual;
  // nas outras horas, só o resumo de quem escolheu aquela hora.
  // Tarde: só a rodada das 13h trata os prazos; as de 14h a 20h existem para os avisos de compromisso.
  // soAgenda (de 10 em 10 min): nada de prazos, resumo nem tarefas; só os avisos "antes" dos compromissos.
  const completa = !soAgenda && (manual || hora === HORA_LEMBRETES || (slot === "tarde" && hora === HORA_TARDE));
  const hoje = hojeBR();
  const now = Date.now();

  // 1) Equipes dos escritórios com acesso
  const memberPage = (cols: string) => fetchAll<MemberRow>((from, to) => sb.from("office_members")
    .select(`office_id, user_id, role, offices!inner(${cols})`)
    .order("office_id").order("user_id").range(from, to));
  // offices.settings (hora do resumo do escritório); sem a coluna, segue sem ela
  const members = (await memberPage("status, trial_ends_at, settings").catch(() => memberPage("status, trial_ends_at")))
    .filter((m) => hasAccess(m.offices, now));
  const officeHour = new Map<string, number | null>();
  for (const m of members) if (!officeHour.has(m.office_id)) officeHour.set(m.office_id, horaDoEscritorio(m.offices?.settings));

  const userIds = [...new Set(members.map((m) => m.user_id))];
  type PrefRow = { id: string; reminders_enabled: boolean | null; is_blocked: boolean | null; digest_enabled?: boolean | null; digest_hour?: number | null; prefs?: unknown };
  const prefs = new Map<string, { enabled: boolean; blocked: boolean; digest: boolean; digestHour: unknown; raw: unknown }>();
  for (const ids of chunks(userIds, 200)) {
    let r: { data: unknown[] | null; error: { message: string } | null } = await sb.from("profiles").select("id, reminders_enabled, is_blocked, digest_enabled, digest_hour, prefs").in("id", ids);
    if (r.error) r = await sb.from("profiles").select("id, reminders_enabled, is_blocked, digest_enabled, digest_hour").in("id", ids);
    // Sem as colunas do resumo (20261206000007_shell pendente): resumo ligado às 7h para todos.
    if (r.error) r = await sb.from("profiles").select("id, reminders_enabled, is_blocked").in("id", ids);
    if (r.error) throw new Error(r.error.message);
    for (const p of (r.data ?? []) as PrefRow[]) {
      prefs.set(p.id, {
        enabled: p.reminders_enabled !== false, blocked: !!p.is_blocked,
        digest: p.digest_enabled !== false, digestHour: p.digest_hour, raw: p.prefs ?? null,
      });
    }
  }
  const active = (u: string) => !prefs.get(u)?.blocked;
  const enabled = (u: string) => prefs.get(u)?.enabled !== false;
  /** Recebe resumo matinal (lembretes ligados e resumo ligado). */
  const temResumo = (u: string) => enabled(u) && prefs.get(u)?.digest !== false;
  /** Hora do resumo da pessoa naquele escritório (a dela ou a do escritório). */
  const horaResumo = (u: string, officeId: string) =>
    horaDoResumo({ digestHour: prefs.get(u)?.digestHour, prefs: prefs.get(u)?.raw, officeHour: officeHour.get(officeId) ?? null });
  const agendaDe = (u: string) => agendaPrefs(prefs.get(u)?.raw);

  const team = new Map<string, { all: Set<string>; socios: string[] }>();
  for (const m of members) {
    if (!active(m.user_id)) continue;
    const t = team.get(m.office_id) ?? { all: new Set<string>(), socios: [] };
    t.all.add(m.user_id);
    if (m.role === "owner" || m.role === "admin") t.socios.push(m.user_id);
    team.set(m.office_id, t);
  }
  const recipientsOf = (d: DeadlineRow): string[] => {
    const t = team.get(d.office_id);
    if (!t) return [];
    const own = [d.assigned_to, d.confirmed_by].find((u): u is string => !!u && t.all.has(u));
    if (own) return [own];
    return t.socios.length ? t.socios : [...t.all];
  };

  // 2) Prazos confirmados em aberto na janela (vencidos até 5 dias; fatal até 15 dias à frente para achar a véspera)
  const min = addDaysISO(hoje, -5), max = addDaysISO(hoje, 15);
  const deadlines = soAgenda ? [] : (await fetchAll<DeadlineRow>((from, to) => sb.from("deadlines")
    .select("id, office_id, title, data_fim, meta_interna, assigned_to, confirmed_by, publication_id, processes(numero_mask, tribunal), publications(tribunal), offices!inner(status, trial_ends_at)")
    .eq("status", "confirmado").is("done_at", null)
    .or(`meta_interna.eq.${hoje},and(data_fim.gte.${min},data_fim.lte.${max})`)
    .order("id").range(from, to)))
    .filter((d) => hasAccess(d.offices, now) && team.has(d.office_id));

  const holidayCache = new Map<string, Promise<Holiday[]>>();
  const holidays = (tribunal: string | null) => {
    const k = (tribunal ?? "").toUpperCase();
    if (!holidayCache.has(k)) holidayCache.set(k, holidaysFor(tribunal));
    return holidayCache.get(k)!;
  };

  const due: Item[] = [];
  for (const d of deadlines) {
    if (d.meta_interna === hoje && d.meta_interna !== d.data_fim) due.push({ d, kind: "meta" });
    if (!d.data_fim) continue;
    if (d.data_fim === hoje) {
      due.push({ d, kind: "fatal" });
      if (slot === "tarde" && completa) due.push({ d, kind: "fatal_tarde" });
    } else if (d.data_fim > hoje) {
      const tribunal = d.processes?.tribunal ?? d.publications?.tribunal ?? null;
      const hs = await holidays(tribunal);
      if (prevBusinessDay(d.data_fim, hs) === hoje) {
        // "08/12 é feriado no TJPR": explica por que o fatal não é amanhã
        const nota = feriadoAteOFatal(hoje, d.data_fim, hs, tribunal ? tribunal.toUpperCase() : null);
        due.push(nota ? { d, kind: "vespera", nota } : { d, kind: "vespera" });
      }
    } else {
      const n = diffDays(hoje, d.data_fim);
      if (n >= 1 && n <= 5) due.push({ d, kind: "vencido" });
    }
  }

  // 3) Reserva os avisos de hoje (idempotente: só volta o que ainda não tinha sido registrado)
  const claimed = new Set<string>();
  const claimRows = completa ? [...new Map(due.map((it) => [`${it.d.id}:${it.kind}`, { deadline_id: it.d.id, kind: it.kind, sent_on: hoje }])).values()] : [];
  for (const rows of chunks(claimRows, CHUNK)) {
    const { data, error } = await sb.from("deadline_reminders")
      .upsert(rows, { onConflict: "deadline_id,kind,sent_on", ignoreDuplicates: true })
      .select("deadline_id, kind");
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as { deadline_id: string; kind: string }[]) claimed.add(`${r.deadline_id}:${r.kind}`);
  }

  // 4) Agrupa por pessoa e escritório. A preferência desliga só o push (allowed); o sino recebe tudo.
  const allowed = (u: string, k: Kind) => ALWAYS_ON.includes(k) || enabled(u);
  const dueBy = new Map<string, Bucket>();
  const newBy = new Map<string, Bucket>();
  const put = (map: Map<string, Bucket>, u: string, it: Item) => {
    const key = `${u}|${it.d.office_id}`;
    const b = map.get(key) ?? { userId: u, officeId: it.d.office_id, items: [] };
    b.items.push(it);
    map.set(key, b);
  };
  for (const it of due) {
    for (const u of recipientsOf(it.d)) {
      put(dueBy, u, it);
      if (claimed.has(`${it.d.id}:${it.kind}`)) put(newBy, u, it);
    }
  }

  // 4b) Compromissos da agenda: de hoje (0h de Brasília) até a maior janela de aviso. Os de prazo ficam de fora.
  let events: EventRow[] = [];
  let eventsErro: string | null = null;
  {
    const desde = `${hoje}T00:00:00-03:00`, ate = new Date(now + JANELA_AGENDA_MS).toISOString();
    const page = (cols: string) => fetchAll<EventRow>((from, to) => sb.from("events")
      .select(`${cols}, offices!inner(status, trial_ends_at)`)
      .neq("kind", "prazo").is("deadline_id", null)
      .gte("starts_at", desde).lte("starts_at", ate)
      .order("id").range(from, to));
    try {
      events = await page("id, office_id, title, kind, starts_at, all_day, assigned_to, location")
        .catch(() => page("id, office_id, title, kind, starts_at, all_day, assigned_to"));
      events = events.filter((e) => hasAccess(e.offices, now) && team.has(e.office_id));
    } catch (e) {
      eventsErro = (e as Error).message.slice(0, 120);
      events = [];
    }
  }
  /** Responsável do compromisso; sem responsável (ou fora da equipe), toda a equipe. */
  const eventRecipients = (e: EventRow): string[] => {
    const t = team.get(e.office_id);
    if (!t) return [];
    if (e.assigned_to && t.all.has(e.assigned_to)) return [e.assigned_to];
    return [...t.all];
  };
  /** Compromissos de hoje por pessoa|escritório (para o resumo da manhã). */
  const eventosHoje = new Map<string, number>();
  for (const e of events) {
    if (diaBRT(e.starts_at) !== hoje) continue;
    for (const u of eventRecipients(e)) {
      const k = `${u}|${e.office_id}`;
      eventosHoje.set(k, (eventosHoje.get(k) ?? 0) + 1);
    }
  }

  type Note = { user_id: string; office_id: string; title: string; body: string; link: string; kind: string };
  type EvClaim = { event_id: string; user_id: string; kind: string; starts_at: string };
  const notes: Note[] = [];
  const evNotes: Note[] = [];
  const evClaims: EvClaim[] = [];
  const pushes: { userId: string; title: string; body: string; url: string; urgent: boolean; tag?: string }[] = [];
  const covered = new Set<string>(); // pessoa|escritório que já recebeu o resumo

  // 5) Resumo matinal (um por pessoa e escritório)
  let digests = 0;
  if (slot === "manha" && !soAgenda) {
    const nacionais = await holidays(null);
    const diaUtil = !isWeekend(hoje) && !nacionais.some((h) => String(h.day).slice(0, 10) === hoje);

    const candidates: { userId: string; officeId: string }[] = [];
    for (const [officeId, t] of team) {
      for (const u of t.all) {
        if (!temResumo(u)) continue;
        // Quem tem resumo em outra hora não recebe lembrete solto às 7h: o resumo dele lista os mesmos prazos.
        if (!manual && horaResumo(u, officeId) !== hora) { covered.add(`${u}|${officeId}`); continue; }
        candidates.push({ userId: u, officeId });
      }
    }

    const officeIds = [...new Set(candidates.map((c) => c.officeId))];
    const counts = new Map<string, { aConfirmar: number; novas: number; autoRevisar: number }>();
    for (const ids of chunks(officeIds, 10)) {
      await Promise.all(ids.map(async (o) => {
        const [a, p, au] = await Promise.all([
          sb.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", o).eq("status", "sugerido"),
          sb.from("publications").select("id", { count: "exact", head: true }).eq("office_id", o).eq("status", "nova").eq("ativo", true),
          // Agendados automaticamente sem revisão (sem a coluna auto_agendado, migração pendente: conta 0)
          sb.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", o).eq("status", "confirmado").eq("auto_agendado", true).is("revisado_em", null),
        ]);
        counts.set(o, { aConfirmar: a.count ?? 0, novas: p.count ?? 0, autoRevisar: au.error ? 0 : au.count ?? 0 });
      }));
    }

    // Próximo feriado dos tribunais do escritório (tribunais dos processos cadastrados; sem processo, só os nacionais)
    const feriadoDe = new Map<string, string | null>();
    try {
      const tribs = new Map<string, Set<string>>();
      for (const ids of chunks(officeIds, 50)) {
        // Só os tribunais distintos (função office_tribunais, migração 20261208000200_1).
        // Sem a função ainda: amostra limitada de processos por escritório, para não ler a base inteira a cada hora.
        let rows: { office_id: string; tribunal: string | null }[];
        const rpc = await sb.rpc("office_tribunais", { p_offices: ids });
        if (!rpc.error) rows = (rpc.data ?? []) as { office_id: string; tribunal: string | null }[];
        else {
          const partes = await Promise.all(ids.map((o) => sb.from("processes").select("office_id, tribunal")
            .eq("office_id", o).not("tribunal", "is", null).order("created_at", { ascending: false }).limit(500)));
          rows = partes.flatMap((p) => (p.data ?? []) as { office_id: string; tribunal: string | null }[]);
        }
        for (const r of rows) {
          if (!r.tribunal) continue;
          const s = tribs.get(r.office_id) ?? new Set<string>();
          s.add(r.tribunal.toUpperCase());
          tribs.set(r.office_id, s);
        }
      }
      for (const o of officeIds) {
        const ts = [...(tribs.get(o) ?? [])].slice(0, 12);
        const por = new Map<string, Holiday[]>();
        if (ts.length) for (const t of ts) por.set(t, await holidays(t));
        else por.set("", nacionais);
        feriadoDe.set(o, avisoFeriado(hoje, por, 7));
      }
    } catch { /* sem a frase do feriado */ }

    const wanted: { userId: string; officeId: string; items: Item[]; aConfirmar: number; novas: number; autoRevisar: number; eventos: number }[] = [];
    for (const c of candidates) {
      const items = dedupe(dueBy.get(`${c.userId}|${c.officeId}`)?.items ?? []);
      const { aConfirmar, novas, autoRevisar } = counts.get(c.officeId) ?? { aConfirmar: 0, novas: 0, autoRevisar: 0 };
      const eventos = eventosHoje.get(`${c.userId}|${c.officeId}`) ?? 0;
      if (!items.length && !eventos && (!diaUtil || (!aConfirmar && !novas && !autoRevisar))) continue; // fim de semana/feriado: só se houver prazo ou compromisso
      wanted.push({ ...c, items, aConfirmar, novas, autoRevisar, eventos });
    }

    const sentDigest = new Set<string>();
    for (const rows of chunks(wanted.map((w) => ({ user_id: w.userId, office_id: w.officeId, sent_on: hoje })), CHUNK)) {
      const { data, error } = await sb.from("reminder_digests")
        .upsert(rows, { onConflict: "user_id,office_id,sent_on", ignoreDuplicates: true })
        .select("user_id, office_id");
      if (error) throw new Error(error.message);
      for (const r of (data ?? []) as { user_id: string; office_id: string }[]) sentDigest.add(`${r.user_id}|${r.office_id}`);
    }

    for (const w of wanted) {
      const key = `${w.userId}|${w.officeId}`;
      if (!sentDigest.has(key)) continue;
      const hojeN = w.items.filter((it) => it.kind === "fatal" || it.kind === "meta").length;
      const title = `Hoje: ${plural(hojeN, "prazo", "prazos")}, ${w.aConfirmar} a confirmar, ${plural(w.novas, "publicação nova", "publicações novas")}`;
      const extras: string[] = [];
      if (w.eventos) extras.push(`Agenda: ${plural(w.eventos, "compromisso", "compromissos")} hoje.`);
      const auto = fraseAutoRevisar(w.autoRevisar);
      if (auto) extras.push(`${auto} no Hoje.`);
      const feriado = feriadoDe.get(w.officeId);
      if (feriado) extras.push(`${feriado}.`);
      const base = w.items.length ? listBody(w.items, hoje) : extras.length ? "Nenhum prazo seu vence hoje." : "Nenhum prazo seu vence hoje. Toque para ver o dia.";
      const body = [base, ...extras].join(" ");
      const urgent = w.items.some((it) => RANK[it.kind] <= 1);
      notes.push({ user_id: w.userId, office_id: w.officeId, title, body, link: "/app/hoje", kind: "resumo" });
      pushes.push({ userId: w.userId, title, body, url: "/app/hoje", urgent });
      covered.add(key);
      digests++;
    }
  }

  // 6) Avisos novos de quem não recebeu resumo (tarde, preferência desligada ou resumo já enviado)
  let alerts = 0;
  for (const [key, b] of newBy) {
    if (covered.has(key) || !b.items.length) continue;
    const m = alertMessage(b.items, hoje);
    notes.push({ user_id: b.userId, office_id: b.officeId, title: m.title, body: m.body, link: m.link, kind: "prazo" });
    // Push só com algum item que a pessoa quer receber (fatal e vencido sempre; meta e véspera conforme a preferência).
    const pushItems = b.items.filter((it) => allowed(b.userId, it.kind));
    if (pushItems.length) {
      const pm = pushItems.length === b.items.length ? m : alertMessage(pushItems, hoje);
      pushes.push({ userId: b.userId, title: pm.title, body: pm.body, url: pm.link, urgent: pm.urgent });
    }
    alerts++;
  }

  // 7) Avisos de compromisso (antecedência da pessoa; dia inteiro na hora do resumo dela)
  let eventAlerts = 0;
  if (events.length) {
    // Próxima rodada contando as de 10 em 10 minutos da agenda (vercel.json, ?modo=agenda).
    const proxima = proximaRodadaAgenda(now);
    const amanha = addDaysISO(hoje, 1);
    // push = false: a pessoa desligou "Compromissos da Agenda"; o aviso vai só para o sino.
    const wantedEv: { userId: string; officeId: string; it: EvItem; push: boolean }[] = [];
    for (const e of events) {
      const start = Date.parse(e.starts_at);
      for (const u of eventRecipients(e)) {
        const ag = agendaDe(u);
        const push = ag.lembrete_agenda;
        if (e.all_day) {
          if (soAgenda) continue;
          const quando = diaInteiroAvisa(ag.lembrete_dia_inteiro_modo);
          const dia = diaBRT(e.starts_at);
          if (dia === hoje && quando.dia && slot === "manha") {
            // no dia: às 8h, ou na hora do resumo (recupera rodada perdida até 11h)
            const horaAviso = quando.dia === "resumo" ? horaResumo(u, e.office_id) : HORA_DIA_INTEIRO;
            if (manual || hora >= horaAviso) wantedEv.push({ userId: u, officeId: e.office_id, it: { e, kind: "dia_inteiro" }, push });
          } else if (dia === amanha && quando.vespera && slot === "tarde" && (manual || hora >= HORA_VESPERA_DIA_INTEIRO)) {
            wantedEv.push({ userId: u, officeId: e.office_id, it: { e, kind: "vespera" }, push });
          }
        } else if (avisarAgora(start, ag.lembrete_agenda_min, now, proxima)) {
          wantedEv.push({ userId: u, officeId: e.office_id, it: { e, kind: "antes" }, push });
        }
      }
    }

    // Reserva (idempotente): só segue o que ainda não tinha sido avisado para este horário do compromisso
    // Cada parte reservada com sucesso segue valendo; a parte que falhar fica sem aviso agora e tenta de novo na próxima rodada.
    const claimedEv = new Set<string>();
    const rowsEv = [...new Map(wantedEv.map((w) => [`${w.it.e.id}|${w.userId}|${w.it.kind}`,
      { event_id: w.it.e.id, user_id: w.userId, kind: w.it.kind, starts_at: w.it.e.starts_at }])).values()];
    for (const part of chunks(rowsEv, CHUNK)) {
      try {
        const { data, error } = await sb.from("event_reminders")
          .upsert(part, { onConflict: "event_id,user_id,kind,starts_at", ignoreDuplicates: true })
          .select("event_id, user_id, kind, starts_at");
        if (error) throw new Error(error.message);
        for (const r of (data ?? []) as EvClaim[]) {
          claimedEv.add(`${r.event_id}|${r.user_id}|${r.kind}`);
          evClaims.push(r);
        }
      } catch (e) {
        // Sem a tabela event_reminders (migração 20261208000200_1 pendente): não avisa, para não repetir a cada hora.
        eventsErro = (e as Error).message.slice(0, 120);
      }
    }

    const evBy = new Map<string, { userId: string; officeId: string; items: EvItem[]; push: boolean }>();
    for (const w of wantedEv) {
      if (!claimedEv.has(`${w.it.e.id}|${w.userId}|${w.it.kind}`)) continue;
      const k = `${w.userId}|${w.officeId}`;
      const b = evBy.get(k) ?? { userId: w.userId, officeId: w.officeId, items: [], push: w.push };
      b.items.push(w.it);
      evBy.set(k, b);
    }
    for (const b of evBy.values()) {
      const m = eventMessage(b.items, hoje);
      evNotes.push({ user_id: b.userId, office_id: b.officeId, title: m.title, body: m.body, link: m.link, kind: "agenda" });
      if (b.push) pushes.push({ userId: b.userId, title: m.title, body: m.body, url: m.link, urgent: b.items.some((it) => it.kind === "antes"), tag: m.tag });
      eventAlerts++;
    }
    if (slot === "tarde" && completa) { try { await sb.rpc("event_reminders_cleanup"); } catch { /* limpeza opcional */ } }
  }

  // 8) Tarefas que vencem (hoje, amanhã, vencidas há até 5 dias): rodada completa da manhã.
  let taskAlerts = 0;
  let tarefasErro: string | null = null;
  const taskNotes: Note[] = [];
  if (completa && slot === "manha") {
    try {
      const page = (arquivadas: boolean) => fetchAll<TaskRow>((from, to) => {
        let q = sb.from("tasks")
          .select("id, office_id, title, due_date, assigned_to, created_by, offices!inner(status, trial_ends_at)")
          .neq("col", "feito").gte("due_date", addDaysISO(hoje, -TAREFA_VENCIDA_DIAS)).lte("due_date", addDaysISO(hoje, 1));
        if (arquivadas) q = q.is("archived_at", null);
        return q.order("id").range(from, to);
      });
      const tasks = (await page(true).catch(() => page(false))).filter((t) => hasAccess(t.offices, now) && team.has(t.office_id));
      const wantedT: { userId: string; officeId: string; t: TaskRow; kind: TarefaAviso }[] = [];
      for (const t of tasks) {
        const kind = avisoTarefa(t.due_date, hoje);
        if (!kind) continue;
        const equipe = team.get(t.office_id)!;
        const u = [t.assigned_to, t.created_by].find((x): x is string => !!x && equipe.all.has(x));
        if (u) wantedT.push({ userId: u, officeId: t.office_id, t, kind });
      }
      const claimedT = new Set<string>();
      for (const part of chunks(wantedT.map((w) => ({ task_id: w.t.id, user_id: w.userId, kind: w.kind, sent_on: hoje })), CHUNK)) {
        const { data, error } = await sb.from("task_reminders")
          .upsert(part, { onConflict: "task_id,user_id,kind,sent_on", ignoreDuplicates: true })
          .select("task_id, user_id, kind");
        if (error) throw new Error(error.message); // sem a tabela (migração 20261210000900_1 pendente): não avisa
        for (const r of (data ?? []) as { task_id: string; user_id: string; kind: string }[]) claimedT.add(`${r.task_id}|${r.user_id}|${r.kind}`);
      }
      const byUser = new Map<string, { userId: string; officeId: string; items: { t: TaskRow; kind: TarefaAviso }[] }>();
      for (const w of wantedT) {
        if (!claimedT.has(`${w.t.id}|${w.userId}|${w.kind}`)) continue;
        const k = `${w.userId}|${w.officeId}`;
        const b = byUser.get(k) ?? { userId: w.userId, officeId: w.officeId, items: [] };
        b.items.push({ t: w.t, kind: w.kind });
        byUser.set(k, b);
      }
      // Push conforme "Tarefas" (profiles.notify_tasks); sem a coluna, todos recebem.
      const semPush = new Set<string>();
      const ids = [...new Set([...byUser.values()].map((b) => b.userId))];
      for (const part of chunks(ids, 200)) {
        const { data, error } = await sb.from("profiles").select("id, notify_tasks").in("id", part);
        if (!error) for (const p of (data ?? []) as { id: string; notify_tasks?: boolean | null }[]) if (p.notify_tasks === false) semPush.add(p.id);
      }
      for (const b of byUser.values()) {
        const m = taskMessage(b.items);
        taskNotes.push({ user_id: b.userId, office_id: b.officeId, title: m.title, body: m.body, link: m.link, kind: "tarefa" });
        if (!semPush.has(b.userId)) pushes.push({ userId: b.userId, title: m.title, body: m.body, url: m.link, urgent: b.items.some((x) => x.kind === "vencida") });
        taskAlerts++;
      }
    } catch (e) {
      tarefasErro = (e as Error).message.slice(0, 120);
    }
    try { await sb.rpc("task_reminders_cleanup"); } catch { /* limpeza opcional */ }
  }

  const gravar = async (lista: Note[]) => {
    for (const rows of chunks(lista, CHUNK)) {
      let { error } = await sb.from("notifications").insert(rows);
      // Sem notifications.kind (20261206000007_shell pendente): grava sem a categoria.
      if (error) ({ error } = await sb.from("notifications").insert(rows.map((r) => ({ user_id: r.user_id, office_id: r.office_id, title: r.title, body: r.body, link: r.link }))));
      if (error) throw new Error(error.message);
    }
  };
  // Avisos de compromisso primeiro: se não gravarem, desfaz a reserva para a próxima rodada tentar de novo.
  try {
    await gravar(evNotes);
  } catch (e) {
    for (const group of chunks(evClaims, 10)) {
      await Promise.all(group.map(async (r) => {
        try { await sb.from("event_reminders").delete().match({ event_id: r.event_id, user_id: r.user_id, kind: r.kind, starts_at: r.starts_at }); } catch { /* melhor esforço */ }
      }));
    }
    throw e;
  }
  await gravar(notes);
  await gravar(taskNotes);
  for (const group of chunks(pushes, 10)) {
    await Promise.all(group.map((p) => sendPush([p.userId], { title: p.title, body: p.body, url: p.url, ...(p.tag ? { tag: p.tag } : {}) },
      { ttl: p.urgent ? 6 * 3600 : 3 * 3600, urgency: p.urgent ? "high" : "normal" })));
  }

  // 9) Resumo da manhã por e-mail (depois do push e do sino: uma falha aqui não afeta os outros avisos)
  let resumoEmail: Awaited<ReturnType<typeof enviarResumosEmail>> | null = null;
  if (slot === "manha" && !soAgenda) {
    try {
      resumoEmail = await enviarResumosEmail(sb, {
        hoje, hora, manual, now, team, prefs: (u) => prefs.get(u), horaResumo,
        deadlines, recipientsOf, events, eventRecipients,
      });
    } catch (e) {
      resumoEmail = { emails: 0, erro: (e as Error).message.slice(0, 120) };
    }
  }

  // 10) Controle de prazos (./controle-prazos.ts, migração 20261215000300_1): fatais do dia sem baixa a partir do
  //     horário do escritório e vencidos sem baixa, para as pessoas do controle (padrão: sócios). Nunca derruba a rodada.
  let controle: Awaited<ReturnType<typeof avisarControlePrazos>> | null = null;
  if (!soAgenda) {
    try {
      controle = await avisarControlePrazos(sb, {
        hoje, hora, manual: manual ? slot : null, team, prefs: (u) => prefs.get(u), deadlines, recipientsOf,
      });
    } catch (e) {
      controle = { avisos: 0, emails: 0, erro: (e as Error).message.slice(0, 120) };
    }
  }

  return {
    slot, hora, completa, hoje, deadlines: deadlines.length, due: due.length, claimed: claimed.size, digests, alerts,
    ...(resumoEmail && !resumoEmail.desligado ? { resumoEmail } : {}),
    ...(controle && (controle.avisos || controle.erro) ? { controle } : {}),
    events: events.length, eventAlerts, ...(eventsErro ? { eventsErro } : {}),
    taskAlerts, ...(tarefasErro ? { tarefasErro } : {}), ...(soAgenda ? { soAgenda } : {}),
  };
}
