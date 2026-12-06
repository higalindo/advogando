import Link from "next/link";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AlertTriangle, CalendarPlus, ChevronLeft, ChevronRight, Flag, Hourglass, Plus, SlidersHorizontal } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { hojeBR } from "@/lib/sync";
import { fromISO, toISO, isRecesso } from "@/lib/prazos";
import { Calendario } from "@/components/illustrations";
import { PageHeader, Empty, situacaoPrazo, feriadosDoTribunal, escoposDe, dm, dmy, type Situacao } from "@/components/app/bits";
import { TimeGrid, type GridItem, type GridDay } from "@/components/app/time-grid";
import { QuickView, abrirHref } from "@/components/app/quick-view";
import { DeadlineForm } from "@/components/app/deadline-form";
import { GetForm } from "@/components/app/get-form";
import { EventForm } from "./event-form";
import { IcsCard, type FeedInfo } from "./ics-card";
import { TIPOS, tipo, IconeTipo, plural, FEITO_CLS } from "./tipos";

export const metadata: Metadata = { title: "Agenda" };

type SP = Record<string, string | string[] | undefined>;
type View = "dia" | "semana" | "mes" | "lista";

const WD_CURTO = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
/** Ordem da semana: segunda a domingo. */
const WD_SEG = [1, 2, 3, 4, 5, 6, 0];
const KINDS_FILTRO = ["prazo", "audiencia", "reuniao", "pericia", "atendimento", "diligencia", "outro"] as const;
const KINDS_NOVO = ["audiencia", "reuniao", "pericia", "atendimento", "diligencia", "outro"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const addDays = (iso: string, n: number) => toISO(new Date(fromISO(iso).getTime() + n * 86_400_000));
const dow = (iso: string) => fromISO(iso).getUTCDay();
const brDay = (ts: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(ts));
const brTime = (ts: string) => new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(new Date(ts));
const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("pt-BR", { ...o, timeZone: "UTC" }).format(fromISO(iso));
const longo = (iso: string) => fmt(iso, { weekday: "long", day: "numeric", month: "long" });

type DeadlineJoin = {
  id: string; publication_id: string | null; status: string; data_fim: string | null; meta_interna: string | null;
  processes: { tribunal: string | null } | null; publications: { tribunal: string | null } | null;
} | null;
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
  // Formulário de prazo: oferece "confirmar já" para quem tem a permissão (o servidor confere de novo)
  const podeConfirmar = await can({ supabase, office, user }, "prazo.confirmar");
  // Campo "Cliente" do compromisso: só para quem vê clientes (nomes são dados pessoais)
  const verClientes = await can({ supabase, office, user }, "cliente.ver");
  const clientes = verClientes
    ? (((await supabase.from("clients").select("id, name").eq("office_id", office.id).order("name").limit(2000)).data ?? []) as { id: string; name: string }[])
      .map((c) => ({ id: c.id, label: c.name }))
    : null;
  const hoje = hojeBR();

  // ---------- Estado na URL ----------
  const vRaw = one("v");
  const view: View = vRaw === "dia" || vRaw === "mes" || vRaw === "lista" ? vRaw : "semana";
  const dRaw = one("d");
  const ref = dRaw && ISO.test(dRaw) && toISO(fromISO(dRaw)) === dRaw ? dRaw : hoje;
  const tipos = many("tipo").filter((t): t is (typeof KINDS_FILTRO)[number] => (KINDS_FILTRO as readonly string[]).includes(t));
  const respRaw = one("resp") ?? "";
  const resp = respRaw === "meus" ? user.id : UUID.test(respRaw) ? respRaw : "";
  const procRaw = one("proc") ?? "";
  const proc = UUID.test(procRaw) ? procRaw : "";
  const semFds = one("fds") === "0";
  const cumpridos = one("cumpridos") === "1";
  const comTarefas = one("tarefas") === "1";
  const novo = one("novo") ?? "";
  const novoData = one("data");
  const novoHora = one("hora");
  const abrir = one("abrir");

  const estado: Record<string, string> = {
    ...(view !== "semana" ? { v: view } : {}), d: ref,
    ...(tipos.length ? { tipo: tipos.join(",") } : {}),
    ...(respRaw === "meus" || resp ? { resp: respRaw === "meus" ? "meus" : resp } : {}),
    ...(proc ? { proc } : {}), ...(semFds ? { fds: "0" } : {}), ...(cumpridos ? { cumpridos: "1" } : {}), ...(comTarefas ? { tarefas: "1" } : {}),
  };
  const href = (over: Record<string, string | null> = {}) => {
    const q: Record<string, string> = { ...estado };
    for (const [k, v] of Object.entries(over)) { if (v === null || v === "") delete q[k]; else q[k] = v; }
    const s = new URLSearchParams(q).toString();
    return `/app/agenda${s ? `?${s}` : ""}`;
  };
  const base = href();
  const semD = href({ d: null });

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
  const evCols = "id, title, kind, starts_at, ends_at, all_day, provisional, deadline_id, process_id, assigned_to, location, processes(numero_mask), deadlines(id, publication_id, status, data_fim, meta_interna, processes(tribunal), publications(tribunal))";
  const eventsQuery = (cols: string) => {
    let q = supabase.from("events").select(cols).eq("office_id", office.id)
      .gte("starts_at", `${start}T00:00:00-03:00`).lte("starts_at", `${end}T23:59:59-03:00`).order("starts_at").limit(1000);
    if (tipos.length) q = q.in("kind", tipos);
    if (resp) q = q.eq("assigned_to", resp);
    if (proc) q = q.eq("process_id", proc);
    return q;
  };

  const [evRes0, aConfirmar, metasRes, tarefasRes, membrosRes, procRes, feedsRes] = await Promise.all([
    eventsQuery(evCols),
    supabase.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("status", "sugerido"),
    verPrazos
      ? (() => {
          let q = supabase.from("deadlines").select("id, title, data_fim, meta_interna, status, process_id")
            .eq("office_id", office.id).in("status", ["sugerido", "confirmado"]).is("done_at", null)
            .gte("meta_interna", start).lte("meta_interna", end).limit(500);
          if (resp) q = q.eq("assigned_to", resp);
          if (proc) q = q.eq("process_id", proc);
          return q;
        })()
      : Promise.resolve({ data: [] as { id: string; title: string; data_fim: string | null; meta_interna: string | null; status: string; process_id: string | null }[] }),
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
    supabase.from("processes").select("id, numero, numero_mask, tribunal, clients(name)").eq("office_id", office.id).order("created_at", { ascending: false }).limit(500),
    supabase.from("calendar_feeds").select("id, scope, created_at, last_used_at, token_hint, user_id").eq("office_id", office.id).is("revoked_at", null).order("created_at", { ascending: false }).limit(50),
  ]);
  const evRes = evRes0.error ? await eventsQuery(evCols.replace(", location", "")) : evRes0; // migração da Agenda ainda não aplicada

  const allEvents = ((evRes.data ?? []) as unknown as EvRow[]);
  const events = allEvents.filter((e) => {
    const st = e.deadlines?.status;
    if (!st) return e.kind !== "prazo" || !e.deadline_id; // evento de prazo órfão (prazo apagado) some
    if (OCULTOS.has(st)) return false;
    if (st === "cumprido") return cumpridos;
    return true;
  });
  const metas = ((metasRes.data ?? []) as { id: string; title: string; data_fim: string | null; meta_interna: string | null }[])
    .filter((m) => m.meta_interna && m.meta_interna !== m.data_fim);
  const tarefas = (tarefasRes.data ?? []) as { id: string; title: string; due_date: string; col: string }[];

  type Membro = { user_id: string; role: string; profiles: { full_name: string | null; email: string | null } | null };
  const membros = ((membrosRes.data ?? []) as unknown as Membro[]).map((m) => ({ id: m.user_id, label: m.profiles?.full_name || m.profiles?.email || "Membro" }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
  if (!membros.some((m) => m.id === user.id)) membros.unshift({ id: user.id, label: "Você" });
  type Proc = { id: string; numero: string; numero_mask: string | null; tribunal: string | null; clients: { name: string | null } | null };
  const procs = (procRes.data ?? []) as unknown as Proc[];
  // A lista traz os 500 mais recentes; o processo do filtro entra mesmo se for mais antigo
  if (proc && !procs.some((p) => p.id === proc)) {
    const { data: um } = await supabase.from("processes").select("id, numero, numero_mask, tribunal, clients(name)").eq("id", proc).eq("office_id", office.id).maybeSingle();
    if (um) procs.unshift(um as unknown as Proc);
  }
  const processos = procs.map((p) => ({ id: p.id, label: `${p.numero_mask ?? p.numero}${p.clients?.name ? ` · ${p.clients.name}` : ""}`, tribunal: p.tribunal }));
  const nomeDe = new Map(membros.map((m) => [m.id, m.label]));
  const feeds: FeedInfo[] = feedsRes.error ? [] : ((feedsRes.data ?? []) as { id: string; scope: string; created_at: string; last_used_at: string | null; token_hint: string | null; user_id: string }[])
    .filter((f) => f.user_id === user.id || socio)
    .map((f): FeedInfo => ({ id: f.id, scope: f.scope === "escritorio" ? "escritorio" : "meus", createdAt: f.created_at, lastUsedAt: f.last_used_at, hint: f.token_hint, mine: f.user_id === user.id, owner: nomeDe.get(f.user_id) ?? null }));

  // Feriados: dos tribunais dos prazos na tela e dos processos do escritório (para pintar a grade)
  const tribPrazos = events.map((e) => e.deadlines?.processes?.tribunal ?? e.deadlines?.publications?.tribunal ?? null);
  const tribOffice = [...new Set(procs.map((p) => p.tribunal).filter(Boolean))] as string[];
  const lo = hoje < start ? hoje : start, hi = hoje > end ? hoje : end;
  const { data: ferRows } = await supabase.from("holidays").select("day, scope, name")
    .in("scope", escoposDe([...tribPrazos, ...tribOffice])).gte("day", addDays(lo, -30)).lte("day", addDays(hi, 30));
  const ferCache = new Map<string, Set<string>>();
  const fer = (t: string | null) => { const k = t ?? ""; if (!ferCache.has(k)) ferCache.set(k, feriadosDoTribunal(ferRows ?? [], t)); return ferCache.get(k)!; };
  const feriadoDia = new Map<string, string>();
  for (const h of (ferRows ?? []) as { day: string; scope: string | null; name: string | null }[]) {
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
  const resumo = [
    ...(verPrazos ? [prazosPeriodo.length ? `${plural(prazosPeriodo.length, "prazo", "prazos")}${prazosAConfirmar ? ` (${prazosAConfirmar} a confirmar)` : ""}` : "nenhum prazo"] : []),
    ...KINDS_NOVO.filter((k) => contagem.get(k)).map((k) => plural(contagem.get(k)!, TIPOS[k].um, TIPOS[k].varios)),
    ...(comTarefas && tarefas.length ? [plural(tarefas.length, "tarefa", "tarefas")] : []),
  ];
  const nomePeriodo = view === "mes" ? "Neste mês" : view === "semana" ? "Nesta semana" : view === "lista" ? "Nestes 30 dias" : "Neste dia";
  const totalAConfirmar = aConfirmar.count ?? 0;

  // ---------- Itens ----------
  const TOM: Record<string, string> = { danger: "text-danger", warn: "text-warn", ok: "text-brand-700", muted: "text-muted" };
  const tipDe = (e: EvRow, sit: Situacao | null) => {
    const d = e.deadlines;
    const feito = d?.status === "cumprido";
    return [tipo(e.kind).label, e.all_day ? null : brTime(e.starts_at), e.title, e.processes?.numero_mask, sit?.texto,
      d?.meta_interna && d.meta_interna !== d.data_fim && !feito ? `meta interna ${dmy(d.meta_interna)}` : null,
      feito ? "cumprido" : null, e.provisional ? "a confirmar" : null, e.location ?? null].filter(Boolean).join(" · ");
  };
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

  const byDay = new Map<string, EvRow[]>();
  for (const e of events) { const k = brDay(e.starts_at); byDay.set(k, [...(byDay.get(k) ?? []), e]); }
  const metasByDay = new Map<string, typeof metas>();
  for (const m of metas) { const k = String(m.meta_interna).slice(0, 10); metasByDay.set(k, [...(metasByDay.get(k) ?? []), m]); }
  const tarefasByDay = new Map<string, typeof tarefas>();
  for (const t of tarefas) { const k = String(t.due_date).slice(0, 10); tarefasByDay.set(k, [...(tarefasByDay.get(k) ?? []), t]); }

  const allDays = Array.from({ length: view === "mes" ? 42 : view === "semana" ? 7 : view === "lista" ? 30 : 1 }, (_, i) => addDays(start, i));
  const days = semFds && (view === "semana" || view === "mes") ? allDays.filter((d) => dow(d) !== 0 && dow(d) !== 6) : allDays;

  // Lista para "N de M" na gaveta (ordem da tela)
  const lista: string[] = [];
  for (const d of allDays) {
    for (const e of byDay.get(d) ?? []) lista.push(refDe(e));
    for (const m of metasByDay.get(d) ?? []) lista.push(`prazo:${m.id}`);
  }
  const listaUnica = [...new Set(lista)];

  const kindNovo = (KINDS_NOVO as readonly string[]).includes(novo) ? novo : novo === "compromisso" ? "outro" : null;
  const novoAberto = !!novo;
  const filtrosAtivos = tipos.length + (resp ? 1 : 0) + (proc ? 1 : 0);

  return (
    <>
      <PageHeader overline="Prazos e compromissos" title="Agenda" sub="Prazos, audiências e compromissos do escritório. Tracejado: prazo ainda não confirmado.">
        <Link href={href({ novo: "prazo" }) + "#novo"} className="btn-ghost"><Hourglass size={16} aria-hidden />Lançar prazo</Link>
        <Link href={href({ novo: "1" }) + "#novo"} className="btn-primary"><Plus size={16} aria-hidden />Novo</Link>
      </PageHeader>

      {verPrazos && totalAConfirmar > 0 && (
        <div role="status" className="card mb-5 flex flex-wrap items-center gap-3 border-warn/40 bg-warn-50 px-4 py-3 text-small text-ink">
          <AlertTriangle size={16} aria-hidden className="shrink-0 text-warn" />
          <span className="min-w-0 flex-1"><strong className="font-semibold tabular-nums">{plural(totalAConfirmar, "prazo a confirmar", "prazos a confirmar")}</strong> no escritório. Enquanto não forem confirmados, aparecem tracejados.</span>
          <Link href="/app/hoje#h-confirmar" className="btn-ghost">Conferir</Link>
        </div>
      )}

      {/* ---------- Novo ---------- */}
      {novoAberto && (
        <section id="novo" aria-labelledby="h-novo" className="card-raised mb-6 scroll-mt-24 p-6">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <h2 id="h-novo" className="text-title-2 text-ink">
              {novo === "prazo" ? "Lançar prazo" : kindNovo ? `Novo: ${kindNovo === "outro" ? "compromisso" : TIPOS[kindNovo].label.toLowerCase()}` : "O que você quer pôr na agenda?"}
            </h2>
            <Link href={base} scroll={false} className="btn-link ml-auto text-small">Fechar</Link>
          </div>

          {(novo === "prazo" || kindNovo) && (
            <nav aria-label="Tipo do item" className="mb-4 flex flex-wrap gap-1.5">
              {(["prazo", ...KINDS_NOVO] as string[]).map((k) => {
                const ativo = k === novo || k === kindNovo;
                return (
                  <Link key={k} href={href({ novo: k, ...(novoData ? { data: novoData } : {}), ...(novoHora ? { hora: novoHora } : {}) }) + "#novo"} scroll={false}
                    aria-current={ativo ? "true" : undefined}
                    className={`transition-quick inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-ui ${ativo ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2 hover:border-line-strong/60 hover:text-ink"}`}>
                    <IconeTipo kind={k} size={14} />{k === "outro" ? "Outro" : tipo(k).label}
                  </Link>
                );
              })}
              <Link href="/app/board?tab=tarefas&novo=1" className="transition-quick inline-flex items-center gap-1.5 rounded-full border border-dashed border-line-strong/50 bg-sheet px-3 py-1.5 text-ui text-ink-2 hover:text-ink"><IconeTipo kind="tarefa" size={14} />Tarefa</Link>
            </nav>
          )}

          {novo === "prazo" ? (
            <DeadlineForm processos={processos} membros={membros} userId={user.id} socio={podeConfirmar}
              defaults={{ processId: proc || null }} cancelHref={base} doneBase={semD} />
          ) : kindNovo ? (
            <EventForm processos={processos} membros={membros} clientes={clientes} userId={user.id} cancelHref={base} doneBase={semD}
              defaults={{
                kind: kindNovo, date: novoData && ISO.test(novoData) ? novoData : ref,
                time: novoHora && /^([01]\d|2[0-3]):[0-5]\d$/.test(novoHora) ? novoHora : undefined,
                processId: proc || null,
              }} />
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {([
                ["prazo", "Prazo", "Com contagem, dobro e prévia do vencimento."],
                ["audiencia", "Audiência", "Ligada a um processo, com local ou link."],
                ["reuniao", "Reunião", "Com cliente, equipe ou parte contrária."],
                ["pericia", "Perícia", "Data, local e assistente técnico."],
                ["atendimento", "Atendimento", "Consulta ou retorno de cliente."],
                ["diligencia", "Diligência", "Ida ao fórum, cartório ou órgão."],
                ["outro", "Outro compromisso", "Qualquer outro item com data."],
              ] as const).map(([k, l, desc]) => (
                <li key={k}>
                  <Link href={href({ novo: k, ...(novoData ? { data: novoData } : {}), ...(novoHora ? { hora: novoHora } : {}) }) + "#novo"} scroll={false}
                    className="card transition-quick flex h-full items-start gap-3 p-4 hover:-translate-y-px hover:shadow-raised focus-visible:ring-2 focus-visible:ring-brand">
                    <span className={`grid size-8 shrink-0 place-items-center rounded-lg border ${tipo(k).cls}`}><IconeTipo kind={k} size={16} /></span>
                    <span><span className="block text-ui text-ink">{l}</span><span className="mt-0.5 block text-small text-muted">{desc}</span></span>
                  </Link>
                </li>
              ))}
              <li>
                <Link href="/app/board?tab=tarefas&novo=1" className="card transition-quick flex h-full items-start gap-3 p-4 hover:-translate-y-px hover:shadow-raised">
                  <span className={`grid size-8 shrink-0 place-items-center rounded-lg border ${TIPOS.tarefa.cls}`}><IconeTipo kind="tarefa" size={16} /></span>
                  <span><span className="block text-ui text-ink">Tarefa</span><span className="mt-0.5 block text-small text-muted">Vai para o Board, com prazo interno.</span></span>
                </Link>
              </li>
            </ul>
          )}
        </section>
      )}

      {/* ---------- Navegação ---------- */}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Link href={href({ d: prev })} className="btn-ghost px-2.5" aria-label={view === "mes" ? "Mês anterior" : view === "semana" ? "Semana anterior" : view === "lista" ? "30 dias antes" : "Dia anterior"}><ChevronLeft size={16} /></Link>
          <Link href={href({ d: hoje })} className="btn-ghost">Hoje</Link>
          <Link href={href({ d: next })} className="btn-ghost px-2.5" aria-label={view === "mes" ? "Próximo mês" : view === "semana" ? "Próxima semana" : view === "lista" ? "30 dias depois" : "Próximo dia"}><ChevronRight size={16} /></Link>
        </div>
        <h2 aria-live="polite" className="ml-1 text-title-2 tabular-nums text-ink first-letter:uppercase">{titulo}</h2>
        <nav aria-label="Visão" className="ml-auto flex gap-0.5 rounded-full border border-line bg-sunken p-1 text-ui">
          {([["dia", "Dia"], ["semana", "Semana"], ["mes", "Mês"], ["lista", "Lista"]] as const).map(([k, l]) => (
            <Link key={k} href={href({ v: k === "semana" ? null : k })} aria-current={view === k ? "page" : undefined}
              className={`transition-quick rounded-full px-3.5 py-1.5 ${view === k ? "bg-sheet text-ink shadow-raised" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>{l}</Link>
          ))}
        </nav>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 font-voice text-[1.0625rem] leading-6">{nomePeriodo}: {resumo.length ? resumo.join(", ") : "nada marcado"}.</p>
        <Link href={href({ resp: respRaw === "meus" ? null : "meus" })}
          className={`transition-quick inline-flex items-center rounded-full border px-3 py-1.5 text-ui ${respRaw === "meus" ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2 hover:border-line-strong/60 hover:text-ink"}`}>
          {respRaw === "meus" ? "Só os meus · ver todos" : "Só os meus"}
        </Link>
      </div>

      {/* ---------- Filtros e exibição ---------- */}
      <details className="card mb-4 p-0">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3 text-small">
          <SlidersHorizontal size={16} aria-hidden className="text-muted" />
          <span className="text-ui text-ink">Filtros e exibição</span>
          {filtrosAtivos > 0 && <span className="badge border-ink/20 bg-sunken text-ink">{plural(filtrosAtivos, "filtro", "filtros")}</span>}
          {semFds && <span className="badge border-line bg-sunken text-muted">sem fim de semana</span>}
          {cumpridos && <span className="badge border-line bg-sunken text-muted">com cumpridos</span>}
          {comTarefas && <span className="badge border-line bg-sunken text-muted">com tarefas</span>}
        </summary>
        <GetForm action="/app/agenda" className="grid gap-4 border-t border-line px-4 py-4 text-small md:grid-cols-[2fr_1fr_1fr]">
          {view !== "semana" && <input type="hidden" name="v" value={view} />}
          <input type="hidden" name="d" value={ref} />
          <fieldset>
            <legend className="label">Tipo</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {KINDS_FILTRO.map((k) => (
                <label key={k} className="flex items-center gap-1.5">
                  <input type="checkbox" name="tipo" value={k} defaultChecked={tipos.includes(k)} className="size-4" />
                  <IconeTipo kind={k} size={13} />{k === "outro" ? "Outros" : tipo(k).varios.charAt(0).toUpperCase() + tipo(k).varios.slice(1)}
                </label>
              ))}
            </div>
            <p className="hint">Nenhum marcado: mostra todos.</p>
          </fieldset>
          <div className="space-y-3">
            <label className="block">
              <span className="label">Responsável</span>
              <select name="resp" className="input" defaultValue={respRaw === "meus" ? "meus" : resp}>
                <option value="">Todos</option>
                <option value="meus">Só os meus</option>
                {membros.filter((m) => m.id !== user.id).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="label">Processo</span>
              <select name="proc" className="input" defaultValue={proc}>
                <option value="">Todos</option>
                {processos.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
          </div>
          <fieldset className="space-y-1.5">
            <legend className="label">Exibição</legend>
            <label className="flex items-center gap-2"><input type="checkbox" name="fds" value="0" defaultChecked={semFds} className="size-4" />Ocultar fim de semana</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="cumpridos" value="1" defaultChecked={cumpridos} className="size-4" />Mostrar prazos cumpridos</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="tarefas" value="1" defaultChecked={comTarefas} className="size-4" />Mostrar tarefas do Board</label>
          </fieldset>
          <div className="flex flex-wrap items-center gap-3 md:col-span-3">
            <button className="btn-primary">Aplicar</button>
            <Link href={`/app/agenda?${new URLSearchParams({ ...(view !== "semana" ? { v: view } : {}), d: ref })}`} className="btn-link">Limpar tudo</Link>
          </div>
        </GetForm>
      </details>

      {/* ---------- Grade ---------- */}
      {view === "semana" || view === "dia" ? (
        <TimeGrid
          days={days.map<GridDay>((d) => ({
            iso: d, label: `${WD_CURTO[dow(d)]} ${Number(d.slice(8))}`, longLabel: longo(d),
            weekend: dow(d) === 0 || dow(d) === 6, today: d === hoje, holiday: marcaDia(d),
            dayHref: view === "semana" ? href({ v: "dia", d }) : undefined,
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
          slotHref={(d, h) => `${href({ novo: "reuniao", data: d, hora: `${String(h).padStart(2, "0")}:00` })}#novo`}
        />
      ) : view === "mes" ? (
        <div className="card relative overflow-x-auto">
          <div className={`grid ${semFds ? "grid-cols-5" : "grid-cols-7"} min-w-[640px] border-b border-line bg-sunken text-center text-overline text-muted`} aria-hidden>
            {WD_SEG.filter((w) => !semFds || (w !== 0 && w !== 6)).map((w) => <div key={w} className="py-2">{WD_CURTO[w]}</div>)}
          </div>
          <div className={`grid ${semFds ? "grid-cols-5" : "grid-cols-7"} min-w-[640px]`}>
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
              return (
                <section key={d} aria-label={`${longo(d)}${d === hoje ? " (hoje)" : ""}: ${total ? plural(total, "item", "itens") : "nada marcado"}${marca ? `. ${marca}` : ""}`}
                  className={`min-h-28 border-b border-r border-line p-1.5 ${!inMonth ? "bg-sunken/50 text-muted" : feriadoDia.has(d) ? "bg-warn-50/60" : fimDeSemana ? "bg-sunken/60" : ""}`}>
                  <div className="mb-1 flex items-center gap-1">
                    <Link href={href({ v: "dia", d })} aria-current={d === hoje ? "date" : undefined}
                      className={`inline-grid size-6 shrink-0 place-items-center rounded-full font-mono text-caption tabular-nums ${d === hoje ? "bg-brand font-semibold text-on-brand" : "hover:bg-sunken"}`}>{Number(d.slice(8))}</Link>
                    {marca && inMonth && <span className="truncate text-caption font-medium text-warn" title={marca}>{feriadoDia.get(d) ?? "Recesso"}</span>}
                  </div>
                  <div className="space-y-0.5">
                    {list.slice(0, max).map((e) => {
                      const sit = sitDe(e);
                      return <Link key={e.id} href={abrirHref(base, refDe(e))} scroll={false} title={tipDe(e, sit)} className={`block rounded-md border px-1.5 py-0.5 text-caption ${clsDe(e, sit, false)}`}>{conteudo(e, sit, false)}</Link>;
                    })}
                    {shownMetas.map(metaChip)}
                    {shownTasks.map(tarefaChip)}
                    {hidden > 0 && <Link href={href({ v: "dia", d })} className="block text-caption text-muted hover:underline">+{hidden} {hidden === 1 ? "item" : "itens"}</Link>}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      ) : (
        // Lista (boa no celular)
        (() => {
          const comItens = allDays.filter((d) => (byDay.get(d)?.length ?? 0) + (metasByDay.get(d)?.length ?? 0) + (tarefasByDay.get(d)?.length ?? 0) > 0);
          return comItens.length ? (
            <ol className="space-y-3">
              {comItens.map((d) => (
                <li key={d} className="card p-0">
                  <h3 className={`flex items-center gap-2 rounded-t-[13px] border-b border-line bg-sunken px-4 py-2.5 text-title-3 first-letter:uppercase ${d === hoje ? "text-brand-700" : "text-ink"}`}>
                    {longo(d)}{d === hoje && <span className="badge border-brand/30 bg-brand-50 text-brand-700">hoje</span>}
                    {marcaDia(d) && <span className="font-sans text-caption font-medium text-warn">{marcaDia(d)}</span>}
                  </h3>
                  <ul className="divide-y divide-line">
                    {(byDay.get(d) ?? []).map((e) => {
                      const sit = sitDe(e);
                      return (
                        <li key={e.id}>
                          <Link href={abrirHref(base, refDe(e))} scroll={false} className="flex min-h-11 items-start gap-3 px-4 py-3 text-small transition-colors hover:bg-sunken">
                            <span className={`grid size-7 shrink-0 place-items-center rounded-lg border ${tipo(e.kind).cls} ${e.provisional ? "border-dashed" : ""}`}><IconeTipo kind={e.kind} size={14} /></span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-ui text-ink">{e.title}{e.provisional && <span className="font-normal text-muted"> (a confirmar)</span>}</span>
                              <span className="mt-0.5 block truncate text-caption tabular-nums text-muted">{[tipo(e.kind).label, e.all_day || e.kind === "prazo" ? "dia inteiro" : `${brTime(e.starts_at)}${e.ends_at ? `–${brTime(e.ends_at)}` : ""}`, e.processes?.numero_mask, e.location].filter(Boolean).join(" · ")}</span>
                            </span>
                            {sit && <span className={`shrink-0 text-caption font-semibold tabular-nums ${TOM[sit.tom]}`}>{sit.texto}</span>}
                          </Link>
                        </li>
                      );
                    })}
                    {(metasByDay.get(d) ?? []).map((m) => <li key={`m-${m.id}`} className="px-4 py-2">{metaChip(m)}</li>)}
                    {(tarefasByDay.get(d) ?? []).map((t) => <li key={`t-${t.id}`} className="px-4 py-2">{tarefaChip(t)}</li>)}
                  </ul>
                </li>
              ))}
            </ol>
          ) : (
            <Empty ilustracao={<Calendario size={128} />} title="Agenda livre por aqui.">
              Nada marcado nestes 30 dias{filtrosAtivos ? " com esses filtros" : ""}.{" "}
              <Link href={href({ novo: "1" }) + "#novo"} className="btn-link">Pôr algo na agenda</Link>
            </Empty>
          );
        })()
      )}

      {view === "dia" && !(byDay.get(ref)?.length) && !(metasByDay.get(ref)?.length) && (
        <p className="mt-4 text-small text-muted">Nada marcado neste dia. <Link href={href({ novo: "1", data: ref }) + "#novo"} className="btn-link">Pôr algo na agenda</Link></p>
      )}

      <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-caption text-muted">
        {KINDS_FILTRO.map((k) => <span key={k} className="inline-flex items-center gap-1"><IconeTipo kind={k} />{tipo(k).label}</span>)}
        <span className="inline-flex items-center gap-1"><Flag size={12} aria-hidden />Meta interna</span>
        <span>Tracejado: a confirmar</span>
        <span className="inline-flex items-center gap-1"><span aria-hidden className="inline-block size-3 rounded-sm bg-warn-50 ring-1 ring-warn/40" />Feriado ou recesso</span>
        {(view === "semana" || view === "dia") && <span>Arraste um compromisso para remarcar (prazo não se arrasta)</span>}
      </p>

      <details className="card mt-6 p-0">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3.5 text-ui text-ink">
          <CalendarPlus size={18} aria-hidden className="text-brand" />Conectar calendário (Google, Outlook, Apple)
        </summary>
        <div className="border-t border-line px-4 py-4">
          <IcsCard feeds={feeds} socio={socio} disponivel={!feedsRes.error} />
        </div>
      </details>

      <QuickView abrir={abrir} base={base} lista={listaUnica} opcoes={{ processos, membros, clientes, doneBase: semD }} />
    </>
  );
}
