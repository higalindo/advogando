"use client";
/**
 * Tela "Hoje" da demonstração: espelha src/app/app/(shell)/hoje/page.tsx (Atenção agora, Confirmar os prazos
 * sugeridos, Para ler e decidir, Próximos 7 dias, Seu dia, Captura do DJEN), sobre os dados fictícios do contexto.
 * Regras do contrato (tipos.ts): só variantes de container (@3xl/demo:), sem relógio próprio, sem rede.
 */
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertTriangle, ArrowRight, CalendarDays, Check, CheckCircle2, Clock, Gavel, Hourglass, Inbox, Landmark, ListTodo, MapPin,
  MessagesSquare, Microscope, Plus, RefreshCw, SearchX, Users, type LucideIcon,
} from "lucide-react";
import { useDemo } from "@/components/demo/contexto";
import {
  Abas, Avatar, CabecalhoDaTela, Campo, Cnj, Dialogo, EstadoVazio, Etiqueta, Gaveta, SeloDePrazo, SeloDoPrazo,
  clienteDe, dataCompleta, dataComSemana, dataCurta, dataLonga, diaDaSemana, diasUteisAte, diferencaEmDias, ehSuspensao,
  horaCurta, numeroDoDiaDaSemana, pessoaDe, prazoDe, prazosAConfirmar, prazosConfirmados, processoDe, publicacaoDe, publicacoesParaDecidir, situacaoDoPrazo, somarDias,
  tituloDoProcesso,
} from "@/components/demo/pecas";
import {
  ROTULO_DA_URGENCIA, ROTULO_DO_STATUS_DO_PRAZO, ROTULO_DO_TIPO_DE_EVENTO,
  type DadosDemo, type Evento, type Prazo, type Publicacao, type TipoDeEvento, type Urgencia,
  AVISO_SO_NA_CONTA,
} from "@/components/demo/tipos";

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const FOCO_DENTRO = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand";

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const idade = (dias: number) => (dias <= 0 ? "hoje" : dias === 1 ? "ontem" : `há ${dias} dias`);
const ORDEM_DA_URGENCIA: Record<Urgencia, number> = { alta: 0, media: 1, baixa: 2 };
const COR_DA_URGENCIA: Record<Urgencia, "danger" | "warn" | "stone"> = { alta: "danger", media: "warn", baixa: "stone" };

const TIPO_DE_EVENTO: Record<TipoDeEvento, { icone: LucideIcon; cor: "sky" | "teal" | "violet" | "lime" | "amber" | "indigo" }> = {
  audiencia: { icone: Gavel, cor: "sky" },
  sessao: { icone: Landmark, cor: "indigo" },
  reuniao: { icone: Users, cor: "teal" },
  pericia: { icone: Microscope, cor: "violet" },
  atendimento: { icone: MessagesSquare, cor: "lime" },
  diligencia: { icone: MapPin, cor: "amber" },
};

/** A contagem passou pela suspensão de 20/12 a 20/01? */
function cruzaSuspensao(inicio: string, fim: string): boolean {
  for (let dia = inicio, i = 0; dia <= fim && i < 400; dia = somarDias(dia, 1), i++) if (ehSuspensao(dia)) return true;
  return false;
}

/** Rótulo e tom do item em "Atenção agora" (mesma régua do painel). */
function motivoDaAtencao(dados: DadosDemo, prazo: Prazo): { rotulo: string; grave: boolean } {
  if (prazo.dataFatal < dados.hoje) return { rotulo: "Vencido sem baixa", grave: true };
  if (prazo.dataFatal === dados.hoje) return { rotulo: "Vence hoje", grave: true };
  return { rotulo: prazo.metaInterna === dados.hoje ? "Meta interna hoje" : "Meta interna vencida", grave: false };
}

/* ------------------------------------------------------------------------------------------------------- */
/* Pequenas peças da tela                                                                                   */
/* ------------------------------------------------------------------------------------------------------- */

/** Cabeçalho de seção: overline com contagem, frase em serifa e ação à direita (como o SectionHeader do painel). */
function CabecalhoDaSecao({ id, titulo, contagem, voz, acao }: { id: string; titulo: string; contagem?: number; voz?: ReactNode; acao?: ReactNode }) {
  return (
    <div className="mb-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 id={id} className="min-w-0 text-overline text-ink-2">
          {titulo}
          {contagem ? <span className="mono font-medium tracking-normal text-muted"> · {contagem}</span> : null}
        </h3>
        {acao ? <div className="shrink-0">{acao}</div> : null}
      </div>
      {voz ? <p className="mt-1 font-voice text-[1.0625rem] leading-6">{voz}</p> : null}
    </div>
  );
}

/** Link de texto (botão de verdade) com alvo de toque de 40px. */
function LinkDeTexto({ aoClicar, children, className = "" }: { aoClicar: () => void; children: ReactNode; className?: string }) {
  return (
    <button type="button" onClick={aoClicar} className={`btn-link inline-flex min-h-10 items-center gap-1 text-small ${FOCO} ${className}`}>
      {children}
    </button>
  );
}

/** Processo e cliente de um item, como links para as telas de detalhe. */
function ProcessoECliente({ processoId, className = "" }: { processoId: string; className?: string }) {
  const { dados, ir } = useDemo();
  const processo = processoDe(dados, processoId);
  if (!processo) return null;
  const cliente = clienteDe(dados, processo.clienteId);
  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-x-4 gap-y-0 ${className}`}>
      <button type="button" onClick={() => ir({ tela: "processos", id: processo.id })} title="Abrir o processo"
        className={`inline-flex min-h-10 min-w-0 items-center rounded-sm text-left underline-offset-2 hover:underline ${FOCO}`}>
        <Cnj numero={processo.cnj} />
      </button>
      {cliente && (
        <button type="button" onClick={() => ir({ tela: "clientes", id: cliente.id })} title="Abrir o cliente"
          className={`inline-flex min-h-10 min-w-0 items-center rounded-sm text-left text-small text-ink-2 underline-offset-2 hover:text-ink hover:underline [overflow-wrap:anywhere] ${FOCO}`}>
          {cliente.nome}
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Gaveta do prazo: a conta, a publicação de origem e as ações                                              */
/* ------------------------------------------------------------------------------------------------------- */

function GavetaDoPrazo({ prazo, aoFechar, aoConfirmar, aoDarBaixa }: { prazo: Prazo | undefined; aoFechar: () => void; aoConfirmar: (p: Prazo) => void; aoDarBaixa: (p: Prazo) => void }) {
  const { dados, ir, avisar } = useDemo();
  if (!prazo) return null;
  const processo = processoDe(dados, prazo.processoId);
  const publicacao = publicacaoDe(dados, prazo.publicacaoId);
  const responsavel = pessoaDe(dados, prazo.responsavelId);
  const sugerido = prazo.status === "sugerido";
  const aberto = prazo.status !== "concluido";

  return (
    <Gaveta aberta aoFechar={aoFechar} largura="lg" titulo={prazo.titulo}
      subtitulo={processo ? tituloDoProcesso(processo) : undefined}
      rodape={
        <>
          {aberto && <button type="button" className="btn-ghost min-h-10" onClick={() => avisar(AVISO_SO_NA_CONTA, "info")}>Descartar</button>}
          {!sugerido && <button type="button" className="btn-ghost min-h-10" onClick={() => ir({ tela: "agenda", id: prazo.id })}>Ver na agenda</button>}
          {sugerido && <button type="button" data-foco-inicial className="btn-brand min-h-10" onClick={() => aoConfirmar(prazo)}>Confirmar o prazo</button>}
          {prazo.status === "confirmado" && <button type="button" data-foco-inicial className="btn-primary min-h-10" onClick={() => aoDarBaixa(prazo)}>Já foi cumprido</button>}
        </>
      }>
      <div className="flex flex-wrap items-center gap-2">
        <Etiqueta cor={sugerido ? "warn" : prazo.status === "confirmado" ? "brand" : "success"}>{ROTULO_DO_STATUS_DO_PRAZO[prazo.status]}</Etiqueta>
        <SeloDoPrazo prazo={prazo} comData />
        {prazo.origem === "manual" && <Etiqueta>lançado à mão</Etiqueta>}
      </div>

      <ProcessoECliente processoId={prazo.processoId} className="mt-2" />

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
        <Campo rotulo="Data fatal" valor={<span className="mono font-semibold">{dataCompleta(prazo.dataFatal)}</span>} />
        <Campo rotulo="Meta interna" valor={<span className="mono">{dataCompleta(prazo.metaInterna)}</span>} />
        <Campo rotulo="Prazo" valor={`${prazo.dias} dias ${prazo.contagem === "corridos" ? "corridos" : "úteis"}`} />
        <Campo rotulo="Responsável" valor={<span className="inline-flex items-center gap-2"><Avatar pessoa={responsavel} />{responsavel?.tratamento ?? "Sem responsável"}</span>} />
        <Campo rotulo="Fundamento" valor={prazo.fundamento} className="col-span-2" />
      </dl>

      <section aria-label="Conta do prazo" className="mt-5">
        <h4 className="eyebrow">A conta, dia a dia</h4>
        <ul className="mt-2 divide-y divide-line overflow-hidden rounded-lg border border-line">
          {prazo.conta.map((linha, i) => (
            <li key={i} className={`flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-small ${linha.destaque ? "bg-deadline-soon-bg font-semibold text-ink" : "text-ink-2"}`}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{linha.rotulo}</span>
              <span className="mono ml-auto min-w-0 text-right text-ink [overflow-wrap:anywhere]">{linha.valor}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-small text-ink-2 [overflow-wrap:anywhere]">{prazo.resumoDaConta}</p>
      </section>

      {publicacao && (
        <section aria-label="Publicação de origem" className="mt-5">
          <h4 className="eyebrow">Publicação de origem</h4>
          <div className="mt-2 rounded-lg border border-line bg-sunken/55 p-3">
            <p className="text-caption text-muted"><span className="text-data text-ink-2">{publicacao.tribunal}</span> · disponibilizada em <span className="mono">{dataCurta(publicacao.disponibilizadaEm)}</span></p>
            <p className="mt-1 text-ui text-ink">{publicacao.titulo}</p>
            <p className="mt-1 text-small text-ink-2">{publicacao.resumo}</p>
            <p className="mt-2 text-small text-ink"><span className="text-muted">O que fazer:</span> {publicacao.providencia}</p>
            <LinkDeTexto aoClicar={() => ir({ tela: "publicacoes", id: publicacao.id })} className="mt-1">
              Abrir a publicação <ArrowRight size={14} strokeWidth={1.75} aria-hidden />
            </LinkDeTexto>
          </div>
        </section>
      )}
    </Gaveta>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Tela                                                                                                     */
/* ------------------------------------------------------------------------------------------------------- */

type FiltroDaFila = "todas" | Urgencia;
type FiltroDaSemana = "tudo" | "prazos" | "compromissos";
type Pedido = { tipo: "confirmar"; ids: string[] } | { tipo: "baixa"; id: string } | null;
type ItemDaSemana = { chave: string; data: string; hora: string; prazo?: Prazo; evento?: Evento };

export function TelaHoje() {
  const { dados, hoje, ir, avisar, confirmarPrazo, concluirPrazo, marcarPublicacaoLida, adicionarTarefa } = useDemo();
  const [prazoAberto, setPrazoAberto] = useState<string | null>(null);
  const [pedido, setPedido] = useState<Pedido>(null);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [filtroDaFila, setFiltroDaFila] = useState<FiltroDaFila>("todas");
  const [filtroDaSemana, setFiltroDaSemana] = useState<FiltroDaSemana>("tudo");
  const [novaTarefa, setNovaTarefa] = useState("");

  const v = useMemo(() => {
    const em7 = somarDias(hoje, 7);
    const fimDaSemana = somarDias(hoje, (7 - numeroDoDiaDaSemana(hoje)) % 7); // domingo desta semana
    const voce = dados.equipe.find((p) => p.voce) ?? dados.equipe[0];
    const confirmados = prazosConfirmados(dados);
    const sugeridos = prazosAConfirmar(dados);

    // Atenção agora: confirmados que venceram, vencem hoje ou estão com a meta interna vencida.
    const atencao = confirmados.filter((p) => p.dataFatal <= hoje || p.metaInterna <= hoje);
    const naAtencao = new Set(atencao.map((p) => p.id));

    // Para ler e decidir: não lidas sem prazo em andamento (essas estão em "Confirmar" ou na Agenda).
    const fila = publicacoesParaDecidir(dados);
    const maisAntiga = fila.reduce<string | null>((m, p) => (m === null || p.disponibilizadaEm < m ? p.disponibilizadaEm : m), null);
    const filaOrdenada = [...fila].sort((a, b) => ORDEM_DA_URGENCIA[a.urgencia] - ORDEM_DA_URGENCIA[b.urgencia] || a.disponibilizadaEm.localeCompare(b.disponibilizadaEm) || a.id.localeCompare(b.id));

    // Próximos 7 dias: prazos confirmados (fora os que já estão em Atenção) e compromissos confirmados.
    const semana: ItemDaSemana[] = [
      ...confirmados.filter((p) => p.dataFatal > hoje && p.dataFatal <= em7 && !naAtencao.has(p.id)).map((prazo) => ({ chave: prazo.id, data: prazo.dataFatal, hora: "", prazo })),
      ...dados.eventos.filter((e) => e.status === "confirmado" && e.data >= hoje && e.data <= em7).map((evento) => ({ chave: evento.id, data: evento.data, hora: evento.hora, evento })),
    ].sort((a, b) => a.data.localeCompare(b.data) || a.hora.localeCompare(b.hora) || a.chave.localeCompare(b.chave));

    // Seu dia e o resto do escritório: fatais de hoje e do próximo dia útil.
    const fatais = confirmados.filter((p) => p.dataFatal >= hoje && diasUteisAte(dados, p.dataFatal) <= 1);
    const meusFatais = fatais.filter((p) => p.responsavelId === voce.id);
    const outrosFatais = fatais.filter((p) => p.responsavelId !== voce.id);
    const meusEventos = dados.eventos.filter((e) => e.status === "confirmado" && e.data === hoje && e.responsavelId === voce.id).sort((a, b) => a.hora.localeCompare(b.hora));
    const minhasTarefas = dados.tarefas.filter((t) => t.responsavelId === voce.id && t.coluna !== "concluido" && !t.prazoId && !!t.vencimento && t.vencimento <= hoje);

    const prazosNaSemana = dados.prazos.filter((p) => p.status !== "concluido" && p.dataFatal >= hoje && p.dataFatal <= fimDaSemana).length;
    return { voce, sugeridos, atencao, fila, filaOrdenada, maisAntiga, semana, meusFatais, outrosFatais, meusEventos, minhasTarefas, prazosNaSemana };
  }, [dados, hoje]);

  const selecionados = marcados.filter((id) => v.sugeridos.some((p) => p.id === id));
  const filaVisivel = filtroDaFila === "todas" ? v.filaOrdenada : v.filaOrdenada.filter((p) => p.urgencia === filtroDaFila);
  const semanaVisivel = v.semana.filter((i) => filtroDaSemana === "tudo" || (filtroDaSemana === "prazos" ? !!i.prazo : !!i.evento));
  const contarUrgencia = (u: Urgencia) => v.fila.filter((p) => p.urgencia === u).length;

  /* ----- ações ----- */
  const confirmar = (ids: string[]) => {
    const alvos = ids.map((id) => prazoDe(dados, id)).filter((p): p is Prazo => !!p && p.status === "sugerido");
    for (const p of alvos) confirmarPrazo(p.id);
    setMarcados((m) => m.filter((id) => !ids.includes(id)));
    setPedido(null);
    setPrazoAberto(null);
    if (!alvos.length) return;
    avisar(alvos.length === 1 ? "Prazo confirmado. Já está na Agenda e no Board, com lembretes." : `${alvos.length} prazos confirmados. Já estão na Agenda e no Board.`);
  };
  const darBaixa = (id: string) => {
    concluirPrazo(id);
    setPedido(null);
    setPrazoAberto(null);
    avisar("Baixa registrada. O prazo saiu das listas e a tarefa foi para Concluído.");
  };
  const lerDepois = (p: Publicacao) => { marcarPublicacaoLida(p.id); avisar("Publicação marcada como lida."); };
  const alternar = (id: string) => setMarcados((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  const criarTarefa = (e: FormEvent) => {
    e.preventDefault();
    const titulo = novaTarefa.trim();
    if (!titulo) return;
    adicionarTarefa(titulo, { vencimento: hoje });
    setNovaTarefa("");
    avisar("Tarefa criada para hoje. Ela também está no Board, em A fazer.");
  };

  const prazoDoPedido = pedido?.tipo === "baixa" ? prazoDe(dados, pedido.id) : pedido?.tipo === "confirmar" && pedido.ids.length === 1 ? prazoDe(dados, pedido.ids[0]) : undefined;
  const dataPorExtenso = `${diaDaSemana(hoje)}, ${dataLonga(hoje).replace(/ de \d{4}$/, "")}`;
  const primeiroNome = v.voce.nome.split(" ")[0];

  return (
    <>
      <p className="eyebrow mb-2"><time dateTime={hoje}>{dataPorExtenso}</time></p>
      <CabecalhoDaTela
        titulo={`Olá, ${primeiroNome}.`}
        subtitulo={
          <>
            {v.prazosNaSemana
              ? <><strong className="tabular font-semibold text-ink">{v.prazosNaSemana}</strong> {v.prazosNaSemana === 1 ? "prazo vence" : "prazos vencem"} nesta semana. </>
              : "Nenhum prazo vence nesta semana. "}
            {v.fila.length
              ? <><strong className="tabular font-semibold text-ink">{v.fila.length}</strong> {v.fila.length === 1 ? "publicação espera" : "publicações esperam"} você ler e decidir.</>
              : "Nenhuma publicação esperando leitura."}
          </>
        }
      />

      <div className="grid grid-cols-1 gap-8 @3xl/demo:grid-cols-[minmax(0,1fr)_288px] @3xl/demo:gap-6">
        <div className="min-w-0 space-y-9">
          {/* ---------- Atenção agora ---------- */}
          {v.atencao.length > 0 && (
            <section aria-labelledby="hoje-atencao" className="card overflow-hidden border-deadline-critical-line p-0">
              <div className="border-b border-deadline-critical-line bg-deadline-critical-bg px-4 py-3 @3xl/demo:px-5">
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <h3 id="hoje-atencao" className="flex items-center gap-2 text-overline text-danger-700">
                    <AlertTriangle size={15} strokeWidth={1.75} aria-hidden />Atenção agora<span className="mono font-medium tracking-normal"> · {v.atencao.length}</span>
                  </h3>
                  <LinkDeTexto aoClicar={() => ir("board")}>ver no board</LinkDeTexto>
                </div>
                <p className="font-serif text-[1.0625rem] italic leading-6 text-danger-700">Vencidos ou vencendo sem baixa. Resolva estes antes do resto.</p>
              </div>
              <ul className="app-escada divide-y divide-line">
                {v.atencao.map((p) => {
                  const motivo = motivoDaAtencao(dados, p);
                  const responsavel = pessoaDe(dados, p.responsavelId);
                  return (
                    <li key={p.id} className="flex flex-col gap-2 px-4 py-3 text-small @3xl/demo:flex-row @3xl/demo:items-center @3xl/demo:gap-3 @3xl/demo:px-5">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Etiqueta cor={motivo.grave ? "danger" : "warn"}>{motivo.rotulo}</Etiqueta>
                          <SeloDoPrazo prazo={p} />
                        </div>
                        <button type="button" onClick={() => setPrazoAberto(p.id)} title={p.titulo}
                          className={`mt-1 flex min-h-10 w-full items-center rounded-sm text-left text-ui text-ink underline-offset-2 hover:underline ${FOCO}`}>
                          <span className="min-w-0 [overflow-wrap:anywhere]">{p.titulo}</span>
                        </button>
                        <p className="flex flex-wrap items-center gap-x-2 text-data text-muted">
                          <span>fatal {dataCompleta(p.dataFatal)}</span>
                          {p.metaInterna !== p.dataFatal && <span>· meta {dataCurta(p.metaInterna)}</span>}
                          {responsavel && <span className="font-sans">· {responsavel.tratamento}</span>}
                        </p>
                        <ProcessoECliente processoId={p.processoId} />
                      </div>
                      <button type="button" className="btn-ghost min-h-10 shrink-0 self-start @3xl/demo:self-center" onClick={() => setPedido({ tipo: "baixa", id: p.id })}>
                        <Check size={16} strokeWidth={1.5} aria-hidden />Já foi cumprido
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* ---------- Confirmar os prazos sugeridos ---------- */}
          {v.sugeridos.length > 0 && (
            <section aria-labelledby="hoje-confirmar">
              <CabecalhoDaSecao id="hoje-confirmar" titulo="Confirmar os prazos sugeridos" contagem={v.sugeridos.length}
                voz="Confira a contagem e confirme. Confirmado, o prazo vai para a Agenda com lembretes."
                acao={<LinkDeTexto aoClicar={() => ir({ tela: "publicacoes", aba: "confirmar" })}>ver todos</LinkDeTexto>} />

              {v.sugeridos.length > 1 && (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-sunken/55 px-3 py-1.5">
                  <label className="flex min-h-10 cursor-pointer items-center gap-2 text-small text-ink-2">
                    <input type="checkbox" className="size-4 accent-brand"
                      checked={selecionados.length === v.sugeridos.length}
                      onChange={(e) => setMarcados(e.target.checked ? v.sugeridos.map((p) => p.id) : [])} />
                    {selecionados.length ? `${plural(selecionados.length, "selecionado", "selecionados")} de ${v.sugeridos.length}` : "Selecionar todos"}
                  </label>
                  <button type="button" className="btn-brand min-h-10" disabled={!selecionados.length} onClick={() => setPedido({ tipo: "confirmar", ids: selecionados })}>
                    Confirmar selecionados
                  </button>
                </div>
              )}

              <ul className="app-escada space-y-3">
                {v.sugeridos.map((p) => {
                  const processo = processoDe(dados, p.processoId);
                  const publicacao = publicacaoDe(dados, p.publicacaoId);
                  const tituloDaIa = publicacao && publicacao.titulo !== p.titulo ? publicacao.titulo : null;
                  return (
                    <li key={p.id} className="card overflow-hidden p-0">
                      <div className="px-4 pb-2 pt-3 @3xl/demo:px-5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted">
                          <label className="-ml-1 flex size-10 shrink-0 cursor-pointer items-center justify-center">
                            <input type="checkbox" className="size-4 accent-brand" checked={selecionados.includes(p.id)} onChange={() => alternar(p.id)} aria-label={`Selecionar: ${p.titulo}`} />
                          </label>
                          <span className="text-data text-ink-2">{processo?.tribunal ?? "—"}</span>
                          {publicacao ? <span>· disponibilizada em <span className="mono">{dataCurta(publicacao.disponibilizadaEm)}</span></span> : <span>· lançado à mão</span>}
                          <SeloDePrazo tom="soon" className="ml-auto">A confirmar</SeloDePrazo>
                        </div>
                        <button type="button" onClick={() => setPrazoAberto(p.id)}
                          className={`mt-1 flex min-h-10 w-full items-center rounded-sm text-left text-[1.0625rem] font-semibold leading-6 text-ink underline-offset-2 hover:underline ${FOCO}`}>
                          <span className="min-w-0 [overflow-wrap:anywhere]">{tituloDaIa ?? p.titulo}</span>
                        </button>
                        {tituloDaIa && <p className="text-small text-ink-2"><span className="text-muted">Prazo:</span> {p.titulo}</p>}
                        {processo && <p className="mt-1 text-small text-ink-2 [overflow-wrap:anywhere]">{tituloDoProcesso(processo)}</p>}
                        <ProcessoECliente processoId={p.processoId} />
                      </div>

                      <div className="flex flex-wrap items-end gap-x-8 gap-y-2 border-y border-line bg-sunken/55 px-4 py-3 text-small @3xl/demo:px-5">
                        <div className="min-w-0">
                          <p className="eyebrow">Prazo sugerido</p>
                          <p className="mt-0.5 text-ink">
                            <span className="mono text-[0.9375rem] font-semibold">{dataCompleta(p.dataFatal)}</span>
                            <span className="text-ink-2"> · {p.dias} dias {p.contagem === "corridos" ? "corridos" : "úteis"}</span>
                          </p>
                          {cruzaSuspensao(p.inicioEm, p.dataFatal) && <p className="mt-0.5 text-caption text-ink-2">Vence em {dataCompleta(p.dataFatal)}, depois do recesso</p>}
                        </div>
                        {p.metaInterna !== p.dataFatal && (
                          <div title="Meta interna: 2 dias úteis antes do fatal, para revisar com folga.">
                            <p className="eyebrow">Meta interna</p>
                            <p className="mono mt-0.5 text-[0.9375rem] font-semibold text-ink">{dataCompleta(p.metaInterna)}</p>
                          </div>
                        )}
                        <SeloDoPrazo prazo={p} className="ml-auto" />
                      </div>

                      <div className="flex flex-wrap items-center gap-2 px-4 py-3 @3xl/demo:px-5">
                        <button type="button" className="btn-brand min-h-10" onClick={() => setPedido({ tipo: "confirmar", ids: [p.id] })}>Confirmar</button>
                        <button type="button" className="btn-ghost min-h-10" onClick={() => setPrazoAberto(p.id)}>Conferir a contagem</button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* ---------- Para ler e decidir ---------- */}
          <section aria-labelledby="hoje-ler">
            <CabecalhoDaSecao id="hoje-ler" titulo="Para ler e decidir" contagem={v.fila.length}
              voz={v.fila.length ? "Publicações sem prazo identificado. Leia o resumo e decida o que fazer." : undefined}
              acao={<LinkDeTexto aoClicar={() => ir({ tela: "publicacoes", aba: "decidir" })}>abrir a caixa</LinkDeTexto>} />
            {v.maisAntiga && (
              <p className="mb-2 flex items-center gap-1.5 text-caption text-muted">
                <Clock size={13} strokeWidth={1.5} aria-hidden className="shrink-0" />
                A mais antiga saiu em {dataCompleta(v.maisAntiga)} ({idade(diferencaEmDias(v.maisAntiga, hoje))}).
              </p>
            )}
            {v.fila.length > 0 ? (
              <>
                <Abas rotulo="Filtrar por urgência" className="mb-3" atual={filtroDaFila} aoMudar={setFiltroDaFila}
                  abas={[
                    { id: "todas", rotulo: "Todas", contagem: v.fila.length },
                    { id: "alta", rotulo: ROTULO_DA_URGENCIA.alta, contagem: contarUrgencia("alta") },
                    { id: "media", rotulo: ROTULO_DA_URGENCIA.media, contagem: contarUrgencia("media") },
                    { id: "baixa", rotulo: ROTULO_DA_URGENCIA.baixa, contagem: contarUrgencia("baixa") },
                  ]} />
                {filaVisivel.length ? (
                  <ul className="app-escada card divide-y divide-line overflow-hidden p-0">
                    {filaVisivel.map((p) => {
                      const dias = diferencaEmDias(p.disponibilizadaEm, hoje);
                      const processo = processoDe(dados, p.processoId);
                      return (
                        <li key={p.id} className="flex items-start gap-2 py-1 pl-4 pr-2 @3xl/demo:pl-5 @3xl/demo:pr-3">
                          <button type="button" onClick={() => ir({ tela: "publicacoes", id: p.id })}
                            className={`min-w-0 flex-1 rounded-sm py-2.5 text-left ${FOCO} group`}>
                            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="text-data text-ink-2">{p.tribunal}</span>
                              <span className="mono text-caption text-muted">· {dataCurta(p.disponibilizadaEm)}</span>
                              <span className={`text-caption ${dias >= 5 ? "font-semibold text-warn" : "text-muted"}`}>· {idade(dias)}</span>
                              <Etiqueta cor={COR_DA_URGENCIA[p.urgencia]}>{ROTULO_DA_URGENCIA[p.urgencia]}</Etiqueta>
                            </span>
                            <span className="mt-1.5 block font-semibold leading-6 text-ink underline-offset-2 [overflow-wrap:anywhere] group-hover:underline">{p.titulo}</span>
                            <span className="mt-0.5 line-clamp-2 text-small text-ink-2">{p.resumo}</span>
                            {processo && <Cnj numero={processo.cnj} className="mt-1 block text-muted" />}
                          </button>
                          <button type="button" onClick={() => lerDepois(p)} aria-label={`Marcar como lida: ${p.titulo}`} title="Marcar como lida"
                            className="btn-ghost mt-1.5 size-10 shrink-0 p-0">
                            <Check size={18} strokeWidth={1.5} aria-hidden />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <EstadoVazio icone={SearchX} titulo="Nada com esse filtro" descricao="Nenhuma publicação da fila tem essa urgência."
                    acao={<button type="button" className="btn-ghost min-h-10" onClick={() => setFiltroDaFila("todas")}>Ver todas</button>} />
                )}
              </>
            ) : (
              <EstadoVazio icone={Inbox} titulo="Tudo lido" descricao="Novas publicações aparecem aqui assim que saírem no DJEN."
                acao={<button type="button" className="btn-ghost min-h-10" onClick={() => ir("publicacoes")}>Ver a caixa</button>} />
            )}
          </section>

          {/* ---------- Próximos 7 dias ---------- */}
          <section aria-labelledby="hoje-semana">
            <CabecalhoDaSecao id="hoje-semana" titulo="Próximos 7 dias" contagem={v.semana.length}
              voz={v.semana.length ? "Prazos confirmados e compromissos da semana, do mais próximo ao mais distante." : undefined}
              acao={<LinkDeTexto aoClicar={() => ir("agenda")}>abrir a agenda</LinkDeTexto>} />
            {v.semana.length > 0 ? (
              <>
                <Abas rotulo="Filtrar os próximos 7 dias" className="mb-3" atual={filtroDaSemana} aoMudar={setFiltroDaSemana}
                  abas={[
                    { id: "tudo", rotulo: "Tudo", contagem: v.semana.length },
                    { id: "prazos", rotulo: "Prazos", contagem: v.semana.filter((i) => i.prazo).length },
                    { id: "compromissos", rotulo: "Compromissos", contagem: v.semana.filter((i) => i.evento).length },
                  ]} />
                {semanaVisivel.length ? (
                  <ul className="app-escada card divide-y divide-line overflow-hidden p-0">
                    {semanaVisivel.map((item) => {
                      const { prazo, evento } = item;
                      if (prazo) {
                        const s = situacaoDoPrazo(dados, prazo);
                        return (
                          <li key={item.chave}>
                            <button type="button" onClick={() => setPrazoAberto(prazo.id)}
                              className={`flex min-h-12 w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left text-small transition-quick hover:bg-sunken/60 @3xl/demo:px-5 ${FOCO_DENTRO}`}>
                              <Etiqueta cor="rose" icone={Hourglass}>Prazo</Etiqueta>
                              <span className="min-w-0 flex-1 basis-40 text-ui text-ink [overflow-wrap:anywhere]">{prazo.titulo}</span>
                              <span className="w-full shrink-0 @3xl/demo:w-auto @3xl/demo:text-right">
                                <span className={`mono ${s.tom === "critical" ? "font-semibold text-deadline-critical" : s.tom === "soon" ? "text-deadline-soon" : "text-ink-2"}`}>{dataComSemana(prazo.dataFatal)}</span>
                                <span className="text-caption text-muted"> · {s.texto}</span>
                              </span>
                            </button>
                          </li>
                        );
                      }
                      if (!evento) return null;
                      const tipo = TIPO_DE_EVENTO[evento.tipo];
                      return (
                        <li key={item.chave}>
                          <button type="button" onClick={() => ir({ tela: "agenda", id: evento.id })}
                            className={`flex min-h-12 w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left text-small transition-quick hover:bg-sunken/60 @3xl/demo:px-5 ${FOCO_DENTRO}`}>
                            <Etiqueta cor={tipo.cor} icone={tipo.icone}>{ROTULO_DO_TIPO_DE_EVENTO[evento.tipo]}</Etiqueta>
                            <span className="min-w-0 flex-1 basis-40 text-ui text-ink [overflow-wrap:anywhere]">{evento.titulo}</span>
                            <span className="mono w-full shrink-0 text-ink-2 @3xl/demo:w-auto @3xl/demo:text-right">
                              {evento.data === hoje ? "hoje" : dataComSemana(evento.data)} · {horaCurta(evento.hora)}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <EstadoVazio icone={SearchX} titulo="Nada com esse filtro"
                    descricao={filtroDaSemana === "prazos" ? "Nenhum prazo confirmado vence nos próximos 7 dias." : "Nenhum compromisso nos próximos 7 dias."}
                    acao={<button type="button" className="btn-ghost min-h-10" onClick={() => setFiltroDaSemana("tudo")}>Ver tudo</button>} />
                )}
              </>
            ) : (
              <EstadoVazio icone={CalendarDays} titulo="Semana livre" descricao="Nenhum prazo confirmado nem compromisso nos próximos 7 dias."
                acao={<button type="button" className="btn-ghost min-h-10" onClick={() => ir("agenda")}>Pôr algo na agenda</button>} />
            )}
          </section>
        </div>

        <aside className="min-w-0 space-y-5">
          {/* ---------- Seu dia ---------- */}
          <section className="card p-4 @3xl/demo:p-5" aria-labelledby="hoje-seu-dia">
            <h3 id="hoje-seu-dia" className="text-title-3 text-ink">Seu dia</h3>
            {v.meusFatais.length || v.meusEventos.length || v.minhasTarefas.length ? (
              <ul className="mt-2 text-small">
                {v.meusFatais.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => setPrazoAberto(p.id)} className={`flex min-h-10 w-full items-start gap-2 rounded-sm py-1.5 text-left hover:underline ${FOCO}`}>
                      <Hourglass size={15} strokeWidth={1.5} aria-hidden className="mt-0.5 shrink-0 text-danger" />
                      <span className="min-w-0 flex-1"><span className="block text-ui text-ink [overflow-wrap:anywhere]">{p.titulo}</span><span className="text-caption font-medium text-danger">{situacaoDoPrazo(dados, p).texto}</span></span>
                    </button>
                  </li>
                ))}
                {v.meusEventos.map((e) => {
                  const Icone = TIPO_DE_EVENTO[e.tipo].icone;
                  return (
                    <li key={e.id}>
                      <button type="button" onClick={() => ir({ tela: "agenda", id: e.id })} className={`flex min-h-10 w-full items-start gap-2 rounded-sm py-1.5 text-left hover:underline ${FOCO}`}>
                        <Icone size={15} strokeWidth={1.5} aria-hidden className="mt-0.5 shrink-0 text-ink-2" />
                        <span className="min-w-0 flex-1"><span className="block text-ui text-ink [overflow-wrap:anywhere]">{e.titulo}</span><span className="tabular text-caption text-muted">{ROTULO_DO_TIPO_DE_EVENTO[e.tipo]} · {horaCurta(e.hora)}</span></span>
                      </button>
                    </li>
                  );
                })}
                {v.minhasTarefas.map((t) => {
                  const atrasada = (t.vencimento ?? hoje) < hoje;
                  return (
                    <li key={t.id}>
                      <button type="button" onClick={() => ir({ tela: "board", id: t.id })} className={`flex min-h-10 w-full items-start gap-2 rounded-sm py-1.5 text-left hover:underline ${FOCO}`}>
                        <ListTodo size={15} strokeWidth={1.5} aria-hidden className="mt-0.5 shrink-0 text-ink-2" />
                        <span className="min-w-0 flex-1"><span className="block text-ink [overflow-wrap:anywhere]">{t.titulo}</span><span className={`tabular text-caption ${atrasada ? "text-danger" : "text-muted"}`}>{atrasada && t.vencimento ? `tarefa atrasada desde ${dataCurta(t.vencimento)}` : "tarefa para hoje"}</span></span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-2 text-small text-muted">Nada com você hoje.</p>
            )}

            <form onSubmit={criarTarefa} className="mt-3 flex items-center gap-2">
              <label htmlFor="hoje-nova-tarefa" className="sr-only">Nova tarefa para hoje</label>
              <input id="hoje-nova-tarefa" className="input h-10 min-w-0 flex-1" placeholder="Anotar uma tarefa para hoje" value={novaTarefa}
                onChange={(e) => setNovaTarefa(e.target.value)} maxLength={80} autoComplete="off" />
              <button type="submit" className="btn-ghost size-10 shrink-0 p-0" aria-label="Adicionar tarefa" title="Adicionar tarefa" disabled={!novaTarefa.trim()}>
                <Plus size={18} strokeWidth={1.5} aria-hidden />
              </button>
            </form>

            {v.outrosFatais.length > 0 && (
              <div className="mt-4 border-t border-line pt-3">
                <h4 className="eyebrow mb-1">No escritório: fatais de hoje e do próximo dia útil</h4>
                <ul className="text-small">
                  {v.outrosFatais.map((p) => (
                    <li key={p.id}>
                      <button type="button" onClick={() => setPrazoAberto(p.id)} className={`flex min-h-10 w-full flex-col justify-center rounded-sm py-1 text-left hover:underline ${FOCO}`}>
                        <span className="text-ink [overflow-wrap:anywhere]">{p.titulo}</span>
                        <span className="text-caption text-muted">{pessoaDe(dados, p.responsavelId)?.tratamento ?? "sem responsável"} · {situacaoDoPrazo(dados, p).texto}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* ---------- Captura do DJEN ---------- */}
          <section className="card p-4 @3xl/demo:p-5" aria-labelledby="hoje-djen">
            <h3 id="hoje-djen" className="flex items-center gap-2 text-title-3 text-ink"><RefreshCw size={17} strokeWidth={1.5} aria-hidden className="text-brand" />Captura do DJEN</h3>
            <p className="mt-2 text-small text-ink-2">{dados.escritorio.captura}</p>
            <ul className="mt-3 divide-y divide-line border-y border-line text-small">
              {dados.equipe.filter((p) => p.papel !== "estagiario").map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="flex min-w-0 items-center gap-2"><Avatar pessoa={p} /><span className="truncate text-ink">{p.tratamento}</span></span>
                  <span className="flex shrink-0 items-center gap-1 text-caption text-brand-700"><CheckCircle2 size={13} strokeWidth={1.75} aria-hidden />em dia</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-caption text-muted">
              Busca automática diária. {plural(dados.publicacoes.length, "publicação capturada", "publicações capturadas")}, {dados.publicacoes.filter((p) => !p.lida).length} sem leitura.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn-ghost min-h-10" onClick={() => avisar("Na demonstração a busca é simulada. Com sua conta, o DJEN é conferido todo dia útil.", "info")}>
                <RefreshCw size={15} strokeWidth={1.5} aria-hidden />Buscar agora
              </button>
              <button type="button" className="btn-ghost min-h-10" onClick={() => ir("publicacoes")}>Abrir a caixa</button>
            </div>
          </section>
        </aside>
      </div>

      <GavetaDoPrazo prazo={prazoDe(dados, prazoAberto)} aoFechar={() => setPrazoAberto(null)}
        aoConfirmar={(p) => confirmar([p.id])} aoDarBaixa={(p) => darBaixa(p.id)} />

      <Dialogo aberto={pedido?.tipo === "confirmar"} aoFechar={() => setPedido(null)}
        titulo={pedido?.tipo === "confirmar" && pedido.ids.length > 1 ? `Confirmar ${pedido.ids.length} prazos` : "Confirmar o prazo"}
        descricao={pedido?.tipo === "confirmar" && pedido.ids.length > 1
          ? "Eles vão para a Agenda e o Board, com responsável e lembretes."
          : prazoDoPedido ? `Confirmar o prazo com vencimento em ${dataCompleta(prazoDoPedido.dataFatal)}? Ele vai para a Agenda e o Board.` : undefined}
        rodape={
          <>
            <button type="button" className="btn-ghost min-h-10" onClick={() => setPedido(null)}>Cancelar</button>
            <button type="button" data-foco-inicial className="btn-brand min-h-10" onClick={() => pedido?.tipo === "confirmar" && confirmar(pedido.ids)}>Confirmar</button>
          </>
        }>
        {pedido?.tipo === "confirmar" && pedido.ids.length > 1 ? (
          <ul className="divide-y divide-line text-small">
            {pedido.ids.map((id) => {
              const p = prazoDe(dados, id);
              return p ? (
                <li key={id} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="min-w-0 text-ink [overflow-wrap:anywhere]">{p.titulo}</span>
                  <span className="mono shrink-0 text-ink-2">{dataCompleta(p.dataFatal)}</span>
                </li>
              ) : null;
            })}
          </ul>
        ) : prazoDoPedido ? (
          <p className="text-small text-ink-2 [overflow-wrap:anywhere]">{prazoDoPedido.titulo}</p>
        ) : null}
      </Dialogo>

      <Dialogo aberto={pedido?.tipo === "baixa"} aoFechar={() => setPedido(null)} titulo="Dar baixa no prazo"
        descricao={prazoDoPedido ? `Dar baixa em "${prazoDoPedido.titulo}"? O prazo sai das listas e a tarefa vai para Concluído.` : undefined}
        rodape={
          <>
            <button type="button" className="btn-ghost min-h-10" onClick={() => setPedido(null)}>Cancelar</button>
            <button type="button" data-foco-inicial className="btn-primary min-h-10" onClick={() => pedido?.tipo === "baixa" && darBaixa(pedido.id)}>Já foi cumprido</button>
          </>
        } />
    </>
  );
}
