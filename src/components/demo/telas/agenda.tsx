"use client";
/**
 * Tela "Agenda" da demonstração: prazos, audiências e compromissos do escritório fictício, em visão Mês e
 * visão Lista, com filtros, detalhe em gaveta e as ações de confirmar e de marcar o prazo como cumprido.
 * Espelha src/app/app/(shell)/agenda (rótulos, cores por tipo, tracejado para "a confirmar", meta interna).
 * Regras: só variantes de container (@3xl/demo:), tudo dentro da moldura, o relógio é `dados.hoje`.
 */
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertTriangle, CalendarDays, CalendarSync, Check, ChevronLeft, ChevronRight, Flag, Gavel, Hourglass, ListTodo, MapPin,
  MessagesSquare, Microscope, Plus, Scale, Search, SlidersHorizontal, Users, X, type LucideIcon,
} from "lucide-react";
import { useDemo } from "@/components/demo/contexto";
import {
  Avatar, CabecalhoDaTela, Campo, Cnj, Dialogo, EstadoVazio, Etiqueta, Gaveta, SeloDoPrazo,
  clienteDe, dataCompleta, dataComSemana, dataCurta, dataLonga, diaDaSemana, diferencaEmDias, ehSuspensao, eventoDe, feriadoEm,
  horaCurta, itensDaAgenda, mesPorExtenso, numeroDoDiaDaSemana, pessoaDe, prazoDe, prazosAConfirmar, processoDe, publicacaoDe,
  semAcento, situacaoDoPrazo, somarDias, tituloDoProcesso,
} from "@/components/demo/pecas";
import {
  COLUNAS_DO_BOARD, ROTULO_DO_STATUS_DO_PRAZO, ROTULO_DO_TIPO_DE_EVENTO,
  type DadosDemo, type Evento, type Prazo, type Tarefa, type TipoDeEvento,
  AVISO_SO_NA_CONTA,
} from "@/components/demo/tipos";

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

/* ------------------------------------------------------------------------------------------------------- */
/* Tipos de item (mesmas cores e ícones da Agenda do painel)                                                */
/* ------------------------------------------------------------------------------------------------------- */

type Tipo = "prazo" | TipoDeEvento | "tarefa";
const TIPOS: Record<Tipo, { rotulo: string; um: string; varios: string; icone: LucideIcon; cls: string; ponto: string }> = {
  prazo: { rotulo: "Prazo", um: "prazo", varios: "prazos", icone: Hourglass, cls: "bg-tag-rose text-tag-rose-ink border-tag-rose-line", ponto: "bg-tag-rose-ink" },
  audiencia: { rotulo: ROTULO_DO_TIPO_DE_EVENTO.audiencia, um: "audiência", varios: "audiências", icone: Gavel, cls: "bg-tag-sky text-tag-sky-ink border-tag-sky-line", ponto: "bg-tag-sky-ink" },
  sessao: { rotulo: ROTULO_DO_TIPO_DE_EVENTO.sessao, um: "sessão de julgamento", varios: "sessões de julgamento", icone: Scale, cls: "bg-tag-indigo text-tag-indigo-ink border-tag-indigo-line", ponto: "bg-tag-indigo-ink" },
  pericia: { rotulo: ROTULO_DO_TIPO_DE_EVENTO.pericia, um: "perícia", varios: "perícias", icone: Microscope, cls: "bg-tag-violet text-tag-violet-ink border-tag-violet-line", ponto: "bg-tag-violet-ink" },
  atendimento: { rotulo: ROTULO_DO_TIPO_DE_EVENTO.atendimento, um: "atendimento", varios: "atendimentos", icone: MessagesSquare, cls: "bg-tag-lime text-tag-lime-ink border-tag-lime-line", ponto: "bg-tag-lime-ink" },
  reuniao: { rotulo: ROTULO_DO_TIPO_DE_EVENTO.reuniao, um: "reunião", varios: "reuniões", icone: Users, cls: "bg-tag-teal text-tag-teal-ink border-tag-teal-line", ponto: "bg-tag-teal-ink" },
  diligencia: { rotulo: ROTULO_DO_TIPO_DE_EVENTO.diligencia, um: "diligência", varios: "diligências", icone: MapPin, cls: "bg-tag-amber text-tag-amber-ink border-tag-amber-line", ponto: "bg-tag-amber-ink" },
  tarefa: { rotulo: "Tarefa", um: "tarefa", varios: "tarefas", icone: ListTodo, cls: "bg-sheet text-ink-2 border-line", ponto: "bg-muted" },
};
const ORDEM_DOS_EVENTOS: TipoDeEvento[] = ["audiencia", "sessao", "pericia", "atendimento", "reuniao", "diligencia"];
/** Item já cumprido: sem a cor do tipo e riscado (o risco é o sinal além da cor). */
const CLS_CUMPRIDO = "bg-sunken text-muted border-line line-through decoration-muted/70";
const CLS_META = "border-dashed border-warn/60 text-warn";

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/* ------------------------------------------------------------------------------------------------------- */
/* Datas (tudo parte de dados.hoje, nunca do relógio do navegador)                                          */
/* ------------------------------------------------------------------------------------------------------- */

const primeiroDoMes = (iso: string) => `${iso.slice(0, 7)}-01`;
function mudarMes(iso: string, delta: number): string {
  const indice = Number(iso.slice(0, 4)) * 12 + (Number(iso.slice(5, 7)) - 1) + delta;
  return `${Math.floor(indice / 12)}-${String((indice % 12) + 1).padStart(2, "0")}-01`;
}
/** "segunda-feira, 7 de dezembro" */
const diaPorExtenso = (iso: string) => `${diaDaSemana(iso)}, ${dataLonga(iso).replace(/ de \d{4}$/, "")}`;
/** "14:00" + 90 min → "15:30" */
function horaFinal(hora: string, duracaoMin: number): string {
  const [h, m] = hora.split(":").map(Number);
  const total = h * 60 + m + duracaoMin;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
function duracaoPorExtenso(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), resto = min % 60;
  return resto ? `${h}h${String(resto).padStart(2, "0")}` : `${h}h`;
}
const DIAS_DA_SEMANA = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];

/* ------------------------------------------------------------------------------------------------------- */
/* Entradas da agenda: prazos e eventos (seletor da base) + metas internas e tarefas do Board com data      */
/* ------------------------------------------------------------------------------------------------------- */

type Entrada =
  | { chave: string; tipo: "prazo"; data: string; hora: null; prazo: Prazo }
  | { chave: string; tipo: "evento"; data: string; hora: string; evento: Evento }
  | { chave: string; tipo: "meta"; data: string; hora: null; prazo: Prazo }
  | { chave: string; tipo: "tarefa"; data: string; hora: null; tarefa: Tarefa };

const ORDEM_DA_ENTRADA: Record<Entrada["tipo"], number> = { prazo: 0, evento: 0, meta: 1, tarefa: 2 };

function todasAsEntradas(dados: DadosDemo): Entrada[] {
  const base: Entrada[] = itensDaAgenda(dados).map((i) =>
    i.tipo === "prazo"
      ? { chave: `prazo:${i.id}`, tipo: "prazo", data: i.data, hora: null, prazo: i.prazo }
      : { chave: `evento:${i.id}`, tipo: "evento", data: i.data, hora: i.hora, evento: i.evento });
  const metas: Entrada[] = dados.prazos
    .filter((p) => p.status === "confirmado" && p.metaInterna !== p.dataFatal)
    .map((p) => ({ chave: `meta:${p.id}`, tipo: "meta", data: p.metaInterna, hora: null, prazo: p }));
  // Como no painel: tarefas do Board com vencimento, ainda abertas e que não nasceram de um prazo.
  const tarefas: Entrada[] = dados.tarefas
    .filter((t) => !!t.vencimento && t.coluna !== "concluido" && !t.prazoId)
    .map((t) => ({ chave: `tarefa:${t.id}`, tipo: "tarefa", data: t.vencimento as string, hora: null, tarefa: t }));
  // O seletor já devolve prazos e eventos em ordem; o sort é estável e só encaixa metas e tarefas no fim do dia.
  return [...base, ...metas, ...tarefas].sort((a, b) => a.data.localeCompare(b.data) || ORDEM_DA_ENTRADA[a.tipo] - ORDEM_DA_ENTRADA[b.tipo]);
}

const tipoDaEntrada = (e: Entrada): Tipo => (e.tipo === "evento" ? e.evento.tipo : e.tipo === "tarefa" ? "tarefa" : "prazo");
const tituloDaEntrada = (e: Entrada) => (e.tipo === "evento" ? e.evento.titulo : e.tipo === "tarefa" ? e.tarefa.titulo : e.prazo.titulo);
const processoIdDaEntrada = (e: Entrada) => (e.tipo === "evento" ? e.evento.processoId : e.tipo === "tarefa" ? e.tarefa.processoId : e.prazo.processoId);
const responsavelDaEntrada = (e: Entrada) => (e.tipo === "evento" ? e.evento.responsavelId : e.tipo === "tarefa" ? e.tarefa.responsavelId : e.prazo.responsavelId);
const aConfirmar = (e: Entrada) => (e.tipo === "prazo" && e.prazo.status === "sugerido") || (e.tipo === "evento" && e.evento.status === "sugerido");
const cumprido = (e: Entrada) => e.tipo === "prazo" && e.prazo.status === "concluido";

/** Classe do cartãozinho do item (grade do mês e ícone da lista). */
function clsDaEntrada(e: Entrada): string {
  if (e.tipo === "meta") return CLS_META;
  if (cumprido(e)) return CLS_CUMPRIDO;
  return `${TIPOS[tipoDaEntrada(e)].cls} ${aConfirmar(e) ? "border-dashed" : ""}`;
}

/* ------------------------------------------------------------------------------------------------------- */
/* Tela                                                                                                     */
/* ------------------------------------------------------------------------------------------------------- */

type Visao = "mes" | "lista";
type FiltroDeTipo = "todos" | Tipo;

export function TelaAgenda() {
  const { dados, hoje, rota, modo, ir, fecharDetalhe, avisar, concluirPrazo, confirmarPrazo: confirmarNaBase, adicionarTarefa } = useDemo();

  // Visão: a que a pessoa escolheu (ou a que veio na rota); sem escolha, Mês no computador e Lista no celular.
  const [escolhida, setEscolhida] = useState<Visao | null>(rota.aba === "mes" || rota.aba === "lista" ? rota.aba : null);
  const visao: Visao = escolhida ?? (modo === "computador" ? "mes" : "lista");
  const [ref, setRef] = useState(hoje);
  const [diaEscolhido, setDiaEscolhido] = useState<string | null>(null);

  const [busca, setBusca] = useState("");
  const [tipoSel, setTipoSel] = useState<FiltroDeTipo>("todos");
  const [resp, setResp] = useState("");
  const [comCumpridos, setComCumpridos] = useState(false);
  const [comTarefas, setComTarefas] = useState(true);
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const [novo, setNovo] = useState<{ data: string } | null>(null);

  const voce = dados.equipe.find((p) => p.voce) ?? dados.equipe[0];
  const soOsMeus = resp === voce.id;
  const filtrosAtivos = (tipoSel !== "todos" ? 1 : 0) + (resp ? 1 : 0) + (busca.trim() ? 1 : 0);
  const limparFiltros = () => { setBusca(""); setTipoSel("todos"); setResp(""); };

  const entradas = useMemo(() => todasAsEntradas(dados), [dados]);
  const tiposDeEvento = useMemo(() => ORDEM_DOS_EVENTOS.filter((t) => dados.eventos.some((e) => e.tipo === t)), [dados.eventos]);

  const filtradas = useMemo(() => {
    const termo = semAcento(busca.trim());
    return entradas.filter((e) => {
      if (e.tipo === "tarefa" && !comTarefas) return false;
      if (cumprido(e) && !comCumpridos) return false;
      if (tipoSel !== "todos" && tipoDaEntrada(e) !== tipoSel) return false;
      if (resp && responsavelDaEntrada(e) !== resp) return false;
      if (!termo) return true;
      const processo = processoDe(dados, processoIdDaEntrada(e));
      const cliente = clienteDe(dados, e.tipo === "evento" ? e.evento.clienteId ?? processo?.clienteId : processo?.clienteId);
      const texto = [
        tituloDaEntrada(e), TIPOS[tipoDaEntrada(e)].rotulo, processo ? tituloDoProcesso(processo) : "", processo?.cnj ?? "",
        cliente?.nome ?? "", pessoaDe(dados, responsavelDaEntrada(e))?.nome ?? "", e.tipo === "evento" ? e.evento.local : "",
      ].join(" ");
      if (semAcento(texto).includes(termo)) return true;
      // Número do processo digitado sem a máscara (só dígitos, pontos e traços)
      const digitos = /^[\d.\-\s]+$/.test(termo) ? termo.replace(/\D/g, "") : "";
      return digitos.length >= 3 && (processo?.cnj ?? "").replace(/\D/g, "").includes(digitos);
    });
  }, [entradas, busca, comTarefas, comCumpridos, tipoSel, resp, dados]);

  const porDia = useMemo(() => {
    const mapa = new Map<string, Entrada[]>();
    for (const e of filtradas) { const l = mapa.get(e.data); if (l) l.push(e); else mapa.set(e.data, [e]); }
    return mapa;
  }, [filtradas]);

  // Período na tela
  const inicio = visao === "mes" ? primeiroDoMes(ref) : ref;
  const fim = visao === "mes" ? somarDias(mudarMes(inicio, 1), -1) : somarDias(ref, 29);
  const noPeriodo = filtradas.filter((e) => e.data >= inicio && e.data <= fim);
  const titulo = visao === "mes" ? mesPorExtenso(inicio) : `${dataCurta(inicio)} a ${dataCurta(fim)}`;
  const anterior = () => { setDiaEscolhido(null); setRef(visao === "mes" ? mudarMes(inicio, -1) : somarDias(ref, -30)); };
  const proximo = () => { setDiaEscolhido(null); setRef(visao === "mes" ? mudarMes(inicio, 1) : somarDias(ref, 30)); };
  const irParaHoje = () => { setDiaEscolhido(null); setRef(hoje); };

  // Resumo do período, como a frase do painel: "Neste mês: 9 prazos (2 a confirmar), 3 audiências..."
  const prazosDoPeriodo = noPeriodo.filter((e) => e.tipo === "prazo" && !cumprido(e));
  const sugeridosDoPeriodo = prazosDoPeriodo.filter(aConfirmar).length;
  const tarefasDoPeriodo = noPeriodo.filter((e) => e.tipo === "tarefa").length;
  const resumo = [
    ...(tipoSel === "todos" || tipoSel === "prazo"
      ? [prazosDoPeriodo.length ? `${plural(prazosDoPeriodo.length, "prazo", "prazos")}${sugeridosDoPeriodo ? ` (${sugeridosDoPeriodo} a confirmar)` : ""}` : "nenhum prazo"]
      : []),
    ...ORDEM_DOS_EVENTOS.flatMap((t) => {
      const n = noPeriodo.filter((e) => e.tipo === "evento" && e.evento.tipo === t).length;
      return n ? [plural(n, TIPOS[t].um, TIPOS[t].varios)] : [];
    }),
    ...(tarefasDoPeriodo ? [plural(tarefasDoPeriodo, "tarefa", "tarefas")] : []),
  ];

  // Avisos do topo (números do escritório inteiro, pelos seletores da base: batem com Hoje e Publicações)
  const totalAConfirmar = prazosAConfirmar(dados).length;
  const audienciasSugeridas = dados.eventos.filter((e) => e.status === "sugerido").sort((a, b) => (a.data + a.hora).localeCompare(b.data + b.hora));

  // Detalhe aberto pela rota: ir({ tela: "agenda", id }) com id de Prazo ou de Evento
  const prazoAberto = prazoDe(dados, rota.id);
  const eventoAberto = prazoAberto ? undefined : eventoDe(dados, rota.id);

  const abrir = (e: Entrada) => {
    if (e.tipo === "tarefa") { ir({ tela: "board", id: e.tarefa.id }); return; }
    ir({ tela: "agenda", id: e.tipo === "evento" ? e.evento.id : e.prazo.id, aba: visao });
  };
  const confirmarEvento = (evento: Evento) => {
    confirmarNaBase(evento.id);
    avisar(`${ROTULO_DO_TIPO_DE_EVENTO[evento.tipo]} confirmada na agenda.`);
  };
  const confirmarPrazo = (prazo: Prazo) => {
    confirmarNaBase(prazo.id);
    avisar("Prazo confirmado na agenda. A tarefa já está no Board.");
  };
  const cumprirPrazo = (prazo: Prazo) => {
    const cartoes = dados.tarefas.filter((t) => t.prazoId === prazo.id && t.coluna !== "concluido").length;
    concluirPrazo(prazo.id);
    avisar(cartoes ? `Prazo cumprido. ${cartoes === 1 ? "O cartão ligado a ele foi" : "Os cartões ligados a ele foram"} para Concluído no Board.` : "Prazo marcado como cumprido.");
  };

  const marcaDoDia = (iso: string) => feriadoEm(dados, iso)?.nome ?? (ehSuspensao(iso) ? "Recesso: prazos suspensos" : null);
  const linha = (e: Entrada) => <Linha key={e.chave} entrada={e} dados={dados} aoAbrir={() => abrir(e)} aoAbrirProcesso={(id) => ir({ tela: "processos", id })} />;

  const pilula = (ligada: boolean) =>
    `inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-ui transition-quick ${FOCO} ${ligada ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2 hover:border-line-strong/60 hover:text-ink"}`;

  return (
    <>
      <CabecalhoDaTela
        titulo="Agenda"
        subtitulo="Prazos, audiências e compromissos do escritório. Tracejado: prazo ainda não confirmado."
        acoes={
          <>
            <button type="button" aria-label="Sincronizar calendário" className="btn-ghost h-10 px-3" onClick={() => avisar("Na demonstração a agenda não sincroniza com o seu calendário. Crie sua conta para usar de verdade.", "info")}>
              <CalendarSync size={16} strokeWidth={1.5} aria-hidden /><span className="hidden @3xl/demo:inline">Sincronizar calendário</span>
            </button>
            <button type="button" aria-label="Lançar prazo" className="btn-ghost h-10 px-3" onClick={() => avisar(AVISO_SO_NA_CONTA, "info")}>
              <Hourglass size={16} strokeWidth={1.5} aria-hidden /><span className="hidden @3xl/demo:inline">Lançar prazo</span>
            </button>
            <button type="button" className="btn-primary h-10 px-3" onClick={() => setNovo({ data: diaEscolhido ?? hoje })}>
              <Plus size={16} strokeWidth={1.5} aria-hidden />Novo na agenda
            </button>
          </>
        }
      />

      {totalAConfirmar > 0 && (
        <div role="status" className="card mb-4 flex flex-wrap items-center gap-3 border-warn/40 bg-warn-50 px-4 py-3 text-small text-ink">
          <AlertTriangle size={16} strokeWidth={1.5} aria-hidden className="shrink-0 text-warn" />
          <span className="min-w-0 flex-1 basis-48">
            <strong className="font-semibold tabular-nums">{plural(totalAConfirmar, "prazo a confirmar", "prazos a confirmar")}</strong> no escritório. Enquanto não forem confirmados, aparecem tracejados.
          </span>
          <button type="button" className="btn-ghost h-10 px-3" onClick={() => ir("hoje")}>Conferir</button>
        </div>
      )}

      {audienciasSugeridas.length > 0 && (
        <section aria-labelledby="agenda-sugeridas" className="card mb-4 border-dashed px-4 py-3">
          <h3 id="agenda-sugeridas" className="eyebrow">Audiências lidas nas publicações</h3>
          <ul className="mt-2 flex flex-col gap-3">
            {audienciasSugeridas.map((ev) => {
              const processo = processoDe(dados, ev.processoId);
              return (
                <li key={ev.id} className="flex flex-col gap-2 @3xl/demo:flex-row @3xl/demo:items-center @3xl/demo:gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-ui text-ink [overflow-wrap:anywhere]">{ev.titulo} <span className="font-normal text-muted">(a confirmar)</span></p>
                    <p className="mt-0.5 text-caption text-muted [overflow-wrap:anywhere]">
                      <span className="mono">{dataComSemana(ev.data)}</span> às <span className="mono">{horaCurta(ev.hora)}</span>
                      {processo ? ` · ${tituloDoProcesso(processo)}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="btn-ghost h-10 px-3" onClick={() => ir({ tela: "agenda", id: ev.id, aba: visao })}>Ver detalhes</button>
                    <button type="button" className="btn-primary h-10 px-3" onClick={() => confirmarEvento(ev)}><Check size={16} strokeWidth={1.5} aria-hidden />Confirmar</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* ---------- Navegação ---------- */}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2">
          <button type="button" className="btn-ghost size-10 p-0" onClick={anterior} aria-label={visao === "mes" ? "Mês anterior" : "30 dias antes"}><ChevronLeft size={16} strokeWidth={1.5} aria-hidden /></button>
          <button type="button" className="btn-ghost h-10 px-3" onClick={irParaHoje}>Hoje</button>
          <button type="button" className="btn-ghost size-10 p-0" onClick={proximo} aria-label={visao === "mes" ? "Próximo mês" : "30 dias depois"}><ChevronRight size={16} strokeWidth={1.5} aria-hidden /></button>
        </div>
        <h3 aria-live="polite" className="ml-1 min-w-0 text-title-3 tabular-nums text-ink first-letter:uppercase @3xl/demo:text-title-2">{titulo}</h3>
        <div role="group" aria-label="Visão da agenda" className="ml-auto flex gap-0.5 rounded-full border border-line bg-sunken p-1 text-ui">
          {([["mes", "Mês"], ["lista", "Lista"]] as const).map(([k, rotulo]) => (
            <button key={k} type="button" aria-pressed={visao === k} onClick={() => setEscolhida(k)}
              className={`inline-flex min-h-10 items-center rounded-full px-4 transition-quick @3xl/demo:min-h-8 ${FOCO} ${visao === k ? "bg-ink font-medium text-sheet shadow-raised" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>
              {rotulo}
            </button>
          ))}
        </div>
      </div>

      {/* ---------- Resumo e filtros ---------- */}
      <p className="mb-3 font-voice text-[1.0625rem] leading-6">
        {visao === "mes" ? "Neste mês" : "Nestes 30 dias"}: {resumo.length ? resumo.join(", ") : "nada marcado"}.
      </p>

      <div className="mb-4 flex flex-col gap-2 @3xl/demo:flex-row @3xl/demo:flex-wrap @3xl/demo:items-center">
        <div className="flex items-center gap-2 @3xl/demo:w-64">
          <div className="relative min-w-0 flex-1">
            <Search size={16} strokeWidth={1.5} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar na agenda" aria-label="Buscar na agenda por título, processo, cliente ou responsável"
              className="input pl-9 [&::-webkit-search-cancel-button]:hidden" />
          </div>
          <button type="button" className="btn-ghost h-11 shrink-0 px-3 @3xl/demo:hidden" aria-expanded={filtrosAbertos} aria-controls="agenda-filtros" onClick={() => setFiltrosAbertos((v) => !v)}>
            <SlidersHorizontal size={16} strokeWidth={1.5} aria-hidden />Filtros
            {filtrosAtivos - (busca.trim() ? 1 : 0) > 0 && <span className="badge border-ink/20 bg-sheet text-ink">{filtrosAtivos - (busca.trim() ? 1 : 0)}</span>}
          </button>
        </div>

        <div id="agenda-filtros" className={`${filtrosAbertos ? "flex" : "hidden"} flex-col gap-2 @3xl/demo:flex @3xl/demo:min-w-0 @3xl/demo:flex-1 @3xl/demo:flex-row @3xl/demo:flex-wrap @3xl/demo:items-center`}>
          <select value={tipoSel} onChange={(e) => setTipoSel(e.target.value as FiltroDeTipo)} aria-label="Filtrar por tipo" className="input @3xl/demo:w-44">
            <option value="todos">Tipo: todos</option>
            <option value="prazo">Prazos</option>
            {tiposDeEvento.map((t) => <option key={t} value={t}>{TIPOS[t].rotulo}</option>)}
            <option value="tarefa">Tarefas</option>
          </select>
          <select value={resp} onChange={(e) => setResp(e.target.value)} aria-label="Filtrar por responsável" className="input @3xl/demo:w-48">
            <option value="">Responsável: todos</option>
            {dados.equipe.map((p) => <option key={p.id} value={p.id}>{p.voce ? `${p.tratamento} (você)` : p.tratamento}</option>)}
          </select>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-pressed={soOsMeus} className={pilula(soOsMeus)} onClick={() => setResp(soOsMeus ? "" : voce.id)}>Só os meus</button>
            <button type="button" aria-pressed={comCumpridos} className={pilula(comCumpridos)} onClick={() => setComCumpridos((v) => !v)} title="Prazos já cumpridos, riscados">Mostrar cumpridos</button>
            <button type="button" aria-pressed={comTarefas} className={pilula(comTarefas)} onClick={() => setComTarefas((v) => !v)} title="Tarefas do Board com vencimento">Mostrar tarefas</button>
            {filtrosAtivos > 0 && <button type="button" className={`btn-link inline-flex min-h-10 items-center px-1 text-small ${FOCO}`} onClick={limparFiltros}>Limpar filtros</button>}
          </div>
        </div>
      </div>

      {/* ---------- Mês ---------- */}
      {visao === "mes" ? (
        <VisaoMes
          dados={dados} inicio={inicio} porDia={porDia} marcaDoDia={marcaDoDia}
          diaAtivo={diaEscolhido ?? (hoje >= inicio && hoje <= fim ? hoje : null)}
          aoEscolherDia={setDiaEscolhido} aoAbrir={abrir} linha={linha}
          filtrosAtivos={filtrosAtivos > 0} aoLimparFiltros={limparFiltros}
          aoCriar={(data) => setNovo({ data })}
        />
      ) : (
        <VisaoLista
          dados={dados} inicio={inicio} fim={fim} filtradas={filtradas} porDia={porDia} marcaDoDia={marcaDoDia} linha={linha}
          filtrosAtivos={filtrosAtivos > 0} aoLimparFiltros={limparFiltros} aoCriar={() => setNovo({ data: hoje })}
        />
      )}

      {/* ---------- Legenda ---------- */}
      <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-caption text-muted">
        {(["prazo", ...tiposDeEvento, "tarefa"] as Tipo[]).map((t) => {
          const Icone = TIPOS[t].icone;
          return <span key={t} className="inline-flex items-center gap-1"><Icone size={12} strokeWidth={1.5} aria-hidden />{TIPOS[t].rotulo}</span>;
        })}
        <span className="inline-flex items-center gap-1"><Flag size={12} strokeWidth={1.5} aria-hidden />Meta interna</span>
        <span>Tracejado: a confirmar</span>
        <span className="inline-flex items-center gap-1"><span aria-hidden className="inline-block size-3 rounded-sm bg-warn-50 ring-1 ring-warn/40" />Feriado ou recesso</span>
      </p>

      {/* ---------- Detalhes ---------- */}
      <GavetaDoPrazo prazo={prazoAberto} aoFechar={fecharDetalhe} aoConfirmar={confirmarPrazo} aoCumprir={cumprirPrazo} />
      <GavetaDoEvento evento={eventoAberto} aoFechar={fecharDetalhe} aoConfirmar={confirmarEvento} />
      <Gaveta aberta={!!rota.id && !prazoAberto && !eventoAberto} aoFechar={fecharDetalhe} titulo="Item não encontrado"
        rodape={<button type="button" data-foco-inicial className="btn-ghost h-10 px-3" onClick={fecharDetalhe}>Voltar para a agenda</button>}>
        <p className="text-small text-ink-2">Este prazo ou compromisso não existe nesta demonstração.</p>
      </Gaveta>

      {/* ---------- Novo na agenda ---------- */}
      {novo && (
        <NovoNaAgenda
          dataInicial={novo.data}
          aoFechar={() => setNovo(null)}
          aoCriarTarefa={(tituloDaTarefa, data) => {
            adicionarTarefa(tituloDaTarefa, { vencimento: data });
            setComTarefas(true);
            setNovo(null);
            avisar(`Tarefa criada para ${dataCurta(data)}. Ela também aparece no Board.`);
          }}
          aoNaoSalvar={() => { setNovo(null); avisar(AVISO_SO_NA_CONTA, "info"); }}
        />
      )}
    </>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Linha de item (lista e painel do dia): cartão no celular, colunas no computador                          */
/* ------------------------------------------------------------------------------------------------------- */

function Linha({ entrada: e, dados, aoAbrir, aoAbrirProcesso }: { entrada: Entrada; dados: DadosDemo; aoAbrir: () => void; aoAbrirProcesso: (id: string) => void }) {
  const tipo = tipoDaEntrada(e);
  const Icone = e.tipo === "meta" ? Flag : TIPOS[tipo].icone;
  const processo = processoDe(dados, processoIdDaEntrada(e));
  const responsavel = pessoaDe(dados, responsavelDaEntrada(e));
  const feito = cumprido(e);
  const detalhes = e.tipo === "evento"
    ? [TIPOS[tipo].rotulo, `${e.evento.hora} às ${horaFinal(e.evento.hora, e.evento.duracaoMin)}`, e.evento.local]
    : e.tipo === "meta"
      ? ["Meta interna", `data fatal em ${dataCurta(e.prazo.dataFatal)}`]
      : e.tipo === "tarefa"
        ? ["Tarefa do Board", COLUNAS_DO_BOARD.find((c) => c.id === e.tarefa.coluna)?.rotulo ?? ""]
        : ["Prazo", "dia inteiro", e.prazo.fundamento];
  return (
    <li className="flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-sunken/60 @3xl/demo:flex-row @3xl/demo:items-center @3xl/demo:gap-4">
      <button type="button" onClick={aoAbrir} className={`flex min-h-10 min-w-0 flex-1 items-start gap-3 rounded-sm text-left ${FOCO}`}>
        <span className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border ${clsDaEntrada(e)} no-underline`}><Icone size={14} strokeWidth={1.5} aria-hidden /></span>
        <span className="min-w-0 flex-1">
          <span className={`block text-ui [overflow-wrap:anywhere] ${feito ? "text-muted line-through decoration-muted/70" : "text-ink"}`}>
            {e.tipo === "meta" ? `Meta: ${e.prazo.titulo}` : tituloDaEntrada(e)}
            {aConfirmar(e) && <span className="font-normal text-muted"> (a confirmar)</span>}
          </span>
          <span className="mt-0.5 block truncate text-caption tabular-nums text-muted">{detalhes.filter(Boolean).join(" · ")}</span>
          {processo && <span className="mt-0.5 block truncate text-caption text-ink-2 @3xl/demo:hidden">{tituloDoProcesso(processo)}</span>}
        </span>
      </button>

      {/* Só no computador: processo (leva à ficha) e responsável */}
      {processo ? (
        <button type="button" onClick={() => aoAbrirProcesso(processo.id)} title="Abrir o processo"
          className={`hidden w-60 shrink-0 rounded-sm text-left hover:underline @3xl/demo:block ${FOCO}`}>
          <span className="block truncate text-small text-ink">{tituloDoProcesso(processo)}</span>
          <Cnj numero={processo.cnj} className="block truncate text-caption" />
        </button>
      ) : (
        <span className="hidden w-60 shrink-0 text-small text-muted @3xl/demo:block">Sem processo</span>
      )}
      <span className="hidden shrink-0 @3xl/demo:block"><Avatar pessoa={responsavel} /></span>

      <div className="flex flex-wrap items-center gap-2 pl-10 @3xl/demo:w-52 @3xl/demo:shrink-0 @3xl/demo:justify-end @3xl/demo:pl-0">
        {e.tipo === "prazo" && <SeloDoPrazo prazo={e.prazo} />}
        {e.tipo === "prazo" && e.prazo.status === "sugerido" && <Etiqueta cor="warn">A confirmar</Etiqueta>}
        {e.tipo === "evento" && <span className="mono text-small font-semibold text-ink">{horaCurta(e.evento.hora)}</span>}
        {e.tipo === "evento" && e.evento.status === "sugerido" && <Etiqueta cor="warn">A confirmar</Etiqueta>}
        {e.tipo === "meta" && <Etiqueta cor="warn" icone={Flag}>Meta interna</Etiqueta>}
        {e.tipo === "tarefa" && <Etiqueta icone={ListTodo}>Board</Etiqueta>}
        {responsavel && <span className="text-caption text-muted @3xl/demo:hidden">{responsavel.tratamento}</span>}
      </div>
    </li>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Visão Lista                                                                                              */
/* ------------------------------------------------------------------------------------------------------- */

function VisaoLista({ dados, inicio, fim, filtradas, porDia, marcaDoDia, linha, filtrosAtivos, aoLimparFiltros, aoCriar }: {
  dados: DadosDemo; inicio: string; fim: string; filtradas: Entrada[]; porDia: Map<string, Entrada[]>; marcaDoDia: (iso: string) => string | null;
  linha: (e: Entrada) => ReactNode; filtrosAtivos: boolean; aoLimparFiltros: () => void; aoCriar: () => void;
}) {
  const hoje = dados.hoje;
  // Prazos abertos que já venceram ficam no topo quando a lista começa em hoje (senão sumiriam da janela).
  const emAtraso = inicio === hoje ? filtradas.filter((e) => e.tipo === "prazo" && !cumprido(e) && e.data < hoje) : [];
  const dias = [...porDia.keys()].filter((d) => d >= inicio && d <= fim).sort();

  if (!dias.length && !emAtraso.length) {
    return (
      <EstadoVazio icone={CalendarDays} titulo="Agenda livre por aqui."
        descricao={`Nada marcado nestes 30 dias${filtrosAtivos ? " com esses filtros" : ""}.`}
        acao={filtrosAtivos
          ? <button type="button" className="btn-ghost h-10 px-3" onClick={aoLimparFiltros}>Limpar filtros</button>
          : <button type="button" className="btn-ghost h-10 px-3" onClick={aoCriar}>Pôr algo na agenda</button>} />
    );
  }
  return (
    <ol className="app-escada flex flex-col gap-3">
      {emAtraso.length > 0 && (
        <li className="card overflow-hidden border-danger/30 p-0">
          <h3 className="flex flex-wrap items-center gap-2 border-b border-line bg-danger-50 px-4 py-2.5 text-title-3 text-danger-700">
            Em atraso<span className="badge border-danger/30 bg-sheet text-danger-700">{plural(emAtraso.length, "prazo", "prazos")}</span>
          </h3>
          <ul className="divide-y divide-line">{emAtraso.map(linha)}</ul>
        </li>
      )}
      {dias.map((d) => {
        const marca = marcaDoDia(d);
        return (
          <li key={d} className="card overflow-hidden p-0">
            <h3 className={`flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line bg-sunken px-4 py-2.5 text-title-3 ${d === hoje ? "text-brand-700" : "text-ink"}`}>
              <span className="first-letter:uppercase">{diaPorExtenso(d)}</span>
              {d === hoje && <span className="badge border-brand/30 bg-brand-50 text-brand-700">hoje</span>}
              {marca && <span className="font-sans text-caption font-medium text-warn">{marca}</span>}
            </h3>
            <ul className="divide-y divide-line">{(porDia.get(d) ?? []).map(linha)}</ul>
          </li>
        );
      })}
    </ol>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Visão Mês: grade com cartõezinhos no computador; grade compacta com pontos no celular + painel do dia    */
/* ------------------------------------------------------------------------------------------------------- */

function VisaoMes({ dados, inicio, porDia, marcaDoDia, diaAtivo, aoEscolherDia, aoAbrir, linha, filtrosAtivos, aoLimparFiltros, aoCriar }: {
  dados: DadosDemo; inicio: string; porDia: Map<string, Entrada[]>; marcaDoDia: (iso: string) => string | null; diaAtivo: string | null;
  aoEscolherDia: (iso: string) => void; aoAbrir: (e: Entrada) => void; linha: (e: Entrada) => ReactNode;
  filtrosAtivos: boolean; aoLimparFiltros: () => void; aoCriar: (data: string) => void;
}) {
  const hoje = dados.hoje;
  const recuo = (numeroDoDiaDaSemana(inicio) + 6) % 7; // a semana começa na segunda
  const diasNoMes = diferencaEmDias(inicio, mudarMes(inicio, 1));
  const celulas = Math.ceil((recuo + diasNoMes) / 7) * 7;
  const primeiro = somarDias(inicio, -recuo);
  const dias = Array.from({ length: celulas }, (_, i) => somarDias(primeiro, i));
  const mes = inicio.slice(0, 7);
  const totalDoMes = dias.filter((d) => d.startsWith(mes)).reduce((n, d) => n + (porDia.get(d)?.length ?? 0), 0);
  const MAXIMO = 3;
  const itensDoDia = diaAtivo ? porDia.get(diaAtivo) ?? [] : [];
  const marcaDoAtivo = diaAtivo ? marcaDoDia(diaAtivo) : null;

  return (
    <>
      <div className="card overflow-hidden p-0">
        <div className="grid grid-cols-7 border-b border-line bg-sunken text-center text-caption font-semibold uppercase tracking-wide text-muted" aria-hidden>
          {DIAS_DA_SEMANA.map((d) => <div key={d} className="py-2">{d}</div>)}
        </div>
        <div className="grid grid-cols-7">
          {dias.map((d, i) => {
            const noMes = d.startsWith(mes);
            const lista = porDia.get(d) ?? [];
            const marca = marcaDoDia(d);
            const feriado = !!feriadoEm(dados, d);
            const fimDeSemana = i % 7 >= 5;
            const ativo = d === diaAtivo;
            const escondidos = lista.length - Math.min(lista.length, MAXIMO);
            return (
              <section key={d}
                aria-label={`${diaPorExtenso(d)}${d === hoje ? " (hoje)" : ""}: ${lista.length ? plural(lista.length, "item", "itens") : "nada marcado"}${marca ? `. ${marca}` : ""}`}
                className={`group/dia relative min-h-14 min-w-0 border-b border-line p-1 @3xl/demo:min-h-28 @3xl/demo:p-1.5 ${i % 7 === 6 ? "" : "border-r"} ${
                  !noMes ? "bg-sunken/50 text-muted" : feriado ? "bg-warn-50/60" : fimDeSemana ? "bg-sunken/60" : ""} ${ativo ? "ring-2 ring-inset ring-brand" : ""}`}>
                {/* A célula inteira escolhe o dia; os itens ficam por cima e abrem o detalhe */}
                <button type="button" onClick={() => aoEscolherDia(d)} aria-pressed={ativo} aria-current={d === hoje ? "date" : undefined}
                  aria-label={`Ver o dia ${diaPorExtenso(d)}${d === hoje ? " (hoje)" : ""}`}
                  className="absolute inset-0 z-0 outline-none hover:bg-brand-50/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand" />
                <div className="pointer-events-none relative z-[1] flex flex-col items-center gap-1 @3xl/demo:flex-row @3xl/demo:items-center">
                  <span aria-hidden className={`mono inline-grid size-6 shrink-0 place-items-center rounded-full text-caption ${d === hoje ? "bg-brand font-semibold text-on-brand" : ""}`}>{Number(d.slice(8))}</span>
                  {marca && noMes && <span className="hidden min-w-0 truncate text-caption font-medium text-warn @3xl/demo:block" title={marca}>{feriadoEm(dados, d)?.nome ?? "Recesso"}</span>}
                  {/* Celular: pontos na cor do tipo */}
                  {lista.length > 0 && (
                    <span aria-hidden className="flex items-center gap-0.5 @3xl/demo:hidden">
                      {lista.slice(0, MAXIMO).map((e) => (
                        <span key={e.chave} className={`size-1.5 rounded-full ${e.tipo === "meta" ? "bg-warn" : cumprido(e) ? "bg-line-strong" : TIPOS[tipoDaEntrada(e)].ponto}`} />
                      ))}
                      {escondidos > 0 && <span className="text-[10px] leading-none text-muted">+</span>}
                    </span>
                  )}
                </div>
                {/* Computador: cartõezinhos clicáveis */}
                <div className="pointer-events-none relative z-[1] mt-1 hidden flex-col gap-0.5 @3xl/demo:flex">
                  {lista.slice(0, MAXIMO).map((e) => {
                    const Icone = e.tipo === "meta" ? Flag : TIPOS[tipoDaEntrada(e)].icone;
                    const critico = e.tipo === "prazo" && !cumprido(e) && situacaoDoPrazo(dados, e.prazo).tom === "critical";
                    const rotulo = e.tipo === "meta" ? `Meta: ${e.prazo.titulo}` : tituloDaEntrada(e);
                    return (
                      <button key={e.chave} type="button" onClick={() => aoAbrir(e)}
                        title={[e.tipo === "meta" ? "Meta interna" : TIPOS[tipoDaEntrada(e)].rotulo, e.hora, rotulo, aConfirmar(e) ? "a confirmar" : null, cumprido(e) ? "cumprido" : null].filter(Boolean).join(" · ")}
                        className={`pointer-events-auto flex w-full min-w-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-left text-caption ${clsDaEntrada(e)} ${critico ? "ring-1 ring-danger/50" : ""} ${FOCO}`}>
                        <Icone size={11} strokeWidth={1.5} aria-hidden className="shrink-0" />
                        <span className="min-w-0 truncate">
                          {e.hora && <span className="mono font-semibold">{e.hora} </span>}{rotulo}
                          {aConfirmar(e) && <span className="font-normal italic"> (a confirmar)</span>}
                        </span>
                      </button>
                    );
                  })}
                  {escondidos > 0 && (
                    <button type="button" onClick={() => aoEscolherDia(d)} className={`pointer-events-auto w-full rounded-sm px-1.5 text-left text-caption text-muted hover:underline ${FOCO}`}>
                      +{escondidos} {escondidos === 1 ? "item" : "itens"}
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {totalDoMes === 0 && filtrosAtivos && (
        <p role="status" className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-ink-2">
          Nada marcado neste mês com esses filtros.
          <button type="button" className={`btn-link inline-flex min-h-10 items-center ${FOCO}`} onClick={aoLimparFiltros}>Limpar filtros</button>
        </p>
      )}

      {/* Painel do dia escolhido */}
      <section aria-live="polite" aria-label="Dia escolhido" className="mt-4">
        {diaAtivo ? (
          <div className="card overflow-hidden p-0">
            <h3 className={`flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line bg-sunken px-4 py-2.5 text-title-3 ${diaAtivo === hoje ? "text-brand-700" : "text-ink"}`}>
              <span className="first-letter:uppercase">{diaPorExtenso(diaAtivo)}</span>
              {diaAtivo === hoje && <span className="badge border-brand/30 bg-brand-50 text-brand-700">hoje</span>}
              {marcaDoAtivo && <span className="font-sans text-caption font-medium text-warn">{marcaDoAtivo}</span>}
            </h3>
            {itensDoDia.length ? (
              <ul className="divide-y divide-line">{itensDoDia.map(linha)}</ul>
            ) : (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-3 text-small text-muted">
                Nada marcado neste dia{filtrosAtivos ? " com esses filtros" : ""}.
                <button type="button" className={`btn-link inline-flex min-h-10 items-center ${FOCO}`} onClick={() => aoCriar(diaAtivo)}>Pôr algo na agenda</button>
              </p>
            )}
          </div>
        ) : (
          <p className="text-small text-muted">Escolha um dia na grade para ver o que está marcado.</p>
        )}
      </section>
    </>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Gavetas de detalhe                                                                                       */
/* ------------------------------------------------------------------------------------------------------- */

const linkDaFicha = `rounded-sm text-left font-medium text-ink underline decoration-line-strong/50 underline-offset-4 hover:decoration-ink [overflow-wrap:anywhere] ${FOCO}`;

/** Processo e cliente como links cruzados para as outras telas. */
function CamposDoProcesso({ processoId, clienteId }: { processoId?: string; clienteId?: string }) {
  const { dados, ir } = useDemo();
  const processo = processoDe(dados, processoId);
  const cliente = clienteDe(dados, clienteId ?? processo?.clienteId);
  return (
    <>
      {processo && (
        <Campo className="@3xl/demo:col-span-2" rotulo="Processo" valor={
          <button type="button" className={`${linkDaFicha} inline-flex min-h-10 flex-col justify-center`} onClick={() => ir({ tela: "processos", id: processo.id })}>
            <span>{tituloDoProcesso(processo)}</span>
            <Cnj numero={processo.cnj} className="text-caption font-normal" />
          </button>
        } />
      )}
      {cliente && (
        <Campo rotulo="Cliente" valor={
          <button type="button" className={`${linkDaFicha} inline-flex min-h-10 items-center`} onClick={() => ir({ tela: "clientes", id: cliente.id })}>{cliente.nome}</button>
        } />
      )}
    </>
  );
}

function CampoDoResponsavel({ id }: { id: string }) {
  const { dados } = useDemo();
  const pessoa = pessoaDe(dados, id);
  if (!pessoa) return null;
  return <Campo rotulo="Responsável" valor={<span className="inline-flex min-h-10 items-center gap-2"><Avatar pessoa={pessoa} /><span>{pessoa.nome}<span className="text-muted"> · {pessoa.cargo}</span></span></span>} />;
}

function CampoDaPublicacao({ id }: { id?: string }) {
  const { dados, ir } = useDemo();
  const publicacao = publicacaoDe(dados, id);
  if (!publicacao) return null;
  return (
    <Campo className="@3xl/demo:col-span-2" rotulo="Publicação de origem" valor={
      <button type="button" className={`${linkDaFicha} inline-flex min-h-10 items-center`} onClick={() => ir({ tela: "publicacoes", id: publicacao.id })}>
        {publicacao.titulo}
      </button>
    } />
  );
}

function GavetaDoPrazo({ prazo, aoFechar, aoConfirmar, aoCumprir }: { prazo: Prazo | undefined; aoFechar: () => void; aoConfirmar: (p: Prazo) => void; aoCumprir: (p: Prazo) => void }) {
  const { dados, ir, avisar } = useDemo();
  if (!prazo) return null;
  const processo = processoDe(dados, prazo.processoId);
  const cartoes = dados.tarefas.filter((t) => t.prazoId === prazo.id);
  const corDoStatus = prazo.status === "sugerido" ? "warn" : prazo.status === "concluido" ? "success" : "brand";
  return (
    <Gaveta aberta aoFechar={aoFechar} titulo={prazo.titulo} largura="lg"
      subtitulo={processo ? <>Prazo · {tituloDoProcesso(processo)}</> : "Prazo"}
      rodape={
        <>
          <button type="button" className="btn-ghost h-10 px-3" onClick={() => avisar(AVISO_SO_NA_CONTA, "info")}>Editar</button>
          {processo && <button type="button" className="btn-ghost h-10 px-3" onClick={() => ir({ tela: "processos", id: processo.id })}>Abrir processo</button>}
          {prazo.status === "sugerido" && (
            <button type="button" className="btn-primary h-10 px-3" onClick={() => aoConfirmar(prazo)}><Check size={16} strokeWidth={1.5} aria-hidden />Confirmar prazo</button>
          )}
          {prazo.status === "confirmado" && (
            <button type="button" className="btn-primary h-10 px-3" onClick={() => aoCumprir(prazo)}><Check size={16} strokeWidth={1.5} aria-hidden />Marcar como cumprido</button>
          )}
        </>
      }>
      <div className="flex flex-wrap items-center gap-2">
        <SeloDoPrazo prazo={prazo} comData />
        <Etiqueta cor={corDoStatus}>{ROTULO_DO_STATUS_DO_PRAZO[prazo.status]}</Etiqueta>
        <Etiqueta>{prazo.origem === "publicacao" ? "Lido na publicação" : "Lançado à mão"}</Etiqueta>
      </div>

      {prazo.status === "sugerido" && (
        <p role="status" className="mt-4 rounded-lg border border-dashed border-warn/60 bg-warn-50 px-3 py-2 text-small text-ink">
          Este prazo foi lido na publicação e ainda não foi confirmado. Confira a conta abaixo antes de confirmar.
        </p>
      )}
      {prazo.status === "concluido" && (
        <p role="status" className="mt-4 flex items-center gap-2 rounded-lg border border-success/30 bg-success-50 px-3 py-2 text-small text-success-700">
          <Check size={16} strokeWidth={1.75} aria-hidden className="shrink-0" />
          Cumprido em {dataCompleta(prazo.concluidoEm ?? prazo.dataFatal)}. O andamento foi registrado no processo.
        </p>
      )}

      <dl className="mt-5 grid grid-cols-1 gap-3 @3xl/demo:grid-cols-2">
        <Campo rotulo="Data fatal" valor={<span className="mono">{dataComSemana(prazo.dataFatal)}<span className="text-muted"> · {dataCompleta(prazo.dataFatal)}</span></span>} />
        <Campo rotulo="Meta interna" valor={<span className="mono">{dataComSemana(prazo.metaInterna)}</span>} />
        <Campo rotulo="Prazo" valor={`${prazo.dias} dias ${prazo.contagem === "uteis" ? "úteis" : "corridos"} · ${prazo.ato}`} />
        <Campo rotulo="Fundamento" valor={prazo.fundamento} />
        <CampoDoResponsavel id={prazo.responsavelId} />
        <CamposDoProcesso processoId={prazo.processoId} />
        <CampoDaPublicacao id={prazo.publicacaoId} />
      </dl>

      <section aria-labelledby="agenda-conta" className="mt-6">
        <h4 id="agenda-conta" className="eyebrow">Conta do prazo</h4>
        <dl className="mt-2 divide-y divide-line rounded-lg border border-line">
          {prazo.conta.map((l, i) => (
            <div key={i} className={`flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-small ${l.destaque ? "bg-sunken font-semibold text-ink" : "text-ink-2"}`}>
              <dt className="min-w-0 [overflow-wrap:anywhere]">{l.rotulo}</dt>
              <dd className="mono ml-auto min-w-0 text-right text-ink [overflow-wrap:anywhere]">{l.valor}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-caption text-muted [overflow-wrap:anywhere]">{prazo.resumoDaConta}</p>
      </section>

      {cartoes.length > 0 && (
        <section aria-labelledby="agenda-cartoes" className="mt-6">
          <h4 id="agenda-cartoes" className="eyebrow">No Board</h4>
          <ul className="mt-2 flex flex-col gap-2">
            {cartoes.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => ir({ tela: "board", id: t.id })}
                  className={`flex min-h-10 w-full items-center gap-3 rounded-lg border border-line bg-sheet px-3 py-2 text-left text-small hover:bg-sunken ${FOCO}`}>
                  <ListTodo size={16} strokeWidth={1.5} aria-hidden className="shrink-0 text-muted" />
                  <span className="min-w-0 flex-1 text-ink [overflow-wrap:anywhere]">{t.titulo}</span>
                  <Etiqueta cor={t.coluna === "concluido" ? "success" : "stone"}>{COLUNAS_DO_BOARD.find((c) => c.id === t.coluna)?.rotulo ?? ""}</Etiqueta>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Gaveta>
  );
}

function GavetaDoEvento({ evento, aoFechar, aoConfirmar }: { evento: Evento | undefined; aoFechar: () => void; aoConfirmar: (e: Evento) => void }) {
  const { dados, hoje, ir, avisar } = useDemo();
  if (!evento) return null;
  const processo = processoDe(dados, evento.processoId);
  const Icone = TIPOS[evento.tipo].icone;
  const dias = diferencaEmDias(hoje, evento.data);
  const quando = dias === 0 ? "hoje" : dias === 1 ? "amanhã" : dias > 1 ? `em ${dias} dias` : dias === -1 ? "ontem" : `há ${-dias} dias`;
  return (
    <Gaveta aberta aoFechar={aoFechar} titulo={evento.titulo}
      subtitulo={processo ? <>{TIPOS[evento.tipo].rotulo} · {tituloDoProcesso(processo)}</> : TIPOS[evento.tipo].rotulo}
      rodape={
        <>
          <button type="button" className="btn-ghost h-10 px-3" onClick={() => avisar(AVISO_SO_NA_CONTA, "info")}>Remarcar</button>
          {processo && <button type="button" className="btn-ghost h-10 px-3" onClick={() => ir({ tela: "processos", id: processo.id })}>Abrir processo</button>}
          {evento.status === "sugerido" && (
            <button type="button" className="btn-primary h-10 px-3" onClick={() => aoConfirmar(evento)}><Check size={16} strokeWidth={1.5} aria-hidden />Confirmar na agenda</button>
          )}
        </>
      }>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`badge ${TIPOS[evento.tipo].cls} ${evento.status === "sugerido" ? "border-dashed" : ""}`}><Icone size={12} strokeWidth={1.75} aria-hidden />{TIPOS[evento.tipo].rotulo}</span>
        <Etiqueta cor={evento.status === "sugerido" ? "warn" : "brand"}>{evento.status === "sugerido" ? "A confirmar" : "Confirmado"}</Etiqueta>
        <Etiqueta>{evento.modalidade === "virtual" ? "Virtual" : "Presencial"}</Etiqueta>
      </div>

      {evento.status === "sugerido" && (
        <p role="status" className="mt-4 rounded-lg border border-dashed border-warn/60 bg-warn-50 px-3 py-2 text-small text-ink">
          Esta data foi lida na publicação e ainda não foi confirmada. Confira antes de confirmar na agenda.
        </p>
      )}

      <dl className="mt-5 grid grid-cols-1 gap-3 @3xl/demo:grid-cols-2">
        <Campo rotulo="Data" valor={<span><span className="mono">{dataComSemana(evento.data)}</span><span className="text-muted"> · {quando}</span></span>} />
        <Campo rotulo="Horário" valor={<span className="mono">{evento.hora} às {horaFinal(evento.hora, evento.duracaoMin)}<span className="text-muted"> · {duracaoPorExtenso(evento.duracaoMin)}</span></span>} />
        <Campo className="@3xl/demo:col-span-2" rotulo="Local" valor={evento.local} />
        <CampoDoResponsavel id={evento.responsavelId} />
        <CamposDoProcesso processoId={evento.processoId} clienteId={evento.clienteId} />
        <CampoDaPublicacao id={evento.publicacaoId} />
        {evento.observacao && <Campo className="@3xl/demo:col-span-2" rotulo="Observação" valor={evento.observacao} />}
      </dl>
    </Gaveta>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Novo na agenda                                                                                           */
/* ------------------------------------------------------------------------------------------------------- */

type TipoNovo = "tarefa" | "compromisso" | "audiencia" | "prazo";
const TIPOS_NOVOS: readonly { id: TipoNovo; rotulo: string; icone: LucideIcon }[] = [
  { id: "tarefa", rotulo: "Tarefa", icone: ListTodo },
  { id: "compromisso", rotulo: "Compromisso", icone: CalendarDays },
  { id: "audiencia", rotulo: "Audiência", icone: Gavel },
  { id: "prazo", rotulo: "Prazo", icone: Hourglass },
];

function NovoNaAgenda({ dataInicial, aoFechar, aoCriarTarefa, aoNaoSalvar }: {
  dataInicial: string; aoFechar: () => void; aoCriarTarefa: (titulo: string, data: string) => void; aoNaoSalvar: () => void;
}) {
  const [tipo, setTipo] = useState<TipoNovo>("tarefa");
  const [titulo, setTitulo] = useState("");
  const [data, setData] = useState(dataInicial);
  const [erro, setErro] = useState(false);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (tipo !== "tarefa") { aoNaoSalvar(); return; }
    if (!titulo.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(data)) { setErro(true); return; }
    aoCriarTarefa(titulo.trim(), data);
  };
  return (
    <Dialogo aberto aoFechar={aoFechar} titulo="Novo na agenda" descricao="Escolha o que vai entrar na agenda do escritório."
      rodape={
        <>
          <button type="button" className="btn-ghost h-10 px-3" onClick={aoFechar}><X size={16} strokeWidth={1.5} aria-hidden />Cancelar</button>
          <button type="submit" form="agenda-novo" className="btn-primary h-10 px-3">{tipo === "tarefa" ? "Criar tarefa" : "Salvar"}</button>
        </>
      }>
      <form id="agenda-novo" onSubmit={enviar} noValidate className="flex flex-col gap-4">
        <fieldset>
          <legend className="label">Tipo</legend>
          <div className="grid grid-cols-2 gap-2">
            {TIPOS_NOVOS.map((t) => {
              const Icone = t.icone;
              return (
                <button key={t.id} type="button" aria-pressed={tipo === t.id} onClick={() => setTipo(t.id)}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-ui transition-quick ${FOCO} ${tipo === t.id ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2 hover:bg-sunken hover:text-ink"}`}>
                  <Icone size={16} strokeWidth={1.5} aria-hidden />{t.rotulo}
                </button>
              );
            })}
          </div>
          <p className="hint">
            {tipo === "tarefa"
              ? "Na demonstração, a tarefa é criada de verdade: aparece na agenda e no Board."
              : "Na demonstração, prazos, audiências e compromissos novos não são salvos. Experimente criar uma tarefa."}
          </p>
        </fieldset>
        <div>
          <label className="label" htmlFor="agenda-novo-titulo">Título</label>
          <input id="agenda-novo-titulo" data-foco-inicial className="input" value={titulo} maxLength={140} placeholder="Ex.: Ligar para o cliente sobre a audiência"
            onChange={(e) => { setTitulo(e.target.value); setErro(false); }} aria-invalid={erro && !titulo.trim()} aria-describedby={erro ? "agenda-novo-erro" : undefined} />
        </div>
        <div>
          <label className="label" htmlFor="agenda-novo-data">Data</label>
          <input id="agenda-novo-data" type="date" className="input mono" value={data} onChange={(e) => { setData(e.target.value); setErro(false); }} />
        </div>
        {erro && <p id="agenda-novo-erro" role="alert" className="text-small text-danger">Informe o título e a data para criar a tarefa.</p>}
      </form>
    </Dialogo>
  );
}
