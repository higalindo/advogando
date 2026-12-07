"use client";
/**
 * Tela "Processos" da demonstração: lista (visões, busca, filtros, ordenação) e detalhe com abas
 * (resumo, prazos, linha do tempo, documentos, financeiro). Espelha /app/processos e /app/processos/[id].
 * Regras do CONTRATO DAS TELAS (tipos.ts): só variantes de container, sem relógio próprio, sem rede.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft, CalendarDays, CalendarPlus, ChevronDown, Copy, Download, FileDown, FileText, FolderOpen, Landmark, MoreHorizontal,
  Paperclip, Pencil, Plus, Search, Trash2, type LucideIcon,
} from "lucide-react";
import { useDemo } from "@/components/demo/contexto";
import {
  Abas, Avatar, CabecalhoDaTela, Campo, Cnj, Dialogo, EstadoVazio, Etiqueta, SeloDoPrazo, usePrenderFoco,
  andamentosDoProcesso, clienteDe, dataCompleta, dataComSemana, dataCurta, dataRelativa, documentosDoProcesso, eventosDoProcesso,
  formatarCNJ, horaCurta, lancamentosDoProcesso, moeda, pessoaDe, prazosDoProcesso, publicacoesDoProcesso, semAcento,
  situacaoDoLancamento, situacaoDoPrazo, tarefasDoProcesso, tituloDoProcesso, ROTULO_DA_SITUACAO_DO_LANCAMENTO,
  type CorDaEtiqueta, type SituacaoDoLancamento,
} from "@/components/demo/pecas";
import {
  COLUNAS_DO_BOARD, ROTULO_DA_PRIORIDADE, ROTULO_DO_STATUS_DO_PRAZO, ROTULO_DO_STATUS_DO_PROCESSO, ROTULO_DO_TIPO_DE_DOCUMENTO,
  ROTULO_DO_TIPO_DE_EVENTO,
  type AreaDoProcesso, type Cliente, type DadosDemo, type Pessoa, type Prazo, type Prioridade, type Processo, type Rota,
  type StatusDoPrazo, type StatusDoProcesso,
  AVISO_SO_NA_CONTA,
} from "@/components/demo/tipos";

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
/** Texto clicável dentro de listas e tabelas (alvo de 40px no celular; compacto no computador). */
const ELO = `inline-flex min-h-10 max-w-full items-center rounded-sm text-left underline-offset-2 hover:text-brand-700 hover:underline @3xl/demo:min-h-0 ${FOCO}`;

const COR_DA_AREA: Record<AreaDoProcesso, CorDaEtiqueta> = {
  "Cível": "sky", "Trabalhista": "amber", "Federal": "indigo", "Consumidor": "lime", "Família e sucessões": "rose",
};
const COR_DO_STATUS: Record<StatusDoProcesso, CorDaEtiqueta> = { ativo: "brand", suspenso: "warn", arquivado: "stone" };
const COR_DO_STATUS_DO_PRAZO: Record<StatusDoPrazo, CorDaEtiqueta> = { sugerido: "warn", confirmado: "brand", concluido: "stone" };
const COR_DA_SITUACAO: Record<SituacaoDoLancamento, CorDaEtiqueta> = { pago: "success", atrasado: "danger", vence_hoje: "warn", a_vencer: "stone" };

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const tamanho = (kb: number) => (kb >= 1024 ? `${(kb / 1024).toFixed(1).replace(".", ",")} MB` : `${kb} KB`);

/* ------------------------------------------------------------------------------------------------------- */
/* Linha da lista: tudo o que a lista mostra de um processo, calculado uma vez                               */
/* ------------------------------------------------------------------------------------------------------- */

type Linha = {
  processo: Processo;
  titulo: string;
  cliente?: Cliente;
  responsavel?: Pessoa;
  /** Prazo aberto mais próximo (sugerido ou confirmado). */
  proximo?: Prazo;
  /** Publicações não lidas. */
  novas: number;
  ultimoAndamento?: string;
  /** Data do andamento mais recente (muda quando a pessoa age na demonstração). */
  ultimoEm: string;
  precisa: boolean;
  /** Texto de busca, sem acento. */
  busca: string;
};

function montarLinhas(dados: DadosDemo): Linha[] {
  return dados.processos.map((processo) => {
    const titulo = tituloDoProcesso(processo);
    const cliente = clienteDe(dados, processo.clienteId);
    const abertos = prazosDoProcesso(dados, processo.id).filter((p) => p.status !== "concluido");
    const proximo = abertos[0];
    const novas = publicacoesDoProcesso(dados, processo.id).filter((p) => !p.lida).length;
    const ultimo = andamentosDoProcesso(dados, processo.id)[0];
    const precisa = processo.status !== "arquivado"
      && abertos.some((p) => p.status === "sugerido" || situacaoDoPrazo(dados, p).diasUteis <= 5);
    return {
      processo, titulo, cliente, responsavel: pessoaDe(dados, processo.responsavelId), proximo, novas, precisa,
      ultimoAndamento: ultimo?.titulo, ultimoEm: ultimo?.data ?? processo.ultimoAndamentoEm,
      busca: semAcento([titulo, processo.cnj, cliente?.nome, processo.classe, processo.assunto, processo.orgao, processo.tribunal, processo.fase, ...processo.etiquetas].filter(Boolean).join(" ")),
    };
  });
}

type Visao = "precisam" | "novidade" | "ativos" | "encerrados" | "todos";
const naVisao = (l: Linha, v: Visao) =>
  v === "precisam" ? l.precisa
  : v === "novidade" ? l.novas > 0
  : v === "ativos" ? l.processo.status === "ativo"
  : v === "encerrados" ? l.processo.status === "arquivado"
  : true;

type Ordem = "prazo" | "parado" | "processo" | "cliente";
const ORDENS: readonly { id: Ordem; rotulo: string }[] = [
  { id: "prazo", rotulo: "Próximo prazo" },
  { id: "parado", rotulo: "Parado há mais tempo" },
  { id: "processo", rotulo: "Processo A–Z" },
  { id: "cliente", rotulo: "Cliente A–Z" },
];
const az = (a: string, b: string) => a.localeCompare(b, "pt-BR");
function ordenar(linhas: Linha[], ordem: Ordem): Linha[] {
  const copia = [...linhas];
  if (ordem === "processo") return copia.sort((a, b) => az(a.titulo, b.titulo));
  if (ordem === "cliente") return copia.sort((a, b) => az(a.cliente?.nome ?? "~", b.cliente?.nome ?? "~") || az(a.titulo, b.titulo));
  if (ordem === "parado") return copia.sort((a, b) => a.ultimoEm.localeCompare(b.ultimoEm) || az(a.titulo, b.titulo));
  // Próximo prazo: quem tem prazo aberto vem primeiro (o mais próximo no topo); depois, o andamento mais recente.
  return copia.sort((a, b) =>
    (a.proximo?.dataFatal ?? "9999").localeCompare(b.proximo?.dataFatal ?? "9999")
    || b.ultimoEm.localeCompare(a.ultimoEm) || az(a.titulo, b.titulo));
}

type Filtros = { busca: string; tribunal: string; area: string; responsavel: string };
const SEM_FILTROS: Filtros = { busca: "", tribunal: "", area: "", responsavel: "" };

/* ------------------------------------------------------------------------------------------------------- */
/* Tela                                                                                                     */
/* ------------------------------------------------------------------------------------------------------- */

export function TelaProcessos() {
  const { dados, rota } = useDemo();
  // O estado da lista mora aqui para sobreviver à ida e volta do detalhe.
  const [visao, setVisao] = useState<Visao>("ativos");
  const [filtros, setFiltros] = useState<Filtros>(SEM_FILTROS);
  const [ordem, setOrdem] = useState<Ordem>("prazo");

  // Ao abrir um detalhe, a área rolável do casco volta ao topo (a tela não é remontada entre lista e detalhe).
  const ancora = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (rota.id) ancora.current?.closest<HTMLElement>("[data-demo-conteudo]")?.scrollTo({ top: 0 });
  }, [rota.id]);

  const processo = rota.id ? dados.processos.find((p) => p.id === rota.id) : undefined;
  return (
    <>
      <div ref={ancora} />
      {rota.id
        ? processo ? <Detalhe key={processo.id} processo={processo} /> : <NaoEncontrado />
        : <Lista visao={visao} aoMudarVisao={setVisao} filtros={filtros} aoFiltrar={setFiltros} ordem={ordem} aoOrdenar={setOrdem} />}
    </>
  );
}

function NaoEncontrado() {
  const { ir } = useDemo();
  return (
    <>
      <CabecalhoDaTela titulo="Processos" />
      <EstadoVazio icone={FolderOpen} titulo="Processo não encontrado." descricao="Ele não existe nesta demonstração."
        acao={<button type="button" className="btn-ghost h-10 px-3" onClick={() => ir("processos")}>Ver todos</button>} />
    </>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Lista                                                                                                    */
/* ------------------------------------------------------------------------------------------------------- */

function Lista({ visao, aoMudarVisao, filtros, aoFiltrar, ordem, aoOrdenar }: {
  visao: Visao; aoMudarVisao: (v: Visao) => void; filtros: Filtros; aoFiltrar: (f: Filtros) => void; ordem: Ordem; aoOrdenar: (o: Ordem) => void;
}) {
  const { dados, hoje, ir, avisar } = useDemo();
  const linhas = useMemo(() => montarLinhas(dados), [dados]);
  const voce = dados.equipe.find((p) => p.voce);
  const tribunais = useMemo(() => [...new Set(dados.processos.map((p) => p.tribunal))].sort(az), [dados.processos]);
  const areas = useMemo(() => [...new Set(dados.processos.map((p) => p.area))].sort(az), [dados.processos]);

  const temFiltro = !!(filtros.busca.trim() || filtros.tribunal || filtros.area || filtros.responsavel);
  const filtradas = useMemo(() => {
    const termo = semAcento(filtros.busca.trim());
    const digitos = termo.replace(/\D/g, "");
    const soNumero = digitos.length >= 3 && !/[a-z]/.test(termo);
    return linhas.filter((l) =>
      (!termo || l.busca.includes(termo) || (soNumero && l.processo.cnj.replace(/\D/g, "").includes(digitos)))
      && (!filtros.tribunal || l.processo.tribunal === filtros.tribunal)
      && (!filtros.area || l.processo.area === filtros.area)
      && (!filtros.responsavel || l.processo.responsavelId === filtros.responsavel));
  }, [linhas, filtros]);
  const visiveis = useMemo(() => ordenar(filtradas.filter((l) => naVisao(l, visao)), ordem), [filtradas, visao, ordem]);

  // As contagens das visões valem para a carteira inteira (como no painel), não para o filtro do momento.
  const conta = (v: Visao) => linhas.filter((l) => naVisao(l, v)).length;
  const abas = [
    { id: "precisam" as const, rotulo: "Precisam de você", contagem: conta("precisam") },
    { id: "novidade" as const, rotulo: "Com novidade", contagem: conta("novidade") },
    { id: "ativos" as const, rotulo: "Todos os ativos", contagem: conta("ativos") },
    { id: "encerrados" as const, rotulo: "Encerrados", contagem: conta("encerrados") },
    { id: "todos" as const, rotulo: "Todos", contagem: linhas.length },
  ];
  const ativos = conta("ativos");
  const rotuloDaVisao = abas.find((a) => a.id === visao)?.rotulo ?? "";

  const abrir = (id: string) => ir({ tela: "processos", id });
  const soNaDemo = () => avisar(AVISO_SO_NA_CONTA, "info");
  const campo = "flex min-w-0 flex-col gap-1.5 text-small font-medium text-ink-2";

  const blocoDoPrazo = (l: Linha) => l.proximo ? (
    <span className="flex min-w-0 flex-col items-start gap-1">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <SeloDoPrazo prazo={l.proximo} comData />
        {l.proximo.status === "sugerido" && <span className="text-caption text-warn-700">a confirmar</span>}
      </span>
      <span className="text-caption text-muted [overflow-wrap:anywhere]">{l.proximo.titulo}</span>
    </span>
  ) : <span className="text-small text-muted">sem prazo em aberto</span>;

  const seloDeNovas = (n: number) => (
    <span className="badge shrink-0 rounded-full border-info/30 bg-info-50 text-info mono" title="Publicações novas">
      {n}<span className="sr-only"> {n === 1 ? "publicação nova" : "publicações novas"}</span>
    </span>
  );

  return (
    <>
      <CabecalhoDaTela titulo="Processos"
        subtitulo={<>
          <span className="eyebrow mb-1 block">Carteira <span className="mono font-medium tracking-normal normal-case">· {plural(ativos, "ativo", "ativos")}</span></span>
          As publicações do DJEN entram e se ligam sozinhas pelo número. Aqui fica o que pede atenção.
        </>}
        acoes={<>
          <button type="button" className="btn-ghost h-10 gap-1.5 px-3" onClick={soNaDemo}><Download size={16} strokeWidth={1.5} aria-hidden />Baixar CSV</button>
          <button type="button" className="btn-primary h-10 gap-1.5 px-3" onClick={soNaDemo}><Plus size={16} strokeWidth={1.5} aria-hidden />Novo processo</button>
        </>} />

      <Abas abas={abas} atual={visao} aoMudar={aoMudarVisao} rotulo="Visões de processos" className="mb-4" />

      <div className="card mb-3 p-4" role="search" aria-label="Filtrar processos">
        <div className="grid grid-cols-1 gap-x-4 gap-y-3 @3xl/demo:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
          <label className={campo}>Buscar
            <span className="relative block">
              <Search size={16} strokeWidth={1.5} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input type="search" value={filtros.busca} onChange={(e) => aoFiltrar({ ...filtros, busca: e.target.value })}
                className="input w-full pl-9" placeholder="Número, parte, cliente ou classe" maxLength={80} />
            </span>
          </label>
          <label className={campo}>Tribunal
            <select value={filtros.tribunal} onChange={(e) => aoFiltrar({ ...filtros, tribunal: e.target.value })} className="input w-full">
              <option value="">Todos</option>
              {tribunais.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label className={campo}>Área
            <select value={filtros.area} onChange={(e) => aoFiltrar({ ...filtros, area: e.target.value })} className="input w-full">
              <option value="">Todas</option>
              {areas.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          <label className={campo}>Responsável
            <select value={filtros.responsavel} onChange={(e) => aoFiltrar({ ...filtros, responsavel: e.target.value })} className="input w-full">
              <option value="">Todos</option>
              {voce && <option value={voce.id}>Só os meus</option>}
              {dados.equipe.filter((p) => !p.voce).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </label>
        </div>
        {temFiltro && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
            <span className="text-small text-muted">Filtros aplicados sobre a carteira.</span>
            <button type="button" className={`btn-link inline-flex min-h-10 items-center`} onClick={() => aoFiltrar(SEM_FILTROS)}>Limpar</button>
          </div>
        )}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2" role="group" aria-label="Ordenar">
        <span className="eyebrow">Ordenar por</span>
        <div className="flex min-w-0 flex-wrap gap-2">
          {ORDENS.map((o) => {
            const atual = o.id === ordem;
            return (
              <button key={o.id} type="button" aria-pressed={atual} onClick={() => aoOrdenar(o.id)}
                className={`inline-flex min-h-10 items-center whitespace-nowrap rounded-full border px-3.5 text-ui transition-quick ${FOCO} ${atual ? "border-line bg-sheet text-ink shadow-sheet" : "border-transparent bg-sunken text-ink-2 hover:text-ink"}`}>
                {o.rotulo}
              </button>
            );
          })}
        </div>
      </div>

      {visiveis.length === 0 ? (
        temFiltro ? (
          <EstadoVazio icone={Search} titulo="Nenhum processo com esses filtros." descricao="Confira o número ou o nome, ou tire um dos filtros."
            acao={<button type="button" className="btn-ghost h-10 px-3" onClick={() => aoFiltrar(SEM_FILTROS)}>Limpar filtros</button>} />
        ) : (
          <EstadoVazio icone={FolderOpen} titulo="Nenhum processo aqui." descricao="Tente outra visão da lista."
            acao={<button type="button" className="btn-ghost h-10 px-3" onClick={() => aoMudarVisao("todos")}>Ver todos</button>} />
        )
      ) : (
        <>
          <p className="mb-2 text-small text-muted" aria-live="polite"><span className="mono text-ink-2">{visiveis.length}</span> {visiveis.length === 1 ? "processo" : "processos"}</p>
          <div className="card overflow-hidden">
            {/* Celular: um cartão por processo no lugar da tabela. */}
            <ul className="divide-y divide-line @3xl/demo:hidden" aria-label={`Processos: ${rotuloDaVisao}`}>
              {visiveis.map((l) => (
                <li key={l.processo.id} className="min-w-0 px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <button type="button" onClick={() => abrir(l.processo.id)} className={`${ELO} min-w-0 text-ui font-semibold text-ink [overflow-wrap:anywhere]`}>{l.titulo}</button>
                    {l.novas > 0 && <span className="pt-2.5">{seloDeNovas(l.novas)}</span>}
                  </div>
                  <Cnj numero={l.processo.cnj} className="block text-caption" />
                  <p className="flex flex-wrap items-center gap-x-2 text-small text-ink-2">
                    {l.cliente
                      ? <button type="button" onClick={() => ir({ tela: "clientes", id: l.cliente!.id })} className={`${ELO} text-ink [overflow-wrap:anywhere]`}>{l.cliente.nome}</button>
                      : <span className="text-muted">Sem cliente</span>}
                    <span className="text-muted" aria-hidden>·</span>
                    <span className="mono text-muted">{l.processo.tribunal}</span>
                  </p>
                  <div className="mt-1">{blocoDoPrazo(l)}</div>
                  <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-caption text-muted">
                    <Etiqueta cor={COR_DA_AREA[l.processo.area]}>{l.processo.area}</Etiqueta>
                    <span>{l.processo.fase}</span>
                    {l.responsavel && <span>Resp.: <span className="text-ink-2">{l.responsavel.tratamento}</span></span>}
                    <span>{ROTULO_DO_STATUS_DO_PROCESSO[l.processo.status]}</span>
                  </p>
                </li>
              ))}
            </ul>

            {/* Computador: tabela. */}
            <div className="hidden overflow-x-auto @3xl/demo:block">
              <table className="data-table">
                <caption className="sr-only">Processos: {rotuloDaVisao}</caption>
                <thead>
                  <tr>
                    <th scope="col" className="pl-4">Processo</th>
                    <th scope="col">Cliente</th>
                    <th scope="col">Acompanhamento</th>
                    <th scope="col">Próximo prazo</th>
                    <th scope="col" className="text-right">Novas</th>
                    <th scope="col" className="pr-4">Resp.</th>
                  </tr>
                </thead>
                <tbody>
                  {visiveis.map((l) => (
                    <tr key={l.processo.id}>
                      <td className="pl-4">
                        <button type="button" onClick={() => abrir(l.processo.id)} className={`${ELO} text-ui font-semibold text-ink`}>{l.titulo}</button>
                        <Cnj numero={l.processo.cnj} className="mt-0.5 block whitespace-nowrap text-caption" />
                        <span className="mt-0.5 block max-w-52 truncate text-caption text-muted" title={l.processo.orgao}><span className="mono text-ink-2">{l.processo.tribunal}</span> · {l.processo.orgao}</span>
                        <span className="mt-1 flex flex-wrap items-center gap-1.5 text-caption text-muted">
                          <Etiqueta cor={COR_DA_AREA[l.processo.area]} className="py-0">{l.processo.area}</Etiqueta>
                          <span>{l.processo.fase}</span>
                          {l.processo.status !== "ativo" && <span>· {ROTULO_DO_STATUS_DO_PROCESSO[l.processo.status]}</span>}
                        </span>
                      </td>
                      <td className="max-w-32">
                        {l.cliente
                          ? <button type="button" onClick={() => ir({ tela: "clientes", id: l.cliente!.id })} className={`${ELO} text-ink`}>{l.cliente.nome}</button>
                          : <span className="text-muted">—</span>}
                      </td>
                      <td className="max-w-36">
                        <span className="mono text-data">{dataCurta(l.ultimoEm)}</span>
                        <span className="text-caption text-muted"> · {dataRelativa(l.ultimoEm, hoje)}</span>
                        {l.ultimoAndamento && <span className="mt-0.5 line-clamp-2 text-caption text-muted">{l.ultimoAndamento}</span>}
                      </td>
                      <td className="max-w-44">{blocoDoPrazo(l)}</td>
                      <td className="text-right">{l.novas > 0 ? seloDeNovas(l.novas) : <span className="mono text-data text-muted">0</span>}</td>
                      <td className="pr-4">{l.responsavel ? <Avatar pessoa={l.responsavel} /> : <span className="text-muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="border-t border-line bg-canvas/40 px-4 py-3 text-small text-muted">
              Mostrando <span className="mono text-ink-2">{visiveis.length}</span> de <span className="mono text-ink-2">{linhas.length}</span>
            </div>
          </div>
        </>
      )}
    </>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Detalhe                                                                                                  */
/* ------------------------------------------------------------------------------------------------------- */

type AbaDoDetalhe = "resumo" | "prazos" | "linha" | "documentos" | "financeiro";
const ABAS_DO_DETALHE: readonly AbaDoDetalhe[] = ["resumo", "prazos", "linha", "documentos", "financeiro"];
const abaValida = (aba?: string): AbaDoDetalhe => (ABAS_DO_DETALHE as readonly string[]).includes(aba ?? "") ? (aba as AbaDoDetalhe) : "resumo";

function Detalhe({ processo }: { processo: Processo }) {
  const { dados, rota, ir, voltar, avisar, adicionarTarefa } = useDemo();
  // A aba troca no lugar (sem empilhar histórico: "Voltar" sai do processo de uma vez). Se a rota trouxer outra
  // aba (ex.: ir({ tela: "processos", id, aba: "prazos" }) vindo de outra tela), ela vale.
  const [escolhida, setEscolhida] = useState<{ daRota: string; aba: AbaDoDetalhe } | null>(null);
  const daRota = rota.aba ?? "";
  const aba = escolhida && escolhida.daRota === daRota ? escolhida.aba : abaValida(rota.aba);
  const mudarAba = (a: AbaDoDetalhe) => setEscolhida({ daRota, aba: a });

  const [novaTarefa, setNovaTarefa] = useState(false);
  const [menu, setMenu] = useState(false);

  const cliente = clienteDe(dados, processo.clienteId);
  const responsavel = pessoaDe(dados, processo.responsavelId);
  const prazos = prazosDoProcesso(dados, processo.id);
  const prazosEmAberto = prazos.filter((p) => p.status !== "concluido");
  const tarefas = tarefasDoProcesso(dados, processo.id);
  const tarefasAbertas = tarefas.filter((t) => t.coluna !== "concluido");
  const documentos = documentosDoProcesso(dados, processo.id);
  const lancamentos = lancamentosDoProcesso(dados, processo.id);
  const andamentos = andamentosDoProcesso(dados, processo.id);
  const eventos = eventosDoProcesso(dados, processo.id);

  const soNaDemo = () => avisar(AVISO_SO_NA_CONTA, "info");
  const copiar = () => {
    const numero = formatarCNJ(processo.cnj);
    const falhou = () => avisar(`Número do processo: ${numero}`, "info");
    try { navigator.clipboard.writeText(numero).then(() => avisar("Número copiado."), falhou); } catch { falhou(); }
  };

  const abas = [
    { id: "resumo" as const, rotulo: "Resumo" },
    { id: "prazos" as const, rotulo: "Prazos e tarefas", contagem: prazosEmAberto.length + tarefasAbertas.length },
    { id: "linha" as const, rotulo: "Linha do tempo" },
    { id: "documentos" as const, rotulo: "Documentos", contagem: documentos.length },
    { id: "financeiro" as const, rotulo: "Financeiro", contagem: lancamentos.length },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <button type="button" onClick={voltar} className={`inline-flex min-h-10 items-center gap-1.5 rounded-sm text-ui text-ink-2 hover:text-ink ${FOCO}`}>
          <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />Voltar
        </button>
      </div>

      <header className="card flex flex-col gap-4 p-4 @3xl/demo:p-6">
        <div className="flex flex-col gap-4 @3xl/demo:flex-row @3xl/demo:items-start">
          <div className="min-w-0 flex-1">
            <h2 className="text-title-2 text-ink [overflow-wrap:anywhere]">{tituloDoProcesso(processo)}</h2>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Cnj numero={processo.cnj} />
              <span className="badge border-line bg-canvas text-ink-2 mono">{processo.tribunal}</span>
              <button type="button" onClick={copiar} aria-label={`Copiar o número ${formatarCNJ(processo.cnj)}`} className="btn-ghost h-10 gap-1.5 px-3 text-small @3xl/demo:h-8 @3xl/demo:px-2">
                <Copy size={14} strokeWidth={1.5} aria-hidden />Copiar
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-small text-ink-2">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Landmark size={14} strokeWidth={1.75} className="shrink-0 text-muted" aria-hidden />
                <span className="sr-only">Vara ou órgão: </span><span className="[overflow-wrap:anywhere]">{processo.orgao}</span>
              </span>
              <Etiqueta cor={COR_DO_STATUS[processo.status]}>{ROTULO_DO_STATUS_DO_PROCESSO[processo.status]}</Etiqueta>
              <Etiqueta cor={COR_DA_AREA[processo.area]}>{processo.area}</Etiqueta>
              {responsavel && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="sr-only">Responsável: </span><Avatar pessoa={responsavel} /><span className="text-ink" aria-hidden>{responsavel.nome}</span>
                </span>
              )}
              <span><span className="text-muted">Valor da causa: </span><span className="mono text-ink">{moeda(processo.valorDaCausa)}</span></span>
              <span className="inline-flex flex-wrap items-center gap-x-1">
                <span className="text-muted">Cliente:</span>
                {cliente
                  ? <button type="button" onClick={() => ir({ tela: "clientes", id: cliente.id })} className={`btn-link inline-flex min-h-10 items-center text-left [overflow-wrap:anywhere] @3xl/demo:min-h-0`}>{cliente.nome}</button>
                  : <span className="text-muted">sem cliente</span>}
                <span className="text-muted">({processo.polo === "autor" ? "autor" : "réu"})</span>
              </span>
            </div>
          </div>

          <div className="relative flex flex-wrap items-center gap-2 @3xl/demo:shrink-0">
            <button type="button" className="btn-ghost h-10 gap-1.5 px-3" onClick={() => setNovaTarefa(true)}><Plus size={16} strokeWidth={1.5} aria-hidden />Nova tarefa</button>
            <button type="button" className="btn-ghost h-10 gap-1.5 px-3" onClick={soNaDemo}><CalendarPlus size={16} strokeWidth={1.5} aria-hidden />Lançar prazo</button>
            <button type="button" className="btn-ghost size-10 p-0" aria-label="Mais ações do processo" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((a) => !a)}>
              <MoreHorizontal size={18} strokeWidth={1.5} aria-hidden />
            </button>
            <MenuDoProcesso aberto={menu} aoFechar={() => setMenu(false)} aoEscolher={() => { setMenu(false); soNaDemo(); }} />
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-4 @3xl/demo:grid-cols-4">
          <Campo rotulo="Fase" valor={processo.fase} />
          <Campo rotulo="Classe" valor={processo.classe} />
          <Campo rotulo="Distribuído em" valor={<span className="mono">{dataCompleta(processo.distribuidoEm)}</span>} />
          <Campo rotulo="Último andamento" valor={<span className="mono">{dataCompleta(andamentos[0]?.data ?? processo.ultimoAndamentoEm)}</span>} />
        </dl>
      </header>

      <Abas abas={abas} atual={aba} aoMudar={mudarAba} rotulo="Seções do processo" />

      <div role="tabpanel" aria-label={abas.find((a) => a.id === aba)?.rotulo}>
        {aba === "resumo" && <AbaResumo processo={processo} aoMudarAba={mudarAba} />}
        {aba === "prazos" && <AbaPrazos processo={processo} aoNovaTarefa={() => setNovaTarefa(true)} />}
        {aba === "linha" && <AbaLinhaDoTempo processo={processo} />}
        {aba === "documentos" && <AbaDocumentos processo={processo} />}
        {aba === "financeiro" && <AbaFinanceiro processo={processo} />}
      </div>

      <DialogoNovaTarefa aberto={novaTarefa} aoFechar={() => setNovaTarefa(false)}
        aoCriar={(titulo, prioridade) => {
          adicionarTarefa(titulo, { processoId: processo.id, prioridade });
          setNovaTarefa(false);
          avisar("Tarefa criada no board, em A fazer.");
        }} />
    </div>
  );
}

/** Menu "Mais ações": cai abaixo da linha de botões (âncora = a linha, para não estourar a largura no celular). */
function MenuDoProcesso({ aberto, aoFechar, aoEscolher }: { aberto: boolean; aoFechar: () => void; aoEscolher: () => void }) {
  const painel = useRef<HTMLDivElement>(null);
  const noTeclado = usePrenderFoco(painel, aberto, aoFechar);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: PointerEvent) => {
      const alvo = e.target as Node | null;
      // O próprio botão do menu alterna sozinho; qualquer outro clique fora fecha.
      if (alvo && !painel.current?.contains(alvo) && !(alvo instanceof Element && alvo.closest("[aria-haspopup=menu]"))) aoFechar();
    };
    document.addEventListener("pointerdown", fora);
    return () => document.removeEventListener("pointerdown", fora);
  }, [aberto, aoFechar]);
  if (!aberto) return null;
  const item = `flex min-h-10 w-full items-center gap-2 rounded-md px-3 text-left text-ui text-ink hover:bg-sunken ${FOCO}`;
  return (
    <div ref={painel} role="menu" aria-label="Mais ações do processo" tabIndex={-1} onKeyDown={noTeclado}
      className="card-raised app-pop absolute left-0 top-full z-10 mt-2 w-60 max-w-full p-1.5 outline-none @3xl/demo:left-auto @3xl/demo:right-0 @3xl/demo:max-w-none">
      <button type="button" role="menuitem" className={item} onClick={aoEscolher}><Pencil size={16} strokeWidth={1.5} aria-hidden />Editar dados</button>
      <button type="button" role="menuitem" className={item} onClick={aoEscolher}><FileDown size={16} strokeWidth={1.5} aria-hidden />Exportar PDF</button>
      <button type="button" role="menuitem" className={`${item} text-danger`} onClick={aoEscolher}><Trash2 size={16} strokeWidth={1.5} aria-hidden />Excluir processo</button>
    </div>
  );
}

function DialogoNovaTarefa({ aberto, aoFechar, aoCriar }: { aberto: boolean; aoFechar: () => void; aoCriar: (titulo: string, prioridade: Prioridade) => void }) {
  const idForm = useId();
  const [titulo, setTitulo] = useState("");
  const [prioridade, setPrioridade] = useState<Prioridade>("media");
  const fechar = () => { setTitulo(""); setPrioridade("media"); aoFechar(); };
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (!titulo.trim()) return;
    aoCriar(titulo.trim(), prioridade);
    setTitulo(""); setPrioridade("media");
  };
  return (
    <Dialogo aberto={aberto} aoFechar={fechar} titulo="Nova tarefa" descricao="O cartão entra no board já ligado a este processo."
      rodape={<>
        <button type="button" className="btn-ghost h-10 px-3" onClick={fechar}>Cancelar</button>
        <button type="submit" form={idForm} className="btn-primary h-10 px-3" disabled={!titulo.trim()}>Criar tarefa</button>
      </>}>
      <form id={idForm} onSubmit={enviar} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5 text-small font-medium text-ink-2">O que precisa ser feito
          <input data-foco-inicial value={titulo} onChange={(e) => setTitulo(e.target.value)} className="input w-full" maxLength={140} placeholder="Ex.: separar documentos para a réplica" />
        </label>
        <label className="flex flex-col gap-1.5 text-small font-medium text-ink-2">Prioridade
          <select value={prioridade} onChange={(e) => setPrioridade(e.target.value as Prioridade)} className="input w-full">
            {(Object.keys(ROTULO_DA_PRIORIDADE) as Prioridade[]).map((p) => <option key={p} value={p}>{ROTULO_DA_PRIORIDADE[p]}</option>)}
          </select>
        </label>
      </form>
    </Dialogo>
  );
}

/* ---------- Peças do detalhe ---------- */

function Cartao({ titulo, contagem, acao, children, className = "" }: { titulo: string; contagem?: number; acao?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card min-w-0 p-4 @3xl/demo:p-5 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="eyebrow text-ink-2">{titulo}{contagem != null && <span className="mono font-medium tracking-normal text-muted"> · {contagem}</span>}</h3>
        {acao}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

const Vazio = ({ children }: { children: ReactNode }) => <p className="text-small text-muted">{children}</p>;

/* ---------- Aba: resumo ---------- */

function AbaResumo({ processo, aoMudarAba }: { processo: Processo; aoMudarAba: (a: AbaDoDetalhe) => void }) {
  const { dados, hoje, ir } = useDemo();
  const prazos = prazosDoProcesso(dados, processo.id).filter((p) => p.status !== "concluido");
  const publicacoes = publicacoesDoProcesso(dados, processo.id);
  const novas = publicacoes.filter((p) => !p.lida);
  const eventos = eventosDoProcesso(dados, processo.id).filter((e) => e.data >= hoje);
  const tarefasAbertas = tarefasDoProcesso(dados, processo.id).filter((t) => t.coluna !== "concluido");
  const andamentos = andamentosDoProcesso(dados, processo.id);
  const documentos = documentosDoProcesso(dados, processo.id);
  const cliente = clienteDe(dados, processo.clienteId);
  const nadaPendente = !novas.length && !prazos.length && !eventos.length;
  const elo = `${ELO} text-ui text-ink [overflow-wrap:anywhere]`;

  return (
    <div className="grid grid-cols-1 gap-4 @3xl/demo:grid-cols-[minmax(0,1fr)_300px] @3xl/demo:gap-6">
      <div className="flex min-w-0 flex-col gap-4">
        <Cartao titulo="Sobre o caso">
          <p className="text-body text-ink">{processo.resumo}</p>
          <p className="mt-2 text-small text-ink-2"><span className="text-muted">Assunto: </span>{processo.assunto}</p>
          {processo.etiquetas.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">{processo.etiquetas.map((e) => <Etiqueta key={e}>{e}</Etiqueta>)}</div>
          )}
        </Cartao>

        <Cartao titulo="A seguir" acao={<button type="button" className="btn-link inline-flex min-h-10 items-center" onClick={() => aoMudarAba("prazos")}>Ver prazos e tarefas</button>}>
          {nadaPendente ? <Vazio>Nada pendente agora.</Vazio> : (
            <ul className="flex flex-col gap-2">
              {novas.length > 0 && <li className="text-small text-muted">{plural(novas.length, "publicação para ler", "publicações para ler")}</li>}
              {novas.slice(0, 3).map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-x-2">
                  <button type="button" onClick={() => ir({ tela: "publicacoes", id: p.id })} className={`${elo} min-w-0 flex-1 font-medium`}>{p.titulo}</button>
                  <span className="mono text-caption text-muted">{dataCurta(p.disponibilizadaEm)}</span>
                </li>
              ))}
              {prazos.slice(0, 3).map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <button type="button" onClick={() => ir({ tela: "agenda", id: p.id })} className={`${elo} min-w-0 flex-1 basis-full @3xl/demo:basis-0`}>{p.titulo}</button>
                  <SeloDoPrazo prazo={p} comData />
                  {p.status === "sugerido" && <span className="text-caption text-warn-700">a confirmar</span>}
                </li>
              ))}
              {eventos.slice(0, 2).map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-x-2">
                  <button type="button" onClick={() => ir({ tela: "agenda", id: e.id })} className={`${elo} min-w-0 flex-1`}>{e.titulo}</button>
                  <span className="mono text-caption text-muted">{dataCurta(e.data)} · {horaCurta(e.hora)}</span>
                </li>
              ))}
            </ul>
          )}
        </Cartao>

        <Cartao titulo="Movimentações" contagem={andamentos.length}
          acao={andamentos.length > 3 ? <button type="button" className="btn-link inline-flex min-h-10 items-center" onClick={() => aoMudarAba("linha")}>Ver linha do tempo</button> : undefined}>
          {andamentos.length ? (
            <ul className="flex flex-col gap-3">
              {andamentos.slice(0, 3).map((a) => (
                <li key={a.id} className="flex min-w-0 gap-3">
                  <span className="mono w-12 shrink-0 pt-0.5 text-caption text-muted">{dataCurta(a.data)}</span>
                  <span className="min-w-0 text-small text-ink [overflow-wrap:anywhere]">{a.titulo}</span>
                </li>
              ))}
            </ul>
          ) : <Vazio>Sem movimentação registrada.</Vazio>}
        </Cartao>
      </div>

      <aside className="flex min-w-0 flex-col gap-4">
        <Cartao titulo="Mapa do processo">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-3">
            <Campo rotulo="Fase" valor={processo.fase} />
            <Campo rotulo="Área" valor={processo.area} />
            <Campo rotulo="Prazos em aberto" valor={<span className="mono">{prazos.length}</span>} />
            <Campo rotulo="Tarefas abertas" valor={<span className="mono">{tarefasAbertas.length}</span>} />
            <Campo rotulo="Publicações" valor={<span className="mono">{publicacoes.length}</span>} />
            <Campo rotulo="Documentos" valor={<span className="mono">{documentos.length}</span>} />
          </dl>
        </Cartao>

        <Cartao titulo="Dados do tribunal">
          <dl className="flex flex-col gap-3">
            <Campo rotulo="Tribunal" valor={<span className="mono">{processo.tribunal}</span>} />
            <Campo rotulo="Vara ou órgão" valor={processo.orgao} />
            <Campo rotulo="Comarca" valor={processo.comarca} />
            <Campo rotulo="Classe" valor={processo.classe} />
            <Campo rotulo="Valor da causa" valor={<span className="mono">{moeda(processo.valorDaCausa)}</span>} />
          </dl>
        </Cartao>

        <Cartao titulo="Partes">
          <dl className="flex flex-col gap-3">
            {([["Polo ativo", processo.autor, "autor"], ["Polo passivo", processo.reu, "reu"]] as const).map(([rotulo, nome, polo]) => (
              <Campo key={polo} rotulo={rotulo} valor={
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {processo.polo === polo && cliente
                    ? <button type="button" onClick={() => ir({ tela: "clientes", id: cliente.id })} className={`${ELO} text-ink [overflow-wrap:anywhere]`}>{nome}</button>
                    : <span>{nome}</span>}
                  {processo.polo === polo && <Etiqueta cor="brand">seu cliente</Etiqueta>}
                </span>
              } />
            ))}
          </dl>
        </Cartao>
      </aside>
    </div>
  );
}

/* ---------- Aba: prazos e tarefas ---------- */

function AbaPrazos({ processo, aoNovaTarefa }: { processo: Processo; aoNovaTarefa: () => void }) {
  const { dados, ir, avisar, confirmarPrazo, concluirPrazo } = useDemo();
  const prazos = prazosDoProcesso(dados, processo.id);
  // Abertos primeiro (por data fatal); os cumpridos ficam no fim.
  const ordenados = [...prazos.filter((p) => p.status !== "concluido"), ...prazos.filter((p) => p.status === "concluido")];
  const eventos = eventosDoProcesso(dados, processo.id);
  const tarefas = tarefasDoProcesso(dados, processo.id);
  const [contaAberta, setContaAberta] = useState<string | null>(null);

  const confirmar = (p: Prazo) => {
    confirmarPrazo(p.id);
    avisar(`Prazo confirmado na agenda: vence em ${dataCurta(p.dataFatal)}.`);
  };
  const concluir = (p: Prazo) => { concluirPrazo(p.id); avisar("Prazo marcado como cumprido."); };

  return (
    <div className="grid grid-cols-1 gap-4 @3xl/demo:grid-cols-[minmax(0,1fr)_300px] @3xl/demo:gap-6">
      <section className="min-w-0" aria-label="Prazos do processo">
        <h3 className="text-heading text-ink">Prazos <span className="mono text-small font-normal text-muted">· {prazos.length}</span></h3>
        {ordenados.length === 0 ? (
          <EstadoVazio className="mt-3" icone={CalendarDays} titulo="Sem prazos neste processo." descricao="Eles nascem das publicações deste processo ou de Lançar prazo." />
        ) : (
          <ul className="mt-3 flex flex-col gap-3">
            {ordenados.map((p) => {
              const resp = pessoaDe(dados, p.responsavelId);
              const aberta = contaAberta === p.id;
              const idConta = `conta-${p.id}`;
              return (
                <li key={p.id} className="card min-w-0 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-ui font-semibold text-ink [overflow-wrap:anywhere]">{p.titulo}</p>
                      <p className="mt-0.5 text-caption text-muted [overflow-wrap:anywhere]">
                        {plural(p.dias, "dia", "dias")} {p.contagem === "uteis" ? (p.dias === 1 ? "útil" : "úteis") : (p.dias === 1 ? "corrido" : "corridos")} · {p.fundamento}
                      </p>
                    </div>
                    <Etiqueta cor={COR_DO_STATUS_DO_PRAZO[p.status]}>{ROTULO_DO_STATUS_DO_PRAZO[p.status]}</Etiqueta>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 text-caption text-muted">
                    <SeloDoPrazo prazo={p} comData />
                    {p.status !== "concluido" && p.metaInterna !== p.dataFatal && <span>meta interna <span className="mono text-ink-2">{dataCurta(p.metaInterna)}</span></span>}
                    {resp && <span className="inline-flex items-center gap-1.5"><Avatar pessoa={resp} /><span aria-hidden>{resp.tratamento}</span></span>}
                    <span>{p.origem === "publicacao" ? "Veio de publicação" : "Lançado à mão"}</span>
                  </div>

                  {aberta && (
                    <div id={idConta} className="mt-3 rounded-lg border border-line bg-canvas p-3">
                      <dl className="flex flex-col gap-1.5">
                        {p.conta.map((linha) => (
                          <div key={linha.rotulo} className={`flex flex-wrap items-baseline justify-between gap-x-3 text-small ${linha.destaque ? "font-semibold text-ink" : "text-ink-2"}`}>
                            <dt className="min-w-0 [overflow-wrap:anywhere]">{linha.rotulo}</dt>
                            <dd className="mono text-ink [overflow-wrap:anywhere]">{linha.valor}</dd>
                          </div>
                        ))}
                      </dl>
                      <p className="hint mt-2.5">{p.resumoDaConta}</p>
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                    {p.status === "sugerido" && <button type="button" className="btn-primary h-10 px-3" onClick={() => confirmar(p)}>Confirmar prazo</button>}
                    {p.status === "confirmado" && <button type="button" className="btn-primary h-10 px-3" onClick={() => concluir(p)}>Marcar como cumprido</button>}
                    <button type="button" className="btn-ghost h-10 gap-1.5 px-3" aria-expanded={aberta} aria-controls={idConta} onClick={() => setContaAberta(aberta ? null : p.id)}>
                      {aberta ? "Ocultar a conta" : "Ver a conta"}<ChevronDown size={16} strokeWidth={1.5} aria-hidden className={aberta ? "rotate-180" : ""} />
                    </button>
                    <button type="button" className="btn-ghost h-10 px-3" onClick={() => ir({ tela: "agenda", id: p.id })}>Ver na agenda</button>
                    {p.publicacaoId && <button type="button" className="btn-ghost h-10 px-3" onClick={() => ir({ tela: "publicacoes", id: p.publicacaoId! })}>Ver publicação</button>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <aside className="flex min-w-0 flex-col gap-4">
        <Cartao titulo="Agenda" contagem={eventos.length}>
          {eventos.length ? (
            <ul className="flex flex-col gap-3">
              {eventos.map((e) => (
                <li key={e.id} className="min-w-0">
                  <button type="button" onClick={() => ir({ tela: "agenda", id: e.id })} className={`${ELO} text-ui text-ink [overflow-wrap:anywhere]`}>{e.titulo}</button>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted">
                    <span>{ROTULO_DO_TIPO_DE_EVENTO[e.tipo]} · <span className="mono">{dataComSemana(e.data)} · {horaCurta(e.hora)}</span></span>
                    {e.status === "sugerido" && <span className="text-warn-700">a confirmar</span>}
                  </span>
                </li>
              ))}
            </ul>
          ) : <Vazio>Nada marcado na agenda.</Vazio>}
        </Cartao>

        <Cartao titulo="Tarefas" contagem={tarefas.length}
          acao={<button type="button" className="btn-link inline-flex min-h-10 items-center gap-1" onClick={aoNovaTarefa}><Plus size={14} strokeWidth={1.75} aria-hidden />Nova tarefa</button>}>
          {tarefas.length ? (
            <ul className="flex flex-col gap-3">
              {tarefas.map((t) => {
                const feita = t.coluna === "concluido";
                return (
                  <li key={t.id} className="min-w-0">
                    <button type="button" onClick={() => ir({ tela: "board", id: t.id })} className={`${ELO} text-ui [overflow-wrap:anywhere] ${feita ? "text-muted line-through" : "text-ink"}`}>{t.titulo}</button>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted">
                      <Etiqueta cor={feita ? "stone" : t.coluna === "a_fazer" ? "sky" : "amber"}>{COLUNAS_DO_BOARD.find((c) => c.id === t.coluna)?.rotulo}</Etiqueta>
                      {t.vencimento && !feita && <span>até <span className="mono">{dataCurta(t.vencimento)}</span></span>}
                      <span>{pessoaDe(dados, t.responsavelId)?.tratamento}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : <Vazio>Nenhuma tarefa ligada a este processo.</Vazio>}
        </Cartao>
      </aside>
    </div>
  );
}

/* ---------- Aba: linha do tempo ---------- */

type TipoNaLinha = "andamento" | "publicacao" | "prazo" | "evento";
type ItemDaLinha = {
  id: string; tipo: TipoNaLinha; data: string; hora?: string; titulo: string; detalhe?: string;
  selo: { texto: string; cor: CorDaEtiqueta }; destino?: Rota;
};
const FILTROS_DA_LINHA: readonly { id: TipoNaLinha | "tudo"; rotulo: string }[] = [
  { id: "tudo", rotulo: "Tudo" },
  { id: "andamento", rotulo: "Andamentos" },
  { id: "publicacao", rotulo: "Publicações" },
  { id: "prazo", rotulo: "Prazos" },
  { id: "evento", rotulo: "Agenda" },
];

function AbaLinhaDoTempo({ processo }: { processo: Processo }) {
  const { dados, hoje, ir } = useDemo();
  const [filtro, setFiltro] = useState<TipoNaLinha | "tudo">("tudo");

  const itens = useMemo<ItemDaLinha[]>(() => {
    const lista: ItemDaLinha[] = [];
    for (const a of andamentosDoProcesso(dados, processo.id)) {
      const dePublicacao = a.origem === "publicacao";
      lista.push({
        id: a.id, tipo: dePublicacao ? "publicacao" : "andamento", data: a.data,
        titulo: dePublicacao ? a.titulo.replace(/^Publicação no DJEN:\s*/, "") : a.titulo, detalhe: a.descricao,
        selo: dePublicacao ? { texto: "DJEN", cor: "info" } : a.origem === "tribunal" ? { texto: "Tribunal", cor: "stone" } : { texto: "Escritório", cor: "brand" },
        destino: a.publicacaoId ? { tela: "publicacoes", id: a.publicacaoId } : undefined,
      });
    }
    for (const p of prazosDoProcesso(dados, processo.id)) {
      lista.push({
        id: p.id, tipo: "prazo", data: p.dataFatal, titulo: `Prazo: ${p.titulo}`,
        detalhe: p.status !== "concluido" && p.metaInterna !== p.dataFatal ? `Meta interna ${dataCurta(p.metaInterna)}` : undefined,
        selo: { texto: ROTULO_DO_STATUS_DO_PRAZO[p.status], cor: COR_DO_STATUS_DO_PRAZO[p.status] }, destino: { tela: "agenda", id: p.id },
      });
    }
    for (const e of eventosDoProcesso(dados, processo.id)) {
      lista.push({
        id: e.id, tipo: "evento", data: e.data, hora: e.hora, titulo: e.titulo,
        detalhe: `${ROTULO_DO_TIPO_DE_EVENTO[e.tipo]} · ${e.modalidade === "virtual" ? "virtual" : "presencial"} · ${e.local}`,
        selo: e.status === "sugerido" ? { texto: "A confirmar", cor: "warn" } : { texto: "Agenda", cor: "teal" }, destino: { tela: "agenda", id: e.id },
      });
    }
    // Do mais recente para o mais antigo (o que ainda vai acontecer fica no topo). A ordem de entrada desempata.
    return lista.map((item, i) => ({ item, i }))
      .sort((a, b) => (b.item.data + (b.item.hora ?? "")).localeCompare(a.item.data + (a.item.hora ?? "")) || a.i - b.i)
      .map((x) => x.item);
  }, [dados, processo.id]);

  const visiveis = filtro === "tudo" ? itens : itens.filter((i) => i.tipo === filtro);

  return (
    <section aria-label="Linha do tempo do processo">
      <h3 className="text-heading text-ink">Movimentações <span className="mono text-small font-normal text-muted">· {itens.length}</span></h3>
      <p className="hint mt-1">Tudo o que aconteceu, do mais recente para o mais antigo: publicações do DJEN, andamentos do tribunal, prazos e agenda.</p>

      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filtrar a linha do tempo">
        {FILTROS_DA_LINHA.map((f) => {
          const n = f.id === "tudo" ? itens.length : itens.filter((i) => i.tipo === f.id).length;
          const atual = f.id === filtro;
          return (
            <button key={f.id} type="button" aria-pressed={atual} onClick={() => setFiltro(f.id)}
              className={`inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-ui transition-quick ${FOCO} ${atual ? "border-brand-100 bg-brand-50 text-brand-700" : "border-line bg-sheet text-ink-2 hover:bg-sunken hover:text-ink"}`}>
              {f.rotulo}<span className="mono text-caption text-muted">{n}</span>
            </button>
          );
        })}
      </div>

      {visiveis.length === 0 ? (
        <EstadoVazio className="mt-4" titulo="Nada desse tipo neste processo."
          acao={<button type="button" className="btn-ghost h-10 px-3" onClick={() => setFiltro("tudo")}>Ver tudo</button>} />
      ) : (
        <ol className="card mt-4 px-4 py-2 @3xl/demo:px-5">
          {visiveis.map((item, i) => {
            const futuro = item.data > hoje;
            return (
              <li key={`${item.tipo}-${item.id}`} className="relative flex min-w-0 gap-3 py-3 @3xl/demo:gap-4">
                {/* Trilho: o ponto e a linha que desce até o próximo item. */}
                <span className="relative flex w-3 shrink-0 justify-center" aria-hidden>
                  <span className={`relative z-[1] mt-1.5 size-2.5 rounded-full border-2 ${futuro ? "border-brand bg-sheet" : "border-line-strong bg-line-strong"}`} />
                  {i < visiveis.length - 1 && <span className="absolute -bottom-3 top-4 w-px bg-line" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted">
                    <span className="mono text-ink-2">{dataCompleta(item.data)}{item.hora ? ` · ${horaCurta(item.hora)}` : ""}</span>
                    <span>{dataRelativa(item.data, hoje)}</span>
                    <Etiqueta cor={item.selo.cor}>{item.selo.texto}</Etiqueta>
                  </div>
                  {item.destino
                    ? <button type="button" onClick={() => ir(item.destino!)} className={`${ELO} text-ui font-medium text-ink [overflow-wrap:anywhere]`}>{item.titulo}</button>
                    : <p className="mt-1 text-ui font-medium text-ink [overflow-wrap:anywhere]">{item.titulo}</p>}
                  {item.detalhe && <p className="mt-0.5 text-small text-ink-2 [overflow-wrap:anywhere]">{item.detalhe}</p>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/* ---------- Aba: documentos ---------- */

function AbaDocumentos({ processo }: { processo: Processo }) {
  const { dados, avisar } = useDemo();
  const documentos = documentosDoProcesso(dados, processo.id);
  const soNaDemo = () => avisar(AVISO_SO_NA_CONTA, "info");
  const baixar = () => avisar("Na demonstração não há arquivo para baixar. Crie sua conta para guardar os seus.", "info");
  const total = documentos.reduce((s, d) => s + d.tamanhoKb, 0);
  const anexar = <button type="button" className="btn-ghost h-10 gap-1.5 px-3" onClick={soNaDemo}><Paperclip size={16} strokeWidth={1.5} aria-hidden />Anexar documento</button>;

  return (
    <section aria-label="Documentos do processo">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-heading text-ink">Documentos <span className="mono text-small font-normal text-muted">· {documentos.length}</span></h3>
          {documentos.length > 0 && <p className="hint mt-1">{plural(documentos.length, "arquivo", "arquivos")}, <span className="mono">{tamanho(total)}</span> no total.</p>}
        </div>
        {anexar}
      </div>

      {documentos.length === 0 ? (
        <EstadoVazio className="mt-3" icone={FileText} titulo="Nenhum documento neste processo." descricao="Petições, decisões e comprovantes ficam aqui, junto do processo." />
      ) : (
        <div className="card mt-3 overflow-hidden">
          <ul className="divide-y divide-line @3xl/demo:hidden">
            {documentos.map((d) => (
              <li key={d.id} className="flex min-w-0 items-center gap-3 px-4 py-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sunken text-muted" aria-hidden><FileText size={18} strokeWidth={1.5} /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-ui font-medium text-ink [overflow-wrap:anywhere]">{d.nome}</p>
                  <p className="mt-0.5 text-caption text-muted">
                    {ROTULO_DO_TIPO_DE_DOCUMENTO[d.tipo]} · <span className="mono">{dataCompleta(d.data)}</span> · <span className="mono">{tamanho(d.tamanhoKb)}</span>
                  </p>
                </div>
                <button type="button" className="btn-ghost size-10 shrink-0 p-0" aria-label={`Baixar ${d.nome}`} onClick={baixar}><Download size={18} strokeWidth={1.5} aria-hidden /></button>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto @3xl/demo:block">
            <table className="data-table">
              <caption className="sr-only">Documentos do processo</caption>
              <thead>
                <tr>
                  <th scope="col" className="pl-4">Arquivo</th><th scope="col">Tipo</th><th scope="col">Data</th>
                  <th scope="col" className="text-right">Tamanho</th><th scope="col">Enviado por</th><th scope="col" className="pr-4"><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {documentos.map((d) => {
                  const autor = pessoaDe(dados, d.autorId);
                  return (
                    <tr key={d.id}>
                      <th scope="row" className="pl-4">
                        <span className="flex min-w-0 items-center gap-2"><FileText size={16} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden /><span className="[overflow-wrap:anywhere]">{d.nome}</span></span>
                      </th>
                      <td><Etiqueta>{ROTULO_DO_TIPO_DE_DOCUMENTO[d.tipo]}</Etiqueta></td>
                      <td className="mono whitespace-nowrap text-data">{dataCompleta(d.data)}</td>
                      <td className="mono whitespace-nowrap text-right text-data">{tamanho(d.tamanhoKb)}</td>
                      <td>{autor ? <span className="inline-flex items-center gap-1.5 text-ink-2"><Avatar pessoa={autor} /><span aria-hidden>{autor.tratamento}</span></span> : <span className="text-muted">—</span>}</td>
                      <td className="pr-4 text-right">
                        <button type="button" className="btn-ghost h-8 gap-1.5 px-2 text-small" aria-label={`Baixar ${d.nome}`} onClick={baixar}><Download size={14} strokeWidth={1.5} aria-hidden />Baixar</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

/* ---------- Aba: financeiro ---------- */

function AbaFinanceiro({ processo }: { processo: Processo }) {
  const { dados, ir, avisar, marcarRecebido } = useDemo();
  const lancamentos = [...lancamentosDoProcesso(dados, processo.id)].sort((a, b) => b.vencimento.localeCompare(a.vencimento) || a.id.localeCompare(b.id));
  const soma = (lista: typeof lancamentos) => lista.reduce((s, l) => s + l.valor, 0);
  const receitas = lancamentos.filter((l) => l.tipo === "receita");
  const despesas = lancamentos.filter((l) => l.tipo === "despesa");
  const aReceber = receitas.filter((l) => l.status === "pendente");
  const atrasadas = aReceber.filter((l) => situacaoDoLancamento(dados, l) === "atrasado");
  const cliente = clienteDe(dados, processo.clienteId);

  const baixar = (id: string, receita: boolean) => {
    marcarRecebido(id);
    avisar(receita ? "Recebimento registrado com a data de hoje." : "Despesa marcada como paga hoje.");
  };

  const quadros: { rotulo: string; valor: number; nota: string; alerta?: boolean }[] = [
    { rotulo: "A receber", valor: soma(aReceber), nota: atrasadas.length ? `${moeda(soma(atrasadas))} em atraso` : plural(aReceber.length, "lançamento", "lançamentos"), alerta: atrasadas.length > 0 },
    { rotulo: "Recebido", valor: soma(receitas.filter((l) => l.status === "pago")), nota: "honorários e reembolsos" },
    { rotulo: "Despesas", valor: soma(despesas), nota: `${moeda(soma(despesas.filter((l) => l.status === "pendente")))} a pagar` },
  ];

  return (
    <section aria-label="Financeiro do processo">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-heading text-ink">Financeiro <span className="mono text-small font-normal text-muted">· {lancamentos.length}</span></h3>
        <button type="button" className="btn-ghost h-10 px-3" onClick={() => ir("financeiro")}>Abrir o financeiro</button>
      </div>

      {lancamentos.length === 0 ? (
        <EstadoVazio className="mt-3" titulo="Nenhum lançamento neste processo."
          descricao={cliente ? `Honorários de contrato mensal ficam na ficha de ${cliente.nome}.` : "Honorários, custas e reembolsos ligados ao processo aparecem aqui."}
          acao={cliente ? <button type="button" className="btn-ghost h-10 px-3" onClick={() => ir({ tela: "clientes", id: cliente.id })}>Ver o cliente</button> : undefined} />
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-1 gap-3 @3xl/demo:grid-cols-3">
            {quadros.map((q) => (
              <div key={q.rotulo} className="card min-w-0 p-4">
                <dt className="eyebrow">{q.rotulo}</dt>
                <dd className="mono mt-1 text-title-3 text-ink [overflow-wrap:anywhere]">{moeda(q.valor)}</dd>
                <dd className={`mt-0.5 text-caption ${q.alerta ? "text-danger-700" : "text-muted"}`}>{q.nota}</dd>
              </div>
            ))}
          </dl>

          <ul className="card mt-3 divide-y divide-line">
            {lancamentos.map((l) => {
              const situacao = situacaoDoLancamento(dados, l);
              const receita = l.tipo === "receita";
              return (
                <li key={l.id} className="flex min-w-0 flex-col gap-2 px-4 py-3 @3xl/demo:flex-row @3xl/demo:items-center @3xl/demo:gap-4">
                  <div className="min-w-0 flex-1">
                    <button type="button" onClick={() => ir({ tela: "financeiro", id: l.id })} className={`${ELO} text-ui font-medium text-ink [overflow-wrap:anywhere]`}>{l.descricao}</button>
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted">
                      <span>{receita ? "Receita" : "Despesa"} · {l.categoria}</span>
                      <span>{l.status === "pago" && l.pagoEm
                        ? <>{receita ? "recebido" : "pago"} em <span className="mono">{dataCompleta(l.pagoEm)}</span></>
                        : <>vence em <span className="mono">{dataCompleta(l.vencimento)}</span></>}</span>
                      <span>{l.forma}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 @3xl/demo:shrink-0 @3xl/demo:justify-end">
                    <span className={`mono text-ui font-semibold ${receita ? "text-ink" : "text-ink-2"}`}>{receita ? "" : "− "}{moeda(l.valor)}</span>
                    <Etiqueta cor={COR_DA_SITUACAO[situacao]}>{situacao === "pago" && receita ? "Recebido" : ROTULO_DA_SITUACAO_DO_LANCAMENTO[situacao]}</Etiqueta>
                    {l.status === "pendente" && (
                      <button type="button" className="btn-ghost h-10 px-3" onClick={() => baixar(l.id, receita)}>{receita ? "Marcar como recebido" : "Marcar como paga"}</button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
