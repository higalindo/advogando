import { corrigirCaixaAlta } from "@/lib/texto-caixa";
import Link from "@/components/link";
import type { ReactNode } from "react";
import type { Metadata } from "next";
import { ArrowDown, ArrowUp, CalendarClock, Columns3, List, Settings2, Sparkles } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { hojeBR } from "@/lib/sync";
import { colunaAutoAusente } from "@/lib/prazos-modo";
import { normalizeBusca } from "@/lib/doc";
import { cnjDigits } from "@/lib/cnj";
import { Quadro as QuadroDesenho, Pasta as PastaDesenho } from "@/components/illustrations";
import { Prancheta as PranchetaDesenho } from "@/components/illustrations/prancheta";
import { PageHeader, Tabs, Empty, dmy, diaBR, addDiasISO, situacaoPrazo, feriadosDoTribunal, escoposDe } from "@/components/app/bits";
import {
  normalizeConfig, colunasPrazo, colunasTarefa, colunasProcesso, labelEtapaPrazo, labelTaskCol, labelEtapaProcesso,
  ETAPAS_PRAZO, TASK_COLS, ETAPAS_PROCESSO, isEtapaPrazo, isTaskCol, isEtapaProcesso, isLabelColor, parseChecklist,
  bloqueioConclusao, podeConferir, sugerirEtapa, sugestaoFinal, tipoLabel, areaLabel, semanaAtual, isoValida,
  type EtapaPrazo, type TaskCol, type EtapaProcesso, type Label, type Template, type PubResumo,
} from "./board-config";
import { iaProcessoLigada } from "../processos/dados";
import { canalLiberado, CANAIS_LGPD, type CanalLgpd } from "../clientes/regras";
import { DndBoard, DropZone } from "./dnd";
import { BoardRealtime } from "./realtime";
import { ColunasCelular } from "./colunas-celular";
import { Historico, ACOES_HISTORICO, type HistoricoItem } from "./historico";
import { TaskCard, ArchivedTask, type Responsavel, type LabelChip } from "./task-card";
import { DeadlineCard } from "./deadline-card";
import { ProcessCard } from "./process-card";
import { BoardFilters } from "./board-filters";
import { NewTaskForm, type Opcao } from "./new-task-form";
import { TaskEditor, type TaskData } from "./task-editor";
import { DeadlinePanel, ProcessPanel, StageSuggestions, type SugestaoItem, type ContatoCliente } from "./panels";
import { ConfirmarPrazoButton } from "./confirmar-prazo";
import { BoardSettings } from "./board-settings";
import { CardDrawer } from "./drawer";
import { FluxosPendentes, vinculosDeFluxo, type VinculoFluxo } from "./fluxos-board";

export const metadata: Metadata = { title: "Board" };

const ABAS = ["prazos", "tarefas", "processos"] as const;
type Aba = (typeof ABAS)[number];
type CardRef = { tipo: "t" | "d" | "p"; id: string };
type SP = {
  tab?: string; aba?: string; novo?: string; meus?: string; q?: string; trib?: string; semana?: string; tipo?: string;
  venc?: string; alta?: string; arq?: string; area?: string; card?: string; config?: string; etapas?: string;
  /** Com etapas=1: "Sugerir etapas" pede a leitura com IA ao abrir a gaveta. */
  ler?: string;
  /** Prazos: "lista" mostra a tabela; de/ate filtram a data fatal; ordem=desc inverte a lista. */
  visao?: string; de?: string; ate?: string; ordem?: string;
};

const DAY = 86_400_000;
const diasDesde = (ts?: string | null) => (ts ? Math.max(0, Math.floor((Date.now() - new Date(ts).getTime()) / DAY)) : 0);
/** Relação muitos-para-um do PostgREST: objeto (ou, em tipagens geradas, lista de um). */
const one = <T,>(v: unknown): T | null => (Array.isArray(v) ? ((v[0] as T) ?? null) : ((v as T) ?? null));
const abaDoCard = (t: CardRef["tipo"]): Aba => (t === "t" ? "tarefas" : t === "d" ? "prazos" : "processos");
function parseCard(v?: string): CardRef | null {
  const m = /^([tdp])\.([0-9a-f-]{36})$/i.exec(v ?? "");
  return m ? { tipo: m[1].toLowerCase() as CardRef["tipo"], id: m[2].toLowerCase() } : null;
}

/** O PostgREST devolve no máximo 1.000 linhas por vez: busca em páginas até `max`. */
const LIMITE_QUADRO = 5_000;
async function emPaginas<T>(
  pagina: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  max = LIMITE_QUADRO,
): Promise<{ rows: T[]; cortado: boolean; erro?: { code?: string; message?: string } }> {
  const rows: T[] = [];
  for (let de = 0; de < max; de += 1000) {
    const { data, error } = await pagina(de, Math.min(de + 999, max - 1));
    if (error) return { rows, cortado: false, erro: error as { code?: string; message?: string } };
    if (!data) break;
    rows.push(...data);
    if (data.length < 1000) return { rows, cortado: false };
  }
  return { rows, cortado: rows.length >= max };
}

/** Título do processo pelas partes: "Autor x Réu e outros" (ou só o primeiro nome conhecido). */
function tituloDasPartes(partes: { nome: string; polo: string }[]): string | null {
  if (!partes.length) return null;
  const ativo = partes.find((x) => x.polo === "ativo")?.nome ?? null;
  const passivo = partes.find((x) => x.polo === "passivo")?.nome ?? null;
  const base = ativo && passivo ? `${ativo} x ${passivo}` : ativo ?? passivo ?? partes[0].nome;
  const usados = ativo && passivo ? 2 : 1;
  return partes.length > usados ? `${base} e outros` : base;
}

export default async function Board({ searchParams }: { searchParams: Promise<SP> }) {
  // parâmetro repetido na URL chega como lista: fica valendo o primeiro
  const raw = (await searchParams) as Record<string, string | string[] | undefined>;
  const sp = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as SP;
  const { supabase, office, user, role } = await requireOffice();
  const socio = role === "owner" || role === "admin";
  const card = parseCard(sp.card);
  const pedida = sp.tab ?? sp.aba; // ?aba= é aceito como sinônimo de ?tab=
  const tab: Aba = ABAS.includes(pedida as Aba) ? (pedida as Aba) : sp.novo ? "tarefas" : card ? abaDoCard(card.tipo) : "prazos";
  // quem não é sócio abre em "Só os meus"; a escolha fica na URL
  const meus = sp.meus === "1" ? true : sp.meus === "0" ? false : !socio;
  const hoje = hojeBR();
  const q = (sp.q ?? "").trim().slice(0, 100);
  const qn = normalizeBusca(q);
  const qd = cnjDigits(q);
  // Prazos: visão em lista e período da data fatal (datas inválidas são ignoradas; de > até se inverte)
  const lista_ = sp.visao === "lista";
  let de = isoValida(sp.de), ate = isoValida(sp.ate);
  if (de && ate && de > ate) [de, ate] = [ate, de];
  const ordemDesc = sp.ordem === "desc";
  const semana = sp.semana === "1" || sp.semana === "atual" ? sp.semana : undefined;

  /* ---------- Configuração e equipe ---------- */
  const [{ data: cfgRow }, { data: membrosRows }, podeBaixar, podeConfirmar, podeExcluirTarefa, podeVerClientes, podeCriarProcesso, permReabrir, permPassar, permConfigurar, permModelos, permConferir, permProtocolar, permEditarTarefa, permOutros] = await Promise.all([
    supabase.from("board_settings").select("config").eq("office_id", office.id).maybeSingle(),
    supabase.from("office_members").select("user_id").eq("office_id", office.id).limit(1000),
    can({ supabase, office, user }, "prazo.baixar"),
    can({ supabase, office, user }, "prazo.confirmar"),
    can({ supabase, office, user }, "tarefa.excluir"),
    can({ supabase, office, user }, "cliente.ver"),
    can({ supabase, office, user }, "processo.criar"),
    can({ supabase, office, user }, "prazo.reabrir"),
    can({ supabase, office, user }, "prazo.passar"),
    can({ supabase, office, user }, "board.configurar"),
    can({ supabase, office, user }, "board.modelos"),
    can({ supabase, office, user }, "board.conferir"),
    can({ supabase, office, user }, "board.protocolar_direto"),
    can({ supabase, office, user }, "tarefa.editar"),
    can({ supabase, office, user }, "tarefa.outros"),
  ]);
  // Permissões finas (Escritório › Funções): sócios sempre podem; membros conforme a função.
  const podeReabrirPrazo = socio || permReabrir;
  const podeConfigurarQuadro = socio || permConfigurar || permModelos;
  const podeConferirPrazos = socio || permConferir;
  /** Mover, editar, arquivar: "tarefa.editar"; tarefa de outra pessoa (não é responsável, apoio nem quem criou) exige "tarefa.outros". */
  const podeMexerTarefa = (t: { assignedTo: string | null; createdBy: string | null; apoios: string[] }) =>
    permEditarTarefa && (socio || permOutros || t.assignedTo === user.id || t.createdBy === user.id || t.apoios.includes(user.id));
  /** Como confirmar um prazo "a confirmar" direto no Board (null: só pelo link de conferência).
   *  "Cadastrar e confirmar" cria o processo: exige também a permissão de criar processo. */
  const modoConfirmar = (d: { processId: string | null; publicationId: string | null }): "confirmar" | "cadastrar" | null =>
    !podeConfirmar ? null : d.processId ? "confirmar" : d.publicationId && podeCriarProcesso ? "cadastrar" : null;
  const cfg = normalizeConfig(cfgRow?.config);
  const idsEquipe = (membrosRows ?? []).map((m) => String(m.user_id));
  const equipeDeUm = idsEquipe.length <= 1;
  /** Motivo para não concluir o prazo: permissão da função (Escritório › Equipe) e regra de conferência. */
  const SEM_BAIXA = "Sua função no escritório não permite dar baixa em prazo.";
  const motivoConcluir = (i: Omit<Parameters<typeof bloqueioConclusao>[0], "exigir" | "sociosDispensam" | "souSocio" | "equipeDeUm">) =>
    !podeBaixar ? SEM_BAIXA : bloqueioConclusao({ exigir: cfg.exigirConferencia, sociosDispensam: cfg.sociosDispensam, souSocio: socio, protocolarDireto: socio || permProtocolar, equipeDeUm, ...i });
  const nomes = new Map<string, { curto: string; nome: string }>();
  if (idsEquipe.length) {
    const { data: perfis } = await supabase.from("profiles").select("id, full_name, email").in("id", idsEquipe);
    for (const p of perfis ?? []) {
      const nome = (p.full_name as string | null)?.trim() || (p.email as string | null) || "Sem nome";
      const curto = p.id === user.id ? "Você" : (p.full_name as string | null)?.trim().split(/\s+/)[0] || ((p.email as string | null) ?? "").split("@")[0] || "Sem nome";
      nomes.set(String(p.id), { curto, nome });
    }
  }
  const resp = (id: string | null | undefined): Responsavel => {
    if (!id) return null;
    return nomes.get(id) ?? { curto: "fora da equipe", nome: "Pessoa que não está mais na equipe" };
  };
  const membros: Opcao[] = idsEquipe
    .map((id) => ({ id, nome: nomes.get(id)?.nome ?? "Sem nome" }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  /* ---------- URLs (estado na URL: filtros, gaveta, configuração) ---------- */
  const keep: Record<string, string | undefined> = {
    tab, meus: meus ? "1" : "0", q: q || undefined, trib: sp.trib, semana, tipo: sp.tipo, venc: sp.venc,
    alta: sp.alta, arq: sp.arq, area: sp.area,
    visao: lista_ ? "lista" : undefined, de: de ?? undefined, ate: ate ?? undefined, ordem: ordemDesc ? "desc" : undefined,
  };
  const url = (over: Record<string, string | null | undefined> = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...keep, ...over })) if (v) p.set(k, v);
    return `/app/board?${p.toString()}`;
  };
  const cardHref = (t: CardRef["tipo"], id: string) => url({ tab: abaDoCard(t), card: `${t}.${id}` });
  const closeHref = url();
  const semFiltros = (t: Aba) => url({ tab: t, q: null, trib: null, semana: null, tipo: null, venc: null, alta: null, arq: null, area: null, de: null, ate: null });

  /* ---------- Etiquetas e modelos (tarefas, gaveta de tarefa e configuração) ---------- */
  let etiquetas: Label[] = [];
  let modelos: Template[] = [];
  if (tab === "tarefas" || card?.tipo === "t" || sp.config === "1") {
    const [{ data: lb }, { data: md }] = await Promise.all([
      supabase.from("task_labels").select("id, name, color, archived_at").eq("office_id", office.id).order("name").limit(500),
      supabase.from("checklist_templates").select("id, name, steps, keywords, archived_at").eq("office_id", office.id).order("name").limit(200),
    ]);
    etiquetas = (lb ?? []).map((l) => ({ id: String(l.id), name: String(l.name), color: isLabelColor(l.color) ? l.color : "slate", archived: !!l.archived_at }));
    modelos = (md ?? []).map((m) => ({
      id: String(m.id), name: String(m.name), archived: !!m.archived_at,
      steps: Array.isArray(m.steps) ? (m.steps as unknown[]).map(String) : [],
      keywords: Array.isArray(m.keywords) ? (m.keywords as unknown[]).map(String) : [],
    }));
  }
  const chip = (l: Label): LabelChip => ({ id: l.id, name: l.name, color: l.color });

  /* ---------- Partes dos processos (título dos cartões e busca) ---------- */
  type PartesInfo = { titulo: string | null; busca: string };
  /** Partes por processo. Sem `ids`, traz as do escritório inteiro (em páginas). */
  async function partesDos(ids?: string[]): Promise<Map<string, PartesInfo>> {
    const brutas: { process_id: unknown; nome: unknown; polo: unknown }[] = [];
    if (ids) {
      const unicos = [...new Set(ids)];
      for (let i = 0; i < unicos.length; i += 150) {
        const { data } = await supabase.from("process_parties").select("process_id, nome, polo")
          .eq("office_id", office.id).in("process_id", unicos.slice(i, i + 150)).order("created_at").limit(3000);
        brutas.push(...(data ?? []));
      }
    } else {
      const { rows } = await emPaginas((de, ate) => supabase.from("process_parties").select("process_id, nome, polo")
        .eq("office_id", office.id).order("process_id").order("created_at").order("id").range(de, ate), 20_000);
      brutas.push(...rows);
    }
    const por = new Map<string, { nome: string; polo: string }[]>();
    for (const r of brutas) {
      const k = String(r.process_id);
      const arr = por.get(k) ?? [];
      arr.push({ nome: String(r.nome ?? "").trim(), polo: String(r.polo ?? "outro") });
      por.set(k, arr);
    }
    const out = new Map<string, PartesInfo>();
    for (const [k, arr] of por) out.set(k, { titulo: tituloDasPartes(arr.filter((x) => x.nome)), busca: normalizeBusca(arr.map((x) => x.nome).join(" ")) });
    return out;
  }
  const etiquetaPorId = new Map(etiquetas.map((l) => [l.id, l]));

  /* ---------- Processos e clientes para os seletores ---------- */
  let opcoes: { processos: Opcao[]; clientes: Opcao[] } = { processos: [], clientes: [] };
  if (tab === "tarefas" || card?.tipo === "t") {
    const [{ rows: ps }, { rows: cs }] = await Promise.all([
      emPaginas((de, ate) => supabase.from("processes").select("id, numero_mask, client_id, clients(name)").eq("office_id", office.id).order("numero_mask").order("id").range(de, ate)),
      emPaginas((de, ate) => supabase.from("clients").select("id, name").eq("office_id", office.id).order("name").order("id").range(de, ate)),
    ]);
    const partesOp = await partesDos(ps.length <= 600 ? ps.map((p) => String(p.id)) : undefined);
    opcoes = {
      // rótulo pelas partes (como no cartão), com número e cliente na segunda linha; a busca cobre os três
      processos: ps.map((p) => {
        const numero = (p.numero_mask as string | null) ?? null;
        const cliente = one<{ name: string }>(p.clients)?.name ?? null;
        const pt = partesOp.get(String(p.id));
        const nome = pt?.titulo || [numero, cliente].filter(Boolean).join(" · ") || "Processo sem número";
        return {
          id: String(p.id), nome, sub: pt?.titulo ? [numero, cliente].filter(Boolean).join(" · ") || null : null,
          busca: [numero, cnjDigits(numero), cliente, pt?.busca].filter(Boolean).join(" "), clienteId: (p.client_id as string | null) ?? null,
        };
      }),
      clientes: cs.map((c) => ({ id: String(c.id), nome: String(c.name) })),
    };
  }

  /* ---------- Conteúdo da aba ---------- */
  let corpo: ReactNode = null;
  let filtros: ReactNode = null;
  let sugestoes: SugestaoItem[] = [];
  let cortado = false as boolean; // preenchido pelas abas (prazos/tarefas/processos) logo abaixo
  // "N abertos, N atrasados" do recorte Todos/Só os meus (sem os filtros da barra); preenchido por prazos() e tarefas()
  let resumo = null as ReactNode;
  if (tab === "prazos") corpo = await prazos();
  if (tab === "tarefas") corpo = await tarefas();
  if (tab === "processos" || sp.etapas === "1") {
    const r = await processos();
    if (tab === "processos") corpo = r;
  }

  /* ---------- Gaveta ---------- */
  let gaveta: ReactNode = null;
  if (sp.config === "1" && podeConfigurarQuadro) {
    gaveta = (
      <CardDrawer title="Configurar quadro" eyebrow="Board" closeHref={closeHref}>
        <BoardSettings config={cfg} etiquetas={etiquetas} modelos={modelos} podeColunas={socio || permConfigurar} podeModelos={socio || permModelos} />
      </CardDrawer>
    );
  } else if (sp.etapas === "1") {
    gaveta = (
      <CardDrawer title="Revisar etapas" eyebrow="Processos" closeHref={closeHref}>
        <StageSuggestions itens={sugestoes} iaLigada={iaProcessoLigada(office)} lerAoAbrir={sp.ler === "1"} />
      </CardDrawer>
    );
  } else if (card) {
    gaveta = card.tipo === "t" ? await gavetaTarefa(card.id) : card.tipo === "d" ? await gavetaPrazo(card.id) : await gavetaProcesso(card.id);
  }

  const toggle = (ativo: boolean) => `transition-quick inline-flex items-center whitespace-nowrap rounded-full px-3.5 py-1.5 text-ui max-sm:min-h-10 ${ativo ? "bg-sheet text-ink shadow-raised" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`;
  return (
    <>
      <PageHeader overline="Quadro do escritório" title="Board"
        sub={<>Prazos, tarefas e processos do escritório, em colunas.{resumo && <span className="mt-1 block text-small">{resumo}</span>}</>}>
        {tab === "prazos" && (
          <div className="inline-flex gap-0.5 rounded-full border border-line bg-sunken p-1 text-sm" data-abas="pilula" role="group" aria-label="Ver como">
            <Link href={url({ visao: null, card: null })} aria-current={!lista_ ? "true" : undefined} className={toggle(!lista_)}>
              <Columns3 size={14} className="mr-1 inline" aria-hidden />Quadro
            </Link>
            <Link href={url({ visao: "lista", card: null })} aria-current={lista_ ? "true" : undefined} className={toggle(lista_)}>
              <List size={14} className="mr-1 inline" aria-hidden />Lista
            </Link>
          </div>
        )}
        {tab !== "processos" && (
          <div className="inline-flex gap-0.5 rounded-full border border-line bg-sunken p-1 text-sm" data-abas="pilula" role="group" aria-label="Filtrar por responsável">
            <Link href={url({ meus: "0", card: null })} aria-current={!meus ? "true" : undefined} className={toggle(!meus)}>Todos</Link>
            <Link href={url({ meus: "1", card: null })} aria-current={meus ? "true" : undefined} className={toggle(meus)}>Só os meus</Link>
          </div>
        )}
        {podeConfigurarQuadro && (
          <Link href={url({ config: "1" })} scroll={false} className="btn-ghost max-sm:size-10 max-sm:justify-center max-sm:p-0" title="Configurar quadro">
            <Settings2 size={15} aria-hidden /> <span className="max-sm:sr-only">Configurar quadro</span>
          </Link>
        )}
      </PageHeader>
      <Tabs base={`/app/board?meus=${meus ? "1" : "0"}`} current={tab} tabs={[["prazos", "Prazos"], ["tarefas", "Tarefas"], ["processos", "Processos"]]} />
      {filtros}
      {cortado && (
        <p className="card mb-4 border-warn/40 bg-warn-50 px-4 py-3 text-small text-ink" role="status">
          O quadro mostra os primeiros {LIMITE_QUADRO.toLocaleString("pt-BR")} itens. Use a busca ou os filtros para achar o resto.
        </p>
      )}
      {tab !== "processos" && permEditarTarefa && (
        <FluxosPendentes sb={supabase} officeId={office.id} podeDecidir={socio || permOutros} hrefPrazo={(d) => cardHref("d", d)} />
      )}
      {corpo}
      {gaveta}
      <BoardRealtime officeId={office.id} />
    </>
  );

  /* =================================================================== */

  function Vazio({ titulo, texto, children, desenho }: { titulo?: string; texto: string; children?: ReactNode; desenho?: ReactNode }) {
    return (
      <Empty ilustracao={desenho ?? <QuadroDesenho size={128} />} title={titulo}>
        <p className={`mx-auto max-w-[52ch] ${titulo ? "text-ink-2" : "font-medium text-ink-2"}`}>{texto}</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>
      </Empty>
    );
  }

  /** `dropKey`: chave da coluna para arrastar e soltar; `semSoltar`: coluna que não recebe cartão (A confirmar, oculta). */
  function Coluna({ id, label, count, limite, oculta, nota, dropKey, semSoltar, children }: {
    id: string; label: string; count: number; limite?: number; oculta?: boolean; nota?: string;
    dropKey: string; semSoltar?: boolean; children: ReactNode;
  }) {
    const acima = !!limite && limite > 0 && count > limite;
    return (
      <section id={`coluna-${id}`} className="w-72 shrink-0 snap-start rounded-[14px] border border-line/70 bg-sunken/70 p-2" aria-labelledby={`col-${id}`}>
        <h2 id={`col-${id}`} className="flex items-center justify-between gap-2 px-2 pb-2 pt-1.5 text-overline text-ink-2">
          <span>{label}{oculta && <span className="ml-1 font-normal normal-case tracking-normal text-muted">(oculta)</span>}</span>
          {acima
            ? <span className="badge border-deadline-soon-line bg-deadline-soon-bg font-mono tracking-normal text-deadline-soon" title={`Acima do limite de ${limite}`}>{count}/{limite}<span className="sr-only"> (acima do limite)</span></span>
            : <span className="rounded-full bg-sheet px-2 font-mono text-caption tracking-normal tabular-nums text-muted shadow-sheet">{count}<span className="sr-only"> {count === 1 ? "item" : "itens"}</span></span>}
        </h2>
        {nota && <p className="px-2 pb-1 text-caption text-muted">{nota}</p>}
        <DropZone colKey={dropKey} desligada={semSoltar || oculta}>
          <ul className="space-y-2">
            {children}
            {count === 0 && <li className="rounded-[10px] border border-dashed border-line-strong/30 px-3 py-5 text-center font-voice text-[0.9375rem]">Nada aqui por enquanto.</li>}
          </ul>
        </DropZone>
      </section>
    );
  }

  /** `colunas`: mesma lista (id da Coluna, rótulo e contagem) para a fileira de atalhos do celular. */
  function Quadro({ tipo, colunas, children }: { tipo: CardRef["tipo"]; colunas: { id: string; label: string; count: number }[]; children: ReactNode }) {
    return (
      <DndBoard tipo={tipo}>
        <ColunasCelular colunas={colunas.map((c) => ({ ...c, id: `coluna-${c.id}` }))} />
        <p className="sr-only">Arraste os cartões entre as colunas ou use os botões de mover de cada cartão.</p>
        <div className="relative -mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-3">{children}</div>
      </DndBoard>
    );
  }

  /* ---------- Prazos ---------- */
  async function prazos(): Promise<ReactNode> {
    const desde = new Date(Date.now() - cfg.diasNoQuadro * DAY).toISOString();
    // com período escolhido (data inicial), entram também os cumpridos com data fatal no período
    const cumpridosNoPeriodo = de ? `,and(status.eq.cumprido,data_fim.gte.${de}${ate ? `,data_fim.lte.${ate}` : ""})` : "";
    // auto_agendado/revisado_em: selo "Automático · revisar". Sem as colunas (migração pendente), refaz sem elas.
    const buscarPrazos = (comAuto: boolean) => emPaginas<Record<string, unknown>>((ini, fim) => supabase.from("deadlines")
      .select(`id, title, data_fim, meta_interna, status, etapa, etapa_desde, publication_id, process_id, assigned_to, confirmed_by, conferido_tribunal, conferido_por, enviado_conferencia_por, done_at${comAuto ? ", auto_agendado, revisado_em" : ""}, processes(numero_mask, tribunal, clients(name)), publications(tribunal)`)
      .eq("office_id", office.id)
      .or(`status.in.(sugerido,confirmado),and(status.eq.cumprido,done_at.gte."${desde}")${cumpridosNoPeriodo}`)
      .order("data_fim", { ascending: true, nullsFirst: false }).order("id").range(ini, fim) as unknown as PromiseLike<{ data: Record<string, unknown>[] | null; error: unknown }>);
    let r = await buscarPrazos(true);
    if (r.erro && colunaAutoAusente(r.erro)) r = await buscarPrazos(false);
    const { rows: data, cortado: c } = r;
    cortado = c;

    const partesPrazo = await partesDos(data.map((d) => d.process_id).filter((x): x is string => !!x).map(String));
    const todos = data.map((d) => {
      const proc = one<{ numero_mask: string | null; tribunal: string | null; clients: unknown }>(d.processes);
      const pt = d.process_id ? partesPrazo.get(String(d.process_id)) : undefined;
      const pub = one<{ tribunal: string | null }>(d.publications);
      const status = String(d.status);
      const col: EtapaPrazo | "a_confirmar" = status === "sugerido" ? "a_confirmar" : status === "cumprido" ? "concluido" : isEtapaPrazo(d.etapa) ? d.etapa : "a_fazer";
      return {
        id: String(d.id), title: String(d.title), fatal: (d.data_fim as string | null) ?? null, meta: (d.meta_interna as string | null) ?? null,
        col, status, numero: proc?.numero_mask ?? null, tribunal: (proc?.tribunal ?? pub?.tribunal ?? null)?.toUpperCase() ?? null,
        assignedTo: (d.assigned_to as string | null) ?? null, responsavelId: ((d.assigned_to ?? d.confirmed_by) as string | null) ?? null,
        conferidoPor: (d.conferido_por as string | null) ?? null, enviadoPor: (d.enviado_conferencia_por as string | null) ?? null,
        conferidoTribunal: !!d.conferido_tribunal, etapaDesde: (d.etapa_desde as string | null) ?? null,
        publicationId: (d.publication_id as string | null) ?? null, processId: (d.process_id as string | null) ?? null,
        cliente: one<{ name: string }>(proc?.clients)?.name ?? null, partes: pt?.busca ?? "", partesTitulo: pt?.titulo ?? null,
        autoRevisar: status === "confirmado" && (d as { auto_agendado?: boolean | null }).auto_agendado === true && !(d as { revisado_em?: string | null }).revisado_em,
      };
    });

    if (todos.length === 0) {
      const { count } = await supabase.from("publications").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("status", "nova").eq("ativo", true);
      const n = count ?? 0;
      return (
        <Vazio titulo="Nenhum prazo em andamento" texto={n > 0
          ? `O cartão aparece aqui quando o prazo de uma publicação é confirmado. ${n === 1 ? "Há 1 publicação" : `Há ${n} publicações`} na caixa esperando leitura.`
          : "O cartão aparece aqui quando o prazo de uma publicação é confirmado. Por enquanto não há publicação esperando leitura."}>
          <Link href="/app/publicacoes" className={n > 0 ? "btn-primary" : "btn-ghost"}>{n > 0 ? "Abrir publicações" : "Ver publicações"}</Link>
        </Vazio>
      );
    }

    // "Só os meus" também traz o que espera a minha conferência (quem confere é outra pessoa, não o responsável)
    const esperaMinhaConferencia = (d: (typeof todos)[number]) =>
      d.col === "conferir" && !d.conferidoPor && !equipeDeUm && podeConferirPrazos && podeConferir(user.id, d.enviadoPor, d.assignedTo, equipeDeUm);
    const base = meus ? todos.filter((d) => d.responsavelId === user.id || esperaMinhaConferencia(d)) : todos;
    const tribunais = [...new Set(todos.map((d) => d.tribunal).filter((t): t is string => !!t))].sort();
    const limiteSemana = addDiasISO(hoje, 7);
    const estaSemana = semanaAtual(hoje);
    const lista = base.filter((d) => {
      if (qn && !(normalizeBusca(d.title).includes(qn) || normalizeBusca(d.cliente).includes(qn) || d.partes.includes(qn) || (qd.length >= 4 && cnjDigits(d.numero).includes(qd)))) return false;
      if (sp.trib && d.tribunal !== sp.trib) return false;
      if (semana === "1" && (d.col === "concluido" || !d.fatal || d.fatal > limiteSemana)) return false;
      if (semana === "atual" && (d.col === "concluido" || !d.fatal || d.fatal < estaSemana.de || d.fatal > estaSemana.ate)) return false;
      if ((de || ate) && (!d.fatal || (de && d.fatal < de) || (ate && d.fatal > ate))) return false;
      return true;
    });
    filtros = <BoardFilters tab="prazos" tribunais={tribunais} total={base.length} mostrando={lista.length} />;
    {
      const abertos = base.filter((d) => d.col !== "concluido");
      const vencidos = abertos.filter((d) => !!d.fatal && d.fatal < hoje).length;
      if (base.length > 0) resumo = (
        <>
          {meus ? "Com você" : "No escritório"}: {abertos.length === 1 ? "1 prazo em aberto" : `${abertos.length} prazos em aberto`}
          {abertos.length > 0 && <>, {vencidos === 0 ? "nenhum com a data fatal vencida" : <strong className="font-semibold text-danger">{vencidos === 1 ? "1 com a data fatal vencida" : `${vencidos} com a data fatal vencida`}</strong>}</>}.
        </>
      );
    }

    if (base.length === 0) {
      return <Vazio texto="Nenhum prazo com você como responsável nem esperando a sua conferência."><Link href={url({ meus: "0" })} className="btn-ghost">Ver os de todos</Link></Vazio>;
    }
    if (lista.length === 0) {
      return <Vazio titulo="Nenhum cartão com esses filtros" texto="Tire os filtros para ver o fluxo inteiro."><Link href={semFiltros("prazos")} className="btn-ghost">Limpar filtros</Link></Vazio>;
    }

    // feriados para a situação em dias úteis
    const { data: hol } = await supabase.from("holidays").select("day, scope")
      .in("scope", escoposDe([...tribunais, null])).gte("day", addDiasISO(hoje, -90)).lte("day", addDiasISO(hoje, 400)).limit(1000);
    const cacheFer = new Map<string, Set<string>>();
    const feriados = (t: string | null) => {
      const k = t ?? "";
      if (!cacheFer.has(k)) cacheFer.set(k, feriadosDoTribunal((hol ?? []) as { day: string; scope: string | null }[], t));
      return cacheFer.get(k)!;
    };

    if (lista_) return tabelaPrazos(lista, feriados);

    const visiveis = colunasPrazo(cfg);
    const colunas: { key: EtapaPrazo | "a_confirmar"; label: string; oculta?: boolean }[] = [
      { key: "a_confirmar", label: "A confirmar" },
      ...ETAPAS_PRAZO.filter((e) => !cfg.prazos.ocultas.includes(e.key) || lista.some((d) => d.col === e.key))
        .map((e) => ({ key: e.key, label: labelEtapaPrazo(cfg, e.key), oculta: cfg.prazos.ocultas.includes(e.key) })),
    ];

    return (
      <Quadro tipo="d" colunas={colunas.map((c) => ({ id: `prazo-${c.key}`, label: c.label, count: lista.filter((d) => d.col === c.key).length }))}>
        {colunas.map((c) => {
          const items = lista.filter((d) => d.col === c.key);
          return (
            <Coluna key={c.key} id={`prazo-${c.key}`} label={c.label} count={items.length} oculta={c.oculta}
              dropKey={c.key} semSoltar={c.key === "a_confirmar"}
              limite={c.key === "fazendo" ? cfg.limiteAndamento : undefined}
              nota={c.key === "a_confirmar" ? "Sugeridos pela leitura da publicação. Confira e confirme." : c.key === "concluido" ? (de ? `Cumpridos nos últimos ${cfg.diasNoQuadro} dias e os cumpridos com data fatal no período.` : `Cumpridos nos últimos ${cfg.diasNoQuadro} dias.`) : undefined}>
              {items.map((d) => {
                const sugerido = d.col === "a_confirmar";
                const etapa: EtapaPrazo = sugerido ? "a_fazer" : (d.col as EtapaPrazo);
                const motivo = sugerido || etapa === "concluido" ? null : motivoConcluir({
                  conferidoPor: d.conferidoPor, enviadoPor: d.enviadoPor, responsavel: d.assignedTo,
                });
                const curto = !motivo ? null
                  : motivo === SEM_BAIXA ? "Sua função não dá baixa em prazo."
                  : motivo.startsWith("Só sócios") ? "Só sócios marcam como cumprido." : "Falta a conferência por outra pessoa.";
                // prazo lançado à mão (sem publicação) se confere e confirma pela ficha rápida da Agenda
                return (
                  <li key={d.id}>
                    <DeadlineCard id={d.id} title={d.title} processo={d.numero} cliente={d.cliente ?? d.partesTitulo} fatal={d.fatal} meta={d.meta}
                      situacao={situacaoPrazo(d.fatal, hoje, feriados(d.tribunal), d.meta)} etapa={etapa} sugerido={sugerido}
                      responsavel={resp(d.responsavelId)} conferidoPor={d.conferidoPor ? resp(d.conferidoPor)?.curto ?? null : null}
                      conferidoTribunal={d.conferidoTribunal} parado={diasDesde(d.etapaDesde)}
                      cols={visiveis} bloqueios={curto ? { concluido: curto } : {}} semVoltar={etapa === "concluido" && !podeReabrirPrazo}
                      podeConferirAgora={etapa === "conferir" && !d.conferidoPor && podeConferirPrazos && podeConferir(user.id, d.enviadoPor, d.assignedTo, equipeDeUm)}
                      openHref={cardHref("d", d.id)} confirmar={sugerido ? modoConfirmar(d) : null} autoRevisar={d.autoRevisar}
                      publicacaoHref={d.publicationId ? `/app/publicacoes/${d.publicationId}` : `/app/agenda?abrir=prazo:${d.id}`}
                      processoHref={d.processId ? `/app/processos/${d.processId}` : null} />
                  </li>
                );
              })}
            </Coluna>
          );
        })}
      </Quadro>
    );
  }

  /** Prazos em lista (?visao=lista): tabela ordenada pela data fatal; ?ordem=desc inverte. */
  function tabelaPrazos(
    itens: {
      id: string; title: string; fatal: string | null; meta: string | null; col: EtapaPrazo | "a_confirmar"; numero: string | null;
      tribunal: string | null; responsavelId: string | null; publicationId: string | null; processId: string | null; conferidoPor: string | null;
      autoRevisar?: boolean;
    }[],
    feriados: (t: string | null) => Set<string>,
  ): ReactNode {
    const ordenados = [...itens].sort((a, b) => {
      if (!a.fatal || !b.fatal) return a.fatal ? -1 : b.fatal ? 1 : 0; // sem data sempre no fim
      return ordemDesc ? b.fatal.localeCompare(a.fatal) : a.fatal.localeCompare(b.fatal);
    });
    const TOM = { danger: "text-danger font-semibold", warn: "text-warn font-semibold", ok: "text-brand-700", muted: "text-muted" } as const;
    const th = "px-3 py-2.5 text-left text-overline text-muted";
    return (
      <div className="card overflow-x-auto p-0">
        <table className="data-table min-w-[760px]">
          <caption className="sr-only">
            Prazos em lista, {ordenados.length} {ordenados.length === 1 ? "item" : "itens"}, pela data fatal {ordemDesc ? "mais distante primeiro" : "mais próxima primeiro"}.
          </caption>
          <thead className="border-b border-line bg-sunken">
            <tr>
              <th scope="col" className={th} aria-sort={ordemDesc ? "descending" : "ascending"}>
                <Link href={url({ ordem: ordemDesc ? null : "desc", card: null })} scroll={false} className="inline-flex items-center gap-1 hover:text-ink"
                  aria-label={`Data fatal. Ordenar ${ordemDesc ? "da mais próxima para a mais distante" : "da mais distante para a mais próxima"}`}>
                  Data fatal {ordemDesc ? <ArrowDown size={12} aria-hidden /> : <ArrowUp size={12} aria-hidden />}
                </Link>
              </th>
              <th scope="col" className={th}>Prazo</th>
              <th scope="col" className={th}>Processo</th>
              <th scope="col" className={th}>Situação</th>
              <th scope="col" className={th}>Etapa</th>
              <th scope="col" className={th}>Responsável</th>
              <th scope="col" className={th}><span className="sr-only">Ações</span></th>
            </tr>
          </thead>
          <tbody>
            {ordenados.map((d) => {
              const sugerido = d.col === "a_confirmar";
              const concluido = d.col === "concluido";
              const sit = situacaoPrazo(d.fatal, hoje, feriados(d.tribunal), d.meta);
              const modo = sugerido ? modoConfirmar(d) : null;
              const r = resp(d.responsavelId);
              return (
                <tr key={d.id} className={`h-11 border-b border-line last:border-0 ${sugerido ? "bg-deadline-soon-bg/40" : ""}`}>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span className={`text-data ${concluido ? "text-muted" : "font-semibold text-ink"}`}>{dmy(d.fatal)}</span>
                    {d.meta && d.fatal && d.meta < d.fatal && !concluido && <span className="block text-small font-normal text-muted">meta {dmy(d.meta)}</span>}
                  </td>
                  <th scope="row" className="px-3 py-2.5 text-left font-normal">
                    <Link href={cardHref("d", d.id)} scroll={false} className={`font-semibold hover:underline ${concluido ? "text-muted line-through" : ""}`}>{d.title}</Link>
                  </th>
                  <td className="text-data whitespace-nowrap px-3 py-2.5 text-ink-2">{d.numero ?? "sem processo"}{d.tribunal ? <span className="block font-sans text-caption text-muted">{d.tribunal}</span> : null}</td>
                  <td className={`px-3 py-2.5 text-small ${concluido ? "text-muted" : TOM[sit.tom]}`}>{concluido ? "Cumprido" : sit.texto}</td>
                  <td className="px-3 py-2.5 text-small">
                    {sugerido ? <span className="badge border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon">A confirmar</span> : labelEtapaPrazo(cfg, d.col as EtapaPrazo)}
                    {d.autoRevisar && (
                      <Link href="/app/hoje#h-auto" className="badge ml-1.5 border-line bg-sunken text-ink-2 hover:bg-sheet hover:text-ink"
                        title="Agendado automaticamente pela leitura da publicação. Revise na tela Hoje: mantenha ou descarte.">Automático · revisar</Link>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-small" title={r?.nome}>{r ? r.curto : <span className="text-muted">sem responsável</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right">
                    {modo
                      ? <ConfirmarPrazoButton id={d.id} fatal={d.fatal} modo={modo} className="btn-primary px-2.5 py-1 text-small">{modo === "cadastrar" ? "Cadastrar e confirmar" : "Confirmar"}</ConfirmarPrazoButton>
                      : <Link href={cardHref("d", d.id)} scroll={false} className="btn-ghost px-2.5 py-1 text-small">Abrir<span className="sr-only"> {d.title}</span></Link>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  /* ---------- Tarefas ---------- */
  async function tarefas(): Promise<ReactNode> {
    const arquivadas = sp.arq === "1";
    const desde = new Date(Date.now() - cfg.diasNoQuadro * DAY).toISOString();
    // apoio_ids só existe depois da migração 20261210000400_1: sem ela, vale o apoio único (apoio_id)
    const { error: semApoios } = await supabase.from("tasks").select("apoio_ids").eq("office_id", office.id).limit(1);
    const colApoios = semApoios ? "" : ", apoio_ids";
    // tarefas ligadas a prazo ficam fora: o prazo anda na aba Prazos (sem duplicar)
    const consulta = (de: number, ate: number) => {
      let tq = supabase.from("tasks")
        .select(`id, title, col, due_date, priority, tipo, labels, checklist, assigned_to, created_by, apoio_id${colApoios}, col_desde, archived_at, recorrencia, process_id, client_id, processes(numero_mask), clients(name)`)
        .eq("office_id", office.id).is("deadline_id", null);
      tq = arquivadas ? tq.not("archived_at", "is", null) : tq.is("archived_at", null).or(`col.neq.feito,done_at.gte."${desde}"`);
      return (arquivadas ? tq.order("archived_at", { ascending: false }) : tq.order("position", { ascending: true })).order("id").range(de, ate);
    };
    const { rows: data, cortado: c } = await emPaginas(consulta);
    cortado = c;

    const todas = (data as unknown as Record<string, unknown>[]).map((t) => {
      const ck = parseChecklist(t.checklist);
      const apoios = Array.isArray(t.apoio_ids) ? (t.apoio_ids as unknown[]).map(String) : t.apoio_id ? [String(t.apoio_id)] : [];
      return {
        id: String(t.id), title: String(t.title), col: (isTaskCol(t.col) ? t.col : "a_fazer") as TaskCol, due: (t.due_date as string | null) ?? null,
        priority: String(t.priority ?? "normal"), tipo: (t.tipo as string | null) ?? null, labels: Array.isArray(t.labels) ? (t.labels as string[]) : [],
        feitos: ck.filter((c) => c.done).length, total: ck.length, assignedTo: (t.assigned_to as string | null) ?? null, apoios,
        createdBy: (t.created_by as string | null) ?? null,
        colDesde: (t.col_desde as string | null) ?? null, archivedAt: (t.archived_at as string | null) ?? null, recorrente: !!t.recorrencia,
        processo: one<{ numero_mask: string | null }>(t.processes)?.numero_mask ?? null, cliente: one<{ name: string }>(t.clients)?.name ?? null,
        processId: (t.process_id as string | null) ?? null, clientId: (t.client_id as string | null) ?? null,
      };
    });
    const base = meus ? todas.filter((t) => t.assignedTo === user.id || t.apoios.includes(user.id)) : todas;
    const em7 = addDiasISO(hoje, 7);
    const estaSemana = semanaAtual(hoje);
    const lista = base.filter((t) => {
      if (qn && !(normalizeBusca(t.title).includes(qn) || normalizeBusca(t.cliente).includes(qn) || (qd.length >= 4 && cnjDigits(t.processo).includes(qd)))) return false;
      if (sp.tipo && t.tipo !== sp.tipo) return false;
      if (sp.alta === "1" && t.priority !== "alta") return false;
      const aberta = t.col !== "feito";
      if (sp.venc === "atrasadas" && !(aberta && t.due && t.due < hoje)) return false;
      if (sp.venc === "hoje" && !(aberta && t.due === hoje)) return false;
      if (sp.venc === "semana" && !(aberta && t.due && t.due >= hoje && t.due <= em7)) return false;
      if (sp.venc === "estasemana" && !(aberta && t.due && t.due >= estaSemana.de && t.due <= estaSemana.ate)) return false;
      if (sp.venc === "sem" && t.due) return false;
      return true;
    });
    // "Nova tarefa" fica na barra de filtros (abre a janela); ?novo=1 também abre (estado vazio, atalhos, menu)
    const novaTarefa = (
      <NewTaskForm open={!!sp.novo} userId={user.id} hoje={hoje} amanha={addDiasISO(hoje, 1)} membros={membros}
        processos={opcoes.processos} clientes={opcoes.clientes} etiquetas={etiquetas.filter((l) => !l.archived).map(chip)}
        modelos={modelos.filter((m) => !m.archived)} abrirBase={`${url({ tab: "tarefas", card: null })}&card=t.`} botaoClassName="btn-primary py-2" />
    );
    filtros = <BoardFilters tab="tarefas" tribunais={[]} total={base.length} mostrando={lista.length} acao={novaTarefa} />;
    if (!arquivadas && base.length > 0) {
      const abertas = base.filter((t) => t.col !== "feito");
      const atrasadas = abertas.filter((t) => !!t.due && t.due < hoje).length;
      resumo = (
        <>
          {meus ? "Com você" : "No escritório"}: {abertas.length === 1 ? "1 tarefa aberta" : `${abertas.length} tarefas abertas`}
          {abertas.length > 0 && <>, {atrasadas === 0 ? "nenhuma atrasada" : (
            <Link href={url({ tab: "tarefas", venc: "atrasadas", card: null, q: null, tipo: null, alta: null, arq: null })} scroll={false} className="font-semibold text-danger underline underline-offset-2 hover:no-underline">
              {atrasadas === 1 ? "1 atrasada" : `${atrasadas} atrasadas`}
            </Link>
          )}</>}.
        </>
      );
    }

    if (arquivadas) {
      return (
        <>
          {lista.length === 0
            ? <Vazio desenho={<PranchetaDesenho size={128} />} titulo="Nenhuma tarefa arquivada" texto="As tarefas arquivadas ficam aqui, prontas para restaurar."><Link href={url({ arq: null })} className="btn-ghost">Voltar ao quadro</Link></Vazio>
            : <ul className="space-y-2">{lista.map((t) => <ArchivedTask key={t.id} id={t.id} title={t.title} quando={t.archivedAt ? dmy(diaBR(t.archivedAt)) : "—"} openHref={cardHref("t", t.id)} podeExcluir={podeExcluirTarefa} podeRestaurar={podeMexerTarefa(t)} />)}</ul>}
        </>
      );
    }

    let vazio: ReactNode = null;
    if (todas.length === 0) {
      vazio = (
        <Vazio desenho={<PranchetaDesenho size={128} />} titulo="Nenhuma tarefa em andamento"
          texto="Anote o que precisa ser feito: a tarefa entra na primeira coluna, com responsável e data, e anda pelas colunas até ficar pronta.">
          <Link href={url({ novo: "1" })} scroll={false} className="btn-primary">+ Nova tarefa</Link>
        </Vazio>
      );
    } else if (base.length === 0) {
      vazio = <Vazio desenho={<PranchetaDesenho size={128} />} texto="Nenhuma tarefa com você como responsável ou apoio."><Link href={url({ meus: "0" })} className="btn-ghost">Ver as de todos</Link></Vazio>;
    } else if (lista.length === 0) {
      vazio = <Vazio desenho={<PranchetaDesenho size={128} />} titulo="Nenhuma tarefa com esses filtros" texto="Tire os filtros para ver todas."><Link href={semFiltros("tarefas")} className="btn-ghost">Limpar filtros</Link></Vazio>;
    }

    const visiveis = colunasTarefa(cfg);
    // Tarefas criadas por fluxo de trabalho: selo com o prazo de origem (sem a migração, mapa vazio)
    const fluxoDe = vazio ? new Map<string, VinculoFluxo>() : await vinculosDeFluxo(supabase, office.id, lista.map((t) => t.id), (d) => cardHref("d", d));
    const colunas = TASK_COLS.filter((c) => !cfg.tarefas.ocultas.includes(c.key) || lista.some((t) => t.col === c.key))
      .map((c) => ({ key: c.key, label: labelTaskCol(cfg, c.key), oculta: cfg.tarefas.ocultas.includes(c.key) }));

    return (
      <>
        {vazio ?? (
          <Quadro tipo="t" colunas={colunas.map((c) => ({ id: `tarefa-${c.key}`, label: c.label, count: lista.filter((t) => t.col === c.key).length }))}>
            {colunas.map((c) => {
              const items = lista.filter((t) => t.col === c.key);
              return (
                <Coluna key={c.key} id={`tarefa-${c.key}`} label={c.label} count={items.length} oculta={c.oculta} dropKey={c.key}
                  limite={c.key === "fazendo" ? cfg.limiteAndamento : undefined}
                  nota={c.key === "feito" ? `Concluídas nos últimos ${cfg.diasNoQuadro} dias.` : undefined}>
                  {items.map((t) => (
                    <li key={t.id}>
                      <TaskCard id={t.id} col={t.col} title={t.title} priority={t.priority} due={t.due} hoje={hoje}
                        processo={t.processo} cliente={t.cliente}
                        processoHref={t.processId ? `/app/processos/${t.processId}` : null}
                        clienteHref={podeVerClientes && t.clientId ? `/app/clientes/${t.clientId}` : null}
                        responsavel={resp(t.assignedTo)} apoios={t.apoios.map((a) => resp(a)).filter((r): r is NonNullable<Responsavel> => !!r)}
                        tipo={tipoLabel(t.tipo)} labels={t.labels.map((id) => etiquetaPorId.get(id)).filter((l): l is Label => !!l).map(chip)}
                        checklist={{ feitos: t.feitos, total: t.total }} parado={diasDesde(t.colDesde)} recorrente={t.recorrente}
                        cols={visiveis} openHref={cardHref("t", t.id)} podeMexer={podeMexerTarefa(t)} fluxo={fluxoDe.get(t.id) ?? null} />
                    </li>
                  ))}
                </Coluna>
              );
            })}
          </Quadro>
        )}
      </>
    );
  }

  /* ---------- Processos ---------- */
  async function processos(): Promise<ReactNode> {
    const [{ rows: data, cortado: c }, { data: pubs }] = await Promise.all([
      emPaginas((de, ate) => supabase.from("processes")
        .select("id, numero_mask, classe, tribunal, status, etapa, etapa_desde, area, etapa_ignorada, etapa_sugerida, etapa_sugerida_motivo, etapa_sugerida_trecho, clients(name)")
        .eq("office_id", office.id).order("created_at", { ascending: false }).order("id").range(de, ate)),
      // regras locais: só as publicações mais recentes interessam (3 por processo)
      supabase.from("publications").select("process_id, tipo_documento, classe, ai_ato, ai_title, ai_summary, data_disponibilizacao")
        .eq("office_id", office.id).not("process_id", "is", null).eq("ativo", true).order("data_disponibilizacao", { ascending: false }).limit(1000),
    ]);
    if (tab === "processos") cortado = c;
    const porProcesso = new Map<string, PubResumo[]>();
    for (const p of pubs ?? []) {
      const k = String(p.process_id);
      const arr = porProcesso.get(k) ?? [];
      if (arr.length < 3) arr.push({ tipo_documento: p.tipo_documento, classe: p.classe, ai_ato: p.ai_ato, ai_title: p.ai_title, ai_summary: p.ai_summary, data: p.data_disponibilizacao });
      porProcesso.set(k, arr);
    }
    const partesProc = await partesDos(data.length <= 600 ? data.map((p) => String(p.id)) : undefined);
    const todos = data.map((p) => {
      const etapa: EtapaProcesso = isEtapaProcesso(p.etapa) ? p.etapa : "conhecimento";
      const pt = partesProc.get(String(p.id));
      const sug = sugestaoFinal(etapa, p.etapa_ignorada,
        { etapa: p.etapa_sugerida, motivo: p.etapa_sugerida_motivo, trecho: p.etapa_sugerida_trecho },
        sugerirEtapa(etapa, p.classe as string | null, porProcesso.get(String(p.id)) ?? []));
      return {
        id: String(p.id), numero: (p.numero_mask as string | null) ?? "sem número", classe: (p.classe as string | null) ?? null,
        tribunal: ((p.tribunal as string | null) ?? null)?.toUpperCase() ?? null, status: String(p.status ?? "ativo"), etapa,
        etapaDesde: (p.etapa_desde as string | null) ?? null, area: (p.area as string | null) ?? null,
        cliente: one<{ name: string }>(p.clients)?.name ?? null, sug, titulo: pt?.titulo ?? null, partes: pt?.busca ?? "",
      };
    });
    sugestoes = todos.filter((p) => p.sug).map((p) => ({
      id: p.id, numero: p.numero, atual: labelEtapaProcesso(cfg, p.etapa), etapa: p.sug!.etapa, label: labelEtapaProcesso(cfg, p.sug!.etapa),
      motivo: p.sug!.motivo, trecho: p.sug!.trecho ?? null, ia: !!p.sug!.ia, href: cardHref("p", p.id),
      titulo: p.titulo, tribunal: p.tribunal, fonte: p.sug!.fonte ?? null, fichaHref: `/app/processos/${p.id}`,
    }));

    if (todos.length === 0) {
      return (
        <Vazio desenho={<PastaDesenho size={128} />} texto="Nenhum processo cadastrado. Cadastre pelo número CNJ; as próximas publicações dele já chegam ligadas.">
          <Link href="/app/processos?novo=1" className="btn-primary">Cadastrar processo</Link>
        </Vazio>
      );
    }
    const tribunais = [...new Set(todos.map((p) => p.tribunal).filter((t): t is string => !!t))].sort();
    const lista = todos.filter((p) => {
      if (qn && !(normalizeBusca(p.cliente).includes(qn) || p.partes.includes(qn) || normalizeBusca(p.classe).includes(qn) || (qd.length >= 4 && cnjDigits(p.numero).includes(qd)))) return false;
      if (sp.area === "sem" ? !!p.area : sp.area && p.area !== sp.area) return false;
      if (sp.trib && p.tribunal !== sp.trib) return false;
      return true;
    });
    const sugerir = (
      <Link href={url({ etapas: "1", ler: iaProcessoLigada(office) ? "1" : undefined })} scroll={false} className="btn-ghost py-2"
        title="A IA lê as movimentações e publicações e sugere a etapa de cada processo. Você aceita ou ignora.">
        <Sparkles size={15} aria-hidden /> Sugerir etapas
        {sugestoes.length > 0 && <span className="rounded-full bg-ink px-1.5 font-mono text-caption tabular-nums text-sheet">{sugestoes.length}<span className="sr-only"> {sugestoes.length === 1 ? "sugestão para revisar" : "sugestões para revisar"}</span></span>}
      </Link>
    );
    if (tab === "processos") filtros = <BoardFilters tab="processos" tribunais={tribunais} total={todos.length} mostrando={lista.length} acao={sugerir} />;
    if (lista.length === 0) {
      return <Vazio desenho={<PastaDesenho size={128} />} titulo="Nenhum processo com esses filtros" texto="Tire os filtros para ver todas as etapas."><Link href={semFiltros("processos")} className="btn-ghost">Limpar filtros</Link></Vazio>;
    }

    const visiveis = colunasProcesso(cfg);
    const colunas = ETAPAS_PROCESSO.filter((c) => !cfg.processos.ocultas.includes(c.key) || lista.some((p) => p.etapa === c.key))
      .map((c) => ({ key: c.key, label: labelEtapaProcesso(cfg, c.key), oculta: cfg.processos.ocultas.includes(c.key) }));
    return (
      <Quadro tipo="p" colunas={colunas.map((c) => ({ id: `proc-${c.key}`, label: c.label, count: lista.filter((p) => p.etapa === c.key).length }))}>
        {colunas.map((c) => {
          const items = lista.filter((p) => p.etapa === c.key);
          return (
            <Coluna key={c.key} id={`proc-${c.key}`} label={c.label} count={items.length} oculta={c.oculta} dropKey={c.key}>
              {items.map((p) => (
                <li key={p.id}>
                  <ProcessCard id={p.id} numero={p.numero} titulo={p.titulo} tribunal={p.tribunal} classe={corrigirCaixaAlta(p.classe)} cliente={p.cliente} area={areaLabel(p.area)}
                    suspenso={p.status === "suspenso"} etapa={p.etapa} parado={diasDesde(p.etapaDesde)}
                    sugestao={p.sug ? labelEtapaProcesso(cfg, p.sug.etapa) : null} cols={visiveis} openHref={cardHref("p", p.id)} />
                </li>
              ))}
            </Coluna>
          );
        })}
      </Quadro>
    );
  }

  /* ---------- Gavetas de detalhe ---------- */

  function NaoEncontrado() {
    return (
      <CardDrawer title="Item não encontrado" closeHref={closeHref}>
        <p className="text-sm text-muted">Este item não existe mais ou pertence a outro escritório.</p>
        <Link href={closeHref} className="btn-ghost mt-4">Voltar ao quadro</Link>
      </CardDrawer>
    );
  }

  function Campo({ rotulo, children }: { rotulo: string; children: ReactNode }) {
    return (
      <div>
        <dt className="eyebrow">{rotulo}</dt>
        <dd className="mt-0.5 text-sm text-ink">{children}</dd>
      </div>
    );
  }

  /** Últimas movimentações do cartão (o RLS deixa o membro ler só as ações do quadro). */
  async function historico(entity: "task" | "deadline" | "process", id: string): Promise<HistoricoItem[]> {
    const { data } = await supabase.from("activity_log").select("id, action, user_id, meta, created_at")
      .eq("office_id", office.id).eq("entity", entity).eq("entity_id", id).in("action", ACOES_HISTORICO)
      .order("created_at", { ascending: false }).limit(20);
    return (data ?? []).map((r) => ({
      id: String(r.id), quando: String(r.created_at),
      quem: r.user_id ? resp(String(r.user_id))?.nome ?? "Alguém da equipe" : "Sistema",
      texto: textoAcao(String(r.action), (r.meta && typeof r.meta === "object" ? r.meta : {}) as Record<string, unknown>),
    }));
  }

  function textoAcao(acao: string, meta: Record<string, unknown>): string {
    const de = meta.from, para = meta.to;
    const mov = (a: string | null, b: string | null) => (a && b ? `moveu de ${a} para ${b}.` : b ? `moveu para ${b}.` : "moveu o cartão.");
    switch (acao) {
      case "task.created": return meta.from === "publication" ? "criou a tarefa a partir de uma publicação." : "criou a tarefa.";
      case "task.updated": return "editou a tarefa.";
      case "task.moved": return mov(isTaskCol(de) ? labelTaskCol(cfg, de) : null, isTaskCol(para) ? labelTaskCol(cfg, para) : null);
      case "task.archived": return "arquivou a tarefa.";
      case "task.restored": return "restaurou a tarefa.";
      case "deadline.manual": return "lançou o prazo.";
      case "deadline.confirmed": return "confirmou o prazo.";
      case "deadline.etapa": return mov(isEtapaPrazo(de) ? labelEtapaPrazo(cfg, de) : null, isEtapaPrazo(para) ? labelEtapaPrazo(cfg, para) : null);
      case "deadline.done": return "marcou o prazo como cumprido.";
      case "deadline.assigned": return typeof para === "string" && para ? `passou o prazo para ${resp(para)?.nome ?? "outra pessoa"}.` : "tirou o responsável do prazo.";
      case "deadline.conferencia_ok": return "conferiu o trabalho. Pode protocolar.";
      case "deadline.conferencia_devolvida": return typeof meta.observacao === "string" && meta.observacao ? `devolveu na conferência: “${meta.observacao}”` : "devolveu na conferência.";
      case "deadline.conferido": return "conferiu a data no sistema do tribunal.";
      case "deadline.conferido_desfeito": return "desfez a conferência no tribunal.";
      case "deadline.recalculated": return typeof meta.para === "string" ? `recalculou a data fatal para ${dmy(meta.para)}.` : "recalculou o prazo.";
      case "process.etapa": return mov(isEtapaProcesso(de) ? labelEtapaProcesso(cfg, de) : null, isEtapaProcesso(para) ? labelEtapaProcesso(cfg, para) : null);
      case "process.area": return `mudou a área para ${areaLabel(typeof meta.area === "string" ? meta.area : null) ?? "sem área"}.`;
      default: return "atualizou.";
    }
  }

  async function gavetaTarefa(id: string): Promise<ReactNode> {
    // "*": inclui apoio_ids quando a migração 20261210000400_1 já rodou
    const { data: t } = await supabase.from("tasks").select("*, processes(numero_mask)")
      .eq("id", id).eq("office_id", office.id).maybeSingle();
    if (!t) return <NaoEncontrado />;
    const labels = Array.isArray(t.labels) ? (t.labels as string[]) : [];
    const task: TaskData = {
      id: String(t.id), title: String(t.title), description: (t.description as string | null) ?? "", tipo: (t.tipo as string | null) ?? "",
      assigned_to: (t.assigned_to as string | null) ?? "", apoio_id: (t.apoio_id as string | null) ?? "",
      apoio_ids: Array.isArray(t.apoio_ids) ? (t.apoio_ids as unknown[]).map(String) : t.apoio_id ? [String(t.apoio_id)] : [],
      requested_by: (t.requested_by as string | null) ?? "",
      due_date: (t.due_date as string | null) ?? "", priority: String(t.priority ?? "normal"), process_id: (t.process_id as string | null) ?? "",
      client_id: (t.client_id as string | null) ?? "", labels, recorrencia: (t.recorrencia as string | null) ?? "",
      checklist: parseChecklist(t.checklist), archived: !!t.archived_at, deadlineLinked: !!t.deadline_id,
    };
    const col: TaskCol = isTaskCol(t.col) ? t.col : "a_fazer";
    const visiveisT = colunasTarefa(cfg);
    const colsTarefa = visiveisT.some((c) => c.key === col) ? visiveisT : [...visiveisT, { key: col, label: labelTaskCol(cfg, col) }];
    const criador = resp(t.created_by as string | null);
    // processo de fora da lista (limite de 1000) continua selecionável
    const procs = opcoes.processos.some((p) => p.id === task.process_id) || !task.process_id
      ? opcoes.processos
      : [{ id: task.process_id, nome: one<{ numero_mask: string | null }>(t.processes)?.numero_mask ?? "Processo atual" }, ...opcoes.processos];
    return (
      <CardDrawer title={task.title} eyebrow={`Tarefa · ${labelTaskCol(cfg, col)}`} closeHref={closeHref}>
        <p className="mb-4 text-small text-muted">
          Criada {criador ? `por ${criador.nome} ` : ""}em {dmy(diaBR(String(t.created_at)))}
          {t.done_at ? ` · concluída em ${dmy(diaBR(String(t.done_at)))}` : ""}
        </p>
        {(task.process_id || t.deadline_id || (podeVerClientes && task.client_id)) && (
          <div className="mb-4 flex flex-wrap gap-2">
            {task.process_id && <Link href={`/app/processos/${task.process_id}`} className="btn-ghost">Abrir processo</Link>}
            {t.deadline_id && <Link href={cardHref("d", String(t.deadline_id))} scroll={false} className="btn-ghost">Ver o prazo</Link>}
            {podeVerClientes && task.client_id && <Link href={`/app/clientes/${task.client_id}`} className="btn-ghost">Abrir cliente</Link>}
          </div>
        )}
        <TaskEditor key={task.id} task={task} col={col} hoje={hoje} amanha={addDiasISO(hoje, 1)} cols={colsTarefa} membros={membros} processos={procs} clientes={opcoes.clientes}
          etiquetas={etiquetas.filter((l) => !l.archived || labels.includes(l.id)).map(chip)}
          podeExcluir={podeExcluirTarefa} closeHref={closeHref}
          podeEditar={podeMexerTarefa({ assignedTo: task.assigned_to || null, createdBy: (t.created_by as string | null) ?? null, apoios: task.apoio_ids })} />
        <Historico itens={await historico("task", id)} />
      </CardDrawer>
    );
  }

  async function gavetaPrazo(id: string): Promise<ReactNode> {
    const { data: d } = await supabase.from("deadlines")
      .select("id, title, data_inicio, data_fim, meta_interna, status, etapa, assigned_to, confirmed_by, confirmed_at, conferido_por, conferido_em, enviado_conferencia_por, conferido_tribunal, explanation, fundamento, prazo_dias, contagem, em_dobro, publication_id, process_id, done_at, processes(numero_mask, tribunal, clients(id, name)), publications(tribunal)")
      .eq("id", id).eq("office_id", office.id).maybeSingle();
    if (!d) return <NaoEncontrado />;
    const proc = one<{ numero_mask: string | null; tribunal: string | null; clients: unknown }>(d.processes);
    const cli = one<{ id: string; name: string }>(proc?.clients);
    const cliente = cli?.name ?? null;
    const tribunal = (proc?.tribunal ?? one<{ tribunal: string | null }>(d.publications)?.tribunal ?? null)?.toUpperCase() ?? null;
    const status = String(d.status);
    const sugerido = status === "sugerido";
    const cumprido = status === "cumprido";
    const modoSug = sugerido ? modoConfirmar({ processId: (d.process_id as string | null) ?? null, publicationId: (d.publication_id as string | null) ?? null }) : null;
    if (status === "descartado" || status === "cancelado") {
      return (
        <CardDrawer title={String(d.title)} eyebrow="Prazo" closeHref={closeHref}>
          <p className="text-sm">Este prazo foi {status === "cancelado" ? "cancelado no DJEN" : "descartado"} e não aparece mais no quadro.</p>
        </CardDrawer>
      );
    }
    const etapa: EtapaPrazo = cumprido ? "concluido" : isEtapaPrazo(d.etapa) ? d.etapa : "a_fazer";
    const { data: hol } = await supabase.from("holidays").select("day, scope").in("scope", escoposDe([tribunal, null]))
      .gte("day", addDiasISO(hoje, -90)).lte("day", addDiasISO(hoje, 400)).limit(1000);
    const fer = feriadosDoTribunal((hol ?? []) as { day: string; scope: string | null }[], tribunal);
    const sit = situacaoPrazo(d.data_fim as string | null, hoje, fer, d.meta_interna as string | null);
    const assigned = (d.assigned_to as string | null) ?? null;
    const enviado = (d.enviado_conferencia_por as string | null) ?? null;
    const conferido = (d.conferido_por as string | null) ?? null;
    const motivo = cumprido || sugerido ? null : motivoConcluir({ conferidoPor: conferido, enviadoPor: enviado, responsavel: assigned });
    const cols = colunasPrazo(cfg);
    const colsComAtual = cols.some((c) => c.key === etapa) ? cols : [...cols, { key: etapa, label: labelEtapaPrazo(cfg, etapa) }];
    const resumo = (d.explanation as { resumo?: string } | null)?.resumo ?? null;
    const numero = proc?.numero_mask ?? null;
    const primeiroNome = cliente?.trim().split(/\s+/)[0] ?? null;
    const mensagemCliente = !sugerido && (etapa === "avisar_cliente" || etapa === "concluido")
      ? `Olá${primeiroNome ? `, ${primeiroNome}` : ""}. Passando para avisar que cumprimos o prazo "${String(d.title)}"${numero ? ` no processo ${numero}` : ""}. Seguimos acompanhando e avisamos assim que houver novidade.`
      : null;
    // contato do cliente para "Avisar o cliente" (só para quem vê clientes; sem as colunas de canal preferido/bloqueios, segue sem elas)
    // Canais bloqueados pelo cliente (LGPD) e "não contatar" não viram atalho de envio.
    let contato: ContatoCliente | null = null;
    if (mensagemCliente && cli?.id && podeVerClientes) {
      let r = await supabase.from("clients").select("email, phone, preferred_channel, canais_bloqueados").eq("id", cli.id).eq("office_id", office.id).maybeSingle();
      if (r.error) r = await supabase.from("clients").select("email, phone, preferred_channel").eq("id", cli.id).eq("office_id", office.id).maybeSingle();
      if (r.error) r = await supabase.from("clients").select("email, phone").eq("id", cli.id).eq("office_id", office.id).maybeSingle();
      const c = (r.data ?? null) as { email?: string | null; phone?: string | null; preferred_channel?: string | null; canais_bloqueados?: unknown } | null;
      if (c) {
        const fone = String(c.phone ?? "").replace(/\D/g, "");
        const wa = fone.length === 10 || fone.length === 11 ? `55${fone}` : (fone.length === 12 || fone.length === 13) && fone.startsWith("55") ? fone : null;
        const email = (c.email ?? "").trim();
        const liberado = (canal: CanalLgpd) => canalLiberado(canal, c);
        const bloqueados = CANAIS_LGPD.filter(([k]) => !liberado(k)).map(([, label]) => label);
        contato = {
          nome: cliente, whatsapp: liberado("whatsapp") ? wa : null, telefone: liberado("ligacao") && fone.length >= 8 ? (wa ?? fone) : null,
          email: liberado("email") && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
          preferido: c.preferred_channel ?? null, bloqueados,
          assunto: numero ? `Andamento do processo ${numero}` : `Andamento: ${String(d.title)}`,
        };
      }
    }
    const dias = d.prazo_dias as number | null;
    const contagem = dias ? `${dias} ${dias === 1 ? "dia" : "dias"} ${d.contagem === "corridos" ? "corridos" : "úteis"}${d.em_dobro ? ", em dobro" : ""}` : null;
    const SIT = { danger: "text-danger font-semibold", warn: "text-warn font-semibold", ok: "text-brand-700", muted: "text-muted" } as const;

    return (
      <CardDrawer title={String(d.title)} eyebrow={sugerido ? "Prazo · a confirmar" : `Prazo · ${labelEtapaPrazo(cfg, etapa)}`} closeHref={closeHref}>
        <dl className="mb-4 grid grid-cols-2 gap-3">
          <Campo rotulo="Data fatal"><span className="text-data">{dmy(d.data_fim as string | null)}</span>{!cumprido && <span className={`block text-small ${SIT[sit.tom]}`}>{sit.texto}</span>}</Campo>
          <Campo rotulo="Meta interna">{dmy(d.meta_interna as string | null)}</Campo>
          <Campo rotulo="Processo">{numero && d.process_id ? <Link href={`/app/processos/${d.process_id}`} className="text-data btn-link">{numero}</Link> : "sem processo"}</Campo>
          <Campo rotulo="Cliente">{cliente && cli?.id && podeVerClientes ? <Link href={`/app/clientes/${cli.id}`} className="btn-link">{cliente}</Link> : cliente ?? "—"}</Campo>
          {contagem && <Campo rotulo="Contagem">{contagem}</Campo>}
          {tribunal && <Campo rotulo="Tribunal">{tribunal}</Campo>}
          {d.fundamento && <Campo rotulo="Fundamento">{String(d.fundamento)}</Campo>}
          {d.confirmed_by && <Campo rotulo="Confirmado por">{resp(d.confirmed_by as string)?.nome}{d.confirmed_at ? ` em ${dmy(diaBR(String(d.confirmed_at)))}` : ""}</Campo>}
          {cumprido && d.done_at && <Campo rotulo="Cumprido em">{dmy(diaBR(String(d.done_at)))}</Campo>}
          <Campo rotulo="No tribunal">{d.conferido_tribunal ? "Data conferida no tribunal" : "Ainda não conferida no tribunal"}</Campo>
        </dl>
        {resumo && <p className="mb-4 rounded-lg border border-line bg-sunken p-4 font-serif text-[0.9375rem] leading-relaxed text-ink-2">{resumo}</p>}
        <div className="mb-6 flex flex-wrap items-start gap-2">
          {modoSug && <ConfirmarPrazoButton id={String(d.id)} fatal={d.data_fim as string | null} modo={modoSug}>{modoSug === "cadastrar" ? "Cadastrar processo e confirmar" : "Confirmar prazo"}</ConfirmarPrazoButton>}
          {d.publication_id && <Link href={`/app/publicacoes/${d.publication_id}`} className={sugerido && !modoSug ? "btn-primary" : "btn-ghost"}>{sugerido ? (modoSug ? "Conferir na publicação" : "Conferir e confirmar na publicação") : "Abrir publicação"}</Link>}
          {!d.publication_id && sugerido && <Link href={`/app/agenda?abrir=prazo:${String(d.id)}`} className={modoSug ? "btn-ghost" : "btn-primary"}>{modoSug ? "Conferir a contagem" : "Conferir e confirmar"}</Link>}
          {d.process_id && <Link href={`/app/processos/${d.process_id}`} className="btn-ghost">Abrir processo</Link>}
          {!sugerido && (
            <Link href={`/app/agenda?${d.data_fim ? `d=${String(d.data_fim).slice(0, 10)}&` : ""}abrir=prazo:${String(d.id)}`} className="btn-ghost">
              <CalendarClock size={15} aria-hidden /> Ver na agenda
            </Link>
          )}
        </div>
        <DeadlinePanel key={String(d.id)} id={String(d.id)} etapa={etapa} sugerido={sugerido} cumprido={cumprido} cols={colsComAtual}
          bloqueioConcluir={motivo} podeReabrir={podeReabrirPrazo}
          responsavelId={assigned} podeTrocarResponsavel={socio || permPassar || assigned === user.id} membros={membros}
          naConferencia={etapa === "conferir"}
          conferidoTexto={conferido ? `Conferido por ${resp(conferido)?.nome ?? "alguém da equipe"}${d.conferido_em ? ` em ${dmy(diaBR(String(d.conferido_em)))}` : ""}. Pode protocolar.` : null}
          podeConferirAgora={etapa === "conferir" && !conferido && podeConferirPrazos && podeConferir(user.id, enviado, assigned, equipeDeUm)}
          mensagemCliente={mensagemCliente} contato={contato} />
        <Historico itens={await historico("deadline", id)} />
      </CardDrawer>
    );
  }

  async function gavetaProcesso(id: string): Promise<ReactNode> {
    const { data: p } = await supabase.from("processes")
      .select("id, numero_mask, classe, tribunal, orgao, status, etapa, etapa_desde, area, etapa_ignorada, etapa_sugerida, etapa_sugerida_motivo, etapa_sugerida_trecho, clients(name)")
      .eq("id", id).eq("office_id", office.id).maybeSingle();
    if (!p) return <NaoEncontrado />;
    const [{ data: prox }, { data: pubs }, { count: abertas }] = await Promise.all([
      supabase.from("deadlines").select("id, title, data_fim, status").eq("office_id", office.id).eq("process_id", id)
        .in("status", ["sugerido", "confirmado"]).order("data_fim", { ascending: true }).limit(5),
      supabase.from("publications").select("tipo_documento, classe, ai_ato, ai_title, ai_summary, data_disponibilizacao")
        .eq("office_id", office.id).eq("process_id", id).eq("ativo", true).order("data_disponibilizacao", { ascending: false }).limit(3),
      // mesmas tarefas que o quadro de Tarefas mostra (as antigas ligadas a prazo ficam fora)
      supabase.from("tasks").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("process_id", id)
        .is("archived_at", null).is("deadline_id", null).neq("col", "feito"),
    ]);
    const etapa: EtapaProcesso = isEtapaProcesso(p.etapa) ? p.etapa : "conhecimento";
    const s = sugestaoFinal(etapa, p.etapa_ignorada,
      { etapa: p.etapa_sugerida, motivo: p.etapa_sugerida_motivo, trecho: p.etapa_sugerida_trecho },
      sugerirEtapa(etapa, p.classe as string | null, (pubs ?? []).map((x) => ({
        tipo_documento: x.tipo_documento, classe: x.classe, ai_ato: x.ai_ato, ai_title: x.ai_title, ai_summary: x.ai_summary, data: x.data_disponibilizacao,
      }))));
    const sug = s ? { etapa: s.etapa, label: labelEtapaProcesso(cfg, s.etapa), motivo: s.motivo, trecho: s.trecho ?? null, ia: !!s.ia } : null;
    const cols = colunasProcesso(cfg);
    const colsComAtual = cols.some((c) => c.key === etapa) ? cols : [...cols, { key: etapa, label: labelEtapaProcesso(cfg, etapa) }];
    const numero = (p.numero_mask as string | null) ?? "Processo sem número";
    const STATUS: Record<string, string> = { ativo: "Ativo", suspenso: "Suspenso", arquivado: "Arquivado" };

    return (
      <CardDrawer title={numero} eyebrow={`Processo · ${labelEtapaProcesso(cfg, etapa)}`} closeHref={closeHref}>
        <dl className="mb-4 grid grid-cols-2 gap-3">
          <Campo rotulo="Tribunal">{(p.tribunal as string | null) ?? "—"}</Campo>
          <Campo rotulo="Classe">{corrigirCaixaAlta(p.classe as string | null) ?? "—"}</Campo>
          <Campo rotulo="Órgão">{(p.orgao as string | null) ?? "—"}</Campo>
          <Campo rotulo="Cliente">{one<{ name: string }>(p.clients)?.name ?? "—"}</Campo>
          <Campo rotulo="Situação">{STATUS[String(p.status)] ?? String(p.status)}</Campo>
          <Campo rotulo="Nesta etapa desde">{p.etapa_desde ? dmy(diaBR(String(p.etapa_desde))) : "—"}</Campo>
        </dl>
        <div className="mb-6 flex flex-wrap gap-2">
          <Link href={`/app/processos/${id}`} className="btn-ghost">Abrir ficha do processo</Link>
          {/* a contagem é de toda a equipe: o link abre em "Todos", sem outros filtros, buscando pelo número */}
          {p.numero_mask ? (
            <Link href={url({ tab: "tarefas", meus: "0", q: String(p.numero_mask), card: null, trib: null, semana: null, tipo: null, venc: null, alta: null, arq: null, area: null, de: null, ate: null, visao: null, ordem: null })} className="btn-ghost">
              Tarefas abertas ({abertas ?? 0})
            </Link>
          ) : (
            <span className="btn-ghost pointer-events-none text-muted">Tarefas abertas ({abertas ?? 0})</span>
          )}
        </div>
        <section className="mb-6" aria-labelledby="pp-prox">
          <h3 id="pp-prox" className="eyebrow mb-2">Próximos prazos</h3>
          {(prox ?? []).length === 0 ? <p className="text-sm text-muted">Nenhum prazo em aberto.</p> : (
            <ul className="space-y-1">
              {(prox ?? []).map((x) => (
                <li key={String(x.id)} className="flex items-center gap-2 text-sm">
                  <Link href={cardHref("d", String(x.id))} scroll={false} className="min-w-0 flex-1 truncate hover:underline" title={String(x.title)}>{String(x.title)}</Link>
                  <span className="shrink-0 whitespace-nowrap text-data text-muted">{dmy(x.data_fim as string | null)}{x.status === "sugerido" ? " · a confirmar" : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <ProcessPanel key={id} id={id} etapa={etapa} area={(p.area as string | null) ?? null} cols={colsComAtual} sugestao={sug} />
        <Historico itens={await historico("process", id)} />
      </CardDrawer>
    );
  }
}
