"use client";
/**
 * Tela "Board" da demonstração: o quadro de tarefas do escritório, em colunas.
 * - Celular (base): uma coluna por vez, escolhida nas abas; cartões empilhados.
 * - Computador (@3xl/demo:): as quatro colunas lado a lado; dá para arrastar, mas tudo funciona pelos botões.
 * O cartão aberto mora na rota (ir({ tela: "board", id })), então a gaveta abre também quando outra tela manda para cá.
 * Contrato: topo de src/components/demo/tipos.ts.
 */
import { useId, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Archive, ArrowLeft, ArrowRight, CalendarDays, CheckCircle2, FileText, FolderOpen, Link2, MoreHorizontal, PanelRight, Plus,
  Search, Settings2, Trash2, X,
} from "lucide-react";
import { useDemo } from "@/components/demo/contexto";
import {
  Abas, Avatar, CabecalhoDaTela, Campo, Cnj, Dialogo, EstadoVazio, Etiqueta, Gaveta, SeloDoPrazo,
  clienteDe, dataComSemana, dataCompleta, dataCurta, dataRelativa, formatarCNJ, pessoaDe, prazoDe, processoDe, semAcento, somarDias,
  tituloDoProcesso, usePrenderFoco,
} from "@/components/demo/pecas";
import {
  COLUNAS_DO_BOARD, ROTULO_DA_PRIORIDADE, ROTULO_DO_STATUS_DO_PRAZO,
  type ColunaDoBoard, type Prioridade, type Tarefa,
  AVISO_SO_NA_CONTA,
} from "@/components/demo/tipos";

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const ROTULO_DA_COLUNA = Object.fromEntries(COLUNAS_DO_BOARD.map((c) => [c.id, c.rotulo])) as Record<ColunaDoBoard, string>;

type Vencimento = "" | "atrasadas" | "hoje" | "semana";
const ROTULO_DO_VENCIMENTO: Record<Exclude<Vencimento, "">, string> = { atrasadas: "Atrasadas", hoje: "Vencem hoje", semana: "Próximos 7 dias" };

type PosicaoDoMenu = Pick<CSSProperties, "top" | "bottom" | "right" | "maxHeight">;

/* ------------------------------------------------------------------------------------------------------- */
/* Tela                                                                                                     */
/* ------------------------------------------------------------------------------------------------------- */

export function TelaBoard() {
  const { dados, hoje, rota, modo, camada, ir, fecharDetalhe, avisar, moverCartao, concluirPrazo } = useDemo();

  const [busca, setBusca] = useState("");
  const [vencimento, setVencimento] = useState<Vencimento>("");
  const [soAlta, setSoAlta] = useState(false);
  const [soMeus, setSoMeus] = useState(false);
  const [colunaAtiva, setColunaAtiva] = useState<ColunaDoBoard>("a_fazer");
  const [novaAberta, setNovaAberta] = useState(false);
  const [menu, setMenu] = useState<{ id: string; posicao: PosicaoDoMenu } | null>(null);
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [sobre, setSobre] = useState<ColunaDoBoard | null>(null);
  const idBusca = useId();
  const idVencimento = useId();

  const voce = dados.equipe.find((p) => p.voce) ?? dados.equipe[0];
  const total = dados.tarefas.length;
  const atrasada = (t: Tarefa) => !!t.vencimento && t.vencimento < hoje && t.coluna !== "concluido";

  const filtradas = useMemo(() => {
    const q = semAcento(busca.trim());
    const digitos = q.replace(/\D/g, "");
    const limite = somarDias(hoje, 7);
    return dados.tarefas.filter((t) => {
      if (soMeus && t.responsavelId !== voce.id) return false;
      if (soAlta && t.prioridade !== "alta") return false;
      if (vencimento) {
        if (!t.vencimento || t.coluna === "concluido") return false;
        if (vencimento === "atrasadas" && !(t.vencimento < hoje)) return false;
        if (vencimento === "hoje" && t.vencimento !== hoje) return false;
        if (vencimento === "semana" && !(t.vencimento >= hoje && t.vencimento <= limite)) return false;
      }
      if (!q) return true;
      const processo = processoDe(dados, t.processoId);
      const cliente = clienteDe(dados, processo?.clienteId);
      const texto = semAcento([t.titulo, t.descricao, processo?.cnj, processo?.autor, processo?.reu, cliente?.nome, pessoaDe(dados, t.responsavelId)?.nome].filter(Boolean).join(" "));
      if (texto.includes(q)) return true;
      return digitos.length >= 3 && !!processo && processo.cnj.replace(/\D/g, "").includes(digitos);
    });
  }, [dados, hoje, busca, vencimento, soAlta, soMeus, voce.id]);

  const porColuna = useMemo(() => {
    const mapa: Record<ColunaDoBoard, Tarefa[]> = { a_fazer: [], fazendo: [], revisao: [], concluido: [] };
    for (const t of filtradas) mapa[t.coluna].push(t);
    return mapa;
  }, [filtradas]);

  const abertas = dados.tarefas.filter((t) => t.coluna !== "concluido").length;
  const atrasadas = dados.tarefas.filter(atrasada).length;
  const temFiltro = !!busca.trim() || !!vencimento || soAlta;
  const limparFiltros = () => { setBusca(""); setVencimento(""); setSoAlta(false); };

  const mover = (tarefa: Tarefa, coluna: ColunaDoBoard) => {
    if (tarefa.coluna === coluna) return;
    moverCartao(tarefa.id, coluna);
    const prazo = prazoDe(dados, tarefa.prazoId);
    if (coluna === "concluido" && prazo && prazo.status !== "concluido") {
      avisar(`Tarefa concluída. O prazo "${prazo.ato}" segue aberto até ser marcado como cumprido.`, "info");
    } else {
      avisar(`Tarefa movida para ${ROTULO_DA_COLUNA[coluna]}.`);
    }
  };

  /** Abre o menu do cartão na camada da moldura, ancorado no botão (a moldura pode estar escalada). */
  const abrirMenu = (id: string, botao: HTMLElement) => {
    if (!camada) return;
    const c = camada.getBoundingClientRect();
    const escala = camada.offsetWidth ? c.width / camada.offsetWidth : 1;
    const b = botao.getBoundingClientRect();
    const altura = camada.offsetHeight;
    const largura = camada.offsetWidth;
    const right = Math.max(8, Math.min((c.right - b.right) / escala, largura - 248));
    // Abre logo abaixo do botão; sem espaço, sobe o quanto precisar para caber inteiro na moldura.
    const estimada = 72 + 40 * (COLUNAS_DO_BOARD.length + 3);
    const top = Math.max(8, Math.min((b.bottom - c.top) / escala + 4, altura - estimada - 8));
    setMenu({ id, posicao: { right, top, maxHeight: altura - top - 8 } });
  };

  const aberta = rota.id ? dados.tarefas.find((t) => t.id === rota.id) : undefined;
  const tarefaDoMenu = menu ? dados.tarefas.find((t) => t.id === menu.id) : undefined;
  const podeArrastar = modo === "computador";

  return (
    <>
      <CabecalhoDaTela
        titulo="Board"
        subtitulo={<>Tarefas do escritório, em colunas. <span className="tabular whitespace-nowrap">{abertas} {abertas === 1 ? "aberta" : "abertas"}</span>{atrasadas > 0 && <>, <span className="tabular whitespace-nowrap text-danger-700">{atrasadas} {atrasadas === 1 ? "atrasada" : "atrasadas"}</span></>}.</>}
        acoes={<>
          <div role="group" aria-label="Filtrar por responsável" className="inline-flex gap-0.5 rounded-full border border-line bg-sunken p-1">
            <Pilula ativa={!soMeus} aoClicar={() => setSoMeus(false)}>Todos</Pilula>
            <Pilula ativa={soMeus} aoClicar={() => setSoMeus(true)}>Só os meus</Pilula>
          </div>
          <button type="button" className="btn-ghost size-10 shrink-0 p-0" aria-label="Configurar quadro" title="Configurar quadro" onClick={() => avisar(AVISO_SO_NA_CONTA, "info")}>
            <Settings2 size={16} strokeWidth={1.5} aria-hidden />
          </button>
          <button type="button" className="btn-primary h-10 px-3" onClick={() => setNovaAberta(true)}>
            <Plus size={16} strokeWidth={1.5} aria-hidden />Nova tarefa
          </button>
        </>}
      />

      {/* Filtros */}
      <div role="search" aria-label="Filtrar o quadro" className="mb-4">
        <div className="flex flex-col gap-2 @3xl/demo:flex-row @3xl/demo:items-center">
          <div className="relative min-w-0 @3xl/demo:w-72">
            <label htmlFor={idBusca} className="sr-only">Buscar tarefa, cliente ou processo</label>
            <Search size={16} strokeWidth={1.5} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input id={idBusca} type="search" className="input h-10 w-full pl-9" placeholder="Tarefa, cliente ou processo" value={busca} onChange={(e) => setBusca(e.target.value)} autoComplete="off" />
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <label htmlFor={idVencimento} className="sr-only">Vencimento</label>
            <select id={idVencimento} className="input h-10 w-auto min-w-0 flex-1 @3xl/demo:flex-none" value={vencimento} onChange={(e) => setVencimento(e.target.value as Vencimento)}>
              <option value="">Qualquer data</option>
              <option value="atrasadas">Atrasadas</option>
              <option value="hoje">Vencem hoje</option>
              <option value="semana">Próximos 7 dias</option>
            </select>
            <button type="button" aria-pressed={soAlta} onClick={() => setSoAlta((v) => !v)}
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-ui transition-quick ${FOCO} ${soAlta ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2 hover:bg-sunken hover:text-ink"}`}>
              <span aria-hidden className={`size-2 rounded-full ${soAlta ? "bg-sheet" : "bg-danger"}`} />Prioridade alta
            </button>
          </div>
        </div>
        <div className="mt-2 flex min-h-10 flex-wrap items-center gap-2">
          <p className="text-small text-muted" role="status">
            {filtradas.length === total
              ? <><span className="tabular">{total}</span> {total === 1 ? "tarefa" : "tarefas"} no quadro</>
              : <>Mostrando <span className="tabular">{filtradas.length}</span> de <span className="tabular">{total}</span></>}
          </p>
          {temFiltro && (
            <ul aria-label="Filtros ativos" className="flex min-w-0 flex-wrap items-center gap-2">
              {busca.trim() && <FiltroAtivo rotulo={`Busca: ${busca.trim()}`} aoTirar={() => setBusca("")} />}
              {vencimento && <FiltroAtivo rotulo={ROTULO_DO_VENCIMENTO[vencimento]} aoTirar={() => setVencimento("")} />}
              {soAlta && <FiltroAtivo rotulo="Prioridade alta" aoTirar={() => setSoAlta(false)} />}
              <li><button type="button" className={`btn-link min-h-10 text-small ${FOCO}`} onClick={limparFiltros}>Limpar filtros</button></li>
            </ul>
          )}
        </div>
      </div>

      {filtradas.length === 0 ? (
        temFiltro ? (
          <EstadoVazio icone={Search} titulo="Nenhuma tarefa com esses filtros" descricao="Tire os filtros para ver todas."
            acao={<button type="button" className="btn-ghost h-10 px-3" onClick={limparFiltros}>Limpar filtros</button>} />
        ) : soMeus ? (
          <EstadoVazio icone={CheckCircle2} titulo="Nenhuma tarefa com você como responsável"
            acao={<button type="button" className="btn-ghost h-10 px-3" onClick={() => setSoMeus(false)}>Ver as de todos</button>} />
        ) : (
          <EstadoVazio icone={Plus} titulo="O quadro está vazio" descricao="Crie a primeira tarefa para começar."
            acao={<button type="button" className="btn-primary h-10 px-3" onClick={() => setNovaAberta(true)}>Nova tarefa</button>} />
        )
      ) : (
        <>
          {/* Celular: uma coluna por vez */}
          <div className="mb-3 @3xl/demo:hidden">
            <Abas rotulo="Colunas do quadro" atual={colunaAtiva} aoMudar={setColunaAtiva}
              abas={COLUNAS_DO_BOARD.map((c) => ({ id: c.id, rotulo: c.rotulo, contagem: porColuna[c.id].length }))} />
          </div>
          <p className="sr-only">Use os botões de cada cartão para mover entre as colunas.</p>
          <div className="@3xl/demo:grid @3xl/demo:grid-cols-4 @3xl/demo:items-start @3xl/demo:gap-3">
            {COLUNAS_DO_BOARD.map((c) => {
              const lista = porColuna[c.id];
              const alvo = sobre === c.id && !!arrastando;
              return (
                <section key={c.id} aria-labelledby={`demo-board-col-${c.id}`}
                  onDragOver={podeArrastar ? (e) => { if (!arrastando) return; e.preventDefault(); if (sobre !== c.id) setSobre(c.id); } : undefined}
                  onDrop={podeArrastar ? (e) => {
                    e.preventDefault();
                    const t = dados.tarefas.find((x) => x.id === arrastando);
                    setArrastando(null); setSobre(null);
                    if (t) mover(t, c.id);
                  } : undefined}
                  className={`${c.id === colunaAtiva ? "block" : "hidden"} min-w-0 rounded-[14px] border bg-sunken/70 p-2 @3xl/demo:block ${alvo ? "border-brand" : "border-line/70"}`}>
                  <h3 id={`demo-board-col-${c.id}`} className="flex items-center justify-between gap-2 px-2 pb-2 pt-1.5">
                    <span className="eyebrow min-w-0 truncate text-ink-2">{c.rotulo}</span>
                    <span className="mono tabular shrink-0 rounded-full bg-sheet px-2 text-caption text-muted shadow-sheet">{lista.length}<span className="sr-only"> {lista.length === 1 ? "item" : "itens"}</span></span>
                  </h3>
                  <ul className="flex flex-col gap-2">
                    {lista.map((t) => (
                      <li key={t.id} className="min-w-0">
                        <Cartao tarefa={t} movendo={arrastando === t.id}
                          aoAbrir={() => ir({ tela: "board", id: t.id })}
                          aoMover={(col) => mover(t, col)}
                          aoAbrirMenu={(botao) => abrirMenu(t.id, botao)}
                          arrasto={podeArrastar ? {
                            draggable: true,
                            onDragStart: (e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; setArrastando(t.id); },
                            onDragEnd: () => { setArrastando(null); setSobre(null); },
                          } : undefined} />
                      </li>
                    ))}
                    {lista.length === 0 && (
                      <li className="rounded-[10px] border border-dashed border-line-strong/30 px-3 py-5 text-center text-small text-muted">Nada aqui por enquanto.</li>
                    )}
                  </ul>
                </section>
              );
            })}
          </div>
        </>
      )}

      {menu && tarefaDoMenu && camada && (
        <MenuDoCartao tarefa={tarefaDoMenu} posicao={menu.posicao} camada={camada} aoFechar={() => setMenu(null)}
          aoAbrir={() => ir({ tela: "board", id: tarefaDoMenu.id })}
          aoMover={(col) => mover(tarefaDoMenu, col)}
          aoAbrirProcesso={tarefaDoMenu.processoId ? () => ir({ tela: "processos", id: tarefaDoMenu.processoId }) : undefined}
          aoSoNaConta={() => avisar(AVISO_SO_NA_CONTA, "info")} />
      )}

      {novaAberta && <NovaTarefa aoFechar={() => setNovaAberta(false)} aoCriar={() => setColunaAtiva("a_fazer")} />}

      <Gaveta aberta={!!rota.id} aoFechar={fecharDetalhe} largura="md"
        titulo={aberta ? aberta.titulo : "Item não encontrado"}
        subtitulo={aberta ? `Tarefa · ${ROTULO_DA_COLUNA[aberta.coluna]}` : undefined}
        rodape={aberta ? <>
          <button type="button" className="btn-ghost h-10 px-3" onClick={() => avisar(AVISO_SO_NA_CONTA, "info")}><Archive size={16} strokeWidth={1.5} aria-hidden />Arquivar</button>
          {aberta.processoId && <button type="button" className="btn-primary h-10 px-3" onClick={() => ir({ tela: "processos", id: aberta.processoId })}><FolderOpen size={16} strokeWidth={1.5} aria-hidden />Abrir processo</button>}
        </> : <button type="button" className="btn-ghost h-10 px-3" onClick={fecharDetalhe}>Voltar ao quadro</button>}>
        {aberta
          ? <DetalheDaTarefa tarefa={aberta} aoMover={(col) => mover(aberta, col)}
              aoCumprirPrazo={(id) => { concluirPrazo(id); avisar("Prazo cumprido. Os cartões ligados foram para Concluído."); }} />
          : <p className="text-small text-ink-2">Este item não existe mais no quadro.</p>}
      </Gaveta>
    </>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Peças da tela                                                                                            */
/* ------------------------------------------------------------------------------------------------------- */

function Pilula({ ativa, aoClicar, children }: { ativa: boolean; aoClicar: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={ativa} onClick={aoClicar}
      className={`inline-flex h-10 items-center rounded-full px-3 text-ui transition-quick @3xl/demo:h-8 ${FOCO} ${ativa ? "bg-sheet text-ink shadow-sheet" : "text-ink-2 hover:text-ink"}`}>
      {children}
    </button>
  );
}

function FiltroAtivo({ rotulo, aoTirar }: { rotulo: string; aoTirar: () => void }) {
  return (
    <li className="min-w-0 max-w-full">
      <button type="button" onClick={aoTirar} aria-label={`Tirar o filtro ${rotulo}`}
        className={`inline-flex h-10 max-w-full items-center gap-1.5 rounded-full border border-line bg-sheet px-3 text-small text-ink-2 hover:bg-sunken hover:text-ink @3xl/demo:h-8 ${FOCO}`}>
        <span className="truncate">{rotulo}</span><X size={12} strokeWidth={1.75} aria-hidden className="shrink-0" />
      </button>
    </li>
  );
}

/** Selo do vencimento da tarefa, nas cores de prazo: atrasada, vence hoje ou em dia. */
function SeloDoVencimento({ tarefa, hoje }: { tarefa: Tarefa; hoje: string }) {
  if (!tarefa.vencimento) return null;
  const feita = tarefa.coluna === "concluido";
  const atrasada = !feita && tarefa.vencimento < hoje;
  const venceHoje = !feita && tarefa.vencimento === hoje;
  const tom = feita ? "border-line bg-sunken text-muted"
    : atrasada ? "border-deadline-critical-line bg-deadline-critical-bg font-semibold text-deadline-critical"
    : venceHoje ? "border-deadline-soon-line bg-deadline-soon-bg font-semibold text-deadline-soon"
    : "border-deadline-ok-line bg-deadline-ok-bg text-deadline-ok";
  return (
    <span className={`mono tabular shrink-0 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-caption ${tom}`}>
      <span className="sr-only">Vencimento: </span>{dataCurta(tarefa.vencimento)}{atrasada ? " · atrasada" : venceHoje ? " · hoje" : ""}
    </span>
  );
}

type Arrasto = { draggable: true; onDragStart: (e: React.DragEvent<HTMLElement>) => void; onDragEnd: () => void };

/** Cartão de tarefa. O título abre a gaveta; mover é por botões (teclado e celular) ou pelo menu. */
function Cartao({ tarefa, movendo, aoAbrir, aoMover, aoAbrirMenu, arrasto }: {
  tarefa: Tarefa; movendo: boolean; aoAbrir: () => void; aoMover: (coluna: ColunaDoBoard) => void;
  aoAbrirMenu: (botao: HTMLElement) => void; arrasto?: Arrasto;
}) {
  const { dados, hoje, ir } = useDemo();
  const processo = processoDe(dados, tarefa.processoId);
  const cliente = clienteDe(dados, processo?.clienteId);
  const responsavel = pessoaDe(dados, tarefa.responsavelId);
  const prazo = prazoDe(dados, tarefa.prazoId);
  const feita = tarefa.coluna === "concluido";
  const i = COLUNAS_DO_BOARD.findIndex((c) => c.id === tarefa.coluna);
  const anterior = i > 0 ? COLUNAS_DO_BOARD[i - 1] : null;
  const seguinte = i < COLUNAS_DO_BOARD.length - 1 ? COLUNAS_DO_BOARD[i + 1] : null;
  const elo = `inline-flex min-h-10 min-w-0 max-w-full items-center rounded-sm text-left hover:text-ink hover:underline @3xl/demo:min-h-6 ${FOCO}`;

  return (
    <article {...arrasto} aria-label={tarefa.titulo}
      className={`card app-cartao min-w-0 p-3 @3xl/demo:p-2.5 ${tarefa.prioridade === "alta" ? "border-l-4 border-l-danger" : ""} ${movendo ? "opacity-40" : ""} ${arrasto ? "cursor-grab active:cursor-grabbing" : ""}`}>
      <div className="flex items-start gap-2">
        <button type="button" onClick={aoAbrir}
          className={`flex min-h-10 min-w-0 flex-1 items-center rounded-sm text-left text-ui font-semibold leading-snug hover:underline hyphens-auto [overflow-wrap:anywhere] ${FOCO} ${feita ? "text-muted line-through" : "text-ink"}`}>
          {tarefa.titulo}
        </button>
        <button type="button" aria-haspopup="dialog" aria-label={`Mais ações da tarefa ${tarefa.titulo}`} onClick={(e) => aoAbrirMenu(e.currentTarget)}
          className="btn-ghost size-10 shrink-0 p-0 @3xl/demo:size-8">
          <MoreHorizontal size={16} strokeWidth={1.5} aria-hidden />
        </button>
      </div>

      {processo && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 text-caption text-muted">
          <button type="button" className={elo} title={`Abrir o processo ${formatarCNJ(processo.cnj)}`} onClick={() => ir({ tela: "processos", id: processo.id })}>
            <span className="mono truncate">{formatarCNJ(processo.cnj)}</span>
          </button>
          {cliente && (
            <button type="button" className={`${elo} text-ink-2`} title={`Abrir o cliente ${cliente.nome}`} onClick={() => ir({ tela: "clientes", id: cliente.id })}>
              <span className="truncate">{cliente.nome}</span>
            </button>
          )}
        </div>
      )}

      <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
        <SeloDoVencimento tarefa={tarefa} hoje={hoje} />
        {tarefa.prioridade === "alta" && !feita && <Etiqueta cor="danger">Alta</Etiqueta>}
        {tarefa.nova && <Etiqueta cor="brand">Nova</Etiqueta>}
        {prazo && !feita && (
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-caption text-ink-2" title={`Prazo ligado: ${prazo.titulo}`}>
            <Link2 size={12} strokeWidth={1.75} aria-hidden /><span className="sr-only">Prazo ligado, </span>fatal <span className="mono tabular">{dataCurta(prazo.dataFatal)}</span>
          </span>
        )}
        <span className="ml-auto inline-flex min-w-0 items-center gap-1.5 text-caption text-ink-2">
          {responsavel ? <><Avatar pessoa={responsavel} /><span className="truncate @3xl/demo:hidden">{responsavel.tratamento}</span></> : <span className="text-muted">sem responsável</span>}
        </span>
      </div>

      {(anterior || seguinte) && (
        <div className="mt-2 flex gap-2">
          {anterior && (
            <button type="button" className="btn-ghost size-10 shrink-0 p-0 @3xl/demo:size-8" onClick={() => aoMover(anterior.id)}
              aria-label={`Voltar para ${anterior.rotulo}`} title={`Voltar para ${anterior.rotulo}`}>
              <ArrowLeft size={14} strokeWidth={1.5} aria-hidden />
            </button>
          )}
          {seguinte && (
            <button type="button" className="btn-ghost h-10 min-w-0 flex-1 gap-1 px-2 text-small @3xl/demo:h-8 @3xl/demo:px-1.5 @3xl/demo:text-caption" onClick={() => aoMover(seguinte.id)}
              aria-label={`Mover para ${seguinte.rotulo}`}>
              <span className="truncate">{seguinte.rotulo}</span><ArrowRight size={14} strokeWidth={1.5} aria-hidden className="shrink-0" />
            </button>
          )}
        </div>
      )}
    </article>
  );
}

/** Menu "mais ações" do cartão, desenhado na camada da moldura. Esc e o clique fora fecham. */
function MenuDoCartao({ tarefa, posicao, camada, aoFechar, aoAbrir, aoMover, aoAbrirProcesso, aoSoNaConta }: {
  tarefa: Tarefa; posicao: PosicaoDoMenu; camada: HTMLElement; aoFechar: () => void; aoAbrir: () => void;
  aoMover: (coluna: ColunaDoBoard) => void; aoAbrirProcesso?: () => void; aoSoNaConta: () => void;
}) {
  const painel = useRef<HTMLDivElement>(null);
  const noTeclado = usePrenderFoco(painel, true, aoFechar);
  const item = `flex min-h-10 w-full items-center gap-2 rounded-md px-2.5 text-left text-ui text-ink hover:bg-sunken ${FOCO}`;
  const escolher = (acao: () => void) => () => { aoFechar(); acao(); };
  return createPortal(
    <div className="pointer-events-auto absolute inset-0 z-10">
      <div className="absolute inset-0" onClick={aoFechar} aria-hidden />
      <div ref={painel} role="dialog" aria-label={`Ações da tarefa ${tarefa.titulo}`} tabIndex={-1} onKeyDown={noTeclado} style={posicao}
        className="app-pop absolute flex w-60 max-w-[calc(100%-1rem)] flex-col overflow-y-auto overscroll-contain rounded-[12px] border border-line bg-sheet p-1.5 shadow-overlay outline-none">
        <button type="button" data-foco-inicial className={item} onClick={escolher(aoAbrir)}>
          <PanelRight size={16} strokeWidth={1.5} aria-hidden className="shrink-0 text-muted" />Abrir a tarefa
        </button>
        {aoAbrirProcesso && (
          <button type="button" className={item} onClick={escolher(aoAbrirProcesso)}>
            <FolderOpen size={16} strokeWidth={1.5} aria-hidden className="shrink-0 text-muted" />Abrir o processo
          </button>
        )}
        <p className="eyebrow mt-1 border-t border-line px-2.5 pb-1 pt-2.5">Mover para coluna</p>
        {COLUNAS_DO_BOARD.filter((c) => c.id !== tarefa.coluna).map((c) => (
          <button key={c.id} type="button" className={item} onClick={escolher(() => aoMover(c.id))}>
            <ArrowRight size={16} strokeWidth={1.5} aria-hidden className="shrink-0 text-muted" />{c.rotulo}
          </button>
        ))}
        <div className="mt-1 border-t border-line pt-1">
          <button type="button" className={item} onClick={escolher(aoSoNaConta)}>
            <Archive size={16} strokeWidth={1.5} aria-hidden className="shrink-0 text-muted" />Arquivar
          </button>
          <button type="button" className={`${item} text-danger-700`} onClick={escolher(aoSoNaConta)}>
            <Trash2 size={16} strokeWidth={1.5} aria-hidden className="shrink-0" />Excluir
          </button>
        </div>
      </div>
    </div>,
    camada,
  );
}

/** Conteúdo da gaveta de uma tarefa: ficha, mover de coluna, prazo ligado e processo. */
function DetalheDaTarefa({ tarefa, aoMover, aoCumprirPrazo }: { tarefa: Tarefa; aoMover: (coluna: ColunaDoBoard) => void; aoCumprirPrazo: (id: string) => void }) {
  const { dados, hoje, ir } = useDemo();
  const processo = processoDe(dados, tarefa.processoId);
  const cliente = clienteDe(dados, processo?.clienteId);
  const responsavel = pessoaDe(dados, tarefa.responsavelId);
  const prazo = prazoDe(dados, tarefa.prazoId);
  const elo = `btn-link inline-flex min-h-10 max-w-full items-center text-left text-small ${FOCO}`;

  return (
    <div className="flex flex-col gap-6">
      {tarefa.descricao && <p className="rounded-lg border border-line bg-sunken p-3 text-small leading-relaxed text-ink-2 [overflow-wrap:anywhere]">{tarefa.descricao}</p>}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Campo rotulo="Prioridade" valor={<Etiqueta cor={tarefa.prioridade === "alta" ? "danger" : tarefa.prioridade === "media" ? "amber" : "stone"}>{ROTULO_DA_PRIORIDADE[tarefa.prioridade]}</Etiqueta>} />
        <Campo rotulo="Responsável" valor={responsavel
          ? <span className="inline-flex min-w-0 max-w-full items-center gap-1.5"><Avatar pessoa={responsavel} /><span className="truncate">{responsavel.nome}</span></span>
          : <span className="text-muted">sem responsável</span>} />
        <Campo rotulo="Vencimento" valor={tarefa.vencimento
          ? <><span className="mono tabular">{dataComSemana(tarefa.vencimento)}</span>{tarefa.coluna !== "concluido" && <span className={`block text-caption ${tarefa.vencimento < hoje ? "font-semibold text-deadline-critical" : "text-muted"}`}>{tarefa.vencimento < hoje ? `atrasada, venceu ${dataRelativa(tarefa.vencimento, hoje)}` : `vence ${dataRelativa(tarefa.vencimento, hoje)}`}</span>}</>
          : <span className="text-muted">sem data</span>} />
        <Campo rotulo="Criada em" valor={<span className="mono tabular">{dataCompleta(tarefa.criadaEm)}</span>} />
      </dl>

      <section aria-labelledby="demo-board-mover">
        <h4 id="demo-board-mover" className="eyebrow mb-2">Coluna</h4>
        <div role="group" aria-labelledby="demo-board-mover" className="grid grid-cols-2 gap-2">
          {COLUNAS_DO_BOARD.map((c) => {
            const atual = c.id === tarefa.coluna;
            return (
              <button key={c.id} type="button" aria-pressed={atual} onClick={() => aoMover(c.id)}
                className={`inline-flex h-10 min-w-0 items-center justify-center gap-1.5 rounded-lg border px-3 text-ui transition-quick ${FOCO} ${atual ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2 hover:bg-sunken hover:text-ink"}`}>
                {atual && <CheckCircle2 size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />}<span className="truncate">{c.rotulo}</span>
              </button>
            );
          })}
        </div>
      </section>

      {prazo && (
        <section aria-labelledby="demo-board-prazo">
          <h4 id="demo-board-prazo" className="eyebrow mb-2">Prazo ligado</h4>
          <div className="card p-3">
            <p className="text-ui font-semibold text-ink [overflow-wrap:anywhere]">{prazo.titulo}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <SeloDoPrazo prazo={prazo} comData />
              <Etiqueta cor={prazo.status === "sugerido" ? "warn" : prazo.status === "concluido" ? "success" : "stone"}>{ROTULO_DO_STATUS_DO_PRAZO[prazo.status]}</Etiqueta>
            </div>
            <p className="mt-2 text-caption text-muted">Data fatal <span className="mono tabular">{dataComSemana(prazo.dataFatal)}</span>{prazo.status !== "concluido" && <> · meta interna <span className="mono tabular">{dataCurta(prazo.metaInterna)}</span></>}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {prazo.status === "confirmado" && (
                <button type="button" className="btn-primary h-10 px-3" onClick={() => aoCumprirPrazo(prazo.id)}>
                  <CheckCircle2 size={16} strokeWidth={1.5} aria-hidden />Marcar como cumprido
                </button>
              )}
              {prazo.status === "sugerido" && prazo.publicacaoId && (
                <button type="button" className="btn-primary h-10 px-3" onClick={() => ir({ tela: "publicacoes", id: prazo.publicacaoId })}>Conferir e confirmar na publicação</button>
              )}
              <button type="button" className="btn-ghost h-10 px-3" onClick={() => ir({ tela: "agenda", id: prazo.id })}>
                <CalendarDays size={16} strokeWidth={1.5} aria-hidden />Ver na agenda
              </button>
              {prazo.status !== "sugerido" && prazo.publicacaoId && (
                <button type="button" className="btn-ghost h-10 px-3" onClick={() => ir({ tela: "publicacoes", id: prazo.publicacaoId })}>
                  <FileText size={16} strokeWidth={1.5} aria-hidden />Abrir publicação
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      <section aria-labelledby="demo-board-processo">
        <h4 id="demo-board-processo" className="eyebrow mb-2">Processo</h4>
        {processo ? (
          <div className="card p-3">
            <button type="button" className={elo} onClick={() => ir({ tela: "processos", id: processo.id })} aria-label={`Abrir o processo ${formatarCNJ(processo.cnj)}`}>
              <Cnj numero={processo.cnj} className="text-brand-700" />
            </button>
            <p className="text-small text-ink [overflow-wrap:anywhere]">{tituloDoProcesso(processo)}</p>
            <p className="mt-0.5 text-caption text-muted [overflow-wrap:anywhere]">{processo.tribunal} · {processo.orgao}</p>
            {cliente && (
              <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 text-small text-ink-2">
                Cliente:
                <button type="button" className={elo} onClick={() => ir({ tela: "clientes", id: cliente.id })}><span className="[overflow-wrap:anywhere]">{cliente.nome}</span></button>
              </p>
            )}
          </div>
        ) : <p className="text-small text-muted">Tarefa sem processo ligado.</p>}
      </section>
    </div>
  );
}

/** Diálogo "Nova tarefa": cria um cartão em "A fazer" pelo contexto. Montado só enquanto aberto (o estado zera sozinho). */
function NovaTarefa({ aoFechar, aoCriar }: { aoFechar: () => void; aoCriar: () => void }) {
  const { dados, hoje, adicionarTarefa, avisar } = useDemo();
  const voce = dados.equipe.find((p) => p.voce) ?? dados.equipe[0];
  const [titulo, setTitulo] = useState("");
  const [processoId, setProcessoId] = useState("");
  const [responsavelId, setResponsavelId] = useState(voce.id);
  const [prioridade, setPrioridade] = useState<Prioridade>("media");
  const [vencimento, setVencimento] = useState("");
  const [erro, setErro] = useState(false);
  const id = useId();

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (!titulo.trim()) { setErro(true); return; }
    const dataValida = /^\d{4}-\d{2}-\d{2}$/.test(vencimento);
    adicionarTarefa(titulo, { prioridade, responsavelId, processoId: processoId || undefined, vencimento: dataValida ? vencimento : undefined });
    avisar("Tarefa criada em A fazer.");
    aoCriar();
    aoFechar();
  };

  return (
    <Dialogo aberto aoFechar={aoFechar} titulo="Nova tarefa" descricao="Entra na coluna A fazer. Fica só nesta demonstração."
      rodape={<>
        <button type="button" className="btn-ghost h-10 px-3" onClick={aoFechar}>Cancelar</button>
        <button type="submit" form={`${id}-form`} className="btn-primary h-10 px-3">Criar tarefa</button>
      </>}>
      <form id={`${id}-form`} onSubmit={enviar} noValidate className="flex flex-col gap-3">
        <div>
          <label htmlFor={`${id}-titulo`} className="label">O que precisa ser feito</label>
          <input id={`${id}-titulo`} data-foco-inicial className="input mt-1 h-10 w-full" maxLength={140} value={titulo} autoComplete="off"
            placeholder="Ex.: Pedir os documentos ao cliente" aria-invalid={erro || undefined} aria-describedby={erro ? `${id}-erro` : undefined}
            onChange={(e) => { setTitulo(e.target.value); if (erro) setErro(false); }} />
          {erro && <p id={`${id}-erro`} role="alert" className="mt-1 text-small text-danger-700">Escreva o título da tarefa.</p>}
        </div>
        <div>
          <label htmlFor={`${id}-processo`} className="label">Processo</label>
          <select id={`${id}-processo`} className="input mt-1 h-10 w-full" value={processoId} onChange={(e) => setProcessoId(e.target.value)}>
            <option value="">Sem processo</option>
            {dados.processos.map((p) => <option key={p.id} value={p.id}>{tituloDoProcesso(p)}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-1 gap-3 @3xl/demo:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor={`${id}-resp`} className="label">Responsável</label>
            <select id={`${id}-resp`} className="input mt-1 h-10 w-full" value={responsavelId} onChange={(e) => setResponsavelId(e.target.value)}>
              {dados.equipe.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.voce ? " (você)" : ""}</option>)}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor={`${id}-prio`} className="label">Prioridade</label>
            <select id={`${id}-prio`} className="input mt-1 h-10 w-full" value={prioridade} onChange={(e) => setPrioridade(e.target.value as Prioridade)}>
              {(["alta", "media", "baixa"] as const).map((p) => <option key={p} value={p}>{ROTULO_DA_PRIORIDADE[p]}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label htmlFor={`${id}-venc`} className="label">Vencimento <span className="font-normal text-muted">(opcional)</span></label>
          <input id={`${id}-venc`} type="date" className="input mt-1 h-10 w-full" min={hoje} value={vencimento} onChange={(e) => setVencimento(e.target.value)} />
        </div>
      </form>
    </Dialogo>
  );
}
