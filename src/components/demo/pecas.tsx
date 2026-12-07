"use client";
/**
 * Peças compartilhadas das telas da demonstração. O contrato (como e quando usar) está no topo de tipos.ts.
 * Regras que valem aqui dentro também: só variantes de container (@3xl/demo:), nada de position: fixed,
 * nada de unidades de viewport.
 */
import { useEffect, useId, useRef, type KeyboardEvent as TecladoReact, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, X, type LucideIcon } from "lucide-react";
import { useDemo } from "@/components/demo/contexto";
import { dataCurta, formatarCNJ } from "@/components/demo/formato";
import { situacaoDoPrazo } from "@/components/demo/seletores";
import type { CorDeEtiqueta, Pessoa, Prazo, TomDePrazo } from "@/components/demo/tipos";

// Reexportações com nome (arquivo "use client" não pode usar `export *`): as telas importam tudo daqui.
export {
  hojeEmBrasilia, somarDias, diferencaEmDias, numeroDoDiaDaSemana, dataCurta, dataCompleta, dataLonga, diaDaSemanaCurto,
  diaDaSemana, dataComSemana, dataNaConta, mesPorExtenso, mesCurto, chaveDoMes, dataRelativa, horaCurta, moeda, moedaInteira,
  numero, porcentagem, formatarCNJ, iniciais, semAcento,
} from "@/components/demo/formato";
export {
  processoDe, clienteDe, pessoaDe, publicacaoDe, prazoDe, eventoDe, tituloDoProcesso, feriadoEm, ehSuspensao, ehDiaUtil,
  diasUteisAte, situacaoDoPrazo, prazosAbertos, prazosAConfirmar, prazosConfirmados, prazosDaSemana, publicacoesNaoLidas, publicacoesParaDecidir,
  prazosDoProcesso, publicacoesDoProcesso, eventosDoProcesso, tarefasDoProcesso, andamentosDoProcesso, documentosDoProcesso,
  lancamentosDoProcesso, processosDoCliente, lancamentosDoCliente, itensDaAgenda, agendaDoDia, situacaoDoLancamento,
  ROTULO_DA_SITUACAO_DO_LANCAMENTO, resumoFinanceiro, mesAtualDaSerie, serieMensal, indicadores, contadores,
} from "@/components/demo/seletores";
export type { SituacaoDoPrazo, ItemDaAgenda, SituacaoDoLancamento, ResumoFinanceiro, Indicadores } from "@/components/demo/seletores";

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

/* ------------------------------------------------------------------------------------------------------- */
/* Cabeçalho da tela                                                                                        */
/* ------------------------------------------------------------------------------------------------------- */

/**
 * Título da tela (h2: o h1 é o da página do site), subtítulo e ações. No celular as ações descem para a linha
 * de baixo e quebram. `aoVoltar` mostra o link "Voltar" acima do título (use em telas de detalhe).
 * Dentro da tela, os títulos de seção são h3.
 */
export function CabecalhoDaTela({ titulo, subtitulo, acoes, aoVoltar }: { titulo: ReactNode; subtitulo?: ReactNode; acoes?: ReactNode; aoVoltar?: () => void }) {
  return (
    <header className="mb-5 flex flex-col gap-3 @3xl/demo:mb-6 @3xl/demo:flex-row @3xl/demo:items-end @3xl/demo:justify-between @3xl/demo:gap-6">
      <div className="min-w-0">
        {aoVoltar && (
          <button type="button" onClick={aoVoltar} className={`mb-2 inline-flex min-h-10 items-center gap-1.5 rounded-sm text-ui text-ink-2 hover:text-ink ${FOCO}`}>
            <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />Voltar
          </button>
        )}
        <h2 className="text-title-2 text-ink [overflow-wrap:anywhere] @3xl/demo:text-title-1">{titulo}</h2>
        {subtitulo && <p className="mt-1 text-body text-ink-2">{subtitulo}</p>}
      </div>
      {acoes && <div className="flex shrink-0 flex-wrap items-center gap-2">{acoes}</div>}
    </header>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Selos e etiquetas                                                                                        */
/* ------------------------------------------------------------------------------------------------------- */

const TOM_DE_PRAZO: Record<TomDePrazo, string> = {
  critical: "border-deadline-critical-line bg-deadline-critical-bg text-deadline-critical",
  soon: "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon",
  ok: "border-deadline-ok-line bg-deadline-ok-bg text-deadline-ok",
};

/** Selo de prazo nas cores do design system: critical (hoje, amanhã, vencido), soon (até 5 dias úteis), ok (folga). */
export function SeloDePrazo({ tom, icone: Icone, className = "", children }: { tom: TomDePrazo; icone?: LucideIcon; className?: string; children: ReactNode }) {
  return (
    <span className={`badge shrink-0 whitespace-nowrap ${TOM_DE_PRAZO[tom]} ${tom === "critical" ? "font-semibold" : ""} ${className}`}>
      {Icone && <Icone size={12} strokeWidth={1.75} aria-hidden />}
      {children}
    </span>
  );
}

/**
 * Selo pronto de um prazo: tom e texto vêm de situacaoDoPrazo ("vence hoje", "faltam 3 dias úteis",
 * "concluído em 02/12"). Com `comData`, a data fatal vai na frente: "10/12 · faltam 3 dias úteis".
 */
export function SeloDoPrazo({ prazo, comData = false, className }: { prazo: Prazo; comData?: boolean; className?: string }) {
  const { dados } = useDemo();
  const s = situacaoDoPrazo(dados, prazo);
  return (
    <SeloDePrazo tom={s.tom} className={className}>
      {comData && prazo.status !== "concluido" ? <><span className="mono">{dataCurta(prazo.dataFatal)}</span><span aria-hidden>·</span></> : null}
      {s.texto}
    </SeloDePrazo>
  );
}

export type CorDaEtiqueta = CorDeEtiqueta | "brand" | "warn" | "danger" | "info" | "success";
const COR_DA_ETIQUETA: Record<CorDaEtiqueta, string> = {
  stone: "border-tag-stone-line bg-tag-stone text-tag-stone-ink",
  rose: "border-tag-rose-line bg-tag-rose text-tag-rose-ink",
  amber: "border-tag-amber-line bg-tag-amber text-tag-amber-ink",
  lime: "border-tag-lime-line bg-tag-lime text-tag-lime-ink",
  teal: "border-tag-teal-line bg-tag-teal text-tag-teal-ink",
  sky: "border-tag-sky-line bg-tag-sky text-tag-sky-ink",
  indigo: "border-tag-indigo-line bg-tag-indigo text-tag-indigo-ink",
  violet: "border-tag-violet-line bg-tag-violet text-tag-violet-ink",
  brand: "border-brand-100 bg-brand-50 text-brand-700",
  warn: "border-warn/40 bg-warn-50 text-warn-700",
  danger: "border-danger/30 bg-danger-50 text-danger-700",
  info: "border-info/30 bg-info-50 text-info",
  success: "border-success/30 bg-success-50 text-success-700",
};

/** Etiqueta pequena (badge). Sem `cor`, sai neutra. O texto não quebra: em listas, ponha o grupo num flex-wrap. */
export function Etiqueta({ cor = "stone", icone: Icone, className = "", children }: { cor?: CorDaEtiqueta; icone?: LucideIcon; className?: string; children: ReactNode }) {
  return (
    <span className={`badge max-w-full shrink-0 ${COR_DA_ETIQUETA[cor]} ${className}`}>
      {Icone && <Icone size={12} strokeWidth={1.75} aria-hidden className="shrink-0" />}
      <span className="truncate">{children}</span>
    </span>
  );
}

/** Iniciais da pessoa da equipe, na cor dela. `title` com o nome. */
export function Avatar({ pessoa, tamanho = "sm", className = "" }: { pessoa: Pick<Pessoa, "nome" | "iniciais" | "cor"> | undefined; tamanho?: "sm" | "md"; className?: string }) {
  if (!pessoa) return null;
  return (
    <span title={pessoa.nome} className={`inline-grid shrink-0 place-items-center rounded-full border font-semibold ${tamanho === "md" ? "size-9 text-small" : "size-7 text-[11px] leading-none"} ${COR_DA_ETIQUETA[pessoa.cor]} ${className}`}>
      <span aria-hidden>{pessoa.iniciais}</span>
      <span className="sr-only">{pessoa.nome}</span>
    </span>
  );
}

/** Número CNJ em mono, com máscara, que quebra em qualquer ponto em vez de estourar a largura. */
export function Cnj({ numero, className = "" }: { numero: string; className?: string }) {
  return <span className={`mono text-data text-ink-2 [overflow-wrap:anywhere] ${className}`}>{formatarCNJ(numero)}</span>;
}

/** Par rótulo/valor para fichas. Use dentro de um <dl className="grid grid-cols-1 gap-3 @3xl/demo:grid-cols-2">. */
export function Campo({ rotulo, valor, className = "" }: { rotulo: string; valor: ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <dt className="text-caption text-muted">{rotulo}</dt>
      <dd className="mt-0.5 text-small text-ink [overflow-wrap:anywhere]">{valor}</dd>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Estado vazio                                                                                             */
/* ------------------------------------------------------------------------------------------------------- */

/** Lista vazia: ícone, título, uma frase e (opcional) uma ação. */
export function EstadoVazio({ icone: Icone, titulo, descricao, acao, className = "" }: { icone?: LucideIcon; titulo: string; descricao?: ReactNode; acao?: ReactNode; className?: string }) {
  return (
    <div className={`flex flex-col items-center rounded-[14px] border border-dashed border-line-strong/40 px-4 py-10 text-center ${className}`}>
      {Icone && <span className="mb-3 grid size-10 place-items-center rounded-full bg-sunken text-muted"><Icone size={18} strokeWidth={1.5} aria-hidden /></span>}
      <p className="text-heading text-ink">{titulo}</p>
      {descricao && <p className="mt-1 max-w-sm text-small text-ink-2">{descricao}</p>}
      {acao && <div className="mt-4 flex flex-wrap justify-center gap-2">{acao}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Abas                                                                                                     */
/* ------------------------------------------------------------------------------------------------------- */

export type Aba<T extends string = string> = { id: T; rotulo: string; contagem?: number | null };

/**
 * Abas em pílula, com contagem opcional. Setas esquerda/direita trocam de aba. No celular a linha rola de lado
 * em vez de quebrar. O conteúdo da aba é da tela (renderize pelo `atual`).
 */
export function Abas<T extends string>({ abas, atual, aoMudar, rotulo = "Seções", className = "" }: { abas: readonly Aba<T>[]; atual: T; aoMudar: (id: T) => void; rotulo?: string; className?: string }) {
  const lista = useRef<HTMLDivElement>(null);
  const noTeclado = (e: TecladoReact<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const i = abas.findIndex((a) => a.id === atual);
    const proximo = e.key === "Home" ? 0 : e.key === "End" ? abas.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + abas.length) % abas.length;
    aoMudar(abas[proximo].id);
    lista.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[proximo]?.focus();
  };
  return (
    <div ref={lista} role="tablist" aria-label={rotulo} onKeyDown={noTeclado} className={`flex flex-wrap gap-2 py-1 ${className}`}>
      {abas.map((a) => {
        const ativa = a.id === atual;
        return (
          <button key={a.id} type="button" role="tab" aria-selected={ativa} tabIndex={ativa ? 0 : -1} onClick={() => aoMudar(a.id)}
            className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-ui transition-quick ${FOCO} ${ativa ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2 hover:bg-sunken hover:text-ink"}`}>
            {a.rotulo}
            {a.contagem != null && (
              <span className={`mono rounded-sm px-1.5 text-caption font-semibold ${ativa ? "bg-sheet/20" : "bg-sunken text-muted"}`}>{a.contagem}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Gaveta e diálogo (desenhados na camada absoluta da moldura)                                               */
/* ------------------------------------------------------------------------------------------------------- */

const FOCAVEIS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Foco de uma sobreposição: ao abrir, guarda quem tinha o foco e foca o painel; Tab fica preso dentro; ao fechar,
 * devolve o foco. Devolve o onKeyDown do painel (Esc fecha). Também serve para menus e folhas do casco.
 */
export function usePrenderFoco(painel: RefObject<HTMLElement | null>, aberto: boolean, aoFechar: () => void) {
  useEffect(() => {
    if (!aberto) return;
    const antes = document.activeElement as HTMLElement | null;
    const el = painel.current;
    // preventScroll: a página do site não pode pular quando algo abre dentro da moldura.
    (el?.querySelector<HTMLElement>("[data-foco-inicial]") ?? el)?.focus({ preventScroll: true });
    // Se quem abriu sumiu da tela (ex.: o item foi concluído), o foco volta para a área de conteúdo da moldura.
    return () => { (antes?.isConnected ? antes : document.querySelector<HTMLElement>("[data-demo-conteudo]"))?.focus({ preventScroll: true }); };
  }, [aberto, painel]);

  return (e: TecladoReact<HTMLElement>) => {
    if (e.key === "Escape") { e.stopPropagation(); aoFechar(); return; }
    if (e.key !== "Tab") return;
    const el = painel.current;
    if (!el) return;
    const itens = [...el.querySelectorAll<HTMLElement>(FOCAVEIS)].filter((x) => x.offsetParent !== null);
    if (!itens.length) { e.preventDefault(); return; }
    const primeiro = itens[0], ultimo = itens[itens.length - 1];
    const ativo = document.activeElement;
    if (e.shiftKey && (ativo === primeiro || ativo === el)) { e.preventDefault(); ultimo.focus(); }
    else if (!e.shiftKey && ativo === ultimo) { e.preventDefault(); primeiro.focus(); }
  };
}

function CabecalhoDaSobreposicao({ idTitulo, titulo, subtitulo, aoFechar }: { idTitulo: string; titulo: ReactNode; subtitulo?: ReactNode; aoFechar: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3 @3xl/demo:px-6 @3xl/demo:py-4">
      <div className="min-w-0">
        <h3 id={idTitulo} className="text-heading text-ink [overflow-wrap:anywhere]">{titulo}</h3>
        {subtitulo && <div className="mt-0.5 text-small text-ink-2 [overflow-wrap:anywhere]">{subtitulo}</div>}
      </div>
      <button type="button" onClick={aoFechar} aria-label="Fechar" className="btn-ghost size-10 shrink-0 p-0"><X size={18} strokeWidth={1.5} aria-hidden /></button>
    </div>
  );
}

/**
 * Painel lateral à direita, por cima da tela (não é position: fixed: fica dentro da moldura). No celular ocupa a
 * tela toda. Esc, o botão X e o clique no véu fecham; o foco fica preso dentro e volta para quem abriu.
 * `rodape` fica fixo embaixo (ponha os botões de ação ali). `largura`: "md" (440px) ou "lg" (560px) no computador.
 * Uso: <Gaveta aberta={!!item} aoFechar={() => setItem(null)} titulo="...">conteúdo</Gaveta>
 */
export function Gaveta({ aberta, aoFechar, titulo, subtitulo, rodape, largura = "md", children }: {
  aberta: boolean; aoFechar: () => void; titulo: ReactNode; subtitulo?: ReactNode; rodape?: ReactNode; largura?: "md" | "lg"; children: ReactNode;
}) {
  const { camada } = useDemo();
  const painel = useRef<HTMLElement>(null);
  const idTitulo = useId();
  const noTeclado = usePrenderFoco(painel, aberta && !!camada, aoFechar);
  if (!aberta || !camada) return null;
  return createPortal(
    <div className="pointer-events-auto absolute inset-0 z-10 flex justify-end">
      <div className="absolute inset-0 bg-scrim" onClick={aoFechar} aria-hidden />
      <aside ref={painel} role="dialog" aria-modal="true" aria-labelledby={idTitulo} tabIndex={-1} onKeyDown={noTeclado}
        className={`app-gaveta-dir relative flex h-full w-full flex-col bg-sheet shadow-overlay outline-none @3xl/demo:border-l @3xl/demo:border-line ${largura === "lg" ? "@3xl/demo:w-[560px]" : "@3xl/demo:w-[440px]"}`}>
        <CabecalhoDaSobreposicao idTitulo={idTitulo} titulo={titulo} subtitulo={subtitulo} aoFechar={aoFechar} />
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 @3xl/demo:px-6 @3xl/demo:py-5">{children}</div>
        {rodape && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-sheet px-4 py-3 @3xl/demo:px-6">{rodape}</div>}
      </aside>
    </div>,
    camada,
  );
}

/**
 * Caixa de diálogo: central no computador; no celular sobe de baixo e ocupa a largura toda. Mesmas regras de
 * foco e fechamento da Gaveta. Para confirmações e formulários curtos.
 * Uso: <Dialogo aberto={aberto} aoFechar={fechar} titulo="Nova tarefa" rodape={<>botões</>}>campos</Dialogo>
 */
export function Dialogo({ aberto, aoFechar, titulo, descricao, rodape, children }: {
  aberto: boolean; aoFechar: () => void; titulo: ReactNode; descricao?: ReactNode; rodape?: ReactNode; children?: ReactNode;
}) {
  const { camada } = useDemo();
  const painel = useRef<HTMLDivElement>(null);
  const idTitulo = useId();
  const noTeclado = usePrenderFoco(painel, aberto && !!camada, aoFechar);
  if (!aberto || !camada) return null;
  return createPortal(
    <div className="pointer-events-auto absolute inset-0 z-10 flex items-end justify-center @3xl/demo:items-center @3xl/demo:p-6">
      <div className="absolute inset-0 bg-scrim" onClick={aoFechar} aria-hidden />
      <div ref={painel} role="dialog" aria-modal="true" aria-labelledby={idTitulo} tabIndex={-1} onKeyDown={noTeclado}
        className="app-pop relative flex max-h-[88%] w-full flex-col rounded-t-[14px] bg-sheet shadow-overlay outline-none @3xl/demo:max-w-md @3xl/demo:rounded-[14px] @3xl/demo:border @3xl/demo:border-line">
        <CabecalhoDaSobreposicao idTitulo={idTitulo} titulo={titulo} subtitulo={descricao} aoFechar={aoFechar} />
        {children && <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 @3xl/demo:px-6">{children}</div>}
        {rodape && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3 @3xl/demo:px-6">{rodape}</div>}
      </div>
    </div>,
    camada,
  );
}
