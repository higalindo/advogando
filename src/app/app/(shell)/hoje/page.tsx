import { rotuloOab } from "@/lib/oab-formato";
import Link from "@/components/link";
import type { Metadata } from "next";
import { AlertTriangle, ArrowRight, CheckCircle2, Circle, Clock, Hourglass, ListTodo, RefreshCw, Smartphone } from "lucide-react";
import { requireOffice, officeHasAccess } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { hojeBR } from "@/lib/sync";
import { appUrl } from "@/lib/site";
import { ActionButton } from "@/components/app/action";
import {
  Empty, SectionHeader, DataCurta, Urgencia, VenceEm, SituacaoPrazo, dm, dmy,
  addDiasISO, diaBR, diasAte, feriadosDoTribunal, escoposDe, isDiaUtil, partesResumo, NotaRecesso,
} from "@/components/app/bits";
import { QuickView, abrirHref } from "@/components/app/quick-view";
import { confirmDeadline, createProcessAndConfirmDeadline, markDeadlineDone } from "../../actions";
import { ocultarOnboardingAction } from "../../_actions/agenda";
import { setStepsHidden } from "../../_actions/shell";
import { IconeTipo, tipo } from "../agenda/tipos";
import { passosJuridicos, motivoAguardando } from "./passos";
import { saudacaoBR, dataExtensoBR, cruzaRecesso, proximoDiaUtil, quandoVence, JANELA_PROXIMO_UTIL } from "./tempo";
import { VerComoInstalar, VerTodosPassos } from "./passos-botoes";
import { ocultarLeveComVoce } from "../../_actions/hoje-prefs";
import { CopiarLink } from "./copiar-link";
import { QrCode } from "./qr";
import { VisitaButton, HojeAoVivo } from "./hoje-client";
import { LoteProvider, LoteBarra, SelecionarPrazo, type ItemLote } from "./confirmar-lote";
import { EscolhaPrazos } from "./escolha-prazos";
import { AutoRevisar, type ItemAuto } from "./auto-revisar";
import { ItemLer } from "./marcar-lida";
import { AnotarTarefa } from "./anotar-tarefa";
import { Toaster } from "../publicacoes/_components/toast";
import { modoEfetivo, precisaEscolherModo, colunaAutoAusente } from "@/lib/prazos-modo";
import { META_DIAS_PADRAO } from "@/lib/meta-interna";
import { DobroDuvida } from "@/components/app/dobro-duvida";
import { InstalarApp } from "@/components/app/instalar-app";
import { DocumentoSelo, CaixaEntrada, Calendario, Lupa } from "@/components/illustrations";

export const metadata: Metadata = { title: "Hoje" };

type PubJoin = { tribunal: string | null; numero_processo_mask: string | null; data_disponibilizacao: string | null; destinatarios?: unknown; ai_json?: { partes?: unknown } | null; oab_id?: string | null; ai_title?: string | null } | null;
type ProcJoin = { numero_mask: string | null; tribunal: string | null } | null;
type Oab = { id?: string; uf: string; number: string; last_synced_at: string | null; verified: boolean; active: boolean; created_at?: string | null; last_sync_error?: string | null; last_sync_ok_at?: string | null };
type PubNova = { id: string; ai_title: string | null; ai_summary: string | null; ai_urgencia: string | null; ai_status: string | null; tribunal: string | null; numero_processo_mask: string | null; data_disponibilizacao: string };

/** Captura sem notícia há mais disso (em dia útil) vira alerta. */
const HORAS_ATRASO = 26;
/** Publicações novas lidas para montar "Para ler e decidir" (contagem e idade da fila). */
const LIMITE_FILA = 300;
/** Fatais confirmados lidos para "Seu dia" e "No escritório" (janela de hoje até o próximo dia útil). */
const LIMITE_FATAIS = 200;

const URG_ORDEM: Record<string, number> = { alta: 0, media: 1, baixa: 2 };
const hmBR = (ts: string) => new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(new Date(ts));
/** "qua." a partir de uma data YYYY-MM-DD (sem fuso: meio-dia UTC). */
const semanaCurta = (iso: string) => new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`));
const idade = (dias: number) => (dias <= 0 ? "hoje" : dias === 1 ? "ontem" : `há ${dias} dias`);

export default async function Hoje({ searchParams }: { searchParams: Promise<{ bemvindo?: string; abrir?: string | string[]; rever?: string | string[]; urg?: string | string[] }> }) {
  const { bemvindo, abrir, rever, urg } = await searchParams;
  // Filtro da fila "Para ler e decidir": ?urg=alta (Urgentes) ou ?urg=media (Atenção); qualquer outro valor é "Todas".
  const urgParam = Array.isArray(urg) ? urg[0] : urg;
  const filtroUrg: "alta" | "media" | null = urgParam === "alta" || urgParam === "media" ? urgParam : null;
  // Endereço da página com o filtro em vigor: a visão rápida (abrir, fechar, j/k) e os links de abrir preservam o filtro.
  const rota = "/app/hoje";
  const base = filtroUrg ? `${rota}?urg=${filtroUrg}` : rota;
  const qv = (ref: string) => abrirHref(base, ref);
  // Escritório › Primeiros passos › "Rever as boas-vindas" navega para ?rever=boas-vindas
  const reverBoasVindas = (Array.isArray(rever) ? rever.includes("boas-vindas") : rever === "boas-vindas");
  const { supabase, office, profile, role, user, preview } = await requireOffice();
  const socio = role === "owner" || role === "admin";
  // Botões seguem a permissão da pessoa (o servidor confere de novo na ação)
  const [podeConfirmar, podeBaixar, verPubs, podeDescartar, podePreferencias, podeTriar, podeTarefa] = await Promise.all([
    can({ supabase, office, user }, "prazo.confirmar"),
    can({ supabase, office, user }, "prazo.baixar"),
    // pub.ver: sem a permissão, "Para ler e decidir" não busca nem mostra publicações
    can({ supabase, office, user }, "pub.ver"),
    can({ supabase, office, user }, "prazo.descartar"),
    can({ supabase, office, user }, "preferencias.editar"),
    // "Marcar como lida" na fila: mesma permissão da lista de Publicações
    can({ supabase, office, user }, "pub.triar"),
    // "Anotar uma tarefa para hoje": mesma permissão de criar tarefa no Board
    can({ supabase, office, user }, "tarefa.editar"),
  ]);
  // Modo dos prazos (offices.settings.prazos_publicacao). A pergunta do 1º acesso: veja mostrarEscolha, depois das consultas.
  const officeSettings = (office as unknown as { settings?: unknown }).settings;
  const automatico = modoEfetivo(officeSettings) === "automatico";
  const hoje = hojeBR();
  const em7 = addDiasISO(hoje, 7);
  const dowHoje = new Date(`${hoje}T12:00:00Z`).getUTCDay();
  const fimSemana = addDiasISO(hoje, (7 - dowHoje) % 7); // domingo desta semana
  // "Próximos 7 dias": compromisso com hora que já passou (e já terminou) sai da lista; os de dia inteiro de hoje ficam.
  const agoraISO = new Date().toISOString();
  const metaDias = (() => { const n = (office as unknown as { meta_dias?: number | null }).meta_dias; return typeof n === "number" ? n : META_DIAS_PADRAO; })();

  // Publicações novas, das mais antigas para as mais recentes (as canceladas no DJEN, ativo = false, não entram; sem a
  // coluna, cai na consulta antiga). Com `urg`, só as daquela urgência: usada quando a fila passa do limite.
  const buscarNovas = async (urg?: "alta" | "media") => {
    const cols = "id, ai_title, ai_summary, ai_urgencia, ai_status, tribunal, numero_processo_mask, data_disponibilizacao";
    const q = (comAtivo: boolean) => {
      let b = supabase.from("publications").select(cols).eq("office_id", office.id).eq("status", "nova");
      if (comAtivo) b = b.neq("ativo", false);
      if (urg) b = b.eq("ai_urgencia", urg);
      return b.order("data_disponibilizacao", { ascending: true }).order("id").limit(LIMITE_FILA);
    };
    const r = await q(true);
    return r.error ? await q(false) : r;
  };
  const colsFatal = "id, title, data_fim, assigned_to";
  const fimJanelaFatal = addDiasISO(hoje, JANELA_PROXIMO_UTIL);

  const [sugeridos, sugeridosCount, atencao, novasRes, dlPubs, proximos, eventos, oabs, semanaCount, meusEventos, fataisProximos, meusFataisRes, minhasTarefas, membrosRes, extras, autoRes] = await Promise.all([
    supabase.from("deadlines")
      .select("id, title, data_inicio, data_fim, meta_interna, prazo_dias, contagem, em_dobro, conferido_tribunal, publication_id, process_id, processes(numero_mask, tribunal), publications(tribunal, numero_processo_mask, data_disponibilizacao, destinatarios, ai_json, oab_id, ai_title)")
      .eq("office_id", office.id).eq("status", "sugerido").order("data_fim", { ascending: true, nullsFirst: false }).limit(8),
    supabase.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("status", "sugerido"),
    // Atenção agora: confirmados sem baixa que venceram, vencem hoje ou estão com a meta interna vencida
    supabase.from("deadlines")
      .select("id, title, data_fim, meta_interna, publication_id, assigned_to, process_id, processes(numero_mask, tribunal), publications(tribunal, numero_processo_mask)", { count: "exact" })
      .eq("office_id", office.id).eq("status", "confirmado").is("done_at", null)
      .or(`data_fim.lte.${hoje},meta_interna.lte.${hoje}`).order("data_fim").limit(15),
    // Fila de publicações novas (buscarNovas, acima)
    verPubs ? buscarNovas() : Promise.resolve({ data: [] as PubNova[], error: null }),
    // Publicações que já têm prazo em andamento (saem de "Para ler e decidir": estão em "Prazos para confirmar" ou na Agenda)
    supabase.from("deadlines").select("publication_id").eq("office_id", office.id).not("publication_id", "is", null).in("status", ["sugerido", "confirmado"]).limit(1000),
    supabase.from("deadlines").select("id, title, data_fim, meta_interna, publication_id, processes(numero_mask, tribunal), publications(tribunal)", { count: "exact" })
      .eq("office_id", office.id).eq("status", "confirmado").is("done_at", null).gt("data_fim", hoje).lte("data_fim", em7).order("data_fim").limit(10),
    // Compromissos (eventos de prazo ficam de fora: prazo descartado/cancelado nunca aparece aqui)
    supabase.from("events").select("id, title, kind, starts_at, all_day", { count: "exact" }).eq("office_id", office.id).neq("kind", "prazo").is("deadline_id", null)
      .gte("starts_at", `${hoje}T00:00:00-03:00`).lte("starts_at", `${em7}T23:59:59-03:00`)
      .or(`all_day.eq.true,starts_at.gte."${agoraISO}",ends_at.gte."${agoraISO}"`).order("starts_at").limit(6),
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
    // Seu dia / no escritório: fatais de hoje e do próximo dia útil (confirmados, sem baixa). O próximo dia útil depende
    // dos feriados, lidos logo abaixo: a consulta traz uma janela de dias corridos e o corte fica para depois.
    // Em ordem de vencimento (com desempate, para a ordem não mudar entre recargas), os de hoje e do próximo dia útil
    // vêm antes dos demais. O limite é do escritório inteiro: se ele cortar, a lista "No escritório" avisa.
    supabase.from("deadlines").select(colsFatal).eq("office_id", office.id).eq("status", "confirmado").is("done_at", null)
      .gte("data_fim", hoje).lte("data_fim", fimJanelaFatal).order("data_fim").order("id").limit(LIMITE_FATAIS),
    // Os meus vêm em consulta própria: nunca são cortados pelo volume de fatais do resto do escritório.
    supabase.from("deadlines").select(colsFatal).eq("office_id", office.id).eq("status", "confirmado").is("done_at", null).eq("assigned_to", user.id)
      .gte("data_fim", hoje).lte("data_fim", fimJanelaFatal).order("data_fim").order("id").limit(LIMITE_FATAIS),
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
      // "Chame sua equipe": mais alguém no escritório (ou convite pendente, abaixo)
      supabase.from("office_members").select("user_id", { count: "exact", head: true }).eq("office_id", office.id),
      supabase.from("office_invites").select("id", { count: "exact", head: true }).eq("office_id", office.id).is("accepted_at", null),
    ]),
    // Agendados automaticamente ainda não revisados. Sem as colunas (migração 20261217000100_1) ou com erro, não há seção.
    (async () => {
      const r = await supabase.from("deadlines")
        .select("id, title, data_fim, process_id, processes(numero_mask, tribunal), publications(tribunal, numero_processo_mask, data_disponibilizacao)", { count: "exact" })
        .eq("office_id", office.id).eq("status", "confirmado").eq("auto_agendado", true).is("revisado_em", null)
        .order("data_fim", { ascending: true, nullsFirst: false }).limit(30);
      if (r.error) {
        if (!colunaAutoAusente(r.error)) console.error("[hoje] automáticos a revisar:", r.error.message);
        return { data: [] as NonNullable<typeof r.data>, count: 0, colunaOk: !colunaAutoAusente(r.error) };
      }
      return { data: r.data ?? [], count: r.count ?? r.data?.length ?? 0, colunaOk: true };
    })(),
  ]);

  // A pergunta do 1º acesso só aparece para quem pode escolher, fora de "Ver como função", com o escritório
  // fora do modo leitura (a ação recusa nos dois casos) e com a migração 20261217000100_1 aplicada.
  const mostrarEscolha = precisaEscolherModo(officeSettings) && (socio || (podePreferencias && podeConfirmar))
    && !preview && officeHasAccess(office) && autoRes.colunaOk;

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
  // Contagem real da semana (a lista mostra até 10 prazos e 6 compromissos); os que já estão em "Atenção agora" não contam de novo.
  const evSemana = eventos.data ?? [];
  const totalPrazosSemana = Math.max(prox.length, (proximos.count ?? proximos.data?.length ?? 0) - ((proximos.data?.length ?? 0) - prox.length));
  const totalEvSemana = Math.max(evSemana.length, eventos.count ?? evSemana.length);
  const totalSemana = totalPrazosSemana + totalEvSemana;
  const maisNaSemana = totalSemana > prox.length + evSemana.length;
  // Os limites são por tipo: o aviso diz qual tipo foi cortado, porque na lista única o fim da semana pode ficar só com o outro.
  const cortesSemana = [
    totalPrazosSemana > prox.length ? `${prox.length} de ${totalPrazosSemana} prazos` : "",
    totalEvSemana > evSemana.length ? `${evSemana.length} de ${totalEvSemana} compromissos` : "",
  ].filter(Boolean).join(" e ");
  // Uma lista só, em ordem cronológica: por dia e, no mesmo dia, prazo e compromisso de dia inteiro antes dos com hora.
  const semana = [
    ...prox.map((d) => ({ ref: `prazo:${d.id}`, dia: (d.data_fim ?? "").slice(0, 10), hora: "", prazo: d, evento: null })),
    ...evSemana.map((e) => ({ ref: `evento:${e.id}`, dia: diaBR(e.starts_at), hora: e.all_day ? "" : hmBR(e.starts_at), prazo: null, evento: e })),
  ].sort((a, b) => a.dia.localeCompare(b.dia) || a.hora.localeCompare(b.hora));
  const prazosSemana = semanaCount.count ?? 0;
  // Confirmação em lote: só os que dá para confirmar daqui (com processo, ou com publicação para cadastrá-lo)
  const itensLote: ItemLote[] = podeConfirmar ? (sugeridos.data ?? [])
    .filter((d) => d.process_id || d.publication_id)
    .map((d) => {
      const pub = d.publications as unknown as PubJoin;
      const proc = d.processes as unknown as ProcJoin;
      return { id: d.id, titulo: d.title, fim: dmy(d.data_fim), numero: proc?.numero_mask ?? pub?.numero_processo_mask ?? null, semProcesso: !d.process_id };
    }) : [];

  // Agendados automaticamente · revisar
  const itensAuto: ItemAuto[] = autoRes.data.map((d) => {
    const pub = d.publications as unknown as PubJoin;
    const proc = d.processes as unknown as ProcJoin;
    return {
      id: d.id, titulo: d.title, tribunal: pub?.tribunal ?? proc?.tribunal ?? null,
      publicada: pub?.data_disponibilizacao ? dmy(pub.data_disponibilizacao) : null, fim: dmy(d.data_fim),
      numero: d.process_id ? proc?.numero_mask ?? pub?.numero_processo_mask ?? "sem número"
        : pub?.numero_processo_mask ? `${pub.numero_processo_mask} · Processo não cadastrado` : null,
      href: qv(`prazo:${d.id}`),
    };
  });
  const totalAuto = Math.max(autoRes.count, itensAuto.length);

  // Para ler e decidir: só publicações novas sem prazo em andamento, com a idade da fila
  const comPrazo = new Set(((dlPubs.data ?? []) as { publication_id: string | null }[]).map((d) => d.publication_id).filter(Boolean) as string[]);
  const semPrazo = (l: PubNova[]) => l.filter((p) => !comPrazo.has(p.id));
  const novas = (novasRes.data ?? []) as PubNova[];
  const fila = semPrazo(novas);
  const filaCheia = novas.length >= LIMITE_FILA;
  const maisAntiga = fila[0]?.data_disponibilizacao ?? null;
  const nLer = fila.length;
  // Fila no limite: as urgentes e as de atenção podem estar entre as mais recentes, fora do recorte. Aí cada urgência
  // vem em consulta própria, para a contagem das abas, a lista filtrada e o "mais urgentes primeiro" não dependerem
  // do recorte das mais antigas. Se a consulta falhar, vale o recorte e a contagem fica marcada como parcial.
  let altaRows: PubNova[] | null = null, mediaRows: PubNova[] | null = null;
  if (filaCheia && verPubs) {
    const [a, m] = await Promise.all([buscarNovas("alta"), buscarNovas("media")]);
    if (!a.error) altaRows = (a.data ?? []) as PubNova[];
    if (!m.error) mediaRows = (m.data ?? []) as PubNova[];
  }
  const pubsUrgentes = altaRows ? semPrazo(altaRows) : fila.filter((p) => p.ai_urgencia === "alta");
  const pubsAtencao = mediaRows ? semPrazo(mediaRows) : fila.filter((p) => p.ai_urgencia === "media");
  const nUrgentes = pubsUrgentes.length, nAtencao = pubsAtencao.length;
  /** A contagem daquela urgência só cobre parte da fila (consulta no limite, ou recorte das mais antigas). */
  const parcialUrg = { alta: altaRows ? altaRows.length >= LIMITE_FILA : filaCheia, media: mediaRows ? mediaRows.length >= LIMITE_FILA : filaCheia };
  // Filtro por urgência (?urg=): a lista, o "Mostrando N de M" e a ordem da visão rápida (j/k) seguem o que está na tela.
  // Em "Todas" com a fila no limite, as urgentes e de atenção de fora do recorte entram na ordenação (sem repetir).
  const filaFiltrada = filtroUrg === "alta" ? pubsUrgentes : filtroUrg === "media" ? pubsAtencao
    : filaCheia ? [...new Map([...pubsUrgentes, ...pubsAtencao, ...fila].map((p) => [p.id, p])).values()] : fila;
  const nFiltro = filtroUrg ? filaFiltrada.length : nLer;
  const paraLer = [...filaFiltrada].sort((a, b) => (URG_ORDEM[a.ai_urgencia ?? ""] ?? 3) - (URG_ORDEM[b.ai_urgencia ?? ""] ?? 3) || (a.data_disponibilizacao < b.data_disponibilizacao ? -1 : 1)).slice(0, 8);
  const mais = filaCheia ? "+" : "";
  /** "+" da contagem do filtro em vigor. */
  const maisFiltro = (filtroUrg ? parcialUrg[filtroUrg] : filaCheia) ? "+" : "";
  const filtrosUrg: { id: "alta" | "media" | null; rotulo: string; n: number; parcial: boolean; href: string }[] = [
    { id: null, rotulo: "Todas", n: nLer, parcial: filaCheia, href: rota },
    { id: "alta", rotulo: "Urgentes", n: nUrgentes, parcial: parcialUrg.alta, href: `${rota}?urg=alta` },
    { id: "media", rotulo: "Atenção", n: nAtencao, parcial: parcialUrg.media, href: `${rota}?urg=media` },
  ];
  // A barra só aparece quando há o que separar (ou quando um filtro está ligado, para dar como sair dele).
  const mostrarFiltroUrg = nLer > 0 && (filtroUrg !== null || nUrgentes > 0 || nAtencao > 0);

  // Seu dia
  type Membro = { user_id: string; profiles: { full_name: string | null; email: string | null } | null };
  const nomes = new Map(((membrosRes.data ?? []) as unknown as Membro[]).map((m) => [m.user_id, (m.profiles?.full_name || m.profiles?.email || "Sem nome").split(" ")[0]]));
  // Fatais de hoje e do próximo dia útil (na sexta, o de segunda; antes de feriado, o do dia seguinte a ele).
  // Dia útil pelo mesmo motor do resto da página: sem sábado, domingo nem feriado geral. Fatal lançado num
  // sábado, domingo ou feriado do intervalo entra junto (vence antes do próximo dia útil).
  const proximoUtil = proximoDiaUtil(hoje, (iso) => isDiaUtil(iso, fer(null)));
  type Fatal = { id: string; title: string; data_fim: string; assigned_to: string | null };
  const ateProximoUtil = (l: Fatal[]) => l.filter((d) => d.data_fim.slice(0, 10) <= proximoUtil);
  const fataisEscritorio = (fataisProximos.data ?? []) as Fatal[];
  const fatais = ateProximoUtil(fataisEscritorio);
  // Os meus: da consulta própria; se ela falhar, os que vieram na do escritório.
  const meusFatais = meusFataisRes.error ? fatais.filter((d) => d.assigned_to === user.id) : ateProximoUtil((meusFataisRes.data ?? []) as Fatal[]);
  const outrosFatais = socio ? fatais.filter((d) => d.assigned_to !== user.id) : [];
  // A consulta do escritório bateu no limite antes de passar do próximo dia útil: pode haver mais do que a lista mostra.
  const fataisCortados = fataisEscritorio.length >= LIMITE_FATAIS && fatais.length === fataisEscritorio.length;
  const meusEv = (meusEventos.data ?? []) as { id: string; title: string; kind: string; starts_at: string; ends_at: string | null; all_day: boolean }[];
  const tarefas = (minhasTarefas.data ?? []) as { id: string; title: string; due_date: string }[];

  // Primeiros passos e onboarding progressivo
  const ob = (office.onboarding ?? {}) as { steps?: Record<string, boolean>; passos_ocultos?: unknown; boas_vindas_ocultas?: unknown };
  const steps = ob.steps ?? {};
  const [procCount, confirmadosCount, pushCount, clienteCount, membrosCount, convitesCount] = extras;
  const primeiroSugerido = sugeridos.data?.[0];
  const passos = passosJuridicos({
    steps,
    temOab: oabs.length > 0,
    temCelular: (pushCount.count ?? 0) > 0,
    temProcesso: (procCount.count ?? 0) > 0,
    temPrazoConfirmado: (confirmadosCount.count ?? 0) > 0,
    temClienteLigado: !clienteCount.error && (clienteCount.count ?? 0) > 0,
    temEquipe: (!membrosCount.error && (membrosCount.count ?? 0) > 1) || (!convitesCount.error && (convitesCount.count ?? 0) > 0),
    temSugerido: totalSugeridos > 0,
    prazoParaVer: primeiroSugerido ? qv(`prazo:${primeiroSugerido.id}`) : null,
  });
  const feitos = passos.filter((p) => p.estado === "feito").length;
  const ocultou = (k: unknown) => Array.isArray(k) && k.includes(user.id);
  // Ocultar vale para a pessoa e é o mesmo da lateral (profiles.prefs.passos_ocultos); a marca antiga no escritório também vale.
  const prefs = (profile as { prefs?: { passos_ocultos?: boolean; leve_oculto?: boolean } } | null)?.prefs;
  const passosOcultos = prefs?.passos_ocultos === true || ocultou(ob.passos_ocultos);
  const mostrarPassos = feitos < passos.length && !passosOcultos;
  const mostrarBoasVindas = reverBoasVindas || (!ocultou(ob.boas_vindas_ocultas) && (confirmadosCount.count ?? 0) === 0 && feitos <= 2);
  const proximoPasso = passos.find((p) => p.estado === "a_fazer");
  const celularPendente = passos.find((p) => p.key === "celular")?.estado !== "feito";

  // Visão rápida: ordem dos itens na página
  const lista = [...new Set([
    ...atencaoList.map((d) => `prazo:${d.id}`),
    ...itensAuto.map((d) => `prazo:${d.id}`),
    ...(sugeridos.data ?? []).map((d) => `prazo:${d.id}`),
    ...paraLer.map((p) => `pub:${p.id}`),
    ...semana.map((i) => i.ref),
    ...meusFatais.map((d) => `prazo:${d.id}`),
    ...meusEv.map((e) => `evento:${e.id}`),
    ...outrosFatais.slice(0, 8).map((d) => `prazo:${d.id}`),
  ])];

  const firstName = (profile?.full_name ?? "").split(" ")[0];
  // Overline do cabeçalho: "DOMINGO, 6 DE DEZEMBRO" (o eyebrow põe em maiúsculas). Data e saudação sempre no fuso de Brasília.
  const agoraHoje = new Date();
  const dataExtenso = dataExtensoBR(agoraHoje);

  return (
    <>
      {/* Pergunta do 1º acesso: como os prazos das publicações entram na Agenda (./escolha-prazos.tsx) */}
      {mostrarEscolha && <EscolhaPrazos />}

      {/* ---------- Cabeçalho (item 59): overline com a data, saudação em serifa, uma linha de status ---------- */}
      <header className="mb-8">
        <p className="eyebrow"><time dateTime={hoje}>{dataExtenso}</time></p>
        <h1 className="mt-2 text-title-1 text-ink max-sm:text-[1.625rem] max-sm:leading-8">{saudacaoBR(agoraHoje)}{firstName ? `, ${firstName}` : ""}.<span aria-hidden className="ml-2">🎉</span></h1>
        <p className="mt-2 max-w-[65ch] text-body text-ink-2">
          {prazosSemana
            ? <><strong className="font-semibold tabular-nums text-ink">{prazosSemana}</strong> {prazosSemana === 1 ? "prazo vence" : "prazos vencem"} nesta semana. </>
            : "Nenhum prazo vence nesta semana. "}
          {nLer
            ? <><strong className="font-semibold tabular-nums text-ink">{nLer}{filaCheia ? "+" : ""}</strong> {nLer === 1 ? "publicação espera" : "publicações esperam"} você ler e decidir.</>
            : "Nenhuma publicação esperando leitura."}
        </p>
      </header>

      {bemvindo && (
        <div role="status" className="card mb-6 flex items-center gap-6 p-6">
          <div className="min-w-0 flex-1">
            <p className="eyebrow">Tudo pronto</p>
            <p className="mt-1.5 text-title-3 text-ink">Seu escritório está pronto.</p>
            <p className="mt-1 font-voice text-[1.0625rem] leading-6">Estamos lendo o DJEN por você.</p>
            <p className="mt-2 max-w-[60ch] text-body text-ink-2">Buscamos as publicações dos últimos 30 dias da sua OAB e resumimos cada uma. As que já chegarem com o prazo vencido vão direto para Lidas, sem alerta. Isso leva alguns minutos. Recarregue a página em seguida.</p>
          </div>
          <Lupa size={128} className="hidden shrink-0 text-ink-2 sm:block" />
        </div>
      )}

      {/* ---------- Onboarding progressivo (item 63): cartão de boas-vindas com voz e desenho ---------- */}
      {!bemvindo && mostrarBoasVindas ? (
        <section aria-labelledby="h-boas-vindas" className="card mb-8 grid gap-6 p-6 sm:grid-cols-[1fr_auto] sm:items-center sm:p-7">
          <div className="min-w-0">
            <p className="eyebrow">Boas-vindas</p>
            <h2 id="h-boas-vindas" className="mt-1.5 text-title-2 text-ink">Como o Advogando trabalha para você</h2>
            <p className="mt-1.5 font-voice text-[1.125rem] leading-[1.625rem]">A gente busca, lê e conta. Você confere e decide.</p>
            <ol className="mt-5 space-y-3 text-body text-ink-2">
              <li className="flex gap-3"><span className="grid size-6 shrink-0 place-items-center rounded-full border border-brand-100 bg-brand-50 text-brand-700" aria-hidden><RefreshCw size={13} strokeWidth={1.75} /></span><span>Buscamos suas publicações no DJEN pela OAB, todo dia útil, e resumimos cada uma.</span></li>
              <li className="flex gap-3"><span className="grid size-6 shrink-0 place-items-center rounded-full border border-brand-100 bg-brand-50 text-brand-700" aria-hidden><Hourglass size={13} strokeWidth={1.75} /></span><span>Quando há prazo, ele chega contado, com feriados e a conta explicada dia a dia.</span></li>
              <li className="flex gap-3"><span className="grid size-6 shrink-0 place-items-center rounded-full border border-brand-100 bg-brand-50 text-brand-700" aria-hidden><CheckCircle2 size={13} strokeWidth={1.75} /></span><span>{automatico
                ? "Prazo de leitura segura já entra na Agenda e no Board, com lembretes, marcado para você revisar. Os incertos esperam sua confirmação."
                : "Você confere e confirma. Daí ele vai para a Agenda e o Board, com responsável e lembretes."}</span></li>
            </ol>
            <div className="mt-6 flex flex-wrap items-center gap-2">
              <Link href={primeiroSugerido ? qv(`prazo:${primeiroSugerido.id}`) : "/app/publicacoes"} scroll={primeiroSugerido ? false : undefined} className="btn-primary">
                {primeiroSugerido ? "Conferir o primeiro prazo" : "Abrir a caixa de publicações"}
              </Link>
              <VisitaButton />
              <ActionButton action={ocultarOnboardingAction.bind(null, "boas_vindas")} className="btn-link self-center">Agora não</ActionButton>
            </div>
          </div>
          <DocumentoSelo size={176} className="mx-auto hidden text-ink-2 sm:block" />
        </section>
      ) : !bemvindo && proximoPasso && mostrarPassos ? (
        <section aria-label="Primeiros passos" className="card mb-8 flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-3.5 text-small">
          <div className="w-36 shrink-0">
            <p className="flex items-baseline justify-between gap-2">
              <span className="eyebrow text-brand-700">Primeiros passos</span>
            </p>
            <p className="mt-1 text-data text-muted"><span className="tabular-nums text-ink">{feitos}</span> de <span className="tabular-nums">{passos.length}</span></p>
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={passos.length} aria-valuenow={feitos} aria-label={`${feitos} de ${passos.length} passos feitos`}>
              <div className="h-1 rounded-full bg-brand" style={{ width: `${(feitos / passos.length) * 100}%` }} />
            </div>
          </div>
          <span className="min-w-0 flex-1"><strong className="font-semibold text-ink">{proximoPasso.label}.</strong> <span className="text-ink-2">{proximoPasso.detalhe}</span></span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {proximoPasso.acao === "instalar"
              ? <><InstalarApp compacto /><VerComoInstalar /></>
              : <Link href={proximoPasso.href} scroll={proximoPasso.href.startsWith(rota) ? false : undefined} className="btn-ghost">{proximoPasso.cta} <ArrowRight size={14} strokeWidth={1.75} aria-hidden /></Link>}
            <VerTodosPassos />
          </span>
        </section>
      ) : null}

      {(comFalha.length > 0 || atrasadas.length > 0) && (
        <div role="alert" className={`card mb-6 flex flex-wrap items-start gap-3 p-4 ${comFalha.length ? "border-danger/40 bg-danger-50" : "border-warn/40 bg-warn-50"}`}>
          <AlertTriangle size={18} aria-hidden className={`mt-0.5 shrink-0 ${comFalha.length ? "text-danger" : "text-warn"}`} />
          <div className="min-w-0 flex-1 text-small">
            <p className="text-ui text-ink">
              {comFalha.length
                ? `A busca no DJEN falhou para ${comFalha.map((o) => rotuloOab(o.uf, o.number)).join(", ")}.`
                : `A busca no DJEN está atrasada para ${atrasadas.map((o) => rotuloOab(o.uf, o.number)).join(", ")}.`}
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

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px] xl:gap-10">
        <div className="min-w-0 space-y-10">
          {atencaoList.length > 0 && (
            <section aria-labelledby="h-atencao" className="card overflow-hidden border-deadline-critical-line p-0">
              <div className="border-b border-deadline-critical-line bg-deadline-critical-bg px-5 py-3.5">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 id="h-atencao" className="flex items-center gap-2 text-overline text-danger-700"><AlertTriangle size={15} strokeWidth={1.75} aria-hidden className="self-center" />Atenção agora<span className="font-mono font-medium tracking-normal"> · <span className="tabular-nums">{atencaoTotal}</span></span></h2>
                  <Link href="/app/board?tab=prazos" className="btn-link text-small">ver no board</Link>
                </div>
                <p className="mt-1 font-serif text-[1.0625rem] italic leading-6 text-danger-700">Vencidos ou vencendo sem baixa. Resolva estes antes do resto.</p>
              </div>
              <ul className="app-escada divide-y divide-line">
                {atencaoList.map((d) => {
                  const proc = d.processes as unknown as ProcJoin;
                  const pub = d.publications as unknown as PubJoin;
                  const venc = d.data_fim && d.data_fim < hoje, hojeFatal = d.data_fim === hoje;
                  const numero = proc?.numero_mask ?? pub?.numero_processo_mask ?? null;
                  const rotulo = venc ? "Vencido sem baixa" : hojeFatal ? "Vence hoje" : d.meta_interna === hoje ? "Meta interna hoje" : "Meta interna vencida";
                  return (
                    <li key={d.id} className="flex flex-col gap-2 px-5 py-4 text-small sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                      {/* No celular: selo e situação numa linha, título inteiro, dados e o botão embaixo. Do sm para cima, a linha de sempre. */}
                      <div className="flex flex-wrap items-center gap-2 sm:contents">
                        <span className={`badge sm:order-1 ${venc || hojeFatal ? "border-danger/30 bg-danger-50 text-danger" : "border-warn/40 bg-warn-50 text-warn"}`}>{rotulo}</span>
                        <SituacaoPrazo fim={d.data_fim} meta={d.meta_interna} hoje={hoje} feriados={fer(tribunalDe(d))} className="text-small sm:order-3" />
                      </div>
                      <div className="min-w-0 sm:order-2 sm:flex-1">
                        <Link href={qv(`prazo:${d.id}`)} scroll={false} title={d.title} className="flex min-h-10 items-center text-ui text-ink hover:underline sm:block sm:min-h-0 sm:truncate"><span className="min-w-0 [overflow-wrap:anywhere]">{d.title}</span></Link>
                        <p className="flex flex-wrap items-center gap-x-1.5 text-data text-muted sm:mt-0.5 sm:block sm:truncate">
                          {d.process_id && numero
                            ? <Link href={`/app/processos/${d.process_id}`} title="Abrir o processo" className="inline-flex min-h-10 items-center underline-offset-2 hover:text-ink hover:underline sm:inline sm:min-h-0">{numero}</Link>
                            : <span>{numero ?? "sem processo"}</span>}
                          <span> · fatal {dmy(d.data_fim)}</span>
                          {d.meta_interna && d.meta_interna !== d.data_fim ? <span> · meta {dm(d.meta_interna)}</span> : null}
                          {socio || d.assigned_to === user.id ? <span className="font-sans"> · {d.assigned_to ? (d.assigned_to === user.id ? "com você" : nomes.get(d.assigned_to) ?? "—") : "sem responsável"}</span> : null}
                        </p>
                      </div>
                      {podeBaixar && (
                        <div className="self-start sm:order-4 sm:self-center">
                          <ActionButton action={markDeadlineDone.bind(null, d.id)} confirm={`Dar baixa em "${d.title}"? O prazo sai das listas e a tarefa vai para Feito.`}>Já foi cumprido</ActionButton>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {atencaoTotal > atencaoList.length && <p className="border-t border-line px-5 py-2.5 text-small text-muted">e mais {atencaoTotal - atencaoList.length} no board.</p>}
            </section>
          )}

          {/* ---------- Agendados automaticamente (modo "automatico"): já na Agenda, esperando Manter ou Descartar ---------- */}
          {itensAuto.length > 0 && (
            <section aria-labelledby="h-auto">
              <SectionHeader id="h-auto" title="Agendados automaticamente" count={totalAuto}
                voice="Já estão na Agenda e com lembretes. Mantenha ou descarte." />
              <AutoRevisar itens={itensAuto} podeManter={socio || podeConfirmar} podeDescartar={socio || podeDescartar} />
              {totalAuto > itensAuto.length && <p className="mt-3 text-small text-muted">Mostrando os {itensAuto.length} mais próximos de {totalAuto}. Revisados estes, os próximos aparecem aqui.</p>}
            </section>
          )}

          {/* Sem nenhum sugerido, a seção some (os automáticos ficam na seção acima). */}
          {sugeridos.data?.length ? (
          <section aria-labelledby="h-confirmar" data-tour="hoje-sugeridos">
            {/* Board: a coluna "A confirmar" traz também os prazos lançados à mão (Publicações só mostra os do DJEN) */}
            <SectionHeader id="h-confirmar" title="Confirmar os prazos sugeridos" count={totalSugeridos}
              voice={automatico
                ? "Estes a IA não conseguiu agendar sozinha: confira e confirme. Confirmado, o prazo vai para a Agenda com lembretes."
                : "Confira a contagem e confirme. Confirmado, o prazo vai para a Agenda com lembretes."}
              action={<Link href="/app/board?tab=prazos&meus=0" className="btn-link text-small">ver todos</Link>} />
              <LoteProvider itens={itensLote}>
              <LoteBarra />
              <ul className="app-escada space-y-3">
                {sugeridos.data.map((d) => {
                  const pub = d.publications as unknown as PubJoin;
                  const proc = d.processes as unknown as ProcJoin;
                  // Partes vêm da publicação: sem pub.ver, não aparecem.
                  const partes = verPubs ? partesResumo(pub?.destinatarios, pub?.ai_json?.partes) : null;
                  const criada = pub?.oab_id ? oabCriada.get(pub.oab_id) : undefined;
                  const anterior = !!(criada && pub?.data_disponibilizacao && pub.data_disponibilizacao < criada);
                  const abrirEste = qv(`prazo:${d.id}`);
                  // Resumo da IA só com pub.ver (vem da publicação) e quando diz algo além do nome do prazo.
                  const tituloIa = verPubs && pub?.ai_title?.trim() && pub.ai_title.trim() !== d.title ? pub.ai_title.trim() : null;
                  // A contagem atravessou o recesso forense (20/12 a 20/01)? Início da contagem ou, sem ele, a disponibilização.
                  const inicioContagem = (d as { data_inicio?: string | null }).data_inicio ?? pub?.data_disponibilizacao ?? null;
                  const recesso = cruzaRecesso(inicioContagem, d.data_fim);
                  return (
                    <li key={d.id} className="card overflow-hidden p-0">
                      <div className="px-5 pb-4 pt-4">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-caption text-muted">
                          <SelecionarPrazo id={d.id} titulo={d.title} />
                          <span className="text-data text-ink-2">{pub?.tribunal ?? proc?.tribunal ?? "—"}</span>
                          {pub?.data_disponibilizacao ? <span>· disponibilizada em <DataCurta iso={pub.data_disponibilizacao} /></span> : <span>· lançado à mão</span>}
                          <span className="badge ml-auto border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon">A confirmar</span>
                        </div>
                        {/* Título: o resumo do ato feito pela IA (quando há); o nome do prazo fica logo abaixo. */}
                        <Link href={abrirEste} scroll={false} className="mt-2.5 block text-[1.0625rem] font-semibold leading-6 text-ink underline-offset-2 hover:underline">{tituloIa ?? d.title}</Link>
                        {tituloIa && <p className="mt-0.5 text-small text-ink-2"><span className="text-muted">Prazo:</span> {d.title}</p>}
                        {partes && <p className="mt-1 truncate text-small text-ink-2" title={partes}>{partes}</p>}
                        <p className="mt-1 text-data text-muted">
                          {d.process_id && (proc?.numero_mask ?? pub?.numero_processo_mask)
                            ? <Link href={`/app/processos/${d.process_id}`} title="Abrir o processo" className="inline-flex min-h-10 items-center underline-offset-2 hover:text-ink hover:underline sm:inline sm:min-h-0">{proc?.numero_mask ?? pub?.numero_processo_mask}</Link>
                            : proc?.numero_mask ?? pub?.numero_processo_mask ?? "sem número"}
                        </p>
                        {(!d.process_id || anterior || d.em_dobro || d.conferido_tribunal || verPubs) && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 empty:hidden">
                            {!d.process_id && <span className="badge border-warn/40 bg-warn-50 text-warn-700">processo não cadastrado</span>}
                            {anterior && <span className="badge border-line bg-sunken text-muted" title="Saiu no DJEN antes de a OAB ser cadastrada aqui">anterior ao monitoramento</span>}
                            {d.em_dobro && <span className="badge border-info/30 bg-info-50 text-info">em dobro</span>}
                            {verPubs && <DobroDuvida destinatarios={pub?.destinatarios} partes={pub?.ai_json?.partes} emDobro={d.em_dobro} href={abrirEste} />}
                            {d.conferido_tribunal && <span className="badge border-brand/30 bg-brand-50 text-brand-700">conferido no tribunal</span>}
                          </div>
                        )}
                      </div>

                      {/* Rodapé do cartão: prazo sugerido e meta interna em mono, situação à direita */}
                      <div className="flex flex-wrap items-end gap-x-8 gap-y-2 border-y border-line bg-sunken/55 px-5 py-3 text-small">
                        <div>
                          <p className="eyebrow">Prazo sugerido</p>
                          <p className="mt-0.5 text-ink"><span className="font-mono text-[0.9375rem] font-semibold tabular-nums slashed-zero">{dmy(d.data_fim)}</span>{d.prazo_dias ? <span className="font-normal text-ink-2"> · {d.prazo_dias} dias {d.contagem === "corridos" ? "corridos" : "úteis"}</span> : null}</p>
                          {recesso && <p className="mt-0.5"><NotaRecesso inicio={inicioContagem} fim={d.data_fim} /></p>}
                        </div>
                        {d.meta_interna && d.meta_interna !== d.data_fim && (
                          <div title={`Meta interna: ${metaDias} ${metaDias === 1 ? "dia útil" : "dias úteis"} antes do fatal, para revisar com folga.`}>
                            <p className="eyebrow">Meta interna</p>
                            <p className="mt-0.5 font-mono text-[0.9375rem] font-semibold tabular-nums slashed-zero text-ink">{dmy(d.meta_interna)}</p>
                          </div>
                        )}
                        <SituacaoPrazo fim={d.data_fim} meta={d.meta_interna} hoje={hoje} feriados={fer(tribunalDe(d))} className="ml-auto text-ui" />
                      </div>

                      <div className="flex flex-wrap items-start gap-2 px-5 py-3.5">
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
            {totalSugeridos > sugeridos.data.length && (
              <p className="mt-3 text-small text-muted">Mostrando os {sugeridos.data.length} mais próximos. <Link href="/app/board?tab=prazos&meus=0" className="btn-link">Ver os {totalSugeridos}</Link></p>
            )}
          </section>
          ) : null}

          {/* ---------- Para ler e decidir (item 60) ---------- */}
          {verPubs && <section aria-labelledby="h-ler">
            <SectionHeader id="h-ler" title="Para ler e decidir" count={nLer ? `${nLer}${filaCheia ? "+" : ""}` : undefined}
              voice={nLer ? "Publicações sem prazo identificado. Leia o resumo e decida o que fazer." : undefined}
              action={<Link href="/app/publicacoes" className="btn-link text-small">abrir a caixa</Link>} />
            {maisAntiga && (
              <p className="-mt-1 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted">
                <span className="flex items-center gap-1.5">
                  <Clock size={13} strokeWidth={1.5} aria-hidden className="shrink-0" />
                  <span>A mais antiga saiu em <DataCurta iso={maisAntiga} ano /> ({idade(diasAte(maisAntiga, hoje) * -1)}).</span>
                </span>
              </p>
            )}
            {/* Filtro por urgência: links (?urg=) tratados no servidor, sem rolar a página. Quebra linha, não rola de lado. */}
            {mostrarFiltroUrg && (
              <nav aria-label="Filtrar por urgência" className="mb-3 flex flex-wrap gap-2">
                {filtrosUrg.map((f) => {
                  const ativo = f.id === filtroUrg;
                  return (
                    <Link key={f.rotulo} href={f.href} scroll={false} aria-current={ativo ? "true" : undefined}
                      title={!f.parcial ? undefined : f.id && (f.id === "alta" ? altaRows : mediaRows) ? `Contagem parcial: há mais de ${LIMITE_FILA} na fila` : `Contagem entre as ${LIMITE_FILA} publicações mais antigas da fila`}
                      className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-ui transition-quick ${ativo ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2 hover:bg-sunken hover:text-ink"}`}>
                      {f.rotulo}
                      <span className={`rounded-sm px-1.5 font-mono text-caption font-semibold tabular-nums ${ativo ? "bg-sheet/20" : "bg-sunken text-muted"}`}>{f.n}{f.parcial ? "+" : ""}</span>
                    </Link>
                  );
                })}
              </nav>
            )}
            {paraLer.length ? (
              <ul className="app-escada card divide-y divide-line overflow-hidden">
                {paraLer.map((p) => {
                  const dias = -diasAte(p.data_disponibilizacao, hoje);
                  return (
                    <ItemLer key={p.id} id={p.id} titulo={p.ai_title ?? p.numero_processo_mask ?? "Publicação"} podeMarcar={podeTriar}>
                      <Link href={qv(`pub:${p.id}`)} scroll={false} className="block px-5 py-4 transition-quick hover:bg-sunken/60 focus-visible:bg-sunken/60 focus-visible:outline-none">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-data text-ink-2">{p.tribunal}</span>
                          <span className="text-caption text-muted">· <DataCurta iso={p.data_disponibilizacao} /></span>
                          <span className="ml-auto flex items-center gap-2">
                            <span className={`text-caption ${dias >= 5 ? "font-semibold text-warn" : "text-muted"}`}>{idade(dias)}</span>
                            <Urgencia v={p.ai_urgencia} />
                          </span>
                        </div>
                        <p className="mt-1.5 font-semibold leading-6 text-ink">{p.ai_title ?? p.numero_processo_mask ?? "Publicação"}</p>
                        <p className="mt-0.5 line-clamp-2 text-small text-ink-2">{p.ai_status === "done" ? p.ai_summary : p.ai_status === "skipped" ? "Sem resumo automático. Leia o texto integral." : p.ai_status === "error" ? "Resumo indisponível agora. Leia o texto integral." : "Resumo em preparação…"}</p>
                        {p.ai_title && p.numero_processo_mask && <p className="mt-1 text-data text-muted">{p.numero_processo_mask}</p>}
                      </Link>
                    </ItemLer>
                  );
                })}
              </ul>
            ) : filtroUrg && nLer > 0 ? (
              <p className="card px-5 py-4 text-small text-ink-2">
                {maisFiltro
                  ? `Nenhuma publicação ${filtroUrg === "alta" ? "urgente" : "de atenção"} entre as ${LIMITE_FILA} mais antigas da fila. Pode haver outras entre as mais recentes: confira na caixa de Publicações.`
                  : filtroUrg === "alta" ? "Nenhuma publicação urgente na fila." : "Nenhuma publicação de atenção na fila."}{" "}
                <Link href={rota} scroll={false} className="btn-link inline-flex min-h-10 items-center sm:inline sm:min-h-0">Ver todas as {nLer}{mais}</Link>
              </p>
            ) : (
              <Empty title="Tudo lido" ilustracao={<CaixaEntrada size={112} />}
                action={<Link href="/app/publicacoes" className="btn-ghost">Ver a caixa</Link>}>
                Novas publicações aparecem aqui assim que saírem no DJEN.
              </Empty>
            )}
            {/* aviso de "Marcada como lida" com Desfazer (o mesmo da tela de Publicações) */}
            {podeTriar && <Toaster />}
            {nFiltro > paraLer.length && <p className="mt-3 text-small text-muted">Mostrando {paraLer.length} de {nFiltro}{maisFiltro}{filtroUrg === "alta" ? " urgentes" : filtroUrg === "media" ? " de atenção" : ""}, {filtroUrg ? "as mais antigas primeiro" : "as mais urgentes primeiro"}. {filtroUrg
              ? <>As demais aparecem aqui conforme você lê estas. <Link href="/app/publicacoes" className="btn-link">Abrir a caixa de Publicações</Link></>
              : <Link href="/app/publicacoes" className="btn-link">Ver todas</Link>}</p>}
          </section>}

          <section aria-labelledby="h-semana">
            <SectionHeader id="h-semana" title="Próximos 7 dias" count={totalSemana}
              voice={semana.length ? "Prazos confirmados e compromissos da semana, do mais próximo ao mais distante." : undefined}
              action={<Link href="/app/agenda" className="btn-link text-small">abrir a agenda</Link>} />
            {semana.length ? (
              <ul className="app-escada card divide-y divide-line overflow-hidden">
                {semana.map(({ ref, dia, prazo: d, evento: e }) => d ? (
                  <li key={ref}>
                    <Link href={qv(ref)} scroll={false} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-small transition-quick hover:bg-sunken/60">
                      <span className="badge border-danger/30 bg-danger-50 text-danger"><IconeTipo kind="prazo" />Prazo</span>
                      <span className="min-w-0 flex-1 basis-40 text-ui text-ink [overflow-wrap:anywhere] sm:truncate" title={d.title}>{d.title}</span>
                      <span className="shrink-0 text-right max-sm:w-full max-sm:text-left">
                        {d.data_fim && <span className="text-ink-2">{semanaCurta(d.data_fim)}, </span>}<VenceEm iso={d.data_fim} hoje={hoje} />
                        <SituacaoPrazo fim={d.data_fim} meta={d.meta_interna} hoje={hoje} feriados={fer(tribunalDe(d))} className="block text-caption" />
                      </span>
                    </Link>
                  </li>
                ) : e ? (
                  <li key={ref}>
                    <Link href={qv(ref)} scroll={false} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-small transition-quick hover:bg-sunken/60">
                      <span className={`badge ${tipo(e.kind).cls}`}><IconeTipo kind={e.kind} />{tipo(e.kind).label}</span>
                      <span className="min-w-0 flex-1 basis-40 text-ui text-ink [overflow-wrap:anywhere] sm:truncate" title={e.title}>{e.title}</span>
                      <span className="shrink-0 font-mono text-[0.8125rem] tabular-nums text-ink-2 max-sm:w-full">
                        {dia === hoje ? "hoje" : `${semanaCurta(dia)}, ${dm(dia)}`}{e.all_day ? (dia === hoje ? " · dia inteiro" : "") : ` · ${hmBR(e.starts_at)}`}
                      </span>
                    </Link>
                  </li>
                ) : null)}
              </ul>
            ) : (
              <Empty title="Semana livre" ilustracao={<Calendario size={112} />}
                action={<Link href="/app/agenda?novo=1#novo" className="btn-ghost">Pôr algo na agenda</Link>}>
                Nenhum prazo confirmado nem compromisso nos próximos 7 dias.
              </Empty>
            )}
            {maisNaSemana && <p className="mt-3 text-small text-muted">Mostrando {cortesSemana}, os mais próximos de cada tipo: os últimos dias da lista podem estar incompletos. <Link href="/app/agenda?visao=lista" className="btn-link">Ver todos na Agenda</Link></p>}
          </section>
        </div>

        <aside className="min-w-0 space-y-5">
          {/* ---------- Seu dia (item 61) ---------- */}
          <section className="card p-5" aria-labelledby="h-seu-dia">
            <h2 id="h-seu-dia" className="text-title-3 text-ink">Seu dia</h2>
            {meusEv.length || meusFatais.length || tarefas.length ? (
              <ul className="mt-2 space-y-1 text-small">
                {meusFatais.map((d) => (
                  <li key={d.id}>
                    <Link href={qv(`prazo:${d.id}`)} scroll={false} className="flex min-h-10 items-start gap-2 py-1.5 hover:underline">
                      <IconeTipo kind="prazo" size={15} className="mt-0.5 text-danger" />
                      <span className="min-w-0 flex-1"><span className="block text-ui text-ink [overflow-wrap:anywhere]" title={d.title}>{d.title}</span><span className="text-caption font-medium text-danger">vence {quandoVence(d.data_fim, hoje)}</span></span>
                    </Link>
                  </li>
                ))}
                {meusEv.map((e) => (
                  <li key={e.id}>
                    <Link href={qv(`evento:${e.id}`)} scroll={false} className="flex min-h-10 items-start gap-2 py-1.5 hover:underline">
                      <IconeTipo kind={e.kind} size={15} className="mt-0.5 text-ink-2" />
                      <span className="min-w-0 flex-1"><span className="block text-ui text-ink [overflow-wrap:anywhere]" title={e.title}>{e.title}</span><span className="text-caption tabular-nums text-muted">{tipo(e.kind).label} · {e.all_day ? "dia inteiro" : `${hmBR(e.starts_at)}${e.ends_at ? `–${hmBR(e.ends_at)}` : ""}`}</span></span>
                    </Link>
                  </li>
                ))}
                {tarefas.map((t) => (
                  <li key={t.id}>
                    <Link href={`/app/board?tab=tarefas&card=t.${t.id}`} className="flex min-h-10 items-start gap-2 py-1.5 hover:underline">
                      <ListTodo size={15} aria-hidden className="mt-0.5 shrink-0 text-ink-2" />
                      <span className="min-w-0 flex-1"><span className="block text-ink [overflow-wrap:anywhere]" title={t.title}>{t.title}</span><span className={`text-caption tabular-nums ${t.due_date < hoje ? "text-danger" : "text-muted"}`}>{t.due_date < hoje ? `tarefa atrasada desde ${dm(t.due_date)}` : "tarefa para hoje"}</span></span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-small text-muted">Nada com você hoje. <Link href="/app/agenda?novo=1#novo" className="btn-link text-small">Marcar compromisso</Link></p>
            )}
            {podeTarefa && <AnotarTarefa hoje={hoje} userId={user.id} />}
            {outrosFatais.length > 0 && (
              <div className="mt-4 border-t border-line pt-3">
                <h3 className="eyebrow mb-1">No escritório: fatais de hoje e do próximo dia útil</h3>
                <ul className="text-small">
                  {outrosFatais.slice(0, 8).map((d) => (
                    <li key={d.id}>
                      <Link href={qv(`prazo:${d.id}`)} scroll={false} className="flex min-h-10 flex-col justify-center py-1 hover:underline">
                        <span className="text-ink [overflow-wrap:anywhere]" title={d.title}>{d.title}</span>
                        <span className="text-caption text-muted">{d.assigned_to ? nomes.get(d.assigned_to) ?? "—" : "sem responsável"} · {quandoVence(d.data_fim, hoje)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                {(outrosFatais.length > 8 || fataisCortados) && <p className="mt-1 text-caption text-muted">{fataisCortados
                  ? <>{outrosFatais.length > 8 ? `e pelo menos mais ${outrosFatais.length - 8}.` : "Pode haver mais."} <Link href="/app/agenda?visao=lista" className="btn-link text-caption">Ver na Agenda</Link></>
                  : `e mais ${outrosFatais.length - 8}.`}</p>}
              </div>
            )}
          </section>

          <section className="card p-5" aria-labelledby="h-djen">
            <h2 id="h-djen" className="flex items-center gap-2 text-title-3 text-ink"><RefreshCw size={17} strokeWidth={1.5} aria-hidden className="text-brand" />Captura do DJEN</h2>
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
                    <span className="text-data text-ink">{rotuloOab(o.uf, o.number)}</span>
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
            <p className="mt-2 flex flex-wrap items-center gap-x-1 text-caption text-muted lg:block">
              <span>Busca automática diária. Busca manual em</span>{" "}
              <Link href="/app/escritorio?parte=captura" className="inline-flex min-h-10 items-center font-medium text-ink-2 underline underline-offset-2 hover:text-ink lg:inline lg:min-h-0">Escritório › Captura</Link>
            </p>
          </section>

          {/* ---------- Primeiros passos (item 62) ---------- */}
          {mostrarPassos && (
            <section className="card p-5" aria-labelledby="h-passos">
              <div className="flex items-baseline justify-between gap-2">
                <h2 id="h-passos" className="text-title-3 text-ink">Primeiros passos</h2>
                <span className="text-data text-muted">{feitos} de {passos.length}</span>
              </div>
              <div className="mt-2 h-1.5 rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={passos.length} aria-valuenow={feitos} aria-label="Primeiros passos concluídos">
                <div className="h-1.5 rounded-full bg-brand" style={{ width: `${(feitos / passos.length) * 100}%` }} />
              </div>
              <ul className="mt-3 space-y-3 text-small">
                {passos.map((s) => {
                  const icone = s.estado === "feito" ? <CheckCircle2 size={16} aria-hidden className="mt-0.5 shrink-0 text-brand" /> : s.estado === "aguardando" ? <Clock size={16} aria-hidden className="mt-0.5 shrink-0 text-muted" /> : <Circle size={16} aria-hidden className="mt-0.5 shrink-0" />;
                  const texto = (
                    <span className="min-w-0">
                      <span className={s.estado === "feito" ? "line-through" : "text-ui text-ink"}>{s.label}</span>
                      <span className="sr-only"> ({s.estado === "feito" ? "feito" : s.estado === "aguardando" ? "aguardando" : "a fazer"})</span>
                      {s.estado !== "feito" && <span className="mt-0.5 block text-caption text-muted">{s.estado === "aguardando" ? motivoAguardando(s.key) : s.detalhe}</span>}
                    </span>
                  );
                  // Passo a fazer: o botão próprio do passo ("Cadastrar a OAB", "Ver como instalar"…) e, se houver, o link extra.
                  if (s.estado === "a_fazer") return (
                    <li key={s.key} className="flex items-start gap-2">
                      {icone}
                      <div className="min-w-0">
                        {texto}
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                          {s.acao === "instalar"
                            ? <><InstalarApp className="btn-brand px-3 py-1 text-small" compacto /><VerComoInstalar className="btn-ghost px-3 py-1 text-small" /></>
                            : <Link href={s.href} scroll={s.href.startsWith(rota) ? false : undefined} className="btn-ghost px-3 py-1 text-small">{s.cta}</Link>}
                          {s.extra && <Link href={s.extra.href} className="btn-link text-small">{s.extra.label}</Link>}
                        </div>
                      </div>
                    </li>
                  );
                  return (
                    <li key={s.key}>
                      <Link href={s.href} scroll={s.href.startsWith(rota) ? false : undefined} className={`flex items-start gap-2 ${s.estado === "feito" ? "text-muted" : "hover:underline"}`}>
                        {icone}{texto}
                      </Link>
                    </li>
                  );
                })}
              </ul>
              <ActionButton action={setStepsHidden.bind(null, true)} className="btn-link mt-3 text-small font-medium text-muted"
                title="Some daqui e da barra lateral. Para ver de novo: menu ?, Primeiros passos.">Ocultar primeiros passos</ActionButton>
            </section>
          )}

          {/* ---------- Leve com você (item 63) ---------- */}
          {celularPendente && !mostrarBoasVindas && !passosOcultos && prefs?.leve_oculto !== true && (
            <section className="card p-5" aria-labelledby="h-celular">
              <div className="flex items-start justify-between gap-2">
                <h2 id="h-celular" className="flex items-center gap-2 text-title-3 text-ink"><Smartphone size={17} strokeWidth={1.5} aria-hidden className="text-brand" />Leve com você</h2>
                <ActionButton action={ocultarLeveComVoce} className="btn-link text-small font-medium text-muted" title="Some daqui. Dá para instalar depois pelo menu ?, Instalar no celular.">Agora não</ActionButton>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2"><InstalarApp className="btn-brand px-3 py-1.5 text-small" /><VerComoInstalar className="btn-ghost px-3 py-1.5 text-small" /></div>
              <p className="mt-2 text-small text-ink-2">Aponte a câmera do celular para o código ou envie o endereço para você. No celular, escolha &quot;Adicionar à tela de início&quot; e ative os avisos para receber o lembrete do prazo na véspera.</p>
              <div className="mt-3 hidden justify-center sm:flex">
                <QrCode text={appUrl("/app/hoje")} label={`Código QR com o endereço ${appUrl("/app/hoje")}`} className="size-36 rounded-lg border border-line" />
              </div>
              <div className="mt-3"><CopiarLink url={appUrl("/app/hoje")} /></div>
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
