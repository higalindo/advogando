import { corrigirCaixaAlta } from "@/lib/texto-caixa";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { CalendarPlus, ChevronDown, ExternalLink, Landmark, Mail, Phone } from "lucide-react";
import { requireOffice, officeHasAccess } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { hojeBR } from "@/lib/sync";
import { calendarioContagem, escoposFeriados } from "@/lib/cnj";
import { VenceEm, SectionHeader, dmy, diaBR, IconeEvento, TIPO_EVENTO } from "@/components/app/bits";
import { SeloPrazo, Etiqueta, corDaArea } from "../visual";
import { VoltarLista } from "../voltar-lista";
import { LinhaDoTempo, type ItemLinha, type ContatoCliente } from "./linha-do-tempo";
import { CalendarioSelo } from "../novo-form";
import { areaLabel, faseLabel, nomeNorm, poloPalavra, iaProcessoLigada, tituloProcesso, papelLabel, papelDoPolo, nomeExibicao, type Polo } from "../dados";
import { membrosDoEscritorio } from "../membros";
import { PartesDoProcesso, type ParteFicha } from "./partes";
import { FichaAcoes } from "./acoes";
import { DespesasDoProcesso } from "@/components/app/financeiro/despesas-do-processo";
import { consultaTribunalUrl } from "./consulta-tribunal";
import { CopiarNumero, BuscarNoTribunal, InformarValor, Detalhes, MenuProcesso } from "./cabecalho";
import { TrilhaFases } from "./trilha-fases";
import { NovaTarefa } from "./nova-tarefa";
import { ResumoIACard, SugestoesCard } from "./resumo-ia";
import { DocumentosDoProcesso, type DocFicha } from "./documentos";
import { AvisoParado } from "./aviso-parado";
import { canalLiberado } from "../../clientes/regras";
import { classificarMovimento, movimentoPrincipal } from "@/lib/movimentos";
import { avisoDatajud, isStatusDatajud, statusPeloRegistro, type StatusDatajud } from "@/lib/datajud-regras";
import { datajudAlias, datajudDisponivel } from "@/lib/datajud";
import { AvisoDatajudCard, ROTULO_STATUS_DATAJUD } from "./aviso-datajud";
import type { ResumoIA } from "../../../_actions/processos";
import { BotaoExplicarCliente, HistoricoExplicacoes } from "@/components/app/explicar-cliente/servidor";
import { ehPublicacaoExterna, lerExterna, rotuloOrigemExterna, rotuloFonte } from "@/lib/intimacao-externa";

export const metadata: Metadata = { title: "Processo" };
// "Buscar publicações" consulta o DJEN dentro da server action (até ~40 s).
export const maxDuration = 120;

type Pub = {
  id: string; ai_title: string | null; ai_summary: string | null; ai_urgencia: string | null; data_disponibilizacao: string; status: string;
  ativo?: boolean | null; meio?: string | null; motivo_cancelamento?: string | null; tipo_documento?: string | null; link?: string | null; created_at?: string | null;
  hash?: string | null; ai_json?: unknown;
  tipo_comunicacao?: string | null; ai_ato?: string | null; orgao?: string | null; categoria?: string | null; texto?: string | null;
};
/** Data mostrada da publicação: na intimação colada, a data que a pessoa informou (ciência ou Diário). */
const dataDaPub = (x: Pub) => (ehPublicacaoExterna(x) ? lerExterna(x.ai_json)?.data_informada : null) ?? x.data_disponibilizacao.slice(0, 10);
type Parte = { id: string; nome: string; polo: Polo; documento: string | null; client_id: string | null; origem: string; papel?: string | null };

/** Iniciais do nome (até 2 letras) para o avatar do responsável. */
const iniciais = (nome: string) => {
  const p = nome.trim().split(/\s+/).filter((x) => !/^(d[aeo]s?|e)$/i.test(x));
  return ((p[0]?.[0] ?? "") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase() || "?";
};

/** Trecho do texto original da publicação: espaços normalizados e corte em ~420 caracteres (feito aqui, no servidor). */
const TRECHO_MAX = 420;
const cortarTrecho = (texto: string | null | undefined) => {
  const t = (texto ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= TRECHO_MAX) return t;
  const c = t.slice(0, TRECHO_MAX);
  const esp = c.lastIndexOf(" ");
  return `${(esp > TRECHO_MAX - 60 ? c.slice(0, esp) : c).trimEnd()}…`;
};
/** Só as publicações mais recentes levam o trecho, para a página não pesar. */
const PUBS_COM_TRECHO = 60;

/** Grau/instância em palavras (código do DataJud). */
const GRAU_LABEL: Record<string, string> = {
  G1: "1º grau", G2: "2º grau", JE: "Juizado especial", TR: "Turma recursal", SUP: "Tribunal superior",
  TRU: "Turma regional de uniformização", TNU: "Turma nacional de uniformização",
};

/** ai_json.ato (texto livre da IA), quando houver. */
const atoDoJson = (j: unknown) => {
  const a = j && typeof j === "object" && !Array.isArray(j) ? (j as { ato?: unknown }).ato : null;
  return typeof a === "string" && a.trim() ? a.trim() : null;
};

const STATUS_LABEL: Record<string, string> = { ativo: "Ativo", suspenso: "Suspenso", arquivado: "Arquivado" };

/** Registros do histórico (activity_log) em palavras. */
const ACAO_LABEL: Record<string, string> = {
  "process.created": "Processo cadastrado",
  "process.batch_created": "Processo cadastrado em lote",
  "process.updated": "Dados do processo alterados",
  "process.area": "Área alterada",
  "process.etapa": "Fase alterada",
  "process.party_added": "Parte incluída",
  "process.party_removed": "Parte removida",
  "process.parties_saved": "Partes atualizadas",
  "process.client_from_party": "Cliente ligado pela parte",
  "process.djen_lookup": "Dados completados pelo DJEN",
  "process.ai_suggest": "IA sugeriu dados",
  "process.ai_applied": "Sugestões da IA aplicadas",
  "process.ai_etapas": "IA sugeriu a fase",
  "process.document_added": "Documento enviado",
  "process.document_removed": "Documento apagado",
  "process.responsible": "Responsável trocado",
  "process.parado_silenciado": "Aviso de processo parado silenciado ou reativado",
};

const ABAS_DETALHE = [
  ["geral", "Visão geral"],
  ["prazos", "Prazos e tarefas"],
  ["partes", "Partes"],
  ["documentos", "Documentos"],
  ["financeiro", "Financeiro"],
] as const;
type AbaDetalhe = (typeof ABAS_DETALHE)[number][0];

/** Andamentos de rotina (somem com "Só o principal"). */
const ANDAMENTO_MENOR = /juntada|conclus|remetid|remessa|recebid|certid|expedi|decorrid|publicad|disponibiliz|mero expediente|ato ordinat/i;

const horaBR = (ts: string) => new Date(ts).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

export default async function ProcessoDetalhe({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const abaSp = typeof sp.aba === "string" ? sp.aba : "";
  const aba: AbaDetalhe = (ABAS_DETALHE.find(([k]) => k === abaSp)?.[0]) ?? "geral";
  const feitas = sp.feitas === "1";

  const ctx = await requireOffice();
  const { supabase, office, user } = ctx;
  // cliente.ver / pub.ver (sócio sempre vê): sem a permissão, nomes de clientes e publicações não aparecem aqui.
  const socioCtx = ctx.role === "owner" || ctx.role === "admin";
  const [verClientes, verPubs, podeEditar, podeExcluir, podeTarefa, docEnviar, docGerirOutros, podeLigarCliente] = await Promise.all([
    socioCtx || can(ctx, "cliente.ver"),
    socioCtx || can(ctx, "pub.ver"),
    can(ctx, "processo.editar"),
    can(ctx, "processo.excluir"),
    can(ctx, "tarefa.editar"),
    can(ctx, "documento.enviar"),
    can(ctx, "documento.gerir_outros"),
    can(ctx, "processo.cliente"),
  ]);
  let { data: p } = await supabase.from("processes").select("*, clients(id, name, phone, email)").eq("id", id).eq("office_id", office.id).maybeSingle();
  if (!p) ({ data: p } = await supabase.from("processes").select("*, clients(id, name)").eq("id", id).eq("office_id", office.id).maybeSingle());
  if (!p) notFound();

  // Registra a visita (base do "Novidades"); só com acesso de escrita e fora da visualização por função.
  const emPreview = "preview" in ctx && !!(ctx as { preview?: unknown }).preview;
  if (!emPreview && officeHasAccess(office as { status: string; trial_ends_at: string | null })) {
    await supabase.from("process_visits").upsert({ office_id: office.id, process_id: id, user_id: user.id, seen_at: new Date().toISOString() }, { onConflict: "process_id,user_id" })
      .then(() => null, () => null);
  }

  // Do mais completo ao mínimo: sem alguma coluna (migração pendente), tenta o nível seguinte.
  // "texto" é o inteiro teor (só vira trecho cortado aqui no servidor); categoria vem de 20261206000003.
  const PUB_COLS = [
    "id, ai_title, ai_summary, ai_urgencia, data_disponibilizacao, status, ativo, meio, motivo_cancelamento, tipo_documento, link, created_at, hash, ai_json, tipo_comunicacao, ai_ato, orgao, categoria, texto",
    "id, ai_title, ai_summary, ai_urgencia, data_disponibilizacao, status, ativo, meio, motivo_cancelamento, tipo_documento, link, created_at, hash, ai_json, tipo_comunicacao, ai_ato, orgao, texto",
    "id, ai_title, ai_summary, ai_urgencia, data_disponibilizacao, status, ativo, meio, motivo_cancelamento, tipo_documento, link, created_at, hash, ai_json",
    "id, ai_title, ai_summary, ai_urgencia, data_disponibilizacao, status, link, created_at, hash, ai_json",
  ];
  const pubsQuery = (nivel: number) => supabase.from("publications").select(PUB_COLS[nivel] as "*")
    .eq("office_id", office.id).eq("process_id", id).order("data_disponibilizacao", { ascending: false }).limit(51);
  // O texto integral só é lido na visão geral (trecho na linha do tempo).
  const nivelPubs = aba === "geral" ? 0 : 2;
  const escopos = escoposFeriados(p.tribunal);
  const contagensP = Promise.all(escopos.map((s) =>
    supabase.from("holidays").select("day", { count: "exact", head: true }).eq("scope", s).then((r) => r.count ?? 0)));
  const hoje = hojeBR();
  const [pubsRes, { data: dlsRaw }, { data: clients }, contagens, partesRes, membros, { data: evsRaw }, tasksRes, notasRes, docsRes, criadoRes] = await Promise.all([
    verPubs ? pubsQuery(nivelPubs) : Promise.resolve({ data: [] as Pub[], error: null }),
    supabase.from("deadlines").select("id, title, data_fim, meta_interna, status, publication_id").eq("office_id", office.id).eq("process_id", id)
      .neq("status", "descartado").order("data_fim", { ascending: false }).limit(100),
    verClientes
      ? supabase.from("clients").select("id, name").eq("office_id", office.id).order("name").limit(1000)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    contagensP,
    supabase.from("process_parties").select("*").eq("office_id", office.id).eq("process_id", id).order("polo").order("nome").limit(200),
    membrosDoEscritorio(supabase, office.id, user.id),
    supabase.from("events").select("id, title, kind, starts_at, all_day").eq("office_id", office.id).eq("process_id", id)
      .gte("starts_at", `${hoje}T00:00:00-03:00`).order("starts_at").limit(12),
    supabase.from("tasks").select("id, title, col, due_date, done_at, assigned_to, archived_at").eq("office_id", office.id).eq("process_id", id)
      .is("archived_at", null).order("due_date", { ascending: true, nullsFirst: false }).limit(100),
    supabase.from("process_notes").select("id, body, created_by, created_at").eq("office_id", office.id).eq("process_id", id).order("created_at", { ascending: false }).limit(200),
    supabase.from("process_documents").select("id, name, size_bytes, created_at, created_by").eq("office_id", office.id).eq("process_id", id).order("created_at", { ascending: false }).limit(300),
    supabase.from("activity_log").select("user_id, created_at").eq("office_id", office.id).eq("entity", "process").eq("entity_id", id)
      .in("action", ["process.created", "process.batch_created"]).order("created_at").limit(1),
  ]);
  const eventos = (evsRaw ?? []) as { id: string; title: string; kind: string; starts_at: string; all_day: boolean }[];
  const todasTarefas = (tasksRes.error ? [] : tasksRes.data ?? []) as { id: string; title: string; col: string; due_date: string | null; done_at: string | null; assigned_to: string | null }[];
  const tarefasAbertas = todasTarefas.filter((t) => t.col !== "feito" && !t.done_at);

  let pubsData: unknown = pubsRes.data;
  if (pubsRes.error) {
    pubsData = null;
    for (let n = nivelPubs + 1; n < PUB_COLS.length; n++) {
      const r = await pubsQuery(n);
      if (!r.error) { pubsData = r.data; break; }
    }
  }
  // Lê uma a mais só para saber se há publicações além das 50 mostradas.
  const pubsLidas = (pubsData ?? []) as Pub[];
  const pubsCortadas = pubsLidas.length > 50;
  const pubs = pubsLidas.slice(0, 50);
  const comFeriados = escopos.filter((_, i) => (contagens[i] ?? 0) > 0);
  const cal = calendarioContagem(p.tribunal, comFeriados);
  const dls = ((dlsRaw ?? []) as { id: string; title: string; data_fim: string | null; meta_interna: string | null; status: string; publication_id: string | null }[]).filter((d) => d.status !== "cancelado");
  const nomeMembro = new Map(membros.map((m) => [m.id, m.nome]));
  const quem = (uid: string | null | undefined) => (uid ? (uid === user.id ? "você" : nomeMembro.get(uid) ?? "alguém que saiu da equipe") : null);

  // ---------- Cliente e partes ----------
  const clienteReal = p.clients as { id: string; name: string; phone?: string | null; email?: string | null } | null;
  const clientId = ((p.client_id as string | null) ?? clienteReal?.id) || null;
  const cliente = !verClientes
    ? (clientId ? { id: clientId, name: "Cliente vinculado (sem acesso ao cadastro)" } : null)
    : clienteReal;
  const listaClientes = verClientes ? (clients ?? []) as { id: string; name: string }[] : cliente ? [{ id: cliente.id, name: cliente.name }] : [];
  const porNome = new Map((verClientes ? listaClientes : []).map((c) => [nomeNorm(c.name), c] as [string, { id: string; name: string }]));
  const partesRaw = (partesRes.data ?? []) as Parte[];
  const partes: ParteFicha[] = partesRaw.map((x) => ({
    id: x.id, nome: x.nome, polo: x.polo, documento: x.documento, client_id: x.client_id, origem: x.origem, papel: x.papel ?? null,
    igual: porNome.get(nomeNorm(x.nome)) ?? null,
  }));
  // Resumo das partes na visão geral, por polo (mesmos rótulos da aba Partes; terceiros entram em "Outros").
  const gruposPartes = [
    { rotulo: "Polo ativo", lista: partes.filter((x) => x.polo === "ativo") },
    { rotulo: "Polo passivo", lista: partes.filter((x) => x.polo === "passivo") },
    { rotulo: "Outros", lista: partes.filter((x) => x.polo !== "ativo" && x.polo !== "passivo") },
  ].filter((g) => g.lista.length > 0);
  // Canais bloqueados pelo titular (LGPD, aba Privacidade) e "não contatar": o aviso não oferece esse canal.
  // canais_bloqueados é de 20261210000600_1; sem a coluna, lê só preferred_channel.
  let lgpd: { canais_bloqueados?: unknown; preferred_channel?: string | null } = {};
  if (verClientes && clienteReal) {
    const rb = await supabase.from("clients").select("canais_bloqueados, preferred_channel").eq("id", clienteReal.id).eq("office_id", office.id).maybeSingle();
    const rp = rb.error ? await supabase.from("clients").select("preferred_channel").eq("id", clienteReal.id).eq("office_id", office.id).maybeSingle() : null;
    lgpd = ((rp ? rp.data : rb.data) ?? {}) as typeof lgpd;
  }
  const contato: ContatoCliente = verClientes && clienteReal
    ? { id: clienteReal.id, nome: clienteReal.name, telefone: clienteReal.phone ?? null, email: clienteReal.email ?? null,
        whatsapp: canalLiberado("whatsapp", lgpd), emailLiberado: canalLiberado("email", lgpd) } : null;

  const numero = String(p.numero_mask ?? p.numero);
  // Mesma ordem da visão process_overview (parte cliente primeiro, depois a mais antiga): o título bate com a lista.
  const paraTitulo = [...partesRaw].sort((a, b) =>
    Number(!!b.client_id) - Number(!!a.client_id)
    || String((a as { created_at?: string }).created_at ?? "").localeCompare(String((b as { created_at?: string }).created_at ?? ""))
    || a.nome.localeCompare(b.nome));
  const titulo = tituloProcesso(p.nome_curto as string | null, paraTitulo);
  const origem = (p.campos_origem ?? {}) as Record<string, string>;
  const responsavel = membros.find((m) => m.id === p.responsible_id);
  const iaEscritorio = iaProcessoLigada(office);
  const area = areaLabel(p.area), fase = faseLabel(p.etapa);
  const pendentes = dls.filter((d) => d.status === "sugerido" || d.status === "confirmado");
  const novasPubs = pubs.filter((x) => x.status === "nova" && x.ativo !== false);
  const consulta = consultaTribunalUrl(p.tribunal as string | null);
  const criadoPor = quem((p.created_by as string | null | undefined) ?? (criadoRes.data?.[0]?.user_id as string | null | undefined));
  const criadoEm = (p.created_at as string | null) ?? (criadoRes.data?.[0]?.created_at as string | undefined) ?? null;
  const notasOk = !notasRes.error;
  const docsOk = !docsRes.error;
  const docs: DocFicha[] = ((docsRes.data ?? []) as { id: string; name: string; size_bytes: number; created_at: string; created_by: string | null }[])
    .map((d) => ({ id: d.id, name: d.name, size_bytes: Number(d.size_bytes) || 0, created_at: d.created_at, autor: quem(d.created_by),
      apagavel: docGerirOutros || (docEnviar && d.created_by === user.id) }));

  const dadosFicha = {
    status: String(p.status ?? "ativo"), client_id: cliente?.id ?? null, polo: (p.polo as string | null) ?? null, notes: (p.notes as string | null) ?? "",
    tribunal: (p.tribunal as string | null) ?? null, classe: (p.classe as string | null) ?? null, orgao: (p.orgao as string | null) ?? null,
    area: (p.area as string | null) ?? null, fase: (p.etapa as string | null) ?? null,
    valor_causa_cents: typeof p.valor_causa_cents === "number" ? p.valor_causa_cents : null, responsible_id: (p.responsible_id as string | null) ?? null,
    nome_curto: (p.nome_curto as string | null) ?? "",
  };

  const abaHref = (k: AbaDetalhe) => (k === "geral" ? `/app/processos/${id}` : `/app/processos/${id}?aba=${k}`);
  const lancarPrazo = `/app/agenda?novo=prazo&proc=${id}#novo`;
  const tarefaProps = { processId: id, clientId: clientId, membros, userId: user.id, responsavelPadrao: (p.responsible_id as string | null) ?? null, hoje };

  // ---------- Linha do tempo (só na visão geral) ----------
  const itens: ItemLinha[] = [];
  const avisosLinha: string[] = [];
  let ultimoAndamento: string | null = null;
  let grauAtual: string | null = (typeof p.grau === "string" && p.grau.trim()) ? p.grau.trim() : null;
  if (aba === "geral") {
    const [movsRes, evsTodosRes, tasksTodasRes, logRes] = await Promise.all([
      supabase.from("process_movements").select("id, codigo, nome, descricao, data_hora, grau, orgao").eq("office_id", office.id).eq("process_id", id)
        .order("data_hora", { ascending: false }).limit(300),
      supabase.from("events").select("id, title, kind, starts_at, all_day").eq("office_id", office.id).eq("process_id", id)
        .order("starts_at", { ascending: false }).limit(200),
      supabase.from("tasks").select("id, title, col, due_date, created_at, done_at, archived_at").eq("office_id", office.id).eq("process_id", id)
        .order("created_at", { ascending: false }).limit(200),
      supabase.from("activity_log").select("id, action, user_id, created_at").eq("office_id", office.id).eq("entity", "process").eq("entity_id", id)
        .order("created_at", { ascending: false }).limit(200),
    ]);
    const movs = (movsRes.error ? [] : movsRes.data ?? []) as { id: string; codigo: number | null; nome: string; descricao: string | null; data_hora: string; grau: string | null; orgao: string | null }[];
    ultimoAndamento = movs[0]?.data_hora ?? null;
    grauAtual ??= movs.find((m) => m.grau)?.grau ?? null;
    // Publicações que já viraram prazo (a situação "Prazo lançado" tem prioridade sobre o status da caixa)
    const comPrazo = new Set(dls.map((d) => d.publication_id).filter((v): v is string => !!v));
    const SITUACAO_PUB: Record<string, NonNullable<ItemLinha["situacao"]>> = {
      nova: { rotulo: "Aberta na caixa", tom: "brand" },
      lida: { rotulo: "Lida", tom: "muted" },
      arquivada: { rotulo: "Sem providência", tom: "muted" },
      descartada: { rotulo: "Descartada", tom: "muted" },
    };
    pubs.forEach((x, i) => {
      const cancelada = x.ativo === false;
      const selos: NonNullable<ItemLinha["selos"]> = [];
      if (cancelada) selos.push({ texto: "Cancelada no DJEN", tom: "danger" });
      else if (x.ai_urgencia === "alta") selos.push({ texto: "Urgente", tom: "danger" });
      // "Nova" virou a situação "Aberta na caixa" (campo situacao), para não repetir.
      if (x.meio === "E") selos.push({ texto: "Edital", tom: "info" });
      // Intimação colada (PJe, eproc…): não tem certidão no DJEN e a data é a informada pela pessoa
      const externa = ehPublicacaoExterna(x);
      const infoExterna = externa ? lerExterna(x.ai_json) : null;
      if (externa) selos.push({ texto: rotuloOrigemExterna(infoExterna?.fonte), tom: "info" });
      const links: NonNullable<ItemLinha["links"]> = externa ? [] : [{ rotulo: "Certidão do CNJ", href: `/api/publicacoes/${x.id}/certidao` }];
      if (x.link && /^https:\/\//i.test(x.link)) links.push({ rotulo: "Documento no tribunal", href: x.link, externo: true });
      const resumoPub = x.ai_summary?.trim() || null;
      const textoTrecho = i < PUBS_COM_TRECHO ? cortarTrecho(x.texto) : "";
      itens.push({
        id: x.id, tipo: "publicacao", quando: dataDaPub(x), titulo: x.ai_title ?? x.tipo_documento ?? "Publicação",
        // O resumo da IA vai em resumoPub; detalhe fica só para o motivo do cancelamento.
        detalhe: cancelada && x.motivo_cancelamento ? `Motivo: ${x.motivo_cancelamento}` : null,
        href: `/app/publicacoes/${x.id}`, selos, riscado: cancelada,
        links, avisar: !cancelada && verClientes,
        fonte: externa ? rotuloFonte(infoExterna?.fonte ?? "outro") : "DJEN",
        ato: x.ai_ato?.trim() || atoDoJson(x.ai_json) || x.tipo_comunicacao?.trim() || null,
        situacao: comPrazo.has(x.id) ? { rotulo: "Prazo lançado", tom: "success" } : SITUACAO_PUB[x.status] ?? null,
        resumoPub,
        trecho: textoTrecho ? { orgao: x.orgao?.trim() || null, texto: textoTrecho } : null,
        abrirHref: `/app/publicacoes/${x.id}`,
      });
    });
    for (const m of movs) {
      const extra = m.descricao && m.descricao !== m.nome ? m.descricao : null;
      // Tipo pela TPU do CNJ (nome e código), sem IA: etiqueta e filtro na linha do tempo
      const mov = classificarMovimento({ codigo: m.codigo, nome: m.nome, descricao: m.descricao, grau: m.grau });
      itens.push({
        id: m.id, tipo: "andamento", quando: m.data_hora, comHora: true, titulo: m.nome,
        detalhe: [extra, m.orgao, m.grau ? `grau ${m.grau}` : null].filter(Boolean).join(" · ") || null,
        selos: [{ texto: "DataJud", tom: "info" }], mov,
        principal: movimentoPrincipal(mov) || (mov === "outro" && !ANDAMENTO_MENOR.test(m.nome)),
      });
    }
    for (const d of dls) {
      if (!d.data_fim) continue;
      itens.push({
        id: d.id, tipo: "prazo", quando: d.data_fim, titulo: d.title,
        detalhe: d.meta_interna && d.meta_interna !== d.data_fim ? `Meta interna ${dmy(d.meta_interna)}` : null,
        href: d.publication_id ? `/app/publicacoes/${d.publication_id}` : null,
        selos: [d.status === "cumprido" ? { texto: "Cumprido", tom: "muted" } : d.status === "sugerido" ? { texto: "A confirmar", tom: "warn" } : { texto: "Confirmado", tom: "brand" }],
      });
    }
    for (const e of (evsTodosRes.error ? [] : evsTodosRes.data ?? []) as { id: string; title: string; kind: string; starts_at: string; all_day: boolean }[]) {
      itens.push({
        id: e.id, tipo: "evento", quando: e.all_day ? diaBR(e.starts_at) : e.starts_at, comHora: !e.all_day, titulo: e.title,
        detalhe: (TIPO_EVENTO[e.kind] ?? TIPO_EVENTO.outro).label, href: `/app/agenda?v=dia&d=${diaBR(e.starts_at)}`,
      });
    }
    for (const t of (tasksTodasRes.error ? [] : tasksTodasRes.data ?? []) as { id: string; title: string; col: string; due_date: string | null; created_at: string; done_at: string | null; archived_at: string | null }[]) {
      const feita = t.col === "feito" || !!t.done_at;
      itens.push({
        id: t.id, tipo: "tarefa", quando: feita && t.done_at ? t.done_at : t.due_date ?? t.created_at, comHora: false, titulo: t.title,
        detalhe: feita ? "Concluída" : t.due_date ? `Para ${dmy(t.due_date)}` : "Sem data",
        href: `/app/board?tab=tarefas&card=t.${t.id}`,
        selos: t.archived_at ? [{ texto: "Arquivada", tom: "muted" }] : feita ? [{ texto: "Feita", tom: "brand" }] : undefined,
        principal: !feita && !t.archived_at,
      });
    }
    for (const n of (notasOk ? notasRes.data ?? [] : []) as { id: string; body: string; created_by: string | null; created_at: string }[]) {
      itens.push({
        id: n.id, tipo: "nota", quando: n.created_at, comHora: true, titulo: n.body, autor: quem(n.created_by),
        apagavel: n.created_by === user.id || socioCtx,
      });
    }
    for (const a of (logRes.error ? [] : logRes.data ?? []) as { id: number; action: string; user_id: string | null; created_at: string }[]) {
      itens.push({
        id: String(a.id), tipo: "registro", quando: a.created_at, comHora: true, titulo: ACAO_LABEL[a.action] ?? "Alteração no processo",
        detalhe: a.user_id ? `Por ${quem(a.user_id)}` : null, principal: false,
      });
    }
    if (!verPubs) avisosLinha.push("Sua função não permite ver publicações; elas não aparecem aqui.");
    if (pubsCortadas) avisosLinha.push("Aqui aparecem as 50 publicações mais recentes deste processo. As anteriores estão em Publicações.");
    if (movsRes.error) avisosLinha.push("Os andamentos do DataJud aparecem aqui depois da atualização do banco.");
  }

  // ---------- Situação da consulta ao DataJud (aviso de processo sem dados) ----------
  const checadoEm = (p.datajud_checked_at as string | null | undefined) ?? null;
  const temIndiceDatajud = !!datajudAlias(p.tribunal as string | null, numero);
  let fonteComErroDepois = false;
  if (checadoEm && temIndiceDatajud && aba === "geral") {
    // tribunal_reads: legível por qualquer usuário autenticado (sem dado de escritório)
    const trib = String(p.tribunal ?? "").trim().toUpperCase();
    const { data: leituras } = await supabase.from("tribunal_reads").select("tribunal, last_ok_at, last_error_at")
      .eq("fonte", "datajud").in("tribunal", ["*", trib]);
    fonteComErroDepois = ((leituras ?? []) as { tribunal: string; last_ok_at: string | null; last_error_at: string | null }[])
      .some((l) => !!l.last_error_at && l.last_error_at > checadoEm && (!l.last_ok_at || l.last_error_at > l.last_ok_at));
  }
  const avisoDj = avisoDatajud({
    status: (p.datajud_status as string | null | undefined) ?? null,
    checadoEm, erro: (p.datajud_erro as string | null | undefined) ?? null,
    ultimoAndamentoEm: (p.ultimo_andamento_at as string | null | undefined) ?? ultimoAndamento,
    numero, tribunal: (p.tribunal as string | null) ?? null, temIndice: temIndiceDatajud, temChave: datajudDisponivel(),
    fonteComErroDepois, cadastradoEm: (p.created_at as string | null | undefined) ?? null,
  });
  if (avisoDj && typeof p.datajud_proxima_em === "string" && avisoDj.proximaEm && Date.parse(p.datajud_proxima_em) > Date.now()) {
    avisoDj.proximaEm = p.datajud_proxima_em; // gravada pela rodada (quando a migração 20261215000600_1 está aplicada)
  }
  const statusDj: StatusDatajud | null = !temIndiceDatajud ? "sem_indice"
    : isStatusDatajud(p.datajud_status) ? p.datajud_status
    : statusPeloRegistro({ checadoEm, erro: (p.datajud_erro as string | null | undefined) ?? null, ultimoAndamentoEm: (p.ultimo_andamento_at as string | null | undefined) ?? null });

  // Bytes usados pelo escritório (só na aba de documentos). office_storage_bytes já soma clientes + processos;
  // sem essa função (migração de clientes pendente), conta só os documentos de processos.
  let usados = 0;
  if (aba === "documentos" && docsOk) {
    const total = await supabase.rpc("office_storage_bytes", { p_office: office.id });
    usados = !total.error
      ? Number(total.data) || 0
      : await supabase.rpc("process_storage_bytes", { p_office: office.id }).then((r) => Number(r.data) || 0, () => 0);
  }

  // Só a ordem de exibição da aba: em aberto primeiro (o que vence antes no topo), cumpridos no fim.
  // A consulta e a linha do tempo seguem usando dls como veio.
  const prazosOrdenados = [
    ...dls.filter((d) => d.status !== "cumprido").sort((a, b) => String(a.data_fim ?? "9999-12-31").localeCompare(String(b.data_fim ?? "9999-12-31"))),
    ...dls.filter((d) => d.status === "cumprido"),
  ];
  const agendaDoDia = (dia: string) => `/app/agenda?v=dia&d=${dia}&proc=${id}`;
  const SELO_STATUS_PRAZO: Record<string, [string, string]> = {
    sugerido: ["A confirmar", "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon"],
    confirmado: ["Confirmado", "border-brand-100 bg-brand-50 text-brand-700"],
    cumprido: ["Cumprido", "border-line bg-sunken text-muted"],
  };
  const eloPrazo = "btn-link inline-flex items-center max-sm:min-h-10";
  const listaPrazos = (
    <ul className="mt-3 divide-y divide-line text-ui font-normal">
      {prazosOrdenados.map((d) => {
        const selo = SELO_STATUS_PRAZO[d.status];
        return (
          <li key={d.id} className="py-2.5 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
              <span className={`min-w-0 flex-1 font-medium [overflow-wrap:anywhere] ${d.status === "cumprido" ? "text-ink-2" : "text-ink"}`}>{d.title}</span>
              {selo && <span className={`badge shrink-0 rounded-md ${selo[1]}`}><span className="sr-only">Situação: </span>{selo[0]}</span>}
            </div>
            <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-caption">
              {d.status === "cumprido"
                ? (d.data_fim ? <span className="text-muted">vencia em <span className="font-mono tabular-nums">{dmy(d.data_fim)}</span></span> : null)
                : <SeloPrazo iso={d.data_fim} hoje={hoje} />}
              {d.status !== "cumprido" && d.meta_interna && d.meta_interna !== d.data_fim && <span className="text-muted">meta <span className="font-mono">{dmy(d.meta_interna)}</span></span>}
            </span>
            {(d.data_fim || (d.publication_id && verPubs)) && (
              <span className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-0 sm:mt-1.5">
                {d.data_fim && <Link href={agendaDoDia(d.data_fim) + (d.status === "cumprido" ? "&cumpridos=1" : "")} className={eloPrazo}>Ver na agenda<span className="sr-only">: {d.title}</span></Link>}
                {d.publication_id && verPubs && <Link href={`/app/publicacoes/${d.publication_id}`} className={eloPrazo}>Ver publicação<span className="sr-only"> de {d.title}</span></Link>}
              </span>
            )}
          </li>
        );
      })}
      {!dls.length && <li className="font-voice text-[0.9375rem]">Sem prazos. Eles nascem das publicações deste processo ou de &quot;Lançar prazo&quot;.</li>}
    </ul>
  );
  const listaEventos = (
    <ul className="mt-3 space-y-3 text-ui font-normal">
      {eventos.map((e) => (
        <li key={e.id} className="flex items-start gap-2">
          <IconeEvento kind={e.kind} size={14} className="mt-0.5 text-brand-700" />
          <span className="min-w-0">
            <Link href={`/app/agenda?v=dia&d=${diaBR(e.starts_at)}`} className="hover:underline">{e.title}</Link>
            <span className="mt-0.5 block text-caption text-muted">
              {(TIPO_EVENTO[e.kind] ?? TIPO_EVENTO.outro).label} · <span className="font-mono tabular-nums">{dmy(diaBR(e.starts_at))}{e.all_day ? "" : ` ${horaBR(e.starts_at)}`}</span>
            </span>
          </span>
        </li>
      ))}
      {!eventos.length && <li className="font-voice text-[0.9375rem]">Nada marcado na agenda.</li>}
    </ul>
  );

  return (
    <div className="space-y-6">
      {/* Volta para a lista como a pessoa deixou (filtros, ordem e página), guardada pela própria lista. */}
      <VoltarLista dono={`${user.id}:${office.id}`} processoId={id} />

      <header className="card space-y-5 p-6 max-sm:p-5">
        <div className="flex flex-wrap items-start gap-4 xl:flex-nowrap">
          <div className="min-w-0 flex-1">
            {/* Linha 1: título */}
            <h1 className={`text-[1.625rem] leading-tight font-semibold tracking-[-0.01em] text-ink max-sm:text-[1.3rem] ${titulo ? "" : "mono max-sm:text-[1.125rem] [overflow-wrap:anywhere]"}`}>{titulo ?? numero}</h1>
            {/* Linha 2: número CNJ, tribunal, copiar e consulta pública */}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {titulo && <span className="mono text-data text-ink-2">{numero}</span>}
              {p.tribunal
                ? <span className="badge rounded-md border-line bg-canvas font-mono tracking-normal text-ink-2">{p.tribunal}</span>
                : <span className="text-caption text-muted">Tribunal não informado</span>}
              <CopiarNumero numero={numero} />
              {consulta && p.tribunal
                ? <BuscarNoTribunal url={consulta} tribunal={String(p.tribunal)} numero={numero} />
                : <span className="text-caption text-muted">consulta pública não disponível</span>}
            </div>
            {/* Linha 3: metadados */}
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-small text-ink-2">
              {p.orgao && (
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <Landmark size={14} strokeWidth={1.75} className="shrink-0 text-muted" aria-hidden />
                  <span className="sr-only">Vara/órgão: </span>{p.orgao}
                </span>
              )}
              <span className={`badge rounded-md ${p.status === "arquivado" ? "border-line bg-sunken text-muted" : "border-brand-100 bg-brand-50 text-brand-700"}`}>{STATUS_LABEL[p.status] ?? p.status}</span>
              {area && <Etiqueta cor={corDaArea(p.area)}>{area}</Etiqueta>}
              <span className="inline-flex items-center gap-1.5">
                <span className="sr-only">Responsável: </span>
                {responsavel ? (
                  <>
                    <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-50 text-[0.6875rem] font-semibold text-brand-700">{iniciais(responsavel.nome)}</span>
                    <span className="text-ink" title="Responsável">{responsavel.nome}</span>
                  </>
                ) : <span className="text-muted">{p.responsible_id ? "Responsável fora da equipe" : "Sem responsável"}</span>}
              </span>
              <InformarValor id={id} cents={dadosFicha.valor_causa_cents} podeEditar={podeEditar} />
              <span>
                <span className="text-muted">Cliente: </span>{cliente ? (verClientes ? <Link href={`/app/clientes/${cliente.id}`} className="btn-link">{cliente.name}</Link> : <span className="text-muted">vinculado (sem acesso ao cadastro)</span>) : <span className="text-muted">não informado</span>}
                {poloPalavra(p.polo) && <span className="text-muted"> ({poloPalavra(p.polo)})</span>}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap xl:shrink-0">
            {podeTarefa && <NovaTarefa {...tarefaProps} />}
            <Link href={lancarPrazo} className="btn-ghost inline-flex items-center gap-1.5"><CalendarPlus size={14} aria-hidden />Lançar prazo</Link>
            {/* "Explicar ao cliente" (5.1): IA sugere, a pessoa aprova; aparece com cliente.whatsapp */}
            <BotaoExplicarCliente ctx={ctx} processId={id} numero={numero} />
            <Detalhes>
              <dl className="space-y-2.5 text-small">
                <div><dt className="text-muted">Classe</dt><dd className="text-ink">{corrigirCaixaAlta(p.classe) ?? "Não informada"}</dd></div>
                <div><dt className="text-muted">Fase</dt><dd className="text-ink">{fase ?? "Não informada"}</dd></div>
                <div><dt className="mb-1 text-muted">Contagem de prazos</dt><dd><CalendarioSelo cal={cal} compact /></dd></div>
                {criadoEm && <div><dt className="text-muted">Cadastro</dt><dd className="text-ink">Criado{criadoPor ? ` por ${criadoPor}` : ""} em {dmy(diaBR(criadoEm))}</dd></div>}
              </dl>
            </Detalhes>
            <MenuProcesso id={id} numero={numero} dados={dadosFicha} origem={origem} clients={listaClientes} membros={membros} userId={user.id}
              podeEditar={podeEditar} podeExcluir={podeExcluir} verClientes={verClientes} />
          </div>
        </div>
        <TrilhaFases id={id} fase={(p.etapa as string | null) ?? null} sugerida={(p.etapa_sugerida as string | null | undefined) ?? null} podeEditar={podeEditar} />
      </header>

      <nav aria-label="Seções do processo" data-abas="linha" className="flex gap-1 overflow-x-auto border-b border-line">
        {ABAS_DETALHE.map(([k, l]) => {
          const n = k === "prazos" ? pendentes.length + tarefasAbertas.length : k === "partes" ? partes.length : k === "documentos" ? docs.length : 0;
          return (
            <Link key={k} href={abaHref(k)} aria-current={aba === k ? "page" : undefined} scroll={false}
              className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-ui ${aba === k ? "border-brand font-semibold text-ink" : "border-transparent text-ink-2 hover:text-ink"}`}>
              {l}{n > 0 && <span className="ml-1.5 font-mono text-caption text-muted">{n}</span>}
            </Link>
          );
        })}
      </nav>

      {aba === "geral" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_420px] [&>*]:min-w-0">
          <div className="space-y-6">
            <ResumoIACard processId={id} resumo={verPubs ? (p.resumo_ia as ResumoIA | null | undefined) ?? null : null} geradoEm={(p.resumo_ia_em as string | null | undefined) ?? null}
              conferidoEm={(p.resumo_conferido_em as string | null | undefined) ?? null} desligada={!!p.ia_desligada} iaEscritorio={iaEscritorio && verPubs}
              podeEditar={podeEditar} ultimaPub={pubs.reduce<string | null>((m, x) => (x.created_at && (!m || x.created_at > m) ? x.created_at : m), null)} temPubs={pubs.length > 0} />
            {iaEscritorio && verPubs && !p.ia_desligada && <SugestoesCard processId={id} podeEditar={podeEditar} />}
            <FichaAcoes processId={id} iaLigada={iaEscritorio && !p.ia_desligada} temPublicacoes={pubs.length > 0} />
            <section aria-labelledby="linha-titulo">
              <SectionHeader id="linha-titulo" title="Movimentações" count={itens.length || undefined}
                voice="Tudo o que aconteceu, do mais recente para o mais antigo." />
              <p className="hint -mt-1 mb-3">
                Publicações do DJEN, andamentos do DataJud, prazos, agenda, tarefas, anotações e alterações.
                {ultimoAndamento && <> Último andamento em <span className="font-mono tabular-nums">{dmy(diaBR(ultimoAndamento))}</span>.</>}
              </p>
              {avisoDj && <AvisoDatajudCard aviso={avisoDj} compacto={!!ultimoAndamento} />}
              <LinhaDoTempo itens={itens} avisos={avisosLinha} processId={id} podeAnotar={podeEditar && notasOk} contato={contato} numero={numero} hoje={hoje} />
              {verPubs && !pubs.length && (
                <p className="mt-2 text-small text-muted">Nenhuma publicação ligada ainda. Use &quot;Buscar publicações (30 dias)&quot;; as próximas chegam pela captura.</p>
              )}
            </section>
          </div>

          <aside className="space-y-4">
            <section className="card p-5" aria-labelledby="mapa-t">
              <h2 id="mapa-t" className="text-overline text-ink-2">Mapa do processo</h2>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 text-small">
                <div><dt className="text-muted">Fase</dt><dd className="text-ink">{fase ?? "—"}</dd></div>
                <div><dt className="text-muted">Área</dt><dd className="text-ink">{area ?? "—"}</dd></div>
                <div><dt className="text-muted">Prazos em aberto</dt><dd className="font-mono text-ink">{pendentes.length}</dd></div>
                <div><dt className="text-muted">Tarefas abertas</dt><dd className="font-mono text-ink">{tarefasAbertas.length}</dd></div>
                <div><dt className="text-muted">Publicações</dt><dd className="font-mono text-ink">{pubsCortadas ? "50+" : pubs.length}</dd></div>
                <div><dt className="text-muted">Documentos</dt><dd className="font-mono text-ink">{docs.length}</dd></div>
              </dl>
            </section>

            {/* Aviso de processo parado: só aparece se parado além do limite ou silenciado */}
            <AvisoParado processo={p as Record<string, unknown>} ctx={ctx} hoje={hoje} />

            <section className="card p-5" aria-labelledby="seguir-t">
              <h2 id="seguir-t" className="text-overline text-ink-2">A seguir</h2>
              <ul className="mt-3 space-y-2 text-ui font-normal">
                {novasPubs.length > 0 && <li className="text-small text-muted">{novasPubs.length} publicaç{novasPubs.length === 1 ? "ão" : "ões"} para ler</li>}
                {novasPubs.slice(0, 3).map((x) => (
                  <li key={x.id}><Link href={`/app/publicacoes/${x.id}`} className="btn-link">{x.ai_title ?? x.tipo_documento ?? "Publicação"}</Link> <span className="font-mono text-caption text-muted">{dmy(dataDaPub(x))}</span></li>
                ))}
                {pendentes.filter((d) => d.data_fim).sort((a, b) => String(a.data_fim).localeCompare(String(b.data_fim))).slice(0, 3).map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Link href={agendaDoDia(String(d.data_fim))} className="inline-flex min-w-0 flex-1 basis-full items-center text-ink underline-offset-2 hover:text-brand-700 hover:underline max-sm:min-h-10 sm:basis-0 [overflow-wrap:anywhere]">{d.title}</Link>
                    <SeloPrazo iso={d.data_fim} hoje={hoje} />
                    {d.status === "sugerido" && <span className="text-caption text-warn-700">a confirmar</span>}
                  </li>
                ))}
                {eventos.slice(0, 2).map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Link href={`/app/agenda?v=dia&d=${diaBR(e.starts_at)}`} className="inline-flex min-w-0 flex-1 items-center text-ink underline-offset-2 hover:text-brand-700 hover:underline max-sm:min-h-10 [overflow-wrap:anywhere]">{e.title}</Link>
                    <span className="font-mono text-caption tabular-nums text-muted">{dmy(diaBR(e.starts_at))}{e.all_day ? "" : ` · ${horaBR(e.starts_at)}`}</span>
                  </li>
                ))}
                {!novasPubs.length && !pendentes.length && !eventos.length && <li className="font-voice text-[0.9375rem]">Nada pendente agora.</li>}
              </ul>
              <Link href={abaHref("prazos")} className="btn-link mt-2 inline-block text-sm">Ver prazos e tarefas</Link>
            </section>

            <HistoricoExplicacoes ctx={ctx} processId={id} limite={5} />

            <section className="card p-5" aria-labelledby="trib-t">
              <h2 id="trib-t" className="text-overline text-ink-2">Dados do tribunal</h2>
              <dl className="mt-3 space-y-2 text-small">
                <div><dt className="text-muted">Tribunal</dt><dd className="font-mono text-ink">{p.tribunal ?? "—"}</dd></div>
                <div><dt className="text-muted">Classe</dt><dd className="text-ink">{corrigirCaixaAlta(p.classe) ?? "—"}</dd></div>
                {grauAtual && <div><dt className="text-muted">Grau</dt><dd className="text-ink">{GRAU_LABEL[grauAtual.toUpperCase()] ?? grauAtual}</dd></div>}
                <div><dt className="text-muted">Consulta pública</dt><dd className="text-ink">
                  {consulta && p.tribunal
                    ? <a href={consulta} target="_blank" rel="noopener noreferrer" className="btn-link inline-flex items-center gap-1">Abrir no site do tribunal<ExternalLink size={12} aria-hidden /><span className="sr-only"> (abre em outra aba)</span></a>
                    : <span className="text-muted">não disponível para este tribunal</span>}
                </dd></div>
                <div><dt className="text-muted">DataJud</dt><dd className="text-ink">
                  {p.datajud_checked_at ? `Consultado em ${dmy(diaBR(String(p.datajud_checked_at)))}` : statusDj === "sem_indice" ? "Não consultado" : "Ainda não consultado"}
                  {statusDj && statusDj !== "ok" && <span className="block text-caption text-muted">{ROTULO_STATUS_DATAJUD[statusDj]}</span>}
                </dd></div>
              </dl>
            </section>

            <section className="card p-5" aria-labelledby="partes-mini-t">
              <h2 id="partes-mini-t" className="text-overline text-ink-2">Partes{partes.length ? <span className="font-mono font-medium tracking-normal text-muted"> · {partes.length}</span> : null}</h2>
              {partes.length ? (
                <div className="mt-3 space-y-3 text-small">
                  {gruposPartes.map((g) => (
                    <div key={g.rotulo}>
                      <h3 className="text-caption font-medium text-muted">{g.rotulo}</h3>
                      <ul className="mt-1 space-y-1">
                        {g.lista.slice(0, 4).map((x) => (
                          <li key={x.id} className="flex flex-wrap items-center gap-1.5">
                            <span className="text-ink">{nomeExibicao(x.nome)}</span>
                            <span className="text-muted">· {papelLabel(x.papel) ?? papelLabel(papelDoPolo(x.polo))}</span>
                            {x.client_id && x.client_id === clientId && <span className="badge rounded-md border-brand-100 bg-brand-50 text-brand-700">seu cliente</span>}
                          </li>
                        ))}
                        {g.lista.length > 4 && <li className="text-caption text-muted">e mais {g.lista.length - 4}</li>}
                      </ul>
                    </div>
                  ))}
                </div>
              ) : <p className="mt-3 text-small text-muted">Nenhuma parte registrada.</p>}
              {contato && (
                <div className="mt-3 space-y-1.5 border-t border-line pt-3 text-small text-ink-2">
                  {(contato.telefone || contato.email) && (
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      {contato.telefone && (
                        <a href={`tel:${contato.telefone.replace(/[^\d+]/g, "")}`} className="btn-link inline-flex items-center gap-1 font-mono">
                          <Phone size={12} aria-hidden /><span className="sr-only">Ligar para </span>{contato.telefone}
                        </a>
                      )}
                      {contato.email && (
                        <a href={`mailto:${contato.email}`} className="btn-link inline-flex min-w-0 items-center gap-1 break-all">
                          <Mail size={12} className="shrink-0" aria-hidden /><span className="sr-only">Escrever para </span>{contato.email}
                        </a>
                      )}
                    </p>
                  )}
                  {(!contato.telefone || !contato.email) && (
                    <p className="text-warn-700">
                      {!contato.telefone && !contato.email ? "Sem telefone nem e-mail no cadastro do cliente." : !contato.telefone ? "Sem telefone no cadastro do cliente." : "Sem e-mail no cadastro do cliente."}{" "}
                      <Link href={`/app/clientes/${contato.id}`} className="btn-link">Completar</Link>
                    </p>
                  )}
                </div>
              )}
              <Link href={abaHref("partes")} className="btn-link mt-2 inline-block text-sm">Ver todas as partes</Link>
            </section>
          </aside>
        </div>
      )}

      {aba === "prazos" && (
        <div className="grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
          <section className="card p-5" aria-labelledby="prazos-titulo">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="prazos-titulo" className="text-overline text-ink-2">Prazos{pendentes.length ? <span className="font-mono font-medium tracking-normal text-muted"> · {pendentes.length} em aberto</span> : null}</h2>
              <Link href={lancarPrazo} className="btn-ghost inline-flex items-center gap-1.5 text-sm"><CalendarPlus size={14} aria-hidden />Lançar prazo</Link>
            </div>
            {listaPrazos}
          </section>
          <section className="card p-5" aria-labelledby="tarefas-t">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="tarefas-t" className="text-overline text-ink-2">Tarefas{tarefasAbertas.length ? <span className="font-mono font-medium tracking-normal text-muted"> · {tarefasAbertas.length} abertas</span> : null}</h2>
              {podeTarefa && <NovaTarefa {...tarefaProps} classe="btn-ghost text-sm" />}
            </div>
            <ul className="mt-3 space-y-2.5 text-ui font-normal">
              {(feitas ? todasTarefas : tarefasAbertas).map((t) => {
                const feita = t.col === "feito" || !!t.done_at;
                return (
                  <li key={t.id}>
                    <Link href={`/app/board?tab=tarefas&card=t.${t.id}`} className={`hover:underline ${feita ? "text-muted line-through" : "text-ink"}`}>{t.title}</Link>
                    <span className="mt-0.5 block text-caption tabular text-muted">
                      {feita ? "Feita" : t.due_date ? <VenceEm iso={t.due_date} hoje={hoje} /> : "Sem data"}
                      {t.assigned_to ? ` · ${quem(t.assigned_to)}` : ""}
                    </span>
                  </li>
                );
              })}
              {!(feitas ? todasTarefas : tarefasAbertas).length && <li className="font-voice text-[0.9375rem]">Nenhuma tarefa {feitas ? "" : "aberta "}neste processo.</li>}
            </ul>
            <Link href={feitas ? abaHref("prazos") : `${abaHref("prazos")}&feitas=1`} scroll={false} className="btn-link mt-3 inline-block text-sm">
              {feitas ? "Esconder feitas" : "Mostrar feitas"}
            </Link>
          </section>
          <section className="card p-5 lg:col-span-2 xl:col-span-1" aria-labelledby="agenda-titulo">
            <h2 id="agenda-titulo" className="text-overline text-ink-2">Agenda{eventos.length ? <span className="font-mono font-medium tracking-normal text-muted"> · {eventos.length}</span> : null}</h2>
            {listaEventos}
            <Link href={`/app/agenda?v=lista&proc=${id}`} className="btn-link mt-2 inline-block text-sm">Ver a agenda deste processo</Link>
          </section>
        </div>
      )}

      {aba === "partes" && (
        <PartesDoProcesso processId={id} partes={partes} temCliente={!!cliente} clienteId={cliente?.id ?? null} podeEditar={podeEditar} podeLigarCliente={podeLigarCliente} />
      )}

      {aba === "documentos" && (
        <DocumentosDoProcesso processId={id} docs={docs} usados={usados} podeEditar={podeEditar && docEnviar} indisponivel={!docsOk} />
      )}

      {aba === "financeiro" && (
        <div className="space-y-4">
          <details className="relative inline-block">
            <summary className="btn-primary inline-flex cursor-pointer list-none items-center gap-1.5">+ Novo lançamento<ChevronDown size={14} aria-hidden /></summary>
            <div role="menu" className="absolute left-0 z-20 mt-2 w-64 rounded-[14px] border border-line bg-sheet p-1.5 shadow-overlay">
              {[
                ["Contrato de honorários", `/app/financeiro/contratos?novo=1&processo=${id}`],
                ["Valor a receber", `/app/financeiro?tab=receber&novo=1&processo=${id}`],
                ["Despesa do processo", `/app/financeiro?tab=despesas&novo=1&processo=${id}`],
                ["Levantamento (alvará, RPV, precatório)", `/app/financeiro?tab=levantamentos&novo=1&processo=${id}`],
              ].map(([l, h]) => <Link key={h} role="menuitem" href={h} className="block rounded-md px-3 py-2 text-ui hover:bg-sunken">{l}</Link>)}
            </div>
          </details>
          {/* Some sozinho para quem não acessa o financeiro ou sem a migração do financeiro */}
          <DespesasDoProcesso processId={id} />
        </div>
      )}
    </div>
  );
}
