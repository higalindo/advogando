"use client";
import Link from "@/components/link";
import { useEffect, useId, useMemo, useRef, useState, useTransition, type ComponentType, type ReactNode } from "react";
import { useRouter } from "@/lib/nav-painel";
import {
  CalendarDays, ExternalLink, FileCheck, FileText, Gavel, History, Hourglass, ListChecks, Mail, MessageCircle, Sparkles, StickyNote, Trash2,
} from "lucide-react";
import { anotarProcesso, apagarAnotacao } from "../../../_actions/processos";
import { Modal, useConfirmacao } from "../modal";
import { AJUDA_MOVIMENTO, ROTULO_MOVIMENTO, contarPorTipo, type TipoMovimento } from "@/lib/movimentos";

export type TipoItem = "publicacao" | "andamento" | "prazo" | "evento" | "tarefa" | "nota" | "registro";

export type ItemLinha = {
  id: string;
  tipo: TipoItem;
  /** ISO (data "AAAA-MM-DD" ou data e hora). Ordena a linha do tempo. */
  quando: string;
  /** Mostra a hora? (só eventos com hora, andamentos e registros) */
  comHora?: boolean;
  titulo: string;
  detalhe?: string | null;
  href?: string | null;
  selos?: { texto: string; tom: "brand" | "danger" | "warn" | "info" | "muted" }[];
  riscado?: boolean;
  /** false: some com "Só o principal" ligado (histórico, tarefas feitas, andamentos menores). */
  principal?: boolean;
  /** Links extras do item (ex.: certidão, documento no tribunal). */
  links?: { rotulo: string; href: string; externo?: boolean }[];
  /** Publicação: mostra "Avisar o cliente". */
  avisar?: boolean;
  /** Anotação: quem escreveu e se a pessoa pode apagar. */
  autor?: string | null;
  apagavel?: boolean;
  /** Andamento: tipo da movimentação (despacho, decisão, sentença…), por regras da TPU (src/lib/movimentos.ts). */
  mov?: TipoMovimento;
  /** Publicação: origem (ex.: "DJEN", "PJe"). */
  fonte?: string;
  /** Publicação: tipo do ato (Despacho, Decisão, Sentença, Intimação…). */
  ato?: string | null;
  /** Publicação: situação na caixa (ex.: "Aberta na caixa", "Lida", "Prazo lançado"). */
  situacao?: { rotulo: string; tom: "brand" | "muted" | "warn" | "success" } | null;
  /** Publicação: resumo da IA. */
  resumoPub?: string | null;
  /** Publicação: cabeçalho do órgão + trecho do texto original (já cortado no servidor). */
  trecho?: { orgao?: string | null; texto: string } | null;
  /** Link interno da publicação (/app/publicacoes/{id}): mostra "Abrir publicação". */
  abrirHref?: string | null;
};

/** whatsapp/email: false quando o titular bloqueou o canal (aba Privacidade) ou pediu "não contatar" (canalLiberado). */
export type ContatoCliente = { id: string; nome: string; telefone: string | null; email: string | null; whatsapp: boolean; emailLiberado: boolean } | null;

const TIPOS: [TipoItem, string][] = [
  ["publicacao", "Publicações"],
  ["andamento", "Andamentos"],
  ["prazo", "Prazos"],
  ["evento", "Agenda"],
  ["tarefa", "Tarefas"],
  ["nota", "Anotações"],
  ["registro", "Histórico"],
];
const ROTULO: Record<TipoItem, string> = {
  publicacao: "Publicação", andamento: "Andamento", prazo: "Prazo", evento: "Agenda", tarefa: "Tarefa", nota: "Anotação", registro: "Histórico",
};
const COR: Record<TipoItem, string> = {
  publicacao: "bg-brand", andamento: "bg-info", prazo: "bg-danger", evento: "bg-warn", tarefa: "bg-ink-2", nota: "bg-brand-700", registro: "bg-muted",
};
const TOM: Record<NonNullable<ItemLinha["selos"]>[number]["tom"], string> = {
  brand: "border-brand-100 bg-brand-50 text-brand-700",
  danger: "border-deadline-critical-line bg-deadline-critical-bg text-deadline-critical",
  warn: "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon",
  info: "border-info/30 bg-info-50 text-info",
  muted: "border-line bg-sunken text-muted",
};
const TOM_SITUACAO: Record<NonNullable<ItemLinha["situacao"]>["tom"], string> = {
  brand: TOM.brand,
  muted: TOM.muted,
  warn: TOM.warn,
  success: "border-success/40 bg-success-50 text-success-700",
};
const ICONE: Record<TipoItem, ComponentType<{ size?: number; "aria-hidden"?: boolean; className?: string }>> = {
  publicacao: Mail, andamento: Gavel, prazo: Hourglass, evento: CalendarDays, tarefa: ListChecks, nota: StickyNote, registro: History,
};

/** Texto recolhido em 3 linhas, com botão para abrir/fechar quando for longo. */
function Recolhivel({ texto, limite, mais, menos, className, children }: {
  texto: string; limite: number; mais: string; menos: string; className?: string; children?: ReactNode;
}) {
  const id = useId();
  const ref = useRef<HTMLParagraphElement>(null);
  const [aberto, setAberto] = useState(false);
  // Começa pelo tamanho do texto (render do servidor); no navegador mede se o corte em 3 linhas escondeu algo
  // (no celular, textos curtos também passam de 3 linhas).
  const [cortado, setCortado] = useState(texto.length > limite);
  useEffect(() => {
    const el = ref.current;
    if (!el || aberto) return;
    const medir = () => setCortado(el.scrollHeight > el.clientHeight + 1);
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [aberto, texto]);
  const longo = aberto || cortado;
  return (
    <>
      <p ref={ref} id={id} className={`${className ?? ""} ${aberto ? "" : "line-clamp-3"} whitespace-pre-line`}>{children}{texto}</p>
      {longo && (
        <button type="button" className="btn-link mt-0.5 text-caption" aria-expanded={aberto} aria-controls={id} onClick={() => setAberto((a) => !a)}>
          {aberto ? menos : mais}
        </button>
      )}
    </>
  );
}

const fmt = (iso: string, comHora?: boolean) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso.split("-").reverse().join("/");
  const d = new Date(iso);
  const dia = d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  return comHora ? `${dia} ${d.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}` : dia;
};
/** Chave de ordenação: datas puras contam como meio-dia de Brasília. */
const ordem = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T12:00:00-03:00`) : Date.parse(iso)) || 0;
/** "Março de 2026" (fuso de Brasília). */
const mes = (iso: string) => {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00-03:00`) : new Date(iso);
  const s = d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Dia do item (AAAA-MM-DD) no fuso de Brasília. */
const diaDe = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }));
/** Dias corridos entre hoje e o dia do item (só para exibição): negativo = já passou. */
const diasDeHoje = (iso: string, hoje: string) => {
  const n = (d: string) => { const [a, m, dd] = d.split("-").map(Number); return Date.UTC(a, m - 1, dd); };
  const r = Math.round((n(diaDe(iso)) - n(hoje)) / 86_400_000);
  return Number.isFinite(r) ? r : null;
};
/** "hoje", "ontem", "há 3 dias", "em 5 dias", "há 4 meses", "há 2 anos". */
const relativo = (d: number) => {
  if (d === 0) return "hoje";
  if (d === 1) return "amanhã";
  if (d === -1) return "ontem";
  const n = Math.abs(d);
  const qtd = n < 60 ? `${n} dias` : n < 365 ? `${Math.floor(n / 30)} meses` : Math.floor(n / 365) === 1 ? "1 ano" : `${Math.floor(n / 365)} anos`;
  return d > 0 ? `em ${qtd}` : `há ${qtd}`;
};

const PASSO = 40;

/** Cor da etiqueta do tipo de movimentação (o texto sempre diz o tipo: a cor nunca é o único sinal). */
const TOM_MOV: Record<TipoMovimento, string> = {
  sentenca: "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon",
  decisao: "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon",
  despacho: "border-brand-100 bg-brand-50 text-brand-700",
  audiencia: "border-info/30 bg-info-50 text-info",
  intimacao: "border-info/30 bg-info-50 text-info",
  publicacao: "border-line bg-sunken text-ink-2",
  juntada: "border-line bg-sunken text-ink-2",
  outro: "border-line bg-sunken text-muted",
};

/** Telefone brasileiro só com dígitos e DDI 55 para o wa.me. */
const whats = (tel: string) => {
  const d = tel.replace(/\D/g, "");
  if (d.length < 10) return null;
  return d.startsWith("55") && d.length >= 12 ? d : `55${d}`;
};

function AvisarCliente({ item, contato, numero, onFechar }: { item: ItemLinha | null; contato: ContatoCliente; numero: string; onFechar: () => void }) {
  const [texto, setTexto] = useState("");
  const [base, setBase] = useState<string | null>(null);
  if (item && base !== item.id) {
    setBase(item.id);
    const primeiro = contato?.nome.split(/\s+/)[0] ?? "";
    setTexto(`Olá${primeiro ? `, ${primeiro}` : ""}. Saiu uma novidade no seu processo ${numero}: ${item.titulo}${(item.detalhe || item.resumoPub) ? ` — ${item.detalhe || item.resumoPub}` : ""}. Qualquer dúvida, estou à disposição.`);
  }
  const fone = contato?.telefone && contato.whatsapp ? whats(contato.telefone) : null;
  const email = contato?.emailLiberado ? contato.email : null;
  return (
    <Modal aberto={!!item} titulo="Avisar o cliente" sub={contato ? contato.nome : undefined} onFechar={onFechar}>
      {!contato ? (
        <p className="text-small text-ink-2">Este processo não tem cliente vinculado. Vincule o cliente nos dados do processo para poder avisá-lo.</p>
      ) : !fone ? (
        <div role="alert" className="space-y-3 text-small text-ink-2">
          {contato.telefone && !contato.whatsapp
            ? <p>{contato.nome} pediu para não ser contatado por WhatsApp{contato.email && !email ? " nem por e-mail" : ""} (aba Privacidade do cliente).</p>
            : <p>O cadastro de {contato.nome} está sem telefone{contato.email ? (email ? "" : " e o cliente pediu para não ser contatado por e-mail (aba Privacidade)") : " e sem e-mail"}.</p>}
          <div className="flex flex-wrap gap-2">
            <Link href={`/app/clientes/${contato.id}`} className="btn-primary">Abrir o cliente</Link>
            {email && <a className="btn-ghost" href={`mailto:${email}?subject=${encodeURIComponent(`Seu processo ${numero}`)}&body=${encodeURIComponent(texto)}`}>Mandar por e-mail</a>}
          </div>
        </div>
      ) : (
        <div className="grid gap-3">
          <label className="text-sm font-medium text-ink">Mensagem
            <textarea className="input mt-1" rows={6} value={texto} maxLength={2000} onChange={(e) => setTexto(e.target.value)} />
          </label>
          <p className="hint">Revise antes de enviar. Abre o WhatsApp com a mensagem pronta; o envio é seu.</p>
          <div className="flex flex-wrap justify-end gap-2">
            {email && <a className="btn-ghost" href={`mailto:${email}?subject=${encodeURIComponent(`Seu processo ${numero}`)}&body=${encodeURIComponent(texto)}`}>Por e-mail</a>}
            <a className="btn-primary inline-flex items-center gap-1.5" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${fone}?text=${encodeURIComponent(texto)}`} onClick={onFechar}>
              <MessageCircle size={14} aria-hidden />Abrir no WhatsApp
            </a>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Caixa "Anotar": a anotação entra na linha do tempo com autor e data. */
function Anotar({ processId }: { processId: string }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!aberto) {
    return <button type="button" className="btn-ghost inline-flex items-center gap-1.5" onClick={() => setAberto(true)}><StickyNote size={14} aria-hidden />Anotar</button>;
  }
  return (
    <form className="card w-full basis-full space-y-2 p-4" onSubmit={(e) => {
      e.preventDefault(); setErro(null);
      start(async () => {
        const r = await anotarProcesso(processId, texto);
        if (!r.ok) { setErro(r.error); return; }
        setTexto(""); setAberto(false); router.refresh();
      });
    }}>
      <label className="text-sm font-medium text-ink" htmlFor="nota-proc">Anotação</label>
      <textarea id="nota-proc" autoFocus className="input" rows={3} maxLength={4000} value={texto} onChange={(e) => setTexto(e.target.value)}
        placeholder="Ex.: liguei para o cartório, retorno na sexta." />
      {erro && <p role="alert" className="text-small text-danger">{erro}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={() => { setTexto(""); setErro(null); setAberto(false); }}>Cancelar</button>
        <button className="btn-primary" disabled={pending || !texto.trim()}>{pending ? "Salvando…" : "Salvar anotação"}</button>
      </div>
    </form>
  );
}

/**
 * Linha do tempo única do processo: publicações, andamentos do DataJud, prazos, agenda, tarefas, anotações e histórico,
 * do mais recente para o mais antigo, agrupada por mês, com filtro por tipo e "Só o principal".
 */
export function LinhaDoTempo({ itens, avisos = [], processId, podeAnotar = false, contato = null, numero = "", hoje }: {
  itens: ItemLinha[]; avisos?: string[]; processId?: string; podeAnotar?: boolean; contato?: ContatoCliente; numero?: string;
  /** Hoje (AAAA-MM-DD, Brasília), vindo do servidor: liga o "há 3 dias" / "em 5 dias" e o selo "Por vir". */
  hoje?: string;
}) {
  const router = useRouter();
  const presentes = useMemo(() => TIPOS.filter(([t]) => itens.some((i) => i.tipo === t)), [itens]);
  // Filtro por tipo: null = tudo
  const [filtroEscolhido, setFiltro] = useState<TipoItem | null>(null);
  // Se o tipo escolhido sumiu (ex.: apagou a última anotação), volta para "Tudo".
  const filtro = filtroEscolhido && presentes.some(([t]) => t === filtroEscolhido) ? filtroEscolhido : null;
  const [principal, setPrincipal] = useState(false);
  // Filtro por tipo de movimentação (só com Andamentos ativo): null = todos
  const [tipoMov, setTipoMov] = useState<TipoMovimento | null>(null);
  const porTipoMov = useMemo(() => contarPorTipo(itens.filter((i) => i.tipo === "andamento" && i.mov).map((i) => i.mov!)), [itens]);
  const [limite, setLimite] = useState(PASSO);
  const [avisar, setAvisar] = useState<ItemLinha | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [, start] = useTransition();
  const { perguntar, dialogo } = useConfirmacao();
  const ordenados = useMemo(() => [...itens].sort((a, b) => ordem(b.quando) - ordem(a.quando)), [itens]);
  const movAtivo = filtro === "andamento" ? tipoMov : null;
  const visiveis = ordenados.filter((i) =>
    (!filtro || i.tipo === filtro) && (!movAtivo || i.mov === movAtivo) && (!principal || i.principal !== false));
  const contagem = (t: TipoItem) => itens.filter((i) => i.tipo === t).length;
  const idBase = useId();

  const escolher = (t: TipoItem | null) => {
    setFiltro((f) => (t && f === t ? null : t));
    setTipoMov(null);
    setLimite(PASSO);
  };
  const chip = (on: boolean) => `inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${on ? "border-line bg-sheet text-ink shadow-sheet" : "border-dashed border-line bg-transparent text-muted hover:bg-sheet/60 hover:text-ink"}`;
  const num = (n: number) => <span className="font-mono text-[0.6875rem] tabular-nums text-muted">{n}</span>;

  const pagina = visiveis.slice(0, limite);
  const porMes = new Map<string, number>();
  for (const x of visiveis) { const m = mes(x.quando); porMes.set(m, (porMes.get(m) ?? 0) + 1); }
  const grupos: { mes: string; itens: ItemLinha[] }[] = [];
  for (const x of pagina) {
    const m = mes(x.quando);
    if (grupos.at(-1)?.mes === m) grupos.at(-1)!.itens.push(x); else grupos.push({ mes: m, itens: [x] });
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {itens.length > 0 && (
          <div role="group" aria-label="Filtrar a linha do tempo" className="flex flex-wrap items-center gap-1.5">
            <button type="button" aria-pressed={!filtro} className={chip(!filtro)} onClick={() => escolher(null)}>
              Tudo {num(itens.length)}
            </button>
            {presentes.map(([t, label]) => (
              <button key={t} type="button" aria-pressed={filtro === t} className={chip(filtro === t)} onClick={() => escolher(t)}>
                <span aria-hidden className={`inline-block size-2 rounded-full ${COR[t]}`} />{label} {num(contagem(t))}
              </button>
            ))}
          </div>
        )}
        <button type="button" role="switch" aria-checked={principal} className="ml-auto inline-flex min-h-9 items-center gap-2 rounded-full px-1 py-1 text-small text-ink-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          onClick={() => { setPrincipal((p) => !p); setLimite(PASSO); }} title="Esconde histórico, tarefas feitas e andamentos menores">
          <span aria-hidden className={`relative inline-block h-5 w-9 rounded-full transition-quick ${principal ? "bg-ink" : "bg-line-strong/40"}`}>
            <span className={`absolute top-0.5 size-4 rounded-full bg-sheet shadow-sheet transition-quick ${principal ? "left-[1.125rem]" : "left-0.5"}`} />
          </span>
          Só o principal
        </button>
        {processId && podeAnotar && <Anotar processId={processId} />}
      </div>
      {filtro === "andamento" && porTipoMov.length > 1 && (
        <div className="mb-4">
          <p id={`${idBase}-mov`} className="mb-1.5 text-small text-muted">Andamentos do tribunal por tipo</p>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-labelledby={`${idBase}-mov`}>
            <button type="button" aria-pressed={!tipoMov} className={chip(!tipoMov)} onClick={() => { setTipoMov(null); setLimite(PASSO); }}>Todos</button>
            {porTipoMov.map(({ tipo, n }) => (
              <button key={tipo} type="button" aria-pressed={tipoMov === tipo} title={AJUDA_MOVIMENTO[tipo]} className={chip(tipoMov === tipo)}
                onClick={() => { setTipoMov(tipoMov === tipo ? null : tipo); setLimite(PASSO); }}>
                {ROTULO_MOVIMENTO[tipo]} {num(n)}
              </button>
            ))}
          </div>
        </div>
      )}
      {avisos.map((a) => <p key={a} className="mb-2 text-small text-muted">{a}</p>)}
      {erro && <p role="alert" className="mb-2 text-small text-danger">{erro}</p>}
      {visiveis.length ? (
        <div className="space-y-5">
          {grupos.map((g, gi) => {
            const idMes = `${idBase}-m${gi}`;
            const qtd = porMes.get(g.mes) ?? g.itens.length;
            return (
              <section key={g.mes} aria-labelledby={idMes}>
                <div className="mb-2 flex items-center gap-3">
                  <h3 id={idMes} className="text-overline text-muted">{g.mes}</h3>
                  <span aria-hidden className="flex-1 border-t border-line" />
                  <span className="text-caption tabular-nums text-muted">{qtd} {qtd === 1 ? "item" : "itens"}</span>
                </div>
                <ol className="relative space-y-2.5 border-l border-line pl-5 lg:border-l-0 lg:pl-0">
                  {g.itens.map((x, xi) => {
                    const Icone = ICONE[x.tipo];
                    const abrir = x.abrirHref ?? (x.tipo === "publicacao" ? x.href ?? null : null);
                    const data = fmt(x.quando, x.comHora);
                    const meta = [x.fonte, ROTULO[x.tipo]].filter(Boolean).join(" · ");
                    const dias = hoje ? diasDeHoje(x.quando, hoje) : null;
                    const rel = dias === null ? null : relativo(dias);
                    // "Por vir": data no futuro e ainda não resolvido (prazo cumprido adiantado não leva o selo).
                    const porVir = dias !== null && dias > 0 && !x.riscado && !x.selos?.some((s) => s.texto === "Cumprido" || s.texto === "Feita" || s.texto === "Arquivada");
                    return (
                      <li key={`${x.tipo}-${x.id}`} className="relative lg:grid lg:grid-cols-[110px_minmax(0,1fr)] lg:gap-4">
                        {/* Celular: bolinha na linha vertical, como antes */}
                        <span aria-hidden className={`absolute -left-[26.5px] top-4 size-3 rounded-full border-2 border-canvas lg:hidden ${COR[x.tipo]}`} />
                        {/* lg: coluna da esquerda com ícone e data */}
                        <div className="relative hidden lg:flex lg:items-start lg:gap-2 lg:pt-3">
                          {xi < g.itens.length - 1 && <span aria-hidden className="absolute bottom-[-0.625rem] left-[13.5px] top-10 w-px bg-line" />}
                          <span aria-hidden className={`relative inline-flex size-7 shrink-0 items-center justify-center rounded-full text-sheet ${COR[x.tipo]}`}>
                            <Icone size={14} aria-hidden />
                          </span>
                          <span className="pt-1 text-caption leading-tight text-ink-2"><span className="text-data">{data}</span>{rel && <span className="mt-0.5 block text-muted">{rel}</span>}</span>
                        </div>
                        <div className={`card px-4 py-3 [overflow-wrap:anywhere] ${x.tipo === "nota" ? "border-brand-100 bg-brand-50/40" : ""}`}>
                          <div className="flex flex-wrap items-center gap-2 text-caption">
                            <span className="inline-flex flex-wrap items-center gap-x-1.5 text-muted">
                              <Icone size={13} aria-hidden className="lg:hidden" />
                              <span className="text-overline">{meta}</span>
                              <span className="lg:hidden" aria-hidden>·</span>
                              <span className="text-data text-ink-2 lg:hidden">{data}</span>
                              {rel && <span className="lg:hidden">({rel})</span>}
                            </span>
                            {porVir && <span className="badge rounded-md border-dashed border-line-strong/60 bg-transparent text-ink-2">Por vir</span>}
                            {x.autor && <span className="text-muted">por {x.autor}</span>}
                            {x.situacao && (
                              <span className={`badge rounded-md ${TOM_SITUACAO[x.situacao.tom]}`}><span className="sr-only">Situação: </span>{x.situacao.rotulo}</span>
                            )}
                            {x.ato && <span className="badge rounded-md border-line bg-sunken text-ink-2"><span className="sr-only">Ato: </span>{x.ato}</span>}
                            {x.mov && (
                              <span className={`badge rounded-md ${TOM_MOV[x.mov]}`} title={AJUDA_MOVIMENTO[x.mov]}>
                                <span className="sr-only">Tipo: </span>{ROTULO_MOVIMENTO[x.mov]}
                              </span>
                            )}
                            {x.selos?.map((s) => <span key={s.texto} className={`badge rounded-md ${TOM[s.tom]}`}>{s.texto}</span>)}
                            {x.tipo === "nota" && x.apagavel && (
                              <button type="button" className="ml-auto rounded-md p-1 text-muted hover:bg-sunken hover:text-danger" aria-label="Apagar anotação"
                                onClick={async () => {
                                  if (!(await perguntar({ titulo: "Apagar esta anotação?", confirmar: "Apagar", perigo: true }))) return;
                                  setErro(null);
                                  start(async () => { const r = await apagarAnotacao(x.id); if (!r.ok) setErro(r.error); else router.refresh(); });
                                }}>
                                <Trash2 size={13} aria-hidden />
                              </button>
                            )}
                          </div>
                          {x.href
                            ? <Link href={x.href} className={`mt-1 block text-ui font-semibold hover:underline ${x.riscado ? "text-muted line-through" : "text-ink"}`}>{x.titulo}</Link>
                            : <p className={`mt-1 text-ui ${x.tipo === "nota" ? "whitespace-pre-line font-normal" : "font-semibold"} ${x.riscado ? "text-muted line-through" : "text-ink"}`}>{x.titulo}</p>}
                          {x.detalhe && <p className="mt-0.5 line-clamp-2 text-small text-ink-2">{x.detalhe}</p>}
                          {x.resumoPub && (
                            <div className="mt-2 flex gap-2 rounded-lg bg-brand-50 px-3 py-2">
                              <Sparkles size={14} aria-hidden className="mt-0.5 shrink-0 text-brand-700" />
                              <div className="min-w-0">
                                <Recolhivel texto={x.resumoPub} limite={220} mais="ver mais" menos="ver menos" className="text-small text-ink-2">
                                  <span className="font-semibold text-brand-700">Resumo da publicação: </span>
                                </Recolhivel>
                              </div>
                            </div>
                          )}
                          {x.trecho?.texto && (
                            <div className="mt-2 border-l-2 border-line pl-3">
                              {x.trecho.orgao && <p className="text-caption font-semibold text-ink-2">{x.trecho.orgao}</p>}
                              <Recolhivel texto={x.trecho.texto} limite={200} mais="expandir" menos="recolher" className="text-small text-muted" />
                            </div>
                          )}
                          {(abrir || x.links?.length || x.avisar) && (
                            <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-small">
                              {abrir && <Link href={abrir} className="btn-link inline-flex items-center gap-1"><FileText size={12} aria-hidden />Abrir publicação</Link>}
                              {x.avisar && <button type="button" className="btn-link inline-flex items-center gap-1" onClick={() => setAvisar(x)}><MessageCircle size={12} aria-hidden />Avisar o cliente</button>}
                              {x.links?.map((l) => l.externo
                                ? <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer" className="btn-link inline-flex items-center gap-1"><ExternalLink size={12} aria-hidden />{l.rotulo}<span className="sr-only"> (abre em nova aba)</span></a>
                                : <a key={l.href} href={l.href} className="btn-link inline-flex items-center gap-1"><FileCheck size={12} aria-hidden />{l.rotulo}</a>)}
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            );
          })}
        </div>
      ) : (
        <p className="rounded-[14px] border border-dashed border-line px-5 py-6 font-voice text-[0.9375rem]">{itens.length ? "Nada com esses filtros." : "Nada registrado ainda. Publicações, andamentos, prazos, agenda e tarefas deste processo aparecem aqui."}</p>
      )}
      {visiveis.length > limite && (
        <button type="button" className="btn-ghost mt-3" onClick={() => setLimite((l) => l + PASSO)}>
          Mostrar mais ({visiveis.length - limite})
        </button>
      )}
      <AvisarCliente item={avisar} contato={contato} numero={numero} onFechar={() => setAvisar(null)} />
      {dialogo}
    </div>
  );
}
