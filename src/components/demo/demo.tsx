"use client";
/**
 * <Demo dados /> — demonstração navegável do painel, na página pública /demonstracao.
 *
 * Camadas, de fora para dentro:
 *  1. Barra de controle (Computador / Celular, "Dados fictícios", "Reiniciar demonstração"): vive na página do site.
 *  2. Moldura: "janela de navegador" de 1120 x 700 ou "telefone" de 390 x 780 (num telefone de verdade a altura
 *     lógica cai para até 560, para caber na tela). A largura lógica é fixa; quando o espaço é menor, a moldura
 *     inteira encolhe com transform: scale() (ResizeObserver) e a caixa de fora acompanha.
 *  3. Dentro da moldura, o elemento com a classe "@container/demo" (largura lógica 1120px ou 390px): tudo dali para
 *     dentro responde ao container (@3xl/demo:), nunca à viewport. Nada usa position: fixed.
 *  4. O casco do painel (menu lateral + topo no computador; topo compacto + abas embaixo no celular), a área
 *     rolável com a tela da rota atual, a camada das gavetas/diálogos e os avisos.
 *
 * As telas ficam em ./telas/<key>.tsx e seguem o CONTRATO DAS TELAS (topo de tipos.ts).
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as TecladoReact, type ReactNode } from "react";
import Link from "next/link";
import {
  Building2, CalendarDays, ChartColumn, CircleCheck, CornerDownLeft, Ellipsis, FolderOpen, Info, KanbanSquare, Lock, Monitor,
  Newspaper, RotateCcw, Search, Smartphone, Sun, TriangleAlert, Users, Wallet, X, type LucideIcon,
} from "lucide-react";
import { noApp } from "@/lib/dominio";
import { SITE } from "@/lib/site";
import { LogoSimbolo } from "@/components/logo";
import { DemoProvider, useDemo } from "@/components/demo/contexto";
import { montarDados } from "@/components/demo/dados";
import { hojeEmBrasilia } from "@/components/demo/formato";
import { Avatar, contadores, semAcento, tituloDoProcesso, usePrenderFoco } from "@/components/demo/pecas";
import { ROTULO_DA_TELA, TELAS, type DadosDemo, type Modo, type Rota, type TelaId, type TomDoAviso } from "@/components/demo/tipos";
import { TelaHoje } from "@/components/demo/telas/hoje";
import { TelaPublicacoes } from "@/components/demo/telas/publicacoes";
import { TelaAgenda } from "@/components/demo/telas/agenda";
import { TelaBoard } from "@/components/demo/telas/board";
import { TelaProcessos } from "@/components/demo/telas/processos";
import { TelaClientes } from "@/components/demo/telas/clientes";
import { TelaFinanceiro } from "@/components/demo/telas/financeiro";
import { TelaIndicadores } from "@/components/demo/telas/indicadores";

const TELA: Record<TelaId, () => ReactNode> = {
  hoje: TelaHoje, publicacoes: TelaPublicacoes, agenda: TelaAgenda, board: TelaBoard,
  processos: TelaProcessos, clientes: TelaClientes, financeiro: TelaFinanceiro, indicadores: TelaIndicadores,
};
const ICONE: Record<TelaId, LucideIcon> = {
  hoje: Sun, publicacoes: Newspaper, agenda: CalendarDays, board: KanbanSquare,
  processos: FolderOpen, clientes: Users, financeiro: Wallet, indicadores: ChartColumn,
};
/** Abas de baixo no celular; as outras telas ficam na folha "Mais". */
const ABAS_DO_CELULAR: TelaId[] = ["hoje", "publicacoes", "agenda", "processos"];
const TELAS_DO_MAIS = TELAS.filter((t) => !ABAS_DO_CELULAR.includes(t.id));

/**
 * Tamanho lógico da área útil (o elemento "@container/demo") e a borda da moldura, em px. No computador o contorno
 * é um anel (box-shadow), sem ocupar largura: num site de 1152px sobram exatos 1120px e a moldura fica em escala 1.
 */
const MOLDURA: Record<Modo, { largura: number; altura: number; borda: number }> = {
  computador: { largura: 1120, altura: 700, borda: 0 },
  celular: { largura: 390, altura: 780, borda: 8 },
};

/** Espaço reservado antes da hidratação (ver o comentário em Palco). Fora da moldura: aqui valem variantes de viewport. */
const RESERVA = "invisible w-full max-w-[406px] h-[clamp(min(141.87vw,576px),calc(100svh_-_160px),min(196.06vw,796px))] md:h-auto md:max-w-[1120px] md:aspect-[1120/700]";

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const selo = (n: number) => (n > 99 ? "99+" : String(n));

export function Demo({ dados }: { dados: DadosDemo }) {
  // A página é estática (ISR): o "hoje" que veio do servidor pode ser de ontem ou do dia do build. Antes da primeira
  // pintura, confere o dia em Brasília no navegador e, se mudou, refaz os dados fictícios (montarDados é pura). A key
  // recomeça o estado da demonstração com os dados novos.
  const [atuais, setAtuais] = useState(dados);
  useLayoutEffect(() => {
    const hoje = hojeEmBrasilia();
    setAtuais((antes) => (antes.hoje === hoje ? antes : hoje === dados.hoje ? dados : montarDados(hoje)));
  }, [dados]);
  return (
    <DemoProvider key={atuais.hoje} dados={atuais}>
      <Palco />
    </DemoProvider>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Barra de controle + moldura escalável                                                                    */
/* ------------------------------------------------------------------------------------------------------- */

function Palco() {
  const { modo, definirModo, reiniciar, avisar, rota } = useDemo();
  const espaco = useRef<HTMLDivElement>(null);
  const [disponivel, setDisponivel] = useState<number | null>(null);
  const [pronto, setPronto] = useState(false);
  const [alturaDoCelular, setAlturaDoCelular] = useState(MOLDURA.celular.altura);

  // Antes da primeira pintura: tela estreita começa no modo Celular; mede o espaço e só então mostra a moldura.
  useLayoutEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) definirModo("celular");
    const el = espaco.current;
    if (!el) return;
    const medir = () => {
      const largura = el.clientWidth;
      setDisponivel(largura);
      // Num telefone de verdade, o "telefone" da demonstração fica mais baixo para caber inteiro entre o cabeçalho
      // do site (64px) e o botão flutuante do chat, sem esconder as abas de baixo. Só recalcula quando a LARGURA
      // muda (o observador é de largura), então a barra de endereço do navegador indo e vindo não mexe em nada.
      const c = MOLDURA.celular;
      if (window.innerWidth < 768) {
        const escalaDoCelular = Math.min(1, largura / (c.largura + c.borda * 2));
        const cabe = Math.floor((document.documentElement.clientHeight - 64 - 96) / escalaDoCelular) - c.borda * 2;
        setAlturaDoCelular(Math.max(560, Math.min(c.altura, cabe)));
      } else setAlturaDoCelular(c.altura);
    };
    medir();
    setPronto(true);
    const observador = new ResizeObserver(medir);
    observador.observe(el);
    return () => observador.disconnect();
  }, [definirModo]);

  const m = modo === "celular" ? { ...MOLDURA.celular, altura: alturaDoCelular } : MOLDURA.computador;
  const larguraTotal = m.largura + m.borda * 2;
  const alturaTotal = m.altura + m.borda * 2;
  const escala = disponivel ? Math.min(1, Math.floor((disponivel / larguraTotal) * 1000) / 1000) : 1;

  const botaoDeModo = (valor: Modo, rotulo: string, Icone: LucideIcon) => (
    <button type="button" aria-pressed={modo === valor} onClick={() => definirModo(valor)}
      className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-ui transition-quick ${FOCO} ${modo === valor ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2 hover:bg-sunken hover:text-ink"}`}>
      <Icone size={16} strokeWidth={1.5} aria-hidden />{rotulo}
    </button>
  );

  return (
    <section aria-label={`Demonstração do painel do ${SITE.name}, com dados fictícios`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Formato da demonstração" className="flex flex-wrap items-center gap-2">
          {botaoDeModo("computador", "Computador", Monitor)}
          {botaoDeModo("celular", "Celular", Smartphone)}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="badge border-line bg-sheet text-muted">Dados fictícios</span>
          <button type="button" className="btn-ghost h-10 px-3 py-0" onClick={() => { reiniciar(); avisar("Demonstração reiniciada.", "info"); }}>
            <RotateCcw size={16} strokeWidth={1.5} aria-hidden />Reiniciar demonstração
          </button>
        </div>
      </div>

      {/* Mede a largura disponível. Antes de medir (HTML do servidor), reserva o espaço com a MESMA proporção da
          moldura, só com CSS, para a página não pular ao hidratar: a partir de 768px, a janela de 1120 x 700; abaixo,
          o telefone de 406 x 796 encolhido à largura, com a mesma altura que `medir` calcula (entre 576 e 796 px
          lógicos, cabendo na janela). Em tela estreita a moldura avança sobre o respiro lateral da página (-mx-4
          desfaz o px-4), para encolher o mínimo possível. */}
      <div ref={espaco} className={`relative -mx-4 sm:mx-0 ${pronto ? "" : "overflow-hidden"}`}>
        {!pronto && <p className="absolute inset-0 grid place-items-center text-small text-muted">Carregando a demonstração…</p>}
        <div className={`relative mx-auto ${pronto ? "" : RESERVA}`} style={pronto ? { width: larguraTotal * escala, height: alturaTotal * escala } : undefined}>
          <div className="absolute left-0 top-0 origin-top-left" style={{ width: larguraTotal, height: alturaTotal, transform: escala === 1 ? undefined : `scale(${escala})` }}>
            {/* Os dois modos têm a MESMA árvore (div > div > AreaDaMoldura): só mudam classes, estilo e a barra do topo.
                Assim o React não desmonta o casco nem a tela ao alternar, e filtros, gavetas e rolagem ficam como estavam. */}
            <div className={modo === "computador" ? "overflow-hidden rounded-[14px] bg-sheet shadow-landing ring-1 ring-line" : "overflow-hidden rounded-[46px] border-ink bg-ink shadow-landing"} style={{ borderWidth: m.borda }}>
              <div className={modo === "computador" ? undefined : "overflow-hidden rounded-[36px]"}>
                <AreaDaMoldura largura={m.largura} altura={m.altura} topo={modo === "computador" ? (
                  <div aria-hidden className="flex h-10 shrink-0 items-center gap-3 border-b border-line bg-sunken px-4">
                    <span className="flex shrink-0 gap-1.5"><span className="size-2.5 rounded-full bg-line-strong/30" /><span className="size-2.5 rounded-full bg-line-strong/30" /><span className="size-2.5 rounded-full bg-line-strong/30" /></span>
                    <span className="mx-auto flex h-6 w-[420px] items-center justify-center gap-1.5 rounded-md bg-sheet text-caption text-ink-2">
                      <Lock size={11} strokeWidth={1.75} className="text-muted" />app.advogando.io/{rota.tela}
                    </span>
                    <span className="w-[42px] shrink-0" />
                  </div>
                ) : (
                  <div aria-hidden className="relative flex h-8 shrink-0 items-center justify-between bg-canvas px-7 text-[11px] font-semibold text-ink">
                    <span className="mono">9:41</span>
                    <span className="absolute left-1/2 top-1.5 h-5 w-24 -translate-x-1/2 rounded-full bg-ink" />
                    <span className="flex items-center gap-1"><span className="h-2.5 w-4 rounded-[3px] border border-ink/70"><span className="block h-full w-3/4 rounded-[1px] bg-ink/80" /></span></span>
                  </div>
                )} />
              </div>
            </div>
          </div>
        </div>
      </div>
      {pronto && modo === "computador" && escala < 0.6 && (
        <p className="mt-3 text-center text-caption text-muted">A versão Computador foi reduzida para caber na sua tela. Toque em Celular para ver no tamanho real.</p>
      )}

      <div className="mt-6 flex flex-col items-center gap-4 text-center md:flex-row md:justify-between md:text-left">
        <p className="max-w-2xl text-small text-ink-2">
          Pode clicar à vontade: confirme prazos, mova cartões, marque recebimentos. Nada do que você fizer aqui é salvo e nenhum dado é enviado. Ao recarregar a página, a demonstração volta ao começo.
        </p>
        <Link href={noApp("/comecar")} className="btn-primary shrink-0">Gostou? Testar 7 dias grátis</Link>
      </div>
    </section>
  );
}

/**
 * O elemento "@container/demo": largura e altura lógicas fixas, relative e overflow-hidden. `topo` é a barra do
 * navegador (computador) ou a barra de status (celular); abaixo dela vem o casco do painel.
 */
function AreaDaMoldura({ largura, altura, topo }: { largura: number; altura: number; topo: ReactNode }) {
  const { reinicios } = useDemo();
  // A key remonta casco e tela a cada "Reiniciar demonstração": filtros, seleção, gavetas, busca e folha "Mais" voltam ao começo.
  return (
    <div className="@container/demo relative flex flex-col overflow-hidden bg-canvas text-left text-ink" style={{ width: largura, height: altura }}>
      {topo}
      <Casco key={reinicios} />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Casco do painel                                                                                          */
/* ------------------------------------------------------------------------------------------------------- */

function Casco() {
  const { dados, rota, ir, registrarCamada } = useDemo();
  const [buscaAberta, setBuscaAberta] = useState(false);
  const [maisAberto, setMaisAberto] = useState(false);
  const conteudo = useRef<HTMLDivElement>(null);
  const n = useMemo(() => contadores(dados), [dados]);
  const voce = dados.equipe.find((p) => p.voce) ?? dados.equipe[0];
  const Tela = TELA[rota.tela];

  // Trocar de tela volta a rolagem para o topo (abrir um detalhe por rota.id não mexe na rolagem).
  useEffect(() => { conteudo.current?.scrollTo({ top: 0 }); }, [rota.tela]);

  const navegar = (tela: TelaId) => { setMaisAberto(false); ir({ tela }); };
  // Ctrl K / Cmd K abre a busca, mas só com o foco dentro da moldura (não rouba o atalho do resto do site).
  const noTeclado = (e: TecladoReact<HTMLDivElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setBuscaAberta(true); }
  };

  const itemLateral = (id: TelaId) => {
    const Icone = ICONE[id];
    const ativo = rota.tela === id;
    return (
      <button key={id} type="button" onClick={() => navegar(id)} aria-current={ativo ? "page" : undefined}
        className={`group flex h-10 w-full items-center gap-3 rounded-lg border px-3 text-left text-ui transition-quick ${FOCO} ${ativo ? "border-line bg-sheet font-semibold text-ink shadow-sheet" : "border-transparent text-ink-2 hover:bg-sheet/70 hover:text-ink"}`}>
        <Icone size={18} strokeWidth={1.5} aria-hidden className={`shrink-0 ${ativo ? "text-brand-700" : "text-muted group-hover:text-ink"}`} />
        <span className="min-w-0 truncate">{ROTULO_DA_TELA[id]}</span>
        {n[id] > 0 && (
          <span className={`ml-auto min-w-5 rounded-full px-1.5 text-center font-mono text-[11px] font-medium leading-5 tabular-nums ${ativo ? "bg-brand-50 text-brand-700" : "bg-sunken text-ink-2"}`}>
            {selo(n[id])}<span className="sr-only">{n[id] === 1 ? " pendente" : " pendentes"}</span>
          </span>
        )}
      </button>
    );
  };

  const abaDeBaixo = (chave: string, rotulo: string, Icone: LucideIcon, ativo: boolean, aoClicar: () => void, contagem = 0, extras: { "aria-expanded"?: boolean; "aria-haspopup"?: "dialog" } = {}) => (
    <button key={chave} type="button" onClick={aoClicar} aria-current={ativo && !extras["aria-haspopup"] ? "page" : undefined} {...extras}
      className={`relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-md text-[11px] font-medium leading-none ${FOCO} focus-visible:-outline-offset-2 ${ativo ? "text-brand-700" : "text-muted"}`}>
      <span className="relative">
        <Icone size={20} strokeWidth={ativo ? 1.9 : 1.5} aria-hidden />
        {contagem > 0 && (
          <span className="absolute -right-2.5 -top-1.5 min-w-4 rounded-full bg-brand px-1 text-center font-mono text-[10px] font-semibold leading-4 text-on-brand">
            {selo(contagem)}<span className="sr-only">{contagem === 1 ? " pendente" : " pendentes"}</span>
          </span>
        )}
      </span>
      <span className="max-w-full truncate px-0.5">{rotulo}</span>
    </button>
  );
  const pendenciasDoMais = TELAS_DO_MAIS.reduce((s, t) => s + n[t.id], 0);

  return (
    <div className="app-movimento relative flex min-h-0 flex-1" onKeyDown={noTeclado}>
      {/* Menu lateral (computador) */}
      <aside className="hidden w-56 shrink-0 flex-col gap-5 overflow-y-auto bg-canvas px-3 py-4 @3xl/demo:flex">
        <span className="inline-flex items-center gap-2 self-start px-2">
          <LogoSimbolo className="size-7" />
          <span className="text-[1.1875rem] font-bold tracking-tight text-ink">{SITE.name}</span>
        </span>
        <nav aria-label="Telas do painel" className="space-y-0.5">{TELAS.map((t) => itemLateral(t.id))}</nav>
        <div className="mt-auto space-y-2 border-t border-line px-2 pt-3">
          <p className="flex items-center gap-2 text-small font-medium text-ink"><Building2 size={15} strokeWidth={1.5} aria-hidden className="shrink-0 text-muted" /><span className="min-w-0 truncate">{dados.escritorio.nome}</span></p>
          <p className="text-caption text-muted">{dados.escritorio.plano}</p>
          <p className="flex items-start gap-2 text-caption text-muted"><span aria-hidden className="mt-1 size-1.5 shrink-0 rounded-full bg-brand" />{dados.escritorio.captura}</p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Topo */}
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line/70 bg-canvas px-3 @3xl/demo:gap-3 @3xl/demo:px-8">
          <span className="flex min-w-0 flex-1 items-center gap-2 @3xl/demo:hidden">
            <LogoSimbolo className="size-7" />
            <span className="min-w-0 truncate text-heading text-ink">{ROTULO_DA_TELA[rota.tela]}</span>
          </span>
          <div className="hidden min-w-0 flex-1 justify-center @3xl/demo:flex">
            <button type="button" onClick={() => setBuscaAberta(true)} aria-haspopup="dialog"
              className={`flex h-10 w-full max-w-sm items-center gap-2 rounded-lg border border-line bg-sheet px-3 text-left text-ui text-muted shadow-sheet transition-quick hover:border-line-strong/50 hover:text-ink ${FOCO}`}>
              <Search size={16} strokeWidth={1.5} aria-hidden className="shrink-0" />
              <span className="flex-1">Buscar</span>
              <kbd className="rounded-sm border border-line bg-canvas px-1.5 font-mono text-[11px] leading-5 text-muted">Ctrl K</kbd>
            </button>
          </div>
          <button type="button" onClick={() => setBuscaAberta(true)} aria-label="Buscar" aria-haspopup="dialog" className="btn-ghost size-10 shrink-0 p-0 @3xl/demo:hidden">
            <Search size={18} strokeWidth={1.5} aria-hidden />
          </button>
          <span className="flex shrink-0 items-center gap-2">
            <span className="hidden text-right @3xl/demo:block">
              <span className="block text-small font-medium leading-4 text-ink">{voce.tratamento}</span>
              <span className="block text-caption leading-4 text-muted">{voce.cargo}</span>
            </span>
            <Avatar pessoa={voce} tamanho="md" />
          </span>
        </header>

        {/* Sem overscroll-contain: ao chegar ao fim da tela, a rolagem continua na página do site. */}
        {/* Conteúdo: a única área que rola. A key remonta a tela ao trocar de rota.tela (entrada suave do .app-tela).
            É uma região, não um <main>: o <main> da página é o do site. */}
        <div ref={conteudo} data-demo-conteudo role="region" tabIndex={-1} aria-label={`Tela ${ROTULO_DA_TELA[rota.tela]}`} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden outline-none">
          <div key={rota.tela} className="app-tela mx-auto w-full min-w-0 px-4 py-5 @3xl/demo:px-8 @3xl/demo:py-7">
            <Tela />
          </div>
        </div>

        {/* Abas de baixo (celular) */}
        <nav aria-label="Telas do painel" className="flex h-16 shrink-0 items-stretch gap-1 border-t border-line bg-sheet px-1.5 py-1 @3xl/demo:hidden">
          {ABAS_DO_CELULAR.map((id) => abaDeBaixo(id, ROTULO_DA_TELA[id], ICONE[id], rota.tela === id && !maisAberto, () => navegar(id), n[id]))}
          {abaDeBaixo("mais", "Mais", Ellipsis, maisAberto || !ABAS_DO_CELULAR.includes(rota.tela), () => setMaisAberto((v) => !v), pendenciasDoMais, { "aria-expanded": maisAberto, "aria-haspopup": "dialog" })}
        </nav>
      </div>

      {/* Camada das gavetas e diálogos das telas (portal das peças Gaveta e Dialogo). */}
      <div ref={registrarCamada} className="pointer-events-none absolute inset-0 z-40" />

      {maisAberto && <FolhaMais contadores={n} atual={rota.tela} aoEscolher={navegar} aoFechar={() => setMaisAberto(false)} />}
      {buscaAberta && <Busca aoFechar={() => setBuscaAberta(false)} />}
      <Avisos />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Folha "Mais" (celular)                                                                                   */
/* ------------------------------------------------------------------------------------------------------- */

function FolhaMais({ contadores: n, atual, aoEscolher, aoFechar }: { contadores: Record<TelaId, number>; atual: TelaId; aoEscolher: (t: TelaId) => void; aoFechar: () => void }) {
  const painel = useRef<HTMLDivElement>(null);
  const noTeclado = usePrenderFoco(painel, true, aoFechar);
  const { dados } = useDemo();
  return (
    <div className="absolute inset-0 z-30 flex items-end @3xl/demo:hidden">
      <div className="absolute inset-0 bg-scrim" onClick={aoFechar} aria-hidden />
      <div ref={painel} role="dialog" aria-modal="true" aria-label="Mais telas" tabIndex={-1} onKeyDown={noTeclado}
        className="app-toast relative w-full rounded-t-[14px] bg-sheet px-3 pb-4 pt-3 shadow-overlay outline-none">
        <div className="mb-2 flex items-center justify-between gap-3 px-1">
          <p className="text-heading text-ink">Mais</p>
          <button type="button" onClick={aoFechar} aria-label="Fechar" className="btn-ghost size-10 shrink-0 p-0"><X size={18} strokeWidth={1.5} aria-hidden /></button>
        </div>
        <ul className="space-y-1">
          {TELAS_DO_MAIS.map((t) => {
            const Icone = ICONE[t.id];
            const ativo = atual === t.id;
            return (
              <li key={t.id}>
                <button type="button" onClick={() => aoEscolher(t.id)} aria-current={ativo ? "page" : undefined}
                  className={`flex h-12 w-full items-center gap-3 rounded-lg border px-3 text-left text-ui ${FOCO} ${ativo ? "border-line bg-canvas font-semibold text-ink" : "border-transparent text-ink-2 hover:bg-sunken"}`}>
                  <Icone size={18} strokeWidth={1.5} aria-hidden className={ativo ? "text-brand-700" : "text-muted"} />
                  <span className="min-w-0 flex-1 truncate">{t.rotulo}</span>
                  {n[t.id] > 0 && <span className="min-w-5 rounded-full bg-sunken px-1.5 text-center font-mono text-[11px] font-medium leading-5 text-ink-2">{selo(n[t.id])}<span className="sr-only"> pendentes</span></span>}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 flex items-start gap-2 border-t border-line px-1 pt-3 text-caption text-muted">
          <span aria-hidden className="mt-1 size-1.5 shrink-0 rounded-full bg-brand" />
          <span className="min-w-0">{dados.escritorio.nome} · {dados.escritorio.captura}</span>
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Busca (paleta simples): telas, processos e clientes                                                      */
/* ------------------------------------------------------------------------------------------------------- */

type Achado = { chave: string; grupo: "Telas" | "Processos" | "Clientes"; rotulo: string; detalhe?: string; icone: LucideIcon; rota: Rota };

function Busca({ aoFechar }: { aoFechar: () => void }) {
  const { dados, ir } = useDemo();
  const painel = useRef<HTMLDivElement>(null);
  const prender = usePrenderFoco(painel, true, aoFechar);
  const [consulta, setConsulta] = useState("");
  const [indice, setIndice] = useState(0);
  const idLista = useId();

  const achados = useMemo<Achado[]>(() => {
    const q = semAcento(consulta.trim());
    const digitos = consulta.replace(/\D/g, "");
    const tem = (...textos: string[]) => !q || textos.some((t) => semAcento(t).includes(q));
    const telas: Achado[] = TELAS.filter((t) => tem(t.rotulo)).map((t) => ({ chave: `tela-${t.id}`, grupo: "Telas", rotulo: t.rotulo, icone: ICONE[t.id], rota: { tela: t.id } }));
    const nomeDoCliente = (id: string) => dados.clientes.find((c) => c.id === id)?.nome ?? "";
    const processos: Achado[] = dados.processos
      .filter((p) => tem(p.autor, p.reu, p.cnj, p.tribunal, p.assunto, nomeDoCliente(p.clienteId)) || (digitos.length >= 4 && p.cnj.replace(/\D/g, "").includes(digitos)))
      .slice(0, q ? 6 : 3)
      .map((p) => ({ chave: p.id, grupo: "Processos", rotulo: tituloDoProcesso(p), detalhe: `${p.tribunal} · ${p.cnj}`, icone: FolderOpen, rota: { tela: "processos", id: p.id } }));
    const clientes: Achado[] = dados.clientes
      .filter((c) => tem(c.nome, c.cidade))
      .slice(0, q ? 5 : 3)
      .map((c) => ({ chave: c.id, grupo: "Clientes", rotulo: c.nome, detalhe: c.cidade, icone: Users, rota: { tela: "clientes", id: c.id } }));
    return [...telas, ...processos, ...clientes];
  }, [consulta, dados]);

  const atual = Math.min(indice, Math.max(0, achados.length - 1));
  const escolher = (a: Achado | undefined) => { if (!a) return; aoFechar(); ir(a.rota); };
  // Setas e Enter só valem com o foco no campo: no botão "Fechar a busca", Enter fecha (não escolhe um resultado).
  const noTeclado = (e: TecladoReact<HTMLDivElement>) => {
    const noCampo = e.target instanceof HTMLInputElement;
    if (noCampo && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      if (achados.length) setIndice((atual + (e.key === "ArrowDown" ? 1 : -1) + achados.length) % achados.length);
    } else if (noCampo && e.key === "Enter") { e.preventDefault(); escolher(achados[atual]); }
    else prender(e);
  };
  // Mantém a opção ativa à vista ao andar com as setas.
  useEffect(() => { painel.current?.querySelector(`[data-indice="${atual}"]`)?.scrollIntoView({ block: "nearest" }); }, [atual]);

  let grupoAnterior = "";
  return (
    <div className="absolute inset-0 z-50 flex items-start justify-center px-3 pt-3 @3xl/demo:pt-16">
      <div className="absolute inset-0 bg-scrim" onClick={aoFechar} aria-hidden />
      <div ref={painel} role="dialog" aria-modal="true" aria-label="Buscar" tabIndex={-1} onKeyDown={noTeclado}
        className="app-pop card-raised relative flex max-h-[80%] w-full max-w-lg flex-col overflow-hidden outline-none">
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search size={18} strokeWidth={1.5} aria-hidden className="shrink-0 text-muted" />
          <input data-foco-inicial type="text" role="combobox" aria-expanded="true" aria-controls={idLista} aria-autocomplete="list"
            aria-activedescendant={achados.length ? `${idLista}-${atual}` : undefined} aria-label="Buscar telas, processos e clientes"
            placeholder="Buscar tela, processo ou cliente" autoComplete="off" spellCheck={false}
            value={consulta} onChange={(e) => { setConsulta(e.target.value); setIndice(0); }}
            className="h-12 min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-muted" />
          <button type="button" onClick={aoFechar} aria-label="Fechar a busca" className="btn-ghost size-10 shrink-0 p-0"><X size={18} strokeWidth={1.5} aria-hidden /></button>
        </div>
        <ul id={idLista} role="listbox" aria-label="Resultados" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
          {achados.length === 0 && <li role="presentation" className="px-3 py-6 text-center text-small text-muted">Nada encontrado. Tente o nome de um cliente, de uma parte ou o número do processo.</li>}
          {achados.map((a, i) => {
            const novoGrupo = a.grupo !== grupoAnterior;
            grupoAnterior = a.grupo;
            const Icone = a.icone;
            return (
              <li key={a.chave} role="presentation">
                {novoGrupo && <p className="eyebrow px-2.5 pb-1 pt-2.5">{a.grupo}</p>}
                <div id={`${idLista}-${i}`} role="option" aria-selected={i === atual} data-indice={i}
                  onClick={() => escolher(a)} onMouseMove={() => { if (i !== atual) setIndice(i); }}
                  className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2.5 py-1.5 ${i === atual ? "bg-sunken text-ink" : "text-ink-2"}`}>
                  <Icone size={16} strokeWidth={1.5} aria-hidden className="shrink-0 text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui">{a.rotulo}</span>
                    {a.detalhe && <span className="block truncate font-mono text-[11px] leading-4 text-muted">{a.detalhe}</span>}
                  </span>
                  {i === atual && <CornerDownLeft size={14} strokeWidth={1.5} aria-hidden className="hidden shrink-0 text-muted @3xl/demo:block" />}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Avisos (toasts) dentro da moldura                                                                        */
/* ------------------------------------------------------------------------------------------------------- */

const ICONE_DO_AVISO: Record<TomDoAviso, { icone: LucideIcon; cor: string }> = {
  ok: { icone: CircleCheck, cor: "text-panel-accent" },
  info: { icone: Info, cor: "text-sheet/80" },
  alerta: { icone: TriangleAlert, cor: "text-warn-50" },
};

/**
 * No celular os avisos aparecem no topo (embaixo ficam as abas e as folhas de ação); no computador, no canto inferior
 * esquerdo, longe das gavetas (à direita) e dos rodapés com botões.
 */
function Avisos() {
  const { avisos, dispensarAviso } = useDemo();
  return (
    <div role="status" aria-live="polite" className="pointer-events-none absolute inset-x-0 top-16 z-[60] flex flex-col items-center gap-2 px-4 @3xl/demo:bottom-5 @3xl/demo:top-auto @3xl/demo:items-start @3xl/demo:px-5">
      {avisos.map((a) => {
        const { icone: Icone, cor } = ICONE_DO_AVISO[a.tom];
        return (
          <div key={a.id} className="app-toast pointer-events-auto flex max-w-full items-center @3xl/demo:max-w-[26rem] gap-2 rounded-lg bg-primary py-1 pl-3.5 pr-1 text-small text-on-primary shadow-overlay">
            <Icone size={16} strokeWidth={1.75} aria-hidden className={`shrink-0 ${cor}`} />
            <span className="min-w-0 py-1.5 [overflow-wrap:anywhere]">{a.mensagem}</span>
            <button type="button" onClick={() => dispensarAviso(a.id)} aria-label="Dispensar aviso"
              className="grid size-10 shrink-0 place-items-center rounded-md text-on-primary/70 hover:text-on-primary focus-visible:outline-2 focus-visible:outline-on-primary">
              <X size={15} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}
