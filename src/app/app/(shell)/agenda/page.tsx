import Link from "@/components/link";
import type { Metadata } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronLeft, ChevronRight, Eye, Flag, Hourglass, Plus, SlidersHorizontal } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { hojeBR } from "@/lib/sync";
import { colunaAutoAusente } from "@/lib/prazos-modo";
import { fromISO, toISO, isRecesso } from "@/lib/prazos";
import { Calendario } from "@/components/illustrations";
import { PageHeader, Empty, situacaoPrazo, feriadosDoTribunal, escoposDe, dm, dmy, type Situacao } from "@/components/app/bits";
import { TimeGrid, type GridItem, type GridDay } from "@/components/app/time-grid";
import { QuickView, abrirHref } from "@/components/app/quick-view";
import { GetForm } from "@/components/app/get-form";
import type { FeriadoDia } from "@/components/app/date-picker";
import { isLabelColor, type Template } from "../board/board-config";
import type { FeedInfo } from "./ics-card";
import { CalendarioDialog } from "./calendario-dialog";
import { AudienciasSugeridasPainel } from "./audiencias-sugeridas";
import { NovoDialog } from "./novo-dialog";
import { isTipoNovo, type TipoNovo } from "./tipo-novo";
import { MenuBarra } from "./menu-barra";
import type { ProcessoOpcao } from "./processo-combobox";
import { opcoesDeProcessos, PROC_COLS, type ProcRow } from "./processos-opcoes";
import { FiltroProcesso } from "./filtro-processo";
import type { EtiquetaOpcao } from "./tarefa-form";
import { TIPOS, tipo, IconeTipo, plural, FEITO_CLS } from "./tipos";

export const metadata: Metadata = { title: "Agenda" };

type SP = Record<string, string | string[] | undefined>;
type View = "dia" | "semana" | "mes" | "lista";

const WD_CURTO = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
/** Ordem da semana: segunda a domingo. */
const WD_SEG = [1, 2, 3, 4, 5, 6, 0];
const KINDS_FILTRO = ["prazo", "audiencia", "reuniao", "pericia", "atendimento", "diligencia", "outro"] as const;
const KINDS_NOVO = ["audiencia", "reuniao", "pericia", "atendimento", "diligencia", "outro"] as const;
/** "Compromissos" no filtro de tipo reúne reunião, perícia e outro. */
const COMPROMISSO_KINDS = ["reuniao", "pericia", "outro"] as const;
/** Opções do filtro Tipo (escolha única, aplica na hora). `sub`: item recuado dentro de Compromissos. */
const TIPO_OPCOES: { v: string; label: string; icone?: string; sub?: boolean }[] = [
  { v: "prazo", label: "Prazos", icone: "prazo" },
  { v: "audiencia", label: "Audiências", icone: "audiencia" },
  { v: "compromisso", label: "Compromissos", icone: "reuniao" },
  { v: "reuniao", label: "Só reuniões", sub: true },
  { v: "pericia", label: "Só perícias", sub: true },
  { v: "outro", label: "Só outros compromissos", sub: true },
  { v: "atendimento", label: "Atendimentos ao cliente", icone: "atendimento" },
  { v: "diligencia", label: "Diligências", icone: "diligencia" },
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Quantos processos recentes vão para os campos "Processo" (o resto vem da busca no servidor). */
const RECENTES = 20;

const addDays = (iso: string, n: number) => toISO(new Date(fromISO(iso).getTime() + n * 86_400_000));
const dow = (iso: string) => fromISO(iso).getUTCDay();
const brDay = (ts: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(ts));
const brTime = (ts: string) => new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(new Date(ts));
const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("pt-BR", { ...o, timeZone: "UTC" }).format(fromISO(iso));
const longo = (iso: string) => fmt(iso, { weekday: "long", day: "numeric", month: "long" });

type DeadlineJoin = {
  id: string; publication_id: string | null; status: string; data_fim: string | null; meta_interna: string | null;
  processes: { tribunal: string | null } | null; publications: { tribunal: string | null } | null;
  /** Ausentes antes da migração 20261217000100_1 (prazo agendado automaticamente). */
  auto_agendado?: boolean | null; revisado_em?: string | null;
} | null;

/** Prazo agendado automaticamente (modo "automatico") que ninguém manteve nem descartou ainda. */
const autoRevisar = (d: DeadlineJoin) => !!d && d.status === "confirmado" && d.auto_agendado === true && !d.revisado_em;
type EvRow = {
  id: string; title: string; kind: string; starts_at: string; ends_at: string | null; all_day: boolean; provisional: boolean;
  deadline_id: string | null; process_id: string | null; assigned_to: string | null; location?: string | null;
  processes: { numero_mask: string | null } | null; deadlines: DeadlineJoin;
};

/** Prazo descartado ou cancelado no DJEN nunca aparece; cumprido só com "Mostrar cumpridos". */
const OCULTOS = new Set(["descartado", "cancelado"]);

function tituloPeriodo(view: View, start: string, end: string, ref: string) {
  if (view === "dia") return fmt(ref, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (view === "mes") return fmt(ref, { month: "long", year: "numeric" });
  const a = fromISO(start), b = fromISO(end);
  const mesmoAno = a.getUTCFullYear() === b.getUTCFullYear(), mesmoMes = mesmoAno && a.getUTCMonth() === b.getUTCMonth();
  const prefixo = view === "lista" ? "De " : "";
  if (mesmoMes) return `${prefixo}${a.getUTCDate()} a ${fmt(end, { day: "numeric", month: "long", year: "numeric" })}`;
  if (mesmoAno) return `${prefixo}${fmt(start, { day: "numeric", month: "long" })} a ${fmt(end, { day: "numeric", month: "long", year: "numeric" })}`;
  return `${prefixo}${fmt(start, { day: "numeric", month: "long", year: "numeric" })} a ${fmt(end, { day: "numeric", month: "long", year: "numeric" })}`;
}

export default async function Agenda({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const one = (k: string) => { const v = sp[k]; return Array.isArray(v) ? v[v.length - 1] : v; };
  const many = (k: string) => { const v = sp[k]; return (Array.isArray(v) ? v : v ? [v] : []).flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean); };

  const { supabase, office, user, role } = await requireOffice();
  const socio = role === "owner" || role === "admin";
  // Formulário de prazo: oferece "confirmar já" para quem tem a permissão (o servidor confere de novo).
  // Campo "Cliente" do compromisso e nome do cliente nos processos: só para quem vê clientes (dados pessoais).
  const [podeConfirmar, verClientes] = await Promise.all([
    can({ supabase, office, user }, "prazo.confirmar"),
    can({ supabase, office, user }, "cliente.ver"),
  ]);
  const hoje = hojeBR();

  // ---------- Estado na URL ----------
  // visao/data são os nomes atuais; v/d (nomes antigos) continuam valendo em links já espalhados pelo app.
  const vRaw = one("visao") ?? one("v");
  // Sem visão na URL: Semana no computador; Lista no celular (a grade da semana não cabe em 390px).
  // Detecta pelo cabeçalho Client Hints (Chromium) ou, na falta dele, pelo user-agent (Safari/Firefox).
  const h = await headers();
  const chMobile = h.get("sec-ch-ua-mobile");
  const celular = chMobile ? chMobile === "?1" : /Mobi|Android|iPhone|iPod/i.test(h.get("user-agent") ?? "");
  const padrao: View = celular ? "lista" : "semana";
  const view: View = vRaw === "dia" || vRaw === "semana" || vRaw === "mes" || vRaw === "lista" ? vRaw : padrao;
  const dataOk = (s: string | undefined) => !!s && ISO.test(s) && toISO(fromISO(s)) === s;
  const dRaw = one("d"), dataRaw = one("data");
  const ref = dataOk(dRaw) ? dRaw! : dataOk(dataRaw) ? dataRaw! : hoje;
  // Tipo: um valor (filtro da barra) ou vários separados por vírgula (links antigos). "compromisso" = reunião, perícia e outro.
  const tipoSel = [...new Set(many("tipo").filter((t) => t === "compromisso" || (KINDS_FILTRO as readonly string[]).includes(t)))];
  const tipos = [...new Set(tipoSel.flatMap((t) => (t === "compromisso" ? [...COMPROMISSO_KINDS] : [t])))] as (typeof KINDS_FILTRO)[number][];
  const respRaw = one("resp") ?? "";
  const resp = respRaw === "meus" ? user.id : UUID.test(respRaw) ? respRaw : "";
  const procRaw = one("proc") ?? "";
  const proc = UUID.test(procRaw) ? procRaw : "";
  const semFds = one("fds") === "0";
  const cumpridos = one("cumpridos") === "1";
  // Tarefas do Board aparecem por padrão; tarefas=0 esconde.
  const comTarefas = one("tarefas") !== "0";
  const novo = one("novo") ?? "";
  const novoData = dataOk(dataRaw) ? dataRaw! : ref;
  const novoHora = one("hora");
  const abrir = one("abrir");

  const estado: Record<string, string> = {
    ...(view !== padrao ? { visao: view } : {}), data: ref,
    ...(tipoSel.length ? { tipo: tipoSel.join(",") } : {}),
    ...(respRaw === "meus" || resp ? { resp: respRaw === "meus" ? "meus" : resp } : {}),
    ...(proc ? { proc } : {}), ...(semFds ? { fds: "0" } : {}), ...(cumpridos ? { cumpridos: "1" } : {}), ...(!comTarefas ? { tarefas: "0" } : {}),
  };
  const href = (over: Record<string, string | null> = {}) => {
    const q: Record<string, string> = { ...estado };
    for (const [k, v] of Object.entries(over)) { if (v === null || v === "") delete q[k]; else q[k] = v; }
    const s = new URLSearchParams(q).toString();
    return `/app/agenda${s ? `?${s}` : ""}`;
  };
  const base = href();
  const semD = href({ data: null });

  // ---------- Período ----------
  const refD = fromISO(ref);
  let start: string, end: string, prev: string, next: string;
  if (view === "mes") {
    const first = toISO(new Date(Date.UTC(refD.getUTCFullYear(), refD.getUTCMonth(), 1)));
    start = addDays(first, -((dow(first) + 6) % 7));
    end = addDays(start, 41);
    prev = toISO(new Date(Date.UTC(refD.getUTCFullYear(), refD.getUTCMonth() - 1, 1)));
    next = toISO(new Date(Date.UTC(refD.getUTCFullYear(), refD.getUTCMonth() + 1, 1)));
  } else if (view === "semana") {
    start = addDays(ref, -((dow(ref) + 6) % 7)); end = addDays(start, 6); prev = addDays(ref, -7); next = addDays(ref, 7);
  } else if (view === "lista") {
    start = ref; end = addDays(ref, 29); prev = addDays(ref, -30); next = addDays(ref, 30);
  } else {
    start = end = ref; prev = addDays(ref, -1); next = addDays(ref, 1);
  }
  const [pStart, pEnd] = view === "mes"
    ? [toISO(new Date(Date.UTC(refD.getUTCFullYear(), refD.getUTCMonth(), 1))), toISO(new Date(Date.UTC(refD.getUTCFullYear(), refD.getUTCMonth() + 1, 0)))]
    : [start, end];
  const titulo = tituloPeriodo(view, start, end, ref);
  const verPrazos = !tipos.length || tipos.includes("prazo");

  // ---------- Dados ----------
  const evCols = "id, title, kind, starts_at, ends_at, all_day, provisional, deadline_id, process_id, assigned_to, location, processes(numero_mask), deadlines(id, publication_id, status, data_fim, meta_interna, auto_agendado, revisado_em, processes(tribunal), publications(tribunal))";
  const COLS_AUTO = ", auto_agendado, revisado_em";
  const eventsQuery = (cols: string) => {
    let q = supabase.from("events").select(cols).eq("office_id", office.id)
      .gte("starts_at", `${start}T00:00:00-03:00`).lte("starts_at", `${end}T23:59:59-03:00`).order("starts_at").limit(1000);
    if (tipos.length) q = q.in("kind", tipos);
    if (resp) q = q.eq("assigned_to", resp);
    if (proc) q = q.eq("process_id", proc);
    return q;
  };
  // Lista começando em hoje: prazos abertos (a confirmar ou confirmados, sem baixa) que já venceram ficam no topo,
  // senão sumiriam da janela de 30 dias. Só leitura, com os mesmos filtros de responsável e processo.
  const ATRASO_MAX = 50;
  const verAtraso = view === "lista" && ref === hoje && verPrazos;
  // Uma consulta por situação, da mais recente para a mais antiga: os confirmados (os que exigem ação, os mesmos do
  // "Atenção agora" do Hoje) entram primeiro e as sugestões antigas esquecidas não tomam o lugar deles no limite.
  const atrasoQuery = (cols: string, status: "confirmado" | "sugerido") => {
    let q = supabase.from("events").select(cols.replace("deadlines(", "deadlines!inner(")).eq("office_id", office.id)
      .eq("kind", "prazo").lt("starts_at", `${hoje}T00:00:00-03:00`)
      .eq("deadlines.status", status).is("deadlines.done_at", null)
      .order("starts_at", { ascending: false }).limit(ATRASO_MAX);
    if (resp) q = q.eq("assigned_to", resp);
    if (proc) q = q.eq("process_id", proc);
    return q;
  };
  // Migrações pendentes: sem auto_agendado/revisado_em e/ou sem location, refaz sem elas (como a consulta principal).
  const buscarAtraso = async (status: "confirmado" | "sugerido"): Promise<{ data: unknown; error: unknown }> => {
    if (!verAtraso) return { data: [], error: null };
    let r: { data: unknown; error: unknown } = await atrasoQuery(evCols, status);
    if (r.error && colunaAutoAusente(r.error as Parameters<typeof colunaAutoAusente>[0])) r = await atrasoQuery(evCols.replace(COLS_AUTO, ""), status);
    if (r.error) r = await atrasoQuery(evCols.replace(COLS_AUTO, "").replace(", location", ""), status);
    return r;
  };

  // Processos e clientes só vão para a tela quando o diálogo "Novo" ou a gaveta estão abertos (antes: até 500/2000
  // em toda troca de semana). Os campos "Processo" buscam o resto no servidor (buscar-processos.ts).
  const novoAberto = !!novo;
  const precisaOpcoes = novoAberto || !!abrir;
  const [evRes0, atrasoConfRes, atrasoSugRes, aConfirmar, autoRes, metasRes, tarefasRes, membrosRes, procRes, feedsRes, tribRes, clientesRes] = await Promise.all([
    eventsQuery(evCols),
    buscarAtraso("confirmado"),
    buscarAtraso("sugerido"),
    supabase.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("status", "sugerido"),
    // Agendados automaticamente ainda não revisados (aviso com link para o Hoje). Sem a coluna (migração pendente): 0.
    supabase.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("status", "confirmado").eq("auto_agendado", true).is("revisado_em", null),
    verPrazos
      ? (() => {
          let q = supabase.from("deadlines").select("id, title, data_fim, meta_interna, status, process_id, assigned_to")
            .eq("office_id", office.id).in("status", ["sugerido", "confirmado"]).is("done_at", null)
            .gte("meta_interna", start).lte("meta_interna", end).limit(500);
          if (resp) q = q.eq("assigned_to", resp);
          if (proc) q = q.eq("process_id", proc);
          return q;
        })()
      : Promise.resolve({ data: [] as { id: string; title: string; data_fim: string | null; meta_interna: string | null; status: string; process_id: string | null; assigned_to: string | null }[] }),
    comTarefas
      ? (async () => {
          const build = () => {
            let q = supabase.from("tasks").select("id, title, due_date, col, assigned_to").eq("office_id", office.id)
              .gte("due_date", start).lte("due_date", end).neq("col", "feito").is("deadline_id", null).order("due_date").limit(300);
            if (resp) q = q.eq("assigned_to", resp);
            if (proc) q = q.eq("process_id", proc);
            return q;
          };
          const r = await build().is("archived_at", null);
          return r.error ? await build() : r; // sem a coluna archived_at (migração do Board), sem esse filtro
        })()
      : Promise.resolve({ data: [] as { id: string; title: string; due_date: string; col: string; assigned_to: string | null }[] }),
    supabase.from("office_members").select("user_id, role, profiles(full_name, email)").eq("office_id", office.id),
    // Só os mais recentes (o começo da lista dos campos "Processo"), e só com diálogo ou gaveta abertos.
    precisaOpcoes
      ? supabase.from("processes").select(PROC_COLS).eq("office_id", office.id).order("created_at", { ascending: false }).limit(RECENTES)
      : Promise.resolve({ data: [] as ProcRow[] }),
    supabase.from("calendar_feeds").select("id, scope, created_at, last_used_at, token_hint, user_id").eq("office_id", office.id).is("revoked_at", null).order("created_at", { ascending: false }).limit(50),
    // Tribunais dos processos do escritório (só a coluna, fica no servidor): feriados da grade e do calendário dos formulários.
    supabase.from("processes").select("tribunal").eq("office_id", office.id).not("tribunal", "is", null).order("created_at", { ascending: false }).limit(1000),
    precisaOpcoes && verClientes
      ? supabase.from("clients").select("id, name").eq("office_id", office.id).order("name").limit(2000)
      : Promise.resolve({ data: null }),
  ]);
  // Migrações pendentes: sem auto_agendado/revisado_em (prazo automático) e/ou sem location (Agenda), refaz sem elas.
  let evRes = evRes0;
  if (evRes.error && colunaAutoAusente(evRes.error)) evRes = await eventsQuery(evCols.replace(COLS_AUTO, ""));
  if (evRes.error) evRes = await eventsQuery(evCols.replace(COLS_AUTO, "").replace(", location", ""));

  const allEvents = ((evRes.data ?? []) as unknown as EvRow[]);
  const events = allEvents.filter((e) => {
    const st = e.deadlines?.status;
    if (!st) return e.kind !== "prazo" || !e.deadline_id; // evento de prazo órfão (prazo apagado) some
    if (OCULTOS.has(st)) return false;
    if (st === "cumprido") return cumpridos;
    return true;
  });
  // Em atraso: a data fatal (ou, na falta dela, o dia do evento) já passou. Falha na consulta: grupo vazio, sem derrubar a tela.
  const fatalDe = (e: EvRow) => e.deadlines?.data_fim?.slice(0, 10) ?? brDay(e.starts_at);
  const brutoAtraso = (r: { data: unknown; error: unknown }) => (r.error ? [] : ((r.data ?? []) as unknown as EvRow[]));
  const vencidos = (rows: EvRow[]) => rows.filter((e) => e.deadlines && fatalDe(e) < hoje).sort((a, b) => fatalDe(a).localeCompare(fatalDe(b)));
  const atrasoConf = brutoAtraso(atrasoConfRes), atrasoSug = brutoAtraso(atrasoSugRes);
  // Confirmados primeiro, depois os a confirmar; em cada parte, do vencimento mais antigo para o mais recente.
  const atrasoTodos = [...vencidos(atrasoConf), ...vencidos(atrasoSug)];
  const emAtraso = atrasoTodos.slice(0, ATRASO_MAX);
  // "Há mais do que isso": pelo retorno bruto das consultas (o limite é aplicado no banco, antes do filtro acima).
  const atrasoCortado = atrasoConf.length >= ATRASO_MAX || atrasoSug.length >= ATRASO_MAX || atrasoTodos.length > ATRASO_MAX;
  const metas = ((metasRes.data ?? []) as { id: string; title: string; data_fim: string | null; meta_interna: string | null; assigned_to?: string | null }[])
    .filter((m) => m.meta_interna && m.meta_interna !== m.data_fim);
  const tarefas = (tarefasRes.data ?? []) as { id: string; title: string; due_date: string; col: string; assigned_to?: string | null }[];

  type Membro = { user_id: string; role: string; profiles: { full_name: string | null; email: string | null } | null };
  const membros = ((membrosRes.data ?? []) as unknown as Membro[]).map((m) => ({ id: m.user_id, label: m.profiles?.full_name || m.profiles?.email || "Membro" }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
  if (!membros.some((m) => m.id === user.id)) membros.unshift({ id: user.id, label: "Você" });
  const procs = (procRes.data ?? []) as ProcRow[];
  // O processo do filtro (?proc=) entra sempre, mesmo fora dos recentes: aparece no filtro e vem escolhido no "Novo".
  if (proc && !procs.some((p) => p.id === proc)) {
    const { data: um } = await supabase.from("processes").select(PROC_COLS).eq("id", proc).eq("office_id", office.id).maybeSingle();
    if (um) procs.unshift(um as ProcRow);
  }
  const processos: ProcessoOpcao[] = await opcoesDeProcessos(supabase, office.id, verClientes, procs);
  const procFiltro = proc ? processos.find((p) => p.id === proc) ?? null : null;
  const clientes = verClientes && clientesRes.data
    ? (clientesRes.data as { id: string; name: string }[]).map((c) => ({ id: c.id, label: c.name }))
    : null;
  const tribOffice = [...new Set(((tribRes.data ?? []) as { tribunal: string | null }[]).map((p) => p.tribunal).filter(Boolean))] as string[];

  // ---------- Dados só do diálogo "Novo na agenda" ----------
  let feriadosPicker: FeriadoDia[] = [];
  let etiquetas: EtiquetaOpcao[] = [];
  let modelos: Template[] = [];
  if (novoAberto) {
    const [ferPickRes, lbRes, mdRes] = await Promise.all([
      supabase.from("holidays").select("day, scope, name").in("scope", escoposDe(tribOffice)).gte("day", addDays(hoje, -400)).lte("day", addDays(hoje, 550)).order("day").limit(4000),
      supabase.from("task_labels").select("id, name, color, archived_at").eq("office_id", office.id).is("archived_at", null).order("name").limit(500),
      supabase.from("checklist_templates").select("id, name, steps, keywords, archived_at").eq("office_id", office.id).is("archived_at", null).order("name").limit(200),
    ]);
    feriadosPicker = ferPickRes.error ? [] : ((ferPickRes.data ?? []) as FeriadoDia[]);
    etiquetas = lbRes.error ? [] : ((lbRes.data ?? []) as { id: string; name: string; color: string }[])
      .map((l) => ({ id: String(l.id), name: String(l.name), color: isLabelColor(l.color) ? l.color : "slate" }));
    modelos = mdRes.error ? [] : ((mdRes.data ?? []) as { id: string; name: string; steps: unknown; keywords: unknown }[]).map((m) => ({
      id: String(m.id), name: String(m.name), archived: false,
      steps: Array.isArray(m.steps) ? (m.steps as unknown[]).map(String) : [],
      keywords: Array.isArray(m.keywords) ? (m.keywords as unknown[]).map(String) : [],
    }));
  }
  const nomeDe = new Map(membros.map((m) => [m.id, m.label]));
  const feeds: FeedInfo[] = feedsRes.error ? [] : ((feedsRes.data ?? []) as { id: string; scope: string; created_at: string; last_used_at: string | null; token_hint: string | null; user_id: string }[])
    .filter((f) => f.user_id === user.id || socio)
    .map((f): FeedInfo => ({ id: f.id, scope: f.scope === "escritorio" ? "escritorio" : "meus", createdAt: f.created_at, lastUsedAt: f.last_used_at, hint: f.token_hint, mine: f.user_id === user.id, owner: nomeDe.get(f.user_id) ?? null }));

  // Feriados: dos tribunais dos prazos na tela e dos processos do escritório (para pintar a grade)
  const tribPrazos = [...events, ...emAtraso].map((e) => e.deadlines?.processes?.tribunal ?? e.deadlines?.publications?.tribunal ?? null);
  // Com prazos em atraso, os feriados recuam até o mais antigo (no máximo 400 dias) para contar os dias úteis vencidos.
  const loAtraso = emAtraso.reduce((m, e) => { const k = fatalDe(e); return k < m ? k : m; }, hoje);
  const piso = addDays(hoje, -400);
  const lo0 = hoje < start ? hoje : start;
  const lo = loAtraso < lo0 ? (loAtraso < piso ? piso : loAtraso) : lo0, hi = hoje > end ? hoje : end;
  // Em páginas ordenadas: a janela pode passar de um ano (prazo em atraso antigo) e o teto de linhas por resposta do
  // banco cortaria feriados sem aviso. Falha em uma página: segue com o que já veio.
  const FER_PAG = 1000;
  const ferEscopos = escoposDe([...tribPrazos, ...tribOffice]);
  const ferRows: { day: string; scope: string | null; name: string | null }[] = [];
  for (let pag = 0; pag < 8; pag++) {
    const { data: parte, error: ferErro } = await supabase.from("holidays").select("day, scope, name")
      .in("scope", ferEscopos).gte("day", addDays(lo, -30)).lte("day", addDays(hi, 30))
      .order("day").order("scope").order("name").range(pag * FER_PAG, (pag + 1) * FER_PAG - 1);
    if (ferErro || !parte) break;
    ferRows.push(...(parte as { day: string; scope: string | null; name: string | null }[]));
    if (parte.length < FER_PAG) break;
  }
  const ferCache = new Map<string, Set<string>>();
  const fer = (t: string | null) => { const k = t ?? ""; if (!ferCache.has(k)) ferCache.set(k, feriadosDoTribunal(ferRows, t)); return ferCache.get(k)!; };
  const feriadoDia = new Map<string, string>();
  for (const h of ferRows) {
    const day = String(h.day).slice(0, 10);
    const sc = (h.scope ?? "").toUpperCase();
    const nome = sc === "NACIONAL" ? (h.name ?? "Feriado") : `${h.name ?? "Feriado"} (${sc})`;
    feriadoDia.set(day, feriadoDia.has(day) ? `${feriadoDia.get(day)} · ${nome}` : nome);
  }
  const marcaDia = (iso: string) => feriadoDia.get(iso) ?? (isRecesso(fromISO(iso)) ? "Recesso: prazos suspensos" : null);

  const sitDe = (e: EvRow): Situacao | null => {
    const d = e.deadlines;
    if (!d || d.status === "cumprido") return null;
    return situacaoPrazo(d.data_fim ?? brDay(e.starts_at), hoje, fer(d.processes?.tribunal ?? d.publications?.tribunal ?? null), d.meta_interna);
  };
  const refDe = (e: EvRow) => (e.kind === "prazo" && e.deadline_id ? `prazo:${e.deadline_id}` : `evento:${e.id}`);

  // ---------- Resumo do período ----------
  const noPeriodo = events.filter((e) => { const k = brDay(e.starts_at); return k >= pStart && k <= pEnd; });
  const prazosPeriodo = noPeriodo.filter((e) => e.kind === "prazo" && e.deadlines?.status !== "cumprido");
  const prazosAConfirmar = prazosPeriodo.filter((e) => e.provisional || e.deadlines?.status === "sugerido").length;
  const contagem = new Map<string, number>();
  for (const e of noPeriodo) if (e.kind !== "prazo") contagem.set(e.kind, (contagem.get(e.kind) ?? 0) + 1);
  const tarefasPeriodo = tarefas.filter((t) => { const k = String(t.due_date).slice(0, 10); return k >= pStart && k <= pEnd; }).length;
  const resumo = [
    ...(verPrazos ? [prazosPeriodo.length ? `${plural(prazosPeriodo.length, "prazo", "prazos")}${prazosAConfirmar ? ` (${prazosAConfirmar} a confirmar)` : ""}` : "nenhum prazo"] : []),
    ...KINDS_NOVO.filter((k) => contagem.get(k)).map((k) => plural(contagem.get(k)!, TIPOS[k].um, TIPOS[k].varios)),
    ...(comTarefas && tarefasPeriodo ? [plural(tarefasPeriodo, "tarefa", "tarefas")] : []),
  ];
  const nomePeriodo = view === "mes" ? "Neste mês" : view === "semana" ? "Nesta semana" : view === "lista" ? "Nestes 30 dias" : "Neste dia";
  const totalAConfirmar = aConfirmar.count ?? 0;
  const totalAutoRevisar = autoRes.error ? 0 : autoRes.count ?? 0;

  // ---------- Itens ----------
  const TOM: Record<string, string> = { danger: "text-danger", warn: "text-warn", ok: "text-brand-700", muted: "text-muted" };
  const tipDe = (e: EvRow, sit: Situacao | null) => {
    const d = e.deadlines;
    const feito = d?.status === "cumprido";
    return [tipo(e.kind).label, e.all_day ? null : brTime(e.starts_at), e.title, e.processes?.numero_mask, sit?.texto,
      d?.meta_interna && d.meta_interna !== d.data_fim && !feito ? `meta interna ${dmy(d.meta_interna)}` : null,
      feito ? "cumprido" : null, e.provisional ? "a confirmar" : null, autoRevisar(d) ? "agendado automaticamente, revisar no Hoje" : null,
      e.location ?? null].filter(Boolean).join(" · ");
  };
  // Selo discreto do automático não revisado (mesmo visual dos selos; não tracejado: o prazo já está confirmado).
  // Dentro do item, que já é link para a ficha, vai como texto; o link para o Hoje fica no aviso do topo.
  const SELO_AUTO = "badge border-line bg-sunken font-normal not-italic text-ink-2";
  const clsDe = (e: EvRow, sit: Situacao | null, detalhe: boolean) => {
    const feito = e.deadlines?.status === "cumprido";
    return `${feito ? FEITO_CLS : tipo(e.kind).cls} ${e.provisional ? "border-dashed border-2" : ""} ${!feito && !detalhe && sit?.tom === "danger" ? "ring-1 ring-danger/50" : ""}`;
  };
  const conteudo = (e: EvRow, sit: Situacao | null, detalhe: boolean): ReactNode => {
    const d = e.deadlines;
    return (
      <>
        <span className="flex items-center gap-1">
          <IconeTipo kind={e.kind} size={detalhe ? 13 : 11} />
          <span className="min-w-0 truncate">
            {!e.all_day && <span className="font-mono font-semibold tabular-nums">{brTime(e.starts_at)} </span>}{e.title}
            {e.provisional && <span className="ml-1 font-normal italic">(a confirmar)</span>}
          </span>
        </span>
        {detalhe && autoRevisar(d) && <span className={`${SELO_AUTO} mt-0.5 px-1 text-[0.6875rem]`}>Automático · revisar</span>}
        {detalhe && sit && (
          <span className="mt-0.5 block truncate text-caption tabular-nums">
            <span className={`${TOM[sit.tom]} font-semibold`}>{sit.texto}</span>
            {d?.meta_interna && d.meta_interna !== d.data_fim && <span className="text-ink-2"> · meta <span className="font-mono">{dm(d.meta_interna)}</span></span>}
          </span>
        )}
      </>
    );
  };
  const metaChip = (m: (typeof metas)[number]) => (
    <Link key={`meta-${m.id}`} href={abrirHref(base, `prazo:${m.id}`)} scroll={false} title={`Meta interna · ${m.title} · fatal ${dmy(m.data_fim)}`}
      className="flex items-center gap-1 truncate rounded-md border border-dashed border-warn/60 px-1.5 py-0.5 text-caption text-warn">
      <Flag size={11} aria-hidden className="shrink-0" /><span className="truncate">Meta: {m.title}</span>
    </Link>
  );
  const tarefaChip = (t: (typeof tarefas)[number]) => (
    <Link key={`t-${t.id}`} href={`/app/board?tab=tarefas&meus=0&card=t.${t.id}`} title={`Tarefa · ${t.title}`}
      className={`flex items-center gap-1 truncate rounded-md border px-1.5 py-0.5 text-caption ${TIPOS.tarefa.cls}`}>
      <IconeTipo kind="tarefa" size={11} /><span className="truncate">{t.title}</span>
    </Link>
  );

  // Linhas da visão Lista: o mesmo molde para compromisso, meta interna e tarefa (alvo de 44px; no celular a situação desce).
  const LINHA = "flex min-h-11 items-start gap-3 px-4 py-3 text-small transition-colors hover:bg-sunken";
  const LINHA_MIOLO = "flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-start sm:gap-3";
  const LINHA_LADO = "flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-caption sm:max-w-48 sm:shrink-0 sm:flex-col sm:items-end sm:text-right";

  const linhaEvento = (e: EvRow) => {
    const sit = sitDe(e);
    const feito = e.deadlines?.status === "cumprido";
    const comHora = !(e.all_day || e.kind === "prazo");
    const detalhes = [tipo(e.kind).label, comHora ? null : "dia inteiro", e.processes?.numero_mask, e.location].filter(Boolean).join(" · ");
    const quem = e.assigned_to ? nomeDe.get(e.assigned_to) : null;
    return (
      <li key={e.id}>
        <Link href={abrirHref(base, refDe(e))} scroll={false} className={LINHA}>
          <span className={`grid size-7 shrink-0 place-items-center rounded-lg border ${tipo(e.kind).cls} ${e.provisional ? "border-dashed" : ""}`}><IconeTipo kind={e.kind} size={14} /></span>
          <span className={LINHA_MIOLO}>
            <span className="min-w-0 flex-1">
              <span className={`line-clamp-2 text-ui [overflow-wrap:anywhere] ${feito ? "text-muted line-through decoration-muted/70" : "text-ink"}`} title={e.title}>{e.title}{e.provisional && <span className="font-normal text-muted"> (a confirmar)</span>}{autoRevisar(e.deadlines) && <span className={`${SELO_AUTO} ml-1.5`}>Automático · revisar</span>}</span>
              <span className="mt-0.5 block text-caption tabular-nums text-muted [overflow-wrap:anywhere]">
                {comHora && <><span className="font-mono font-semibold text-ink">{brTime(e.starts_at)}{e.ends_at ? `–${brTime(e.ends_at)}` : ""}</span>{" · "}</>}{detalhes}
              </span>
            </span>
            {(sit || quem) && (
              <span className={LINHA_LADO}>
                {sit && <span className={`font-semibold tabular-nums ${TOM[sit.tom]}`}>{sit.texto}</span>}
                {quem && <span className="max-w-full truncate text-muted">{quem}</span>}
              </span>
            )}
          </span>
        </Link>
      </li>
    );
  };
  const linhaMeta = (m: (typeof metas)[number]) => {
    const quem = m.assigned_to ? nomeDe.get(m.assigned_to) : null;
    return (
      <li key={`m-${m.id}`}>
        <Link href={abrirHref(base, `prazo:${m.id}`)} scroll={false} className={LINHA}>
          <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-dashed border-warn/60 text-warn"><Flag size={14} aria-hidden /></span>
          <span className={LINHA_MIOLO}>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-ui text-ink [overflow-wrap:anywhere]" title={m.title}>Meta: {m.title}</span>
              <span className="mt-0.5 block text-caption tabular-nums text-muted">Meta interna{m.data_fim ? <> · data fatal em <span className="font-mono">{dm(m.data_fim)}</span></> : null}</span>
            </span>
            {quem && <span className={LINHA_LADO}><span className="max-w-full truncate text-muted">{quem}</span></span>}
          </span>
        </Link>
      </li>
    );
  };
  const linhaTarefa = (t: (typeof tarefas)[number]) => {
    const quem = t.assigned_to ? nomeDe.get(t.assigned_to) : null;
    return (
      <li key={`t-${t.id}`}>
        <Link href={`/app/board?tab=tarefas&meus=0&card=t.${t.id}`} className={LINHA}>
          <span className={`grid size-7 shrink-0 place-items-center rounded-lg border ${TIPOS.tarefa.cls}`}><IconeTipo kind="tarefa" size={14} /></span>
          <span className={LINHA_MIOLO}>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-ui text-ink [overflow-wrap:anywhere]" title={t.title}>{t.title}</span>
              <span className="mt-0.5 block text-caption text-muted">Tarefa do Board</span>
            </span>
            {quem && <span className={LINHA_LADO}><span className="max-w-full truncate text-muted">{quem}</span></span>}
          </span>
        </Link>
      </li>
    );
  };

  const byDay = new Map<string, EvRow[]>();
  for (const e of events) { const k = brDay(e.starts_at); byDay.set(k, [...(byDay.get(k) ?? []), e]); }
  const metasByDay = new Map<string, typeof metas>();
  for (const m of metas) { const k = String(m.meta_interna).slice(0, 10); metasByDay.set(k, [...(metasByDay.get(k) ?? []), m]); }
  const tarefasByDay = new Map<string, typeof tarefas>();
  for (const t of tarefas) { const k = String(t.due_date).slice(0, 10); tarefasByDay.set(k, [...(tarefasByDay.get(k) ?? []), t]); }

  const allDays = Array.from({ length: view === "mes" ? 42 : view === "semana" ? 7 : view === "lista" ? 30 : 1 }, (_, i) => addDays(start, i));
  const days = semFds && (view === "semana" || view === "mes") ? allDays.filter((d) => dow(d) !== 0 && dow(d) !== 6) : allDays;
  // "Ocultar fim de semana": itens que ficaram de fora da grade (no mês, só os dias do mês, como o resumo) para avisar.
  const fdsOcultos = days.length < allDays.length
    ? allDays.filter((d) => (dow(d) === 0 || dow(d) === 6) && (view !== "mes" || fromISO(d).getUTCMonth() === refD.getUTCMonth()))
      .reduce((n, d) => n + (byDay.get(d)?.length ?? 0) + (metasByDay.get(d)?.length ?? 0) + (tarefasByDay.get(d)?.length ?? 0), 0)
    : 0;

  // Faixa de horas da grade: 7h às 20h, ampliada para caber compromissos mais cedo ou mais tarde (sem desenhar na hora errada).
  const minBR = (ts: string) => { const [h, m] = brTime(ts).split(":").map(Number); return h * 60 + m; };
  let gradeIni = 7, gradeFim = 20;
  for (const d of days) {
    for (const e of byDay.get(d) ?? []) {
      if (e.all_day || e.kind === "prazo") continue;
      const s = minBR(e.starts_at);
      const f = e.ends_at && brDay(e.ends_at) === d ? minBR(e.ends_at) : s + 60;
      gradeIni = Math.min(gradeIni, Math.floor(s / 60));
      gradeFim = Math.max(gradeFim, Math.min(24, Math.ceil(Math.max(f, s + 30) / 60)));
    }
  }

  // Lista para "N de M" na gaveta (ordem da tela)
  const lista: string[] = emAtraso.map(refDe);
  for (const d of allDays) {
    for (const e of byDay.get(d) ?? []) lista.push(refDe(e));
    for (const m of metasByDay.get(d) ?? []) lista.push(`prazo:${m.id}`);
  }
  const listaUnica = [...new Set(lista)];
  /** Linhas de um dia, no molde da Lista (também no painel do dia da visão Mês, no celular). */
  const linhasDoDia = (d: string) => (
    <>
      {(byDay.get(d) ?? []).map(linhaEvento)}
      {(metasByDay.get(d) ?? []).map(linhaMeta)}
      {(tarefasByDay.get(d) ?? []).map(linhaTarefa)}
    </>
  );
  const totalDoDia = (d: string) => (byDay.get(d)?.length ?? 0) + (metasByDay.get(d)?.length ?? 0) + (tarefasByDay.get(d)?.length ?? 0);

  // Tipo pedido na URL (?novo=): os tipos do diálogo e os subtipos de compromisso (reuniao, pericia, outro).
  const tipoNovo: TipoNovo | null = isTipoNovo(novo) ? novo
    : (COMPROMISSO_KINDS as readonly string[]).includes(novo) ? "compromisso" : null;
  const kindNovo = (COMPROMISSO_KINDS as readonly string[]).includes(novo) ? novo : null;
  const filtrosAtivos = tipoSel.length + (resp ? 1 : 0) + (proc ? 1 : 0);
  const tipoRotulo = tipoSel.length === 0 ? "Tipo: todos"
    : tipoSel.length === 1 ? (TIPO_OPCOES.find((o) => o.v === tipoSel[0])?.label ?? "Tipo")
      : `${tipoSel.length} tipos`;
  const exibicaoAtiva = (semFds && view !== "dia" && view !== "lista") || cumpridos || !comTarefas;
  const itemMenu = "transition-quick flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-ui text-ink-2 outline-none hover:bg-sunken hover:text-ink focus-visible:bg-sunken focus-visible:text-ink focus-visible:ring-2 focus-visible:ring-brand/40";
  const chave = (on: boolean, label: string, hrefOn: string, hint?: string) => (
    <Link href={hrefOn} scroll={false} role="switch" aria-checked={on} data-menu-item="" className={itemMenu}>
      <span className="min-w-0 flex-1">
        <span className="block text-ink">{label}</span>
        {hint && <span className="block text-caption text-muted">{hint}</span>}
      </span>
      {/* Desligada: trilho com borda line-strong e botão muted (≥ 3:1 nos dois temas, WCAG 1.4.11); ligada: verde com botão on-brand. */}
      <span aria-hidden className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border transition-colors ${on ? "border-brand bg-brand" : "border-line-strong bg-sunken"}`}>
        <span className={`absolute top-px size-4 rounded-full shadow-sheet transition-transform ${on ? "translate-x-[17px] bg-on-brand" : "translate-x-px bg-muted"}`} />
      </span>
    </Link>
  );

  return (
    <>
      <PageHeader overline="Prazos e compromissos" title="Agenda" sub="Prazos, audiências e compromissos do escritório. Tracejado: prazo ainda não confirmado.">
        <CalendarioDialog feeds={feeds} socio={socio} disponivel={!feedsRes.error} abrirJa={one("calendario") === "1"} />
        <Link href={href({ novo: "prazo" })} scroll={false} className="btn-ghost"><Hourglass size={16} aria-hidden />Lançar prazo</Link>
        <Link href={href({ novo: "1" })} scroll={false} className="btn-primary"><Plus size={16} aria-hidden />Novo na agenda</Link>
      </PageHeader>

      {verPrazos && totalAConfirmar > 0 && (
        <div role="status" className="card mb-5 flex flex-wrap items-center gap-3 border-warn/40 bg-warn-50 px-4 py-3 text-small text-ink">
          <AlertTriangle size={16} aria-hidden className="shrink-0 text-warn" />
          <span className="min-w-0 flex-1"><strong className="font-semibold tabular-nums">{plural(totalAConfirmar, "prazo a confirmar", "prazos a confirmar")}</strong> no escritório. Enquanto não forem confirmados, aparecem tracejados.</span>
          <Link href="/app/hoje#h-confirmar" className="btn-ghost">Conferir</Link>
        </div>
      )}
      {verPrazos && totalAutoRevisar > 0 && (
        <div role="status" className="card mb-5 flex flex-wrap items-center gap-3 px-4 py-3 text-small text-ink">
          <span className="badge border-line bg-sunken text-ink-2">Automático · revisar</span>
          <span className="w-full min-w-0 sm:w-auto sm:flex-1">
            <strong className="font-semibold tabular-nums">{totalAutoRevisar === 1 ? "1 prazo agendado automaticamente espera" : `${totalAutoRevisar} prazos agendados automaticamente esperam`}</strong> revisão. Já estão na Agenda e com lembretes.
          </span>
          <Link href="/app/hoje#h-auto" className="btn-ghost">Revisar</Link>
        </div>
      )}

      {/* Audiências lidas nas publicações, à espera de confirmação (item 3.1) */}
      <AudienciasSugeridasPainel ctx={{ supabase, office, user, role }} />

      {/* ---------- Novo (diálogo) ---------- */}
      {novoAberto && (
        <NovoDialog key={novo} tipoInicial={tipoNovo} kindInicial={kindNovo} userId={user.id} closeHref={href({ novo: null, hora: null })} doneBase={semD}
          processos={processos} membros={membros} clientes={clientes} socio={podeConfirmar} feriados={feriadosPicker}
          hoje={hoje} amanha={addDays(hoje, 1)} etiquetas={etiquetas} modelos={modelos}
          defaults={{
            date: novoData,
            time: novoHora && /^([01]\d|2[0-3]):[0-5]\d$/.test(novoHora) ? novoHora : undefined,
            processId: proc || null,
          }} />
      )}

      {/* ---------- Navegação ---------- */}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Link href={href({ data: prev })} className="btn-ghost px-2.5" aria-label={view === "mes" ? "Mês anterior" : view === "semana" ? "Semana anterior" : view === "lista" ? "30 dias antes" : "Dia anterior"}><ChevronLeft size={16} /></Link>
          <Link href={href({ data: hoje })} className="btn-ghost">Hoje</Link>
          <Link href={href({ data: next })} className="btn-ghost px-2.5" aria-label={view === "mes" ? "Próximo mês" : view === "semana" ? "Próxima semana" : view === "lista" ? "30 dias depois" : "Próximo dia"}><ChevronRight size={16} /></Link>
        </div>
        <h2 aria-live="polite" className="ml-1 text-title-2 tabular-nums text-ink first-letter:uppercase">{titulo}</h2>
        <nav aria-label="Visão da agenda" data-abas="tinta" className="ml-auto flex gap-0.5 rounded-full border border-line bg-sunken p-1 text-ui">
          {([["dia", "Dia"], ["semana", "Semana"], ["mes", "Mês"], ["lista", "Lista"]] as const).map(([k, l]) => (
            <Link key={k} href={href({ visao: k === padrao ? null : k })} aria-current={view === k ? "page" : undefined}
              className={`transition-quick inline-flex items-center rounded-full px-3.5 py-1.5 pointer-coarse:min-h-10 ${view === k ? "bg-ink font-medium text-sheet shadow-raised" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>{l}</Link>
          ))}
        </nav>
      </div>

      {/* ---------- Barra: tipo, exibição, mais filtros ---------- */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 basis-full font-voice text-[1.0625rem] leading-6 md:basis-auto">{nomePeriodo}: {resumo.length ? resumo.join(", ") : "nada marcado"}.</p>

        <MenuBarra titulo="Filtrar por tipo" ativo={tipoSel.length > 0}
          botao={<>{tipoSel.length === 1 && TIPO_OPCOES.find((o) => o.v === tipoSel[0])?.icone ? <IconeTipo kind={TIPO_OPCOES.find((o) => o.v === tipoSel[0])!.icone!} size={15} /> : null}{tipoRotulo}<ChevronDown size={14} aria-hidden /></>}>
          <Link href={href({ tipo: null })} scroll={false} role="menuitemradio" aria-checked={tipoSel.length === 0} data-menu-item="" className={itemMenu}>
            <span className="min-w-0 flex-1 text-ink">Tipo: todos</span>{tipoSel.length === 0 && <Check size={15} aria-hidden className="text-brand-700" />}
          </Link>
          {TIPO_OPCOES.map((o) => {
            const on = tipoSel.length === 1 && tipoSel[0] === o.v;
            return (
              <Link key={o.v} href={href({ tipo: o.v })} scroll={false} role="menuitemradio" aria-checked={on} data-menu-item=""
                className={`${itemMenu} ${o.sub ? "pl-8 text-small" : ""}`}>
                {o.icone && <IconeTipo kind={o.icone} size={14} />}
                <span className={`min-w-0 flex-1 ${o.sub ? "" : "text-ink"}`}>{o.label}</span>
                {on && <Check size={15} aria-hidden className="text-brand-700" />}
              </Link>
            );
          })}
        </MenuBarra>

        <MenuBarra titulo="Opções de exibição da agenda" rotulo="Exibição" ativo={exibicaoAtiva} alinhar="right"
          botao={<><Eye size={16} aria-hidden /><span className="max-sm:sr-only">Exibição</span></>}>
          {(view === "semana" || view === "mes") && chave(semFds, "Ocultar fim de semana", href({ fds: semFds ? null : "0" }))}
          {chave(cumpridos, "Mostrar cumpridos", href({ cumpridos: cumpridos ? null : "1" }), "Prazos já cumpridos, riscados")}
          {chave(comTarefas, "Mostrar tarefas", href({ tarefas: comTarefas ? "0" : null }), "Tarefas do Board com vencimento")}
        </MenuBarra>

        <MenuBarra titulo="Responsável e processo" ativo={!!resp || !!proc} alinhar="right"
          botao={<><SlidersHorizontal size={16} aria-hidden /><span className="max-sm:sr-only">Mais filtros</span>{(resp || proc) ? <span className="badge border-ink/20 bg-sheet text-ink">{(resp ? 1 : 0) + (proc ? 1 : 0)}</span> : null}</>}>
          <GetForm action="/agenda" className="grid w-72 max-w-[calc(100vw-2.5rem)] gap-3 p-1.5 text-small">
            {view !== padrao && <input type="hidden" name="visao" value={view} />}
            <input type="hidden" name="data" value={ref} />
            {tipoSel.length > 0 && <input type="hidden" name="tipo" value={tipoSel.join(",")} />}
            {semFds && <input type="hidden" name="fds" value="0" />}
            {cumpridos && <input type="hidden" name="cumpridos" value="1" />}
            {!comTarefas && <input type="hidden" name="tarefas" value="0" />}
            <label className="block">
              <span className="label">Responsável</span>
              <select name="resp" className="input" defaultValue={respRaw === "meus" ? "meus" : resp} autoFocus>
                <option value="">Todos</option>
                <option value="meus">Só os meus</option>
                {membros.filter((m) => m.id !== user.id).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </label>
            <FiltroProcesso inicial={procFiltro} />
            <button className="btn-primary justify-self-start">Aplicar</button>
          </GetForm>
        </MenuBarra>

        <Link href={href({ resp: respRaw === "meus" ? null : "meus" })}
          className={`transition-quick inline-flex items-center rounded-full border px-3 py-1.5 text-ui ${respRaw === "meus" ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2 hover:border-line-strong/60 hover:text-ink"}`}>
          {respRaw === "meus" ? "Só os meus · ver todos" : "Só os meus"}
        </Link>
        {filtrosAtivos > 0 && <Link href={href({ tipo: null, resp: null, proc: null })} className="btn-link text-small">Limpar filtros</Link>}
      </div>

      {fdsOcultos > 0 && (
        <p role="status" className="mb-3 flex flex-wrap items-center gap-x-2 text-small text-ink-2">
          <span><strong className="font-semibold tabular-nums text-ink">{plural(fdsOcultos, "item", "itens")}</strong> no fim de semana, que está oculto.</span>
          <Link href={href({ fds: null })} scroll={false} className="btn-link">Mostrar o fim de semana</Link>
        </p>
      )}

      {/* ---------- Grade ---------- */}
      {view === "semana" || view === "dia" ? (
        <TimeGrid
          days={days.map<GridDay>((d) => ({
            iso: d, label: `${WD_CURTO[dow(d)]} ${Number(d.slice(8))}`, longLabel: longo(d),
            weekend: dow(d) === 0 || dow(d) === 6, today: d === hoje, holiday: marcaDia(d),
            dayHref: view === "semana" ? href({ visao: "dia", data: d }) : undefined,
          }))}
          items={events.map<GridItem>((e) => {
            const sit = sitDe(e);
            return {
              id: e.id, start: e.starts_at, end: e.ends_at, allDay: e.all_day || e.kind === "prazo",
              href: abrirHref(base, refDe(e)), className: clsDe(e, sit, true), tip: tipDe(e, sit), content: conteudo(e, sit, true),
              moveId: e.kind === "prazo" || e.deadline_id ? null : e.id,
            };
          })}
          extraAllDay={Object.fromEntries(days.map((d) => [d, <>{(metasByDay.get(d) ?? []).map(metaChip)}{(tarefasByDay.get(d) ?? []).map(tarefaChip)}</>]))}
          slotHref={(d, h) => href({ novo: "compromisso", data: d, hora: `${String(h).padStart(2, "0")}:00` })}
          startHour={gradeIni} endHour={gradeFim}
        />
      ) : view === "mes" ? (
        <>
        <div className="card relative overflow-x-auto">
          <div className={`grid ${semFds ? "grid-cols-5" : "grid-cols-7"} sm:min-w-[640px] border-b border-line bg-sunken text-center text-overline text-muted`} aria-hidden>
            {WD_SEG.filter((w) => !semFds || (w !== 0 && w !== 6)).map((w) => <div key={w} className="py-2">{WD_CURTO[w]}</div>)}
          </div>
          <div className={`grid ${semFds ? "grid-cols-5" : "grid-cols-7"} sm:min-w-[640px]`}>
            {days.map((d) => {
              const inMonth = fromISO(d).getUTCMonth() === refD.getUTCMonth();
              const list = byDay.get(d) ?? [];
              const ms = metasByDay.get(d) ?? [];
              const ts = tarefasByDay.get(d) ?? [];
              const max = 3;
              const shownMetas = ms.slice(0, Math.max(0, max - list.length));
              const shownTasks = ts.slice(0, Math.max(0, max - list.length - shownMetas.length));
              const total = list.length + ms.length + ts.length;
              const hidden = total - Math.min(list.length, max) - shownMetas.length - shownTasks.length;
              const fimDeSemana = dow(d) === 0 || dow(d) === 6;
              const marca = marcaDia(d);
              // Celular: até 3 pontos na cor do tipo (meta em âmbar, cumprido em cinza, tarefa em cinza-claro).
              const pontos = [
                ...list.map((e) => (e.deadlines?.status === "cumprido" ? "bg-line-strong" : tipo(e.kind).ponto)),
                ...ms.map(() => "bg-warn"),
                ...ts.map(() => TIPOS.tarefa.ponto),
              ];
              return (
                <section key={d} aria-label={`${longo(d)}${d === hoje ? " (hoje)" : ""}: ${total ? plural(total, "item", "itens") : "nada marcado"}${marca ? `. ${marca}` : ""}`}
                  className={`group/dia relative min-h-14 min-w-0 border-b border-r border-line p-1 hover:bg-brand-50/40 sm:min-h-28 sm:p-1.5 ${!inMonth ? "bg-sunken/50 text-muted" : feriadoDia.has(d) ? "bg-warn-50/60" : fimDeSemana ? "bg-sunken/60" : ""} ${d === ref ? "max-sm:ring-2 max-sm:ring-inset max-sm:ring-brand" : ""}`}>
                  {/* Computador: a célula inteira abre o dia; os itens ficam por cima e abrem a gaveta */}
                  <Link href={href({ visao: "dia", data: d })} aria-label={`Abrir o dia ${longo(d)}${d === hoje ? " (hoje)" : ""}`} aria-current={d === hoje ? "date" : undefined}
                    className="absolute inset-0 z-0 hidden outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand sm:block" />
                  {/* Celular: a célula escolhe o dia sem sair do mês; os itens aparecem no painel abaixo da grade */}
                  <Link href={href({ visao: "mes", data: d })} scroll={false} aria-label={`Ver o dia ${longo(d)}${d === hoje ? " (hoje)" : ""}`} aria-current={d === hoje ? "date" : undefined}
                    className="absolute inset-0 z-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand sm:hidden" />
                  <div className="pointer-events-none relative z-10 flex flex-col items-center gap-1 sm:mb-1 sm:flex-row">
                    <span aria-hidden className={`inline-grid size-6 shrink-0 place-items-center rounded-full font-mono text-caption tabular-nums ${d === hoje ? "bg-brand font-semibold text-on-brand" : "group-hover/dia:bg-sunken"}`}>{Number(d.slice(8))}</span>
                    {marca && inMonth && <span className="hidden truncate text-caption font-medium text-warn sm:block" title={marca}>{feriadoDia.get(d) ?? "Recesso"}</span>}
                    {pontos.length > 0 && (
                      <span aria-hidden className="flex items-center gap-0.5 sm:hidden">
                        {pontos.slice(0, max).map((p, i) => <span key={i} className={`size-1.5 rounded-full ${p}`} />)}
                        {pontos.length > max && <span className="text-[10px] leading-none text-muted">+</span>}
                      </span>
                    )}
                  </div>
                  <div className="pointer-events-none relative z-10 hidden space-y-0.5 sm:block [&_a]:pointer-events-auto">
                    {list.slice(0, max).map((e) => {
                      const sit = sitDe(e);
                      return <Link key={e.id} href={abrirHref(base, refDe(e))} scroll={false} title={tipDe(e, sit)} className={`block rounded-md border px-1.5 py-0.5 text-caption ${clsDe(e, sit, false)}`}>{conteudo(e, sit, false)}</Link>;
                    })}
                    {shownMetas.map(metaChip)}
                    {shownTasks.map(tarefaChip)}
                    {hidden > 0 && <Link href={href({ visao: "dia", data: d })} className="block text-caption text-muted hover:underline">+{hidden} {hidden === 1 ? "item" : "itens"}</Link>}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
        {/* Celular: painel do dia escolhido na grade (as mesmas linhas da Lista) */}
        <section aria-live="polite" aria-label="Dia escolhido" className="card mt-4 p-0 sm:hidden">
          <h3 className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-t-[13px] border-b border-line bg-sunken px-4 py-2.5 text-title-3 ${ref === hoje ? "text-brand-700" : "text-ink"}`}>
            <span className="first-letter:uppercase">{longo(ref)}</span>
            {ref === hoje && <span className="badge border-brand/30 bg-brand-50 text-brand-700">hoje</span>}
            {marcaDia(ref) && <span className="font-sans text-caption font-medium text-warn">{marcaDia(ref)}</span>}
          </h3>
          {totalDoDia(ref) > 0 ? (
            <ul className="divide-y divide-line">{linhasDoDia(ref)}</ul>
          ) : (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-1.5 text-small text-muted">
              Nada marcado neste dia{filtrosAtivos ? " com esses filtros" : ""}.
              <Link href={href({ novo: "1", data: ref })} scroll={false} className="btn-link inline-flex min-h-10 items-center">Pôr algo na agenda</Link>
            </p>
          )}
        </section>
        </>
      ) : (
        // Lista (boa no celular)
        (() => {
          const comItens = allDays.filter((d) => totalDoDia(d) > 0);
          return comItens.length || emAtraso.length ? (
            <ol className="space-y-3">
              {emAtraso.length > 0 && (
                <li className="card border-danger/30 p-0">
                  <h3 className="flex flex-wrap items-center gap-2 rounded-t-[13px] border-b border-line bg-danger-50 px-4 py-2.5 text-title-3 text-danger-700">
                    Em atraso
                    <span className="badge border-danger/30 bg-sheet text-danger-700">{atrasoCortado ? `${emAtraso.length} ou mais prazos` : plural(emAtraso.length, "prazo", "prazos")}</span>
                    <span className="font-sans text-caption font-normal text-ink-2">{atrasoCortado ? "Venceram e seguem sem baixa. Há mais do que cabe aqui: confirmados primeiro, depois os a confirmar mais recentes." : "Venceram e seguem sem baixa."}</span>
                  </h3>
                  <ul className="divide-y divide-line">{emAtraso.map(linhaEvento)}</ul>
                </li>
              )}
              {comItens.map((d) => (
                <li key={d} className="card p-0">
                  <h3 className={`flex items-center gap-2 rounded-t-[13px] border-b border-line bg-sunken px-4 py-2.5 text-title-3 first-letter:uppercase ${d === hoje ? "text-brand-700" : "text-ink"}`}>
                    {longo(d)}{d === hoje && <span className="badge border-brand/30 bg-brand-50 text-brand-700">hoje</span>}
                    {marcaDia(d) && <span className="font-sans text-caption font-medium text-warn">{marcaDia(d)}</span>}
                  </h3>
                  <ul className="divide-y divide-line">{linhasDoDia(d)}</ul>
                </li>
              ))}
            </ol>
          ) : (
            <Empty ilustracao={<Calendario size={128} />} title="Agenda livre por aqui.">
              Nada marcado nestes 30 dias{filtrosAtivos ? " com esses filtros" : ""}.{" "}
              {filtrosAtivos > 0 && <><Link href={href({ tipo: null, resp: null, proc: null })} className="btn-link">Limpar filtros</Link>{" ou "}</>}
              <Link href={href({ novo: "1" })} scroll={false} className="btn-link">{filtrosAtivos > 0 ? "pôr algo na agenda" : "Pôr algo na agenda"}</Link>
            </Empty>
          );
        })()
      )}

      {view === "dia" && !(byDay.get(ref)?.length) && !(metasByDay.get(ref)?.length) && !(tarefasByDay.get(ref)?.length) && (
        <p className="mt-4 text-small text-muted">
          Nada marcado neste dia{filtrosAtivos ? " com esses filtros" : ""}.{" "}
          {filtrosAtivos > 0 && <><Link href={href({ tipo: null, resp: null, proc: null })} className="btn-link">Limpar filtros</Link>{" ou "}</>}
          <Link href={href({ novo: "1", data: ref })} scroll={false} className="btn-link">{filtrosAtivos > 0 ? "pôr algo na agenda" : "Pôr algo na agenda"}</Link>
        </p>
      )}

      <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-caption text-muted">
        {KINDS_FILTRO.map((k) => <span key={k} className="inline-flex items-center gap-1"><IconeTipo kind={k} />{tipo(k).label}</span>)}
        <span className="inline-flex items-center gap-1"><Flag size={12} aria-hidden />Meta interna</span>
        <span>Tracejado: a confirmar</span>
        {totalAutoRevisar > 0 && <span><Link href="/app/hoje#h-auto" className="badge border-line bg-sunken text-ink-2 hover:bg-sheet hover:text-ink">Automático · revisar</Link> agendado sozinho, falta revisar</span>}
        <span className="inline-flex items-center gap-1"><span aria-hidden className="inline-block size-3 rounded-sm bg-warn-50 ring-1 ring-warn/40" />Feriado ou recesso</span>
        {(view === "semana" || view === "dia") && <span>Arraste um compromisso para remarcar (prazo não se arrasta)</span>}
      </p>

      <QuickView abrir={abrir} base={base} lista={listaUnica} opcoes={{ processos, membros, clientes, doneBase: semD }} />
    </>
  );
}
