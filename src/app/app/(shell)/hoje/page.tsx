import Link from "next/link";
import type { Metadata } from "next";
import { AlertTriangle, ArrowRight, CheckCircle2, Circle, Clock, Hourglass, ListTodo, RefreshCw, Smartphone } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { hojeBR } from "@/lib/sync";
import { SITE } from "@/lib/site";
import { ActionButton } from "@/components/app/action";
import {
  Empty, Urgencia, VenceEm, SituacaoPrazo, dm, dmy,
  addDiasISO, diaBR, diasAte, feriadosDoTribunal, escoposDe, isDiaUtil, partesResumo,
} from "@/components/app/bits";
import { QuickView, abrirHref } from "@/components/app/quick-view";
import { confirmDeadline, createProcessAndConfirmDeadline, markDeadlineDone } from "../../actions";
import { ocultarOnboardingAction } from "../../_actions/agenda";
import { setStepsHidden } from "../../_actions/shell";
import { IconeTipo, tipo } from "../agenda/tipos";
import { passosJuridicos, motivoAguardando } from "./passos";
import { CopiarLink } from "./copiar-link";
import { QrCode } from "./qr";
import { VisitaButton, HojeAoVivo } from "./hoje-client";
import { LoteProvider, LoteBarra, SelecionarPrazo, type ItemLote } from "./confirmar-lote";
import { DobroDuvida } from "@/components/app/dobro-duvida";

export const metadata: Metadata = { title: "Hoje" };

type PubJoin = { tribunal: string | null; numero_processo_mask: string | null; data_disponibilizacao: string | null; destinatarios?: unknown; ai_json?: { partes?: unknown } | null; oab_id?: string | null } | null;
type ProcJoin = { numero_mask: string | null; tribunal: string | null } | null;
type Oab = { id?: string; uf: string; number: string; last_synced_at: string | null; verified: boolean; active: boolean; created_at?: string | null; last_sync_error?: string | null; last_sync_ok_at?: string | null };
type PubNova = { id: string; ai_title: string | null; ai_summary: string | null; ai_urgencia: string | null; ai_status: string | null; tribunal: string | null; numero_processo_mask: string | null; data_disponibilizacao: string };

/** Captura sem notícia há mais disso (em dia útil) vira alerta. */
const HORAS_ATRASO = 26;
/** Publicações novas lidas para montar "Para ler e decidir" (contagem e idade da fila). */
const LIMITE_FILA = 300;

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const URG_ORDEM: Record<string, number> = { alta: 0, media: 1, baixa: 2 };
const hmBR = (ts: string) => new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(new Date(ts));
const idade = (dias: number) => (dias <= 0 ? "hoje" : dias === 1 ? "ontem" : `há ${dias} dias`);

export default async function Hoje({ searchParams }: { searchParams: Promise<{ bemvindo?: string; abrir?: string | string[]; rever?: string | string[] }> }) {
  const { bemvindo, abrir, rever } = await searchParams;
  // Escritório › Primeiros passos › "Rever as boas-vindas" navega para ?rever=boas-vindas
  const reverBoasVindas = (Array.isArray(rever) ? rever.includes("boas-vindas") : rever === "boas-vindas");
  const { supabase, office, profile, role, user } = await requireOffice();
  const socio = role === "owner" || role === "admin";
  // Botões seguem a permissão da pessoa (o servidor confere de novo na ação)
  const [podeConfirmar, podeBaixar, verPubs] = await Promise.all([
    can({ supabase, office, user }, "prazo.confirmar"),
    can({ supabase, office, user }, "prazo.baixar"),
    // pub.ver: sem a permissão, "Para ler e decidir" não busca nem mostra publicações
    can({ supabase, office, user }, "pub.ver"),
  ]);
  const hoje = hojeBR();
  const amanha = addDiasISO(hoje, 1);
  const em7 = addDiasISO(hoje, 7);
  const dowHoje = new Date(`${hoje}T12:00:00Z`).getUTCDay();
  const fimSemana = addDiasISO(hoje, (7 - dowHoje) % 7); // domingo desta semana
  const metaDias = (() => { const n = (office as unknown as { meta_dias?: number | null }).meta_dias; return typeof n === "number" ? n : 2; })();

  const [sugeridos, sugeridosCount, atencao, novasRes, dlPubs, proximos, eventos, oabs, semanaCount, meusEventos, fataisHojeAmanha, minhasTarefas, membrosRes, extras] = await Promise.all([
    supabase.from("deadlines")
      .select("id, title, data_fim, meta_interna, prazo_dias, contagem, em_dobro, conferido_tribunal, publication_id, process_id, processes(numero_mask, tribunal), publications(tribunal, numero_processo_mask, data_disponibilizacao, destinatarios, ai_json, oab_id)")
      .eq("office_id", office.id).eq("status", "sugerido").order("data_fim", { ascending: true, nullsFirst: false }).limit(8),
    supabase.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("status", "sugerido"),
    // Atenção agora: confirmados sem baixa que venceram, vencem hoje ou estão com a meta interna vencida
    supabase.from("deadlines")
      .select("id, title, data_fim, meta_interna, publication_id, processes(numero_mask, tribunal), publications(tribunal, numero_processo_mask)", { count: "exact" })
      .eq("office_id", office.id).eq("status", "confirmado").is("done_at", null)
      .or(`data_fim.lte.${hoje},meta_interna.lte.${hoje}`).order("data_fim").limit(15),
    // Fila de publicações novas (as canceladas no DJEN, ativo = false, não entram); sem a coluna, cai na consulta antiga
    (async () => {
      if (!verPubs) return { data: [] as PubNova[], error: null };
      const cols = "id, ai_title, ai_summary, ai_urgencia, ai_status, tribunal, numero_processo_mask, data_disponibilizacao";
      const r = await supabase.from("publications").select(cols).eq("office_id", office.id).eq("status", "nova").neq("ativo", false)
        .order("data_disponibilizacao", { ascending: true }).limit(LIMITE_FILA);
      if (!r.error) return r;
      return supabase.from("publications").select(cols).eq("office_id", office.id).eq("status", "nova").order("data_disponibilizacao", { ascending: true }).limit(LIMITE_FILA);
    })(),
    // Publicações que já têm prazo em andamento (saem de "Para ler e decidir": estão em "Prazos para confirmar" ou na Agenda)
    supabase.from("deadlines").select("publication_id").eq("office_id", office.id).not("publication_id", "is", null).in("status", ["sugerido", "confirmado"]).limit(1000),
    supabase.from("deadlines").select("id, title, data_fim, meta_interna, publication_id, processes(numero_mask, tribunal), publications(tribunal)")
      .eq("office_id", office.id).eq("status", "confirmado").is("done_at", null).gt("data_fim", hoje).lte("data_fim", em7).order("data_fim").limit(10),
    // Compromissos (eventos de prazo ficam de fora: prazo descartado/cancelado nunca aparece aqui)
    supabase.from("events").select("id, title, kind, starts_at, all_day").eq("office_id", office.id).neq("kind", "prazo").is("deadline_id", null)
      .gte("starts_at", `${hoje}T00:00:00-03:00`).lte("starts_at", `${em7}T23:59:59-03:00`).order("starts_at").limit(6),
    // colunas de saúde da captura (migração 20261205000001); sem elas, usa só last_synced_at
    (async () => {
      const r = await supabase.from("oabs").select("id, uf, number, last_synced_at, verified, active, created_at, last_sync_error, last_sync_ok_at").eq("office_id", office.id);
      if (!r.error) return (r.data ?? []) as Oab[];
      const r2 = await supabase.from("oabs").select("id, uf, number, last_synced_at, verified, active, created_at").eq("office_id", office.id);
      return (r2.data ?? []) as Oab[];
    })(),
    // "N prazos vencem nesta semana" (até domingo)
    supabase.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", office.id).in("status", ["sugerido", "confirmado"]).is("done_at", null)
      .gte("data_fim", hoje).lte("data_fim", fimSemana),
    // Seu dia: meus compromissos de hoje
    supabase.from("events").select("id, title, kind, starts_at, ends_at, all_day").eq("office_id", office.id).neq("kind", "prazo").is("deadline_id", null)
      .or(`assigned_to.eq.${user.id},and(assigned_to.is.null,created_by.eq.${user.id})`)
      .gte("starts_at", `${hoje}T00:00:00-03:00`).lte("starts_at", `${hoje}T23:59:59-03:00`).order("starts_at").limit(12),
    // Seu dia / no escritório: fatais de hoje e amanhã (confirmados, sem baixa)
    supabase.from("deadlines").select("id, title, data_fim, assigned_to").eq("office_id", office.id).eq("status", "confirmado").is("done_at", null)
      .gte("data_fim", hoje).lte("data_fim", amanha).order("data_fim").limit(30),
    // Seu dia: minhas tarefas de hoje e atrasadas, sem as arquivadas (as de prazo já aparecem como prazo)
    (async () => {
      const q = () => supabase.from("tasks").select("id, title, due_date").eq("office_id", office.id).eq("assigned_to", user.id).neq("col", "feito").is("deadline_id", null)
        .lte("due_date", hoje).order("due_date").limit(8);
      const r = await q().is("archived_at", null);
      return r.error ? await q() : r; // sem a coluna archived_at (migração do Board), cai na consulta antiga
    })(),
    supabase.from("office_members").select("user_id, profiles(full_name, email)").eq("office_id", office.id),
    // Primeiros passos: tem processo? prazo confirmado? celular com avisos? cliente ligado a processo?
    Promise.all([
      supabase.from("processes").select("id", { count: "exact", head: true }).eq("office_id", office.id),
      supabase.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", office.id).in("status", ["confirmado", "cumprido"]),
      supabase.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", user.id),
      supabase.from("processes").select("id", { count: "exact", head: true }).eq("office_id", office.id).not("client_id", "is", null),
    ]),
  ]);

  // Feriados de todos os tribunais envolvidos, numa consulta só (para "faltam N dias úteis")
  const tribunais: (string | null)[] = [];
  for (const d of [...(sugeridos.data ?? []), ...(atencao.data ?? []), ...(proximos.data ?? [])]) {
    tribunais.push((d.processes as unknown as ProcJoin)?.tribunal ?? (d.publications as unknown as PubJoin)?.tribunal ?? null);
  }
  const { data: feriadosRows } = await supabase.from("holidays").select("day, scope")
    .in("scope", escoposDe(tribunais)).gte("day", addDiasISO(hoje, -120)).lte("day", addDiasISO(hoje, 400));
  const fer = (t?: string | null) => feriadosDoTribunal(feriadosRows ?? [], t);
  const tribunalDe = (d: { processes?: unknown; publications?: unknown }) => (d.processes as ProcJoin)?.tribunal ?? (d.publications as PubJoin)?.tribunal ?? null;

  // Saúde da captura por OAB
  const diaUtilHoje = isDiaUtil(hoje, fer(null));
  const agora = Date.now();
  const oabsAtivas = oabs.filter((o) => o.active);
  const saude = new Map<string, "falha" | "atrasada" | "ok" | "inicial">();
  for (const o of oabsAtivas) {
    const ref = o.last_sync_ok_at ?? o.last_synced_at;
    const idadeH = ref ? (agora - new Date(ref).getTime()) / 3_600_000 : null;
    const criadaH = o.created_at ? (agora - new Date(o.created_at).getTime()) / 3_600_000 : Infinity;
    const st = o.last_sync_error ? "falha"
      : idadeH === null ? (criadaH > HORAS_ATRASO && diaUtilHoje ? "atrasada" : "inicial")
      : idadeH > HORAS_ATRASO && diaUtilHoje ? "atrasada" : "ok";
    saude.set(o.uf + o.number, st);
  }
  const comFalha = oabsAtivas.filter((o) => saude.get(o.uf + o.number) === "falha");
  const atrasadas = oabsAtivas.filter((o) => saude.get(o.uf + o.number) === "atrasada");
  const oabCriada = new Map(oabs.filter((o) => o.id && o.created_at).map((o) => [o.id as string, diaBR(o.created_at as string)]));
  const lastSync = oabs.map((o) => o.last_synced_at).filter(Boolean).sort().at(-1) as string | undefined;
  const syncAge = lastSync ? (agora - new Date(lastSync).getTime()) / 3_600_000 : null;

  // Prazos
  const totalSugeridos = sugeridosCount.count ?? sugeridos.data?.length ?? 0;
  const atencaoList = atencao.data ?? [];
  const atencaoTotal = atencao.count ?? atencaoList.length;
  const atencaoIds = new Set(atencaoList.map((d) => d.id));
  const prox = (proximos.data ?? []).filter((d) => !atencaoIds.has(d.id));
  const prazosSemana = semanaCount.count ?? 0;
  // Confirmação em lote: só os que dá para confirmar daqui (com processo, ou com publicação para cadastrá-lo)
  const itensLote: ItemLote[] = podeConfirmar ? (sugeridos.data ?? [])
    .filter((d) => d.process_id || d.publication_id)
    .map((d) => {
      const pub = d.publications as unknown as PubJoin;
      const proc = d.processes as unknown as ProcJoin;
      return { id: d.id, titulo: d.title, fim: dmy(d.data_fim), numero: proc?.numero_mask ?? pub?.numero_processo_mask ?? null, semProcesso: !d.process_id };
    }) : [];

  // Para ler e decidir: só publicações novas sem prazo em andamento, com a idade da fila
  const comPrazo = new Set(((dlPubs.data ?? []) as { publication_id: string | null }[]).map((d) => d.publication_id).filter(Boolean) as string[]);
  const fila = ((novasRes.data ?? []) as PubNova[]).filter((p) => !comPrazo.has(p.id));
  const filaCheia = (novasRes.data?.length ?? 0) >= LIMITE_FILA;
  const maisAntiga = fila[0]?.data_disponibilizacao ?? null;
  const paraLer = [...fila].sort((a, b) => (URG_ORDEM[a.ai_urgencia ?? ""] ?? 3) - (URG_ORDEM[b.ai_urgencia ?? ""] ?? 3) || (a.data_disponibilizacao < b.data_disponibilizacao ? -1 : 1)).slice(0, 8);
  const nLer = fila.length;

  // Seu dia
  type Membro = { user_id: string; profiles: { full_name: string | null; email: string | null } | null };
  const nomes = new Map(((membrosRes.data ?? []) as unknown as Membro[]).map((m) => [m.user_id, (m.profiles?.full_name || m.profiles?.email || "Sem nome").split(" ")[0]]));
  const fatais = (fataisHojeAmanha.data ?? []) as { id: string; title: string; data_fim: string; assigned_to: string | null }[];
  const meusFatais = fatais.filter((d) => d.assigned_to === user.id);
  const outrosFatais = socio ? fatais.filter((d) => d.assigned_to !== user.id) : [];
  const meusEv = (meusEventos.data ?? []) as { id: string; title: string; kind: string; starts_at: string; ends_at: string | null; all_day: boolean }[];
  const tarefas = (minhasTarefas.data ?? []) as { id: string; title: string; due_date: string }[];

  // Primeiros passos e onboarding progressivo
  const ob = (office.onboarding ?? {}) as { steps?: Record<string, boolean>; passos_ocultos?: unknown; boas_vindas_ocultas?: unknown };
  const steps = ob.steps ?? {};
  const [procCount, confirmadosCount, pushCount, clienteCount] = extras;
  const primeiroSugerido = sugeridos.data?.[0];
  const passos = passosJuridicos({
    steps,
    temOab: oabs.length > 0,
    temCelular: (pushCount.count ?? 0) > 0,
    temProcesso: (procCount.count ?? 0) > 0,
    temPrazoConfirmado: (confirmadosCount.count ?? 0) > 0,
    temClienteLigado: !clienteCount.error && (clienteCount.count ?? 0) > 0,
    prazoParaVer: primeiroSugerido ? abrirHref("/app/hoje", `prazo:${primeiroSugerido.id}`) : null,
  });
  const feitos = passos.filter((p) => p.estado === "feito").length;
  const ocultou = (k: unknown) => Array.isArray(k) && k.includes(user.id);
  // Ocultar vale para a pessoa e é o mesmo da lateral (profiles.prefs.passos_ocultos); a marca antiga no escritório também vale.
  const prefs = (profile as { prefs?: { passos_ocultos?: boolean } } | null)?.prefs;
  const passosOcultos = prefs?.passos_ocultos === true || ocultou(ob.passos_ocultos);
  const mostrarPassos = feitos < passos.length && !passosOcultos;
  const mostrarBoasVindas = reverBoasVindas || (!ocultou(ob.boas_vindas_ocultas) && (confirmadosCount.count ?? 0) === 0 && feitos <= 2);
  const proximoPasso = passos.find((p) => p.estado === "a_fazer");
  const celularPendente = passos.find((p) => p.key === "celular")?.estado !== "feito";

  // Visão rápida: ordem dos itens na página
  const lista = [...new Set([
    ...atencaoList.map((d) => `prazo:${d.id}`),
    ...(sugeridos.data ?? []).map((d) => `prazo:${d.id}`),
    ...paraLer.map((p) => `pub:${p.id}`),
    ...prox.map((d) => `prazo:${d.id}`),
    ...(eventos.data ?? []).map((e) => `evento:${e.id}`),
    ...meusFatais.map((d) => `prazo:${d.id}`),
    ...meusEv.map((e) => `evento:${e.id}`),
    ...outrosFatais.slice(0, 8).map((d) => `prazo:${d.id}`),
  ])];
  const base = "/app/hoje";
  const qv = (ref: string) => abrirHref(base, ref);

  const firstName = (profile?.full_name ?? "").split(" ")[0];
  const dataExtenso = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "America/Sao_Paulo" }).format(new Date());

  return (
    <>
      {/* ---------- Cabeçalho (item 59) ---------- */}
      <header className="mb-8 border-b border-line pb-6">
        <p className="eyebrow first-letter:uppercase">{dataExtenso}</p>
        <h1 className="mt-2 text-display text-ink">{saudacao()}{firstName ? `, ${firstName}` : ""}</h1>
        <p className="mt-3 max-w-[65ch] text-body text-ink-2">
          {prazosSemana
            ? <><strong className="font-semibold tabular-nums text-ink">{prazosSemana}</strong> {prazosSemana === 1 ? "prazo vence" : "prazos vencem"} nesta semana. </>
            : "Nenhum prazo vence nesta semana. "}
          {nLer
            ? <><strong className="font-semibold tabular-nums text-ink">{nLer}{filaCheia ? "+" : ""}</strong> {nLer === 1 ? "publicação espera" : "publicações esperam"} você ler e decidir.</>
            : "Nenhuma publicação esperando leitura."}
        </p>
      </header>

      {bemvindo && (
        <div role="status" className="card mb-6 border-brand bg-brand-50 p-5">
          <p className="text-heading text-ink">Seu escritório está pronto.</p>
          <p className="mt-1.5 text-body text-ink-2">Estamos buscando no DJEN as publicações dos últimos 30 dias da sua OAB e resumindo cada uma. Isso leva alguns minutos. Recarregue a página em seguida.</p>
        </div>
      )}

      {/* ---------- Onboarding progressivo (item 63) ---------- */}
      {!bemvindo && mostrarBoasVindas ? (
        <section aria-labelledby="h-boas-vindas" className="card mb-6 border-brand/40 p-5">
          <h2 id="h-boas-vindas" className="text-heading text-ink">Como o Advogando trabalha para você</h2>
          <ul className="mt-4 space-y-2.5 text-body text-ink-2">
            <li className="flex gap-2"><RefreshCw size={16} aria-hidden className="mt-0.5 shrink-0 text-brand-700" />Buscamos suas publicações no DJEN pela OAB, todo dia útil, e resumimos cada uma.</li>
            <li className="flex gap-2"><Hourglass size={16} aria-hidden className="mt-0.5 shrink-0 text-brand-700" />Quando há prazo, ele chega contado, com feriados e a conta explicada dia a dia.</li>
            <li className="flex gap-2"><CheckCircle2 size={16} aria-hidden className="mt-0.5 shrink-0 text-brand-700" />Você confere e confirma. Daí ele vai para a Agenda e o Board, com responsável e lembretes.</li>
          </ul>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href={primeiroSugerido ? qv(`prazo:${primeiroSugerido.id}`) : "/app/publicacoes"} scroll={primeiroSugerido ? false : undefined} className="btn-primary">
              {primeiroSugerido ? "Conferir o primeiro prazo" : "Abrir a caixa de publicações"}
            </Link>
            <VisitaButton />
            <ActionButton action={ocultarOnboardingAction.bind(null, "boas_vindas")} className="btn-link self-center">Agora não</ActionButton>
          </div>
        </section>
      ) : !bemvindo && proximoPasso && mostrarPassos ? (
        <div className="card mb-6 flex flex-wrap items-center gap-3 border-brand/30 bg-brand-50 px-4 py-3 text-small">
          <span className="eyebrow text-brand-700">Próximo passo</span>
          <span className="min-w-0 flex-1"><strong className="font-semibold text-ink">{proximoPasso.label}.</strong> <span className="text-ink-2">{proximoPasso.detalhe}</span></span>
          <Link href={proximoPasso.href} scroll={proximoPasso.href.startsWith(base) ? false : undefined} className="btn-ghost">Fazer agora <ArrowRight size={14} aria-hidden /></Link>
        </div>
      ) : null}

      {(comFalha.length > 0 || atrasadas.length > 0) && (
        <div role="alert" className={`card mb-6 flex flex-wrap items-start gap-3 p-4 ${comFalha.length ? "border-danger/40 bg-danger-50" : "border-warn/40 bg-warn-50"}`}>
          <AlertTriangle size={18} aria-hidden className={`mt-0.5 shrink-0 ${comFalha.length ? "text-danger" : "text-warn"}`} />
          <div className="min-w-0 flex-1 text-small">
            <p className="text-ui text-ink">
              {comFalha.length
                ? `A busca no DJEN falhou para ${comFalha.map((o) => `OAB/${o.uf} ${o.number}`).join(", ")}.`
                : `A busca no DJEN está atrasada para ${atrasadas.map((o) => `OAB/${o.uf} ${o.number}`).join(", ")}.`}
            </p>
            <p className="mt-0.5 text-ink-2">
              {comFalha.length
                ? "Tentaremos de novo na próxima rodada. Até lá, publicações novas podem não aparecer aqui."
                : `Nenhuma busca concluída nas últimas ${HORAS_ATRASO} horas. Publicações novas podem não ter chegado.`}
            </p>
          </div>
          <Link href="/app/escritorio?parte=captura" className="btn-ghost shrink-0">Ver captura</Link>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-6">
          {atencaoList.length > 0 && (
            <section aria-labelledby="h-atencao" className="card border-danger/40 p-0">
              <div className="flex items-baseline justify-between rounded-t-[13px] border-b border-danger/20 bg-danger-50 px-5 py-3.5">
                <h2 id="h-atencao" className="flex items-center gap-2 text-heading text-danger"><AlertTriangle size={20} aria-hidden className="self-center" />Atenção agora<span className="font-sans text-base font-medium tabular-nums text-muted"> · {atencaoTotal}</span></h2>
                <Link href="/app/board?tab=prazos" className="btn-link">ver no board</Link>
              </div>
              <ul className="divide-y divide-line">
                {atencaoList.map((d) => {
                  const proc = d.processes as unknown as ProcJoin;
                  const pub = d.publications as unknown as PubJoin;
                  const venc = d.data_fim && d.data_fim < hoje, hojeFatal = d.data_fim === hoje;
                  const rotulo = venc ? "Vencido sem baixa" : hojeFatal ? "Vence hoje" : d.meta_interna === hoje ? "Meta interna hoje" : "Meta interna vencida";
                  return (
                    <li key={d.id} className="flex flex-wrap items-center gap-3 px-5 py-4 text-small">
                      <span className={`badge ${venc || hojeFatal ? "border-danger/30 bg-danger-50 text-danger" : "border-warn/40 bg-warn-50 text-warn"}`}>{rotulo}</span>
                      <div className="min-w-0 flex-1">
                        <Link href={qv(`prazo:${d.id}`)} scroll={false} className="block truncate text-ui text-ink hover:underline">{d.title}</Link>
                        <p className="mt-0.5 truncate text-data text-muted">{proc?.numero_mask ?? pub?.numero_processo_mask ?? "sem processo"} · fatal {dmy(d.data_fim)}{d.meta_interna && d.meta_interna !== d.data_fim ? ` · meta ${dm(d.meta_interna)}` : ""}</p>
                      </div>
                      <SituacaoPrazo fim={d.data_fim} meta={d.meta_interna} hoje={hoje} feriados={fer(tribunalDe(d))} className="text-small" />
                      {podeBaixar && <ActionButton action={markDeadlineDone.bind(null, d.id)} confirm={`Dar baixa em "${d.title}"? O prazo sai das listas e a tarefa vai para Feito.`}>Já foi cumprido</ActionButton>}
                    </li>
                  );
                })}
              </ul>
              {atencaoTotal > atencaoList.length && <p className="border-t border-line px-5 py-2.5 text-small text-muted">e mais {atencaoTotal - atencaoList.length} no board.</p>}
            </section>
          )}

          <section aria-labelledby="h-confirmar">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 id="h-confirmar" className="scroll-mt-24 text-heading text-ink">Prazos para confirmar{totalSugeridos ? <span className="font-sans text-base font-medium tabular-nums text-muted">{` · ${totalSugeridos}`}</span> : ""}</h2>
              {/* Board: a coluna "A confirmar" traz também os prazos lançados à mão (Publicações só mostra os do DJEN) */}
              <Link href="/app/board?tab=prazos&meus=0" className="btn-link">ver todos</Link>
            </div>
            {sugeridos.data?.length ? (
              <LoteProvider itens={itensLote}>
              <LoteBarra />
              <ul className="space-y-3">
                {sugeridos.data.map((d) => {
                  const pub = d.publications as unknown as PubJoin;
                  const proc = d.processes as unknown as ProcJoin;
                  // Partes vêm da publicação: sem pub.ver, não aparecem.
                  const partes = verPubs ? partesResumo(pub?.destinatarios, pub?.ai_json?.partes) : null;
                  const criada = pub?.oab_id ? oabCriada.get(pub.oab_id) : undefined;
                  const anterior = !!(criada && pub?.data_disponibilizacao && pub.data_disponibilizacao < criada);
                  const abrirEste = qv(`prazo:${d.id}`);
                  return (
                    <li key={d.id} className="card dashed-pending p-5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted">
                        <SelecionarPrazo id={d.id} titulo={d.title} />
                        <span className="font-mono font-medium text-ink-2">{pub?.tribunal ?? proc?.tribunal ?? "—"}</span>
                        {pub?.data_disponibilizacao ? <span>· disponibilizada em {dm(pub.data_disponibilizacao)}</span> : <span>· lançado à mão</span>}
                        {!d.process_id && <span className="badge border-warn/40 bg-warn-50 text-warn">processo não cadastrado</span>}
                        {anterior && <span className="badge border-line bg-sunken text-muted" title="Saiu no DJEN antes de a OAB ser cadastrada aqui">anterior ao monitoramento</span>}
                        {d.em_dobro && <span className="badge border-info/30 bg-info-50 text-info">em dobro</span>}
                        {verPubs && <DobroDuvida destinatarios={pub?.destinatarios} partes={pub?.ai_json?.partes} emDobro={d.em_dobro} href={abrirEste} />}
                        {d.conferido_tribunal && <span className="badge border-brand/30 bg-brand-50 text-brand-700">conferido no tribunal</span>}
                      </div>
                      <Link href={abrirEste} scroll={false} className="mt-2 block font-display text-lg leading-snug text-ink hover:underline">{d.title}</Link>
                      {partes && <p className="mt-0.5 truncate text-small text-ink-2">{partes}</p>}
                      <p className="mt-0.5 text-data text-muted">{proc?.numero_mask ?? pub?.numero_processo_mask ?? "sem número"}</p>

                      <div className="mt-4 flex flex-wrap items-end gap-x-8 gap-y-2 rounded-lg border border-line bg-sunken px-4 py-3 text-small">
                        <div>
                          <p className="eyebrow">Prazo sugerido</p>
                          <p className="mt-0.5 text-ink"><span className="font-mono text-[0.9375rem] font-semibold tabular-nums">{dmy(d.data_fim)}</span>{d.prazo_dias ? <span className="font-normal text-ink-2"> · {d.prazo_dias} dias {d.contagem === "corridos" ? "corridos" : "úteis"}</span> : null}</p>
                        </div>
                        {d.meta_interna && d.meta_interna !== d.data_fim && (
                          <div title={`Meta interna: ${metaDias} ${metaDias === 1 ? "dia útil" : "dias úteis"} antes do fatal, para revisar com folga.`}>
                            <p className="eyebrow">Meta interna</p>
                            <p className="mt-0.5 font-mono text-[0.9375rem] font-semibold tabular-nums text-ink">{dmy(d.meta_interna)}</p>
                          </div>
                        )}
                        <SituacaoPrazo fim={d.data_fim} meta={d.meta_interna} hoje={hoje} feriados={fer(tribunalDe(d))} className="ml-auto text-ui" />
                      </div>

                      <div className="mt-3 flex flex-wrap items-start gap-2">
                        {podeConfirmar ? (
                          d.process_id ? (
                            <ActionButton action={confirmDeadline.bind(null, d.id)} className="btn-brand" confirm={`Confirmar o prazo com vencimento em ${dmy(d.data_fim)}? Ele vai para a Agenda e o Board.`}>Confirmar</ActionButton>
                          ) : d.publication_id ? (
                            <ActionButton action={createProcessAndConfirmDeadline.bind(null, d.id)} className="btn-brand" confirm={`Cadastrar o processo e confirmar o prazo com vencimento em ${dmy(d.data_fim)}?`}>Cadastrar e confirmar</ActionButton>
                          ) : (
                            <Link href={abrirEste} scroll={false} className="btn-brand">Ligar a um processo</Link>
                          )
                        ) : null}
                        <Link href={abrirEste} scroll={false} className="btn-ghost">Conferir a contagem</Link>
                        {!podeConfirmar && (
                          <p className="self-center text-small">
                            <span className="badge border-warn/40 bg-warn-50 text-warn">Aguardando confirmação</span>
                            <span className="ml-1.5 text-muted">Quem tem a permissão &quot;Confirmar prazo&quot; confirma.</span>
                          </p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              </LoteProvider>
            ) : (
              <Empty>
                Nenhum prazo esperando confirmação.{" "}
                <Link href="/app/agenda?novo=prazo#novo" className="btn-link">Lançar um prazo à mão</Link>
              </Empty>
            )}
            {totalSugeridos > (sugeridos.data?.length ?? 0) && (
              <p className="mt-3 text-small text-muted">Mostrando os {sugeridos.data?.length} mais próximos. <Link href="/app/board?tab=prazos&meus=0" className="btn-link">Ver os {totalSugeridos}</Link></p>
            )}
          </section>

          {/* ---------- Para ler e decidir (item 60) ---------- */}
          {verPubs && <section aria-labelledby="h-ler">
            <div className="mb-1 flex items-baseline justify-between">
              <h2 id="h-ler" className="text-heading text-ink">Para ler e decidir{nLer ? <span className="font-sans text-base font-medium tabular-nums text-muted">{` · ${nLer}${filaCheia ? "+" : ""}`}</span> : ""}</h2>
              <Link href="/app/publicacoes" className="btn-link">abrir a caixa</Link>
            </div>
            {maisAntiga && (
              <p className="mb-3 flex items-start gap-1.5 text-small text-muted">
                <Clock size={14} aria-hidden className="mt-0.5 shrink-0" />
                A mais antiga saiu em {dmy(maisAntiga)} ({idade(diasAte(maisAntiga, hoje) * -1)}). Publicações sem prazo identificado: leia e decida o que fazer.
              </p>
            )}
            {paraLer.length ? (
              <ul className="card divide-y divide-line">
                {paraLer.map((p) => {
                  const dias = -diasAte(p.data_disponibilizacao, hoje);
                  return (
                    <li key={p.id}>
                      <Link href={qv(`pub:${p.id}`)} scroll={false} className="block px-5 py-4 transition-colors hover:bg-sunken">
                        <div className="flex flex-wrap items-center gap-2">
                          <Urgencia v={p.ai_urgencia} />
                          <span className="text-data text-muted">{p.tribunal} · {dm(p.data_disponibilizacao)}</span>
                          <span className={`ml-auto text-caption ${dias >= 5 ? "font-semibold text-warn" : "text-muted"}`}>{idade(dias)}</span>
                        </div>
                        <p className="mt-1.5 text-ui text-ink">{p.ai_title ?? p.numero_processo_mask ?? "Publicação"}</p>
                        <p className="mt-0.5 line-clamp-2 text-small text-ink-2">{p.ai_status === "done" ? p.ai_summary : "Resumo em preparação…"}</p>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : <Empty>Tudo lido. Novas publicações aparecem aqui assim que saírem no DJEN. <Link href="/app/publicacoes" className="btn-link">Ver a caixa</Link></Empty>}
            {nLer > paraLer.length && <p className="mt-3 text-small text-muted">Mostrando {paraLer.length} de {nLer}{filaCheia ? "+" : ""}, as mais urgentes primeiro. <Link href="/app/publicacoes" className="btn-link">Ver todas</Link></p>}
          </section>}

          <section aria-labelledby="h-semana">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 id="h-semana" className="text-heading text-ink">Próximos 7 dias</h2>
              <Link href="/app/agenda" className="btn-link">abrir a agenda</Link>
            </div>
            {prox.length || eventos.data?.length ? (
              <ul className="card divide-y divide-line">
                {prox.map((d) => (
                  <li key={d.id}>
                    <Link href={qv(`prazo:${d.id}`)} scroll={false} className="flex items-center gap-3 px-4 py-3 text-small transition-colors hover:bg-sunken">
                      <span className="badge border-danger/30 bg-danger-50 text-danger"><IconeTipo kind="prazo" />Prazo</span>
                      <span className="min-w-0 flex-1 truncate text-ui text-ink">{d.title}</span>
                      <span className="shrink-0 text-right">
                        <VenceEm iso={d.data_fim} hoje={hoje} />
                        <SituacaoPrazo fim={d.data_fim} meta={d.meta_interna} hoje={hoje} feriados={fer(tribunalDe(d))} className="block text-caption" />
                      </span>
                    </Link>
                  </li>
                ))}
                {(eventos.data ?? []).map((e) => (
                  <li key={e.id}>
                    <Link href={qv(`evento:${e.id}`)} scroll={false} className="flex items-center gap-3 px-4 py-3 text-small transition-colors hover:bg-sunken">
                      <span className={`badge ${tipo(e.kind).cls}`}><IconeTipo kind={e.kind} />{tipo(e.kind).label}</span>
                      <span className="min-w-0 flex-1 truncate text-ui text-ink">{e.title}</span>
                      <span className="shrink-0 font-mono text-[0.8125rem] tabular-nums text-ink-2">{new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: e.all_day ? undefined : "2-digit", minute: e.all_day ? undefined : "2-digit", timeZone: "America/Sao_Paulo" }).format(new Date(e.starts_at))}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <Empty>Nada marcado para a semana. <Link href="/app/agenda?novo=1#novo" className="btn-link">Pôr algo na agenda</Link></Empty>}
          </section>
        </div>

        <aside className="min-w-0 space-y-6">
          {/* ---------- Seu dia (item 61) ---------- */}
          <section className="card p-5" aria-labelledby="h-seu-dia">
            <h2 id="h-seu-dia" className="font-display text-lg leading-snug text-ink">Seu dia</h2>
            {meusEv.length || meusFatais.length || tarefas.length ? (
              <ul className="mt-3 space-y-3 text-small">
                {meusFatais.map((d) => (
                  <li key={d.id}>
                    <Link href={qv(`prazo:${d.id}`)} scroll={false} className="flex items-start gap-2 hover:underline">
                      <IconeTipo kind="prazo" size={15} className="mt-0.5 text-danger" />
                      <span className="min-w-0 flex-1"><span className="block truncate text-ui text-ink">{d.title}</span><span className="text-caption font-medium text-danger">{d.data_fim === hoje ? "vence hoje" : "vence amanhã"}</span></span>
                    </Link>
                  </li>
                ))}
                {meusEv.map((e) => (
                  <li key={e.id}>
                    <Link href={qv(`evento:${e.id}`)} scroll={false} className="flex items-start gap-2 hover:underline">
                      <IconeTipo kind={e.kind} size={15} className="mt-0.5 text-ink-2" />
                      <span className="min-w-0 flex-1"><span className="block truncate text-ui text-ink">{e.title}</span><span className="text-caption tabular-nums text-muted">{tipo(e.kind).label} · {e.all_day ? "dia inteiro" : `${hmBR(e.starts_at)}${e.ends_at ? `–${hmBR(e.ends_at)}` : ""}`}</span></span>
                    </Link>
                  </li>
                ))}
                {tarefas.map((t) => (
                  <li key={t.id}>
                    <Link href={`/app/board?tab=tarefas&card=t.${t.id}`} className="flex items-start gap-2 hover:underline">
                      <ListTodo size={15} aria-hidden className="mt-0.5 shrink-0 text-ink-2" />
                      <span className="min-w-0 flex-1"><span className="block truncate text-ink">{t.title}</span><span className={`text-caption tabular-nums ${t.due_date < hoje ? "text-danger" : "text-muted"}`}>{t.due_date < hoje ? `tarefa atrasada desde ${dm(t.due_date)}` : "tarefa para hoje"}</span></span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-small text-muted">Nada com você hoje. <Link href="/app/agenda?novo=1#novo" className="btn-link text-small">Marcar compromisso</Link></p>
            )}
            {outrosFatais.length > 0 && (
              <div className="mt-4 border-t border-line pt-3">
                <h3 className="eyebrow mb-2">No escritório: fatais hoje e amanhã</h3>
                <ul className="space-y-1.5 text-small">
                  {outrosFatais.slice(0, 8).map((d) => (
                    <li key={d.id}>
                      <Link href={qv(`prazo:${d.id}`)} scroll={false} className="flex items-baseline gap-2 hover:underline">
                        <span className="min-w-0 flex-1 truncate text-ink">{d.title}</span>
                        <span className="shrink-0 text-caption text-muted">{d.assigned_to ? nomes.get(d.assigned_to) ?? "—" : "sem responsável"} · {d.data_fim === hoje ? "hoje" : "amanhã"}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                {outrosFatais.length > 8 && <p className="mt-1 text-caption text-muted">e mais {outrosFatais.length - 8}.</p>}
              </div>
            )}
          </section>

          <section className="card p-5" aria-labelledby="h-djen">
            <h2 id="h-djen" className="flex items-center gap-2 font-display text-lg leading-snug text-ink"><RefreshCw size={18} aria-hidden className="text-brand" />Captura do DJEN</h2>
            <p className="mt-2 text-small tabular-nums text-ink-2">
              {syncAge === null ? "Primeira busca em andamento." : syncAge < 3 ? `Última busca há ${Math.max(1, Math.round(syncAge * 60))} min.` : `Última busca há ${Math.round(syncAge)} h.`}
            </p>
            <ul className="mt-3 divide-y divide-line border-y border-line text-small">
              {oabs.map((o) => {
                const st = o.active ? saude.get(o.uf + o.number) : undefined;
                const [txt, cls] = !o.active ? ["pausada", "text-muted"]
                  : st === "falha" ? ["falha na busca", "text-danger font-semibold"]
                  : st === "atrasada" ? ["atrasada", "text-warn font-semibold"]
                  : st === "inicial" ? ["primeira busca", "text-muted"]
                  : o.verified ? ["em dia", "text-brand-700"] : ["em dia · a conferir", "text-warn"];
                return (
                  <li key={o.uf + o.number} className="flex items-center justify-between gap-2 py-2">
                    <span className="text-data text-ink">OAB/{o.uf} {o.number}</span>
                    <span className={`text-caption ${cls}`} title={st === "falha" && o.last_sync_error ? o.last_sync_error : undefined}>{txt}</span>
                  </li>
                );
              })}
              {!oabs.length && <li className="py-2"><Link href="/app/escritorio?parte=captura" className="btn-link">Cadastrar sua OAB</Link></li>}
            </ul>
            {/* oabs.verified (gravado no onboarding / ao incluir a OAB): a inscrição ainda não foi conferida na fonte oficial. */}
            {oabsAtivas.some((o) => !o.verified) && (
              <p role="note" className="mt-3 rounded-lg border border-warn/30 bg-warn-50 px-3 py-2 text-small text-ink">
                Conferência da OAB pendente: a captura já funciona, mas ainda não confirmamos a inscrição.{" "}
                <Link href="/app/escritorio?parte=captura" className="font-semibold underline underline-offset-2">Ver na Captura</Link>
              </p>
            )}
            <p className="mt-3 text-caption text-muted">Dias úteis de hora em hora (6h–20h); sábado e domingo às 9h.</p>
          </section>

          {/* ---------- Primeiros passos (item 62) ---------- */}
          {mostrarPassos && (
            <section className="card p-5" aria-labelledby="h-passos">
              <div className="flex items-baseline justify-between gap-2">
                <h2 id="h-passos" className="font-display text-lg leading-snug text-ink">Primeiros passos</h2>
                <span className="text-data text-muted">{feitos} de {passos.length}</span>
              </div>
              <div className="mt-2 h-1.5 rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={passos.length} aria-valuenow={feitos} aria-label="Primeiros passos concluídos">
                <div className="h-1.5 rounded-full bg-brand" style={{ width: `${(feitos / passos.length) * 100}%` }} />
              </div>
              <ul className="mt-3 space-y-3 text-small">
                {passos.map((s) => (
                  <li key={s.key}>
                    <Link href={s.href} scroll={s.href.startsWith(base) ? false : undefined} className={`flex items-start gap-2 ${s.estado === "feito" ? "text-muted" : "hover:underline"}`}>
                      {s.estado === "feito" ? <CheckCircle2 size={16} aria-hidden className="mt-0.5 shrink-0 text-brand" /> : s.estado === "aguardando" ? <Clock size={16} aria-hidden className="mt-0.5 shrink-0 text-muted" /> : <Circle size={16} aria-hidden className="mt-0.5 shrink-0" />}
                      <span className="min-w-0">
                        <span className={s.estado === "feito" ? "line-through" : "text-ui text-ink"}>{s.label}</span>
                        <span className="sr-only"> ({s.estado === "feito" ? "feito" : s.estado === "aguardando" ? "aguardando" : "a fazer"})</span>
                        {s.estado !== "feito" && <span className="mt-0.5 block text-caption text-muted">{s.estado === "aguardando" ? motivoAguardando(s.key) : s.detalhe}</span>}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              <ActionButton action={setStepsHidden.bind(null, true)} className="btn-link mt-3 text-small font-medium text-muted"
                title="Some daqui e da barra lateral. Para ver de novo: menu ?, Primeiros passos.">Ocultar</ActionButton>
            </section>
          )}

          {/* ---------- Leve com você (item 63) ---------- */}
          {celularPendente && !mostrarBoasVindas && !passosOcultos && (
            <section className="card p-5" aria-labelledby="h-celular">
              <h2 id="h-celular" className="flex items-center gap-2 font-display text-lg leading-snug text-ink"><Smartphone size={18} aria-hidden className="text-brand" />Leve com você</h2>
              <p className="mt-2 text-small text-ink-2">Aponte a câmera do celular para o código ou envie o endereço para você. No celular, escolha &quot;Adicionar à tela de início&quot; e ative os avisos para receber o lembrete do prazo na véspera.</p>
              <div className="mt-3 hidden justify-center sm:flex">
                <QrCode text={`${SITE.url}/app/hoje`} label={`Código QR com o endereço ${SITE.url}/app/hoje`} className="size-36 rounded-lg border border-line" />
              </div>
              <div className="mt-3"><CopiarLink url={`${SITE.url}/app/hoje`} /></div>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
                <Link href="/app/notificacoes?aba=preferencias" className="btn-link text-small">Ativar avisos neste aparelho</Link>
                <Link href="/app/ajuda#celular" className="btn-link text-small">Passo a passo no iPhone e no Android</Link>
              </div>
            </section>
          )}
        </aside>
      </div>

      <QuickView abrir={abrir} base={base} lista={lista} />
      <HojeAoVivo officeId={office.id} />
    </>
  );
}

function saudacao() {
  const h = Number(new Intl.DateTimeFormat("pt-BR", { hour: "numeric", hour12: false, timeZone: "America/Sao_Paulo" }).format(new Date()));
  return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
}
