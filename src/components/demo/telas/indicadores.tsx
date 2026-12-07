"use client";
/**
 * Tela "Indicadores" da demonstração: cartões de números e gráficos simples em CSS (sem biblioteca), no mesmo
 * desenho da tela real do painel. Tudo é calculado a partir de useDemo().dados com os seletores da base, então os
 * números batem com Hoje, Agenda, Publicações e Processos e mudam quando a pessoa age na demonstração.
 * Cor nunca é a única pista: toda barra tem rótulo e número, e cada gráfico abre a lista do que está contando.
 */
import { useMemo, useState, type ReactNode } from "react";
import {
  AlarmClock, BarChart3, CalendarClock, CalendarRange, CheckCircle2, ChevronRight, Download, Inbox, Info, Scale, type LucideIcon,
} from "lucide-react";
import { useDemo } from "@/components/demo/contexto";
import {
  Abas, Avatar, CabecalhoDaTela, Cnj, EstadoVazio, Etiqueta, Gaveta, SeloDoPrazo,
  clienteDe, dataCompleta, dataCurta, diasUteisAte, diferencaEmDias, ehSuspensao, indicadores, mesCurto, mesPorExtenso,
  numeroDoDiaDaSemana, pessoaDe, porcentagem, prazosAbertos, processoDe, serieMensal, somarDias, tituloDoProcesso,
} from "@/components/demo/pecas";
import {
  ROTULO_DA_CATEGORIA, ROTULO_DO_STATUS_DO_PRAZO,
  type DadosDemo, type MesDaSerie, type Prazo, type Processo, type Publicacao,
  AVISO_SO_NA_CONTA,
} from "@/components/demo/tipos";

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const MAXIMO_DE_SEMANAS = 10;

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Os mesmos dados, só com o que está sob responsabilidade de uma pessoa (null = toda a equipe). */
function recortar(dados: DadosDemo, pessoaId: string | null): DadosDemo {
  if (!pessoaId) return dados;
  const processos = dados.processos.filter((p) => p.responsavelId === pessoaId);
  const ids = new Set(processos.map((p) => p.id));
  return {
    ...dados,
    processos,
    clientes: dados.clientes.filter((c) => c.responsavelId === pessoaId),
    prazos: dados.prazos.filter((p) => p.responsavelId === pessoaId),
    publicacoes: dados.publicacoes.filter((p) => ids.has(p.processoId)),
    eventos: dados.eventos.filter((e) => e.responsavelId === pessoaId),
    tarefas: dados.tarefas.filter((t) => t.responsavelId === pessoaId),
  };
}

type Semana = { indice: number; inicio: string; rotulo: string; confirmados: number; sugeridos: number; suspensa: boolean };

const segundaDe = (iso: string) => somarDias(iso, -((numeroDoDiaDaSemana(iso) + 6) % 7));

/** Índice da semana (0 = a de hoje) em que a data fatal cai; o que já venceu conta na semana de hoje. */
function indiceDaSemana(hoje: string, dataFatal: string, limite: number): number {
  const i = Math.floor(diferencaEmDias(segundaDe(hoje), dataFatal) / 7);
  return Math.min(Math.max(i, 0), limite - 1);
}

function quantasSemanas(hoje: string, abertos: Prazo[]): number {
  const maior = abertos.reduce((m, p) => Math.max(m, Math.floor(diferencaEmDias(segundaDe(hoje), p.dataFatal) / 7)), 0);
  return Math.min(Math.max(maior + 1, 4), MAXIMO_DE_SEMANAS);
}

function montarSemanas(hoje: string, abertos: Prazo[]): Semana[] {
  const total = quantasSemanas(hoje, abertos);
  const segunda = segundaDe(hoje);
  const semanas: Semana[] = Array.from({ length: total }, (_, indice) => {
    const inicio = somarDias(segunda, indice * 7);
    const diasDeExpediente = [0, 1, 2, 3, 4].map((d) => somarDias(inicio, d));
    return {
      indice, inicio, confirmados: 0, sugeridos: 0,
      rotulo: indice === 0 ? "Esta semana" : indice === 1 ? "Próxima semana" : `${dataCurta(inicio)} a ${dataCurta(diasDeExpediente[4])}`,
      suspensa: diasDeExpediente.every(ehSuspensao),
    };
  });
  for (const p of abertos) {
    const s = semanas[indiceDaSemana(hoje, p.dataFatal, total)];
    if (p.status === "sugerido") s.sugeridos += 1; else s.confirmados += 1;
  }
  return semanas;
}

type Agrupamento = "fase" | "area" | "tribunal";
const ROTULO_DO_AGRUPAMENTO: Record<Agrupamento, string> = { fase: "Por fase", area: "Por área", tribunal: "Por tribunal" };
const chaveDoGrupo = (p: Processo, por: Agrupamento) => (por === "fase" ? p.fase : por === "area" ? p.area : p.tribunal);

type Metrica = "publicacoes" | "prazosConcluidos" | "processosNovos";
const METRICAS: readonly { id: Metrica; rotulo: string; legenda: string }[] = [
  { id: "publicacoes", rotulo: "Publicações", legenda: "Publicações que chegaram em cada mês. Os meses fechados incluem as que já foram arquivadas." },
  { id: "prazosConcluidos", rotulo: "Prazos cumpridos", legenda: "Prazos com baixa registrada em cada mês. Os meses fechados incluem os que já saíram da agenda." },
  { id: "processosNovos", rotulo: "Processos novos", legenda: "Processos da carteira distribuídos em cada mês." },
];

type Detalhe =
  | { tipo: "semana"; indice: number }
  | { tipo: "tribunal"; tribunal: string }
  | { tipo: "grupo"; por: Agrupamento; chave: string };

/* ------------------------------------------------------------------------------------------------------- */
/* Peças da tela                                                                                            */
/* ------------------------------------------------------------------------------------------------------- */

/** Cartão de número grande (mesmo desenho do painel). Com `aoAbrir`, o cartão inteiro é um botão. */
function Kpi({ titulo, valor, detalhe, tom = "normal", icone: Icone, aoAbrir, className = "" }: {
  titulo: string; valor: ReactNode; detalhe: ReactNode; tom?: "normal" | "alerta" | "bom"; icone: LucideIcon; aoAbrir: () => void; className?: string;
}) {
  const cor = tom === "alerta" ? "text-danger" : tom === "bom" ? "text-brand-700" : "text-ink";
  const faixa = tom === "alerta" ? "bg-danger" : tom === "bom" ? "bg-brand" : "bg-line-strong/40";
  const fundoDoIcone = tom === "alerta" ? "bg-danger-50 text-danger" : tom === "bom" ? "bg-brand-50 text-brand-700" : "bg-sunken text-ink-2";
  return (
    <li className={`min-w-0 ${className}`}>
      <button type="button" onClick={aoAbrir} className={`card relative flex h-full w-full flex-col overflow-hidden p-3.5 text-left transition-quick hover:border-line-strong/60 @3xl/demo:p-4 ${FOCO}`}>
        <span aria-hidden className={`absolute inset-x-0 top-0 h-1 ${faixa}`} />
        <span className="flex items-start justify-between gap-2 text-[0.6875rem] font-semibold uppercase leading-4 tracking-wide text-muted">
          <span className="min-w-0">{titulo}</span>
          <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-lg ${fundoDoIcone}`}><Icone size={15} strokeWidth={1.5} /></span>
        </span>
        <span className={`tabular mt-1.5 text-[1.375rem] font-semibold leading-7 @3xl/demo:text-title-2 ${cor}`}>{valor}</span>
        <span className="mt-1 text-caption text-ink-2 @3xl/demo:text-small">{detalhe}</span>
      </button>
    </li>
  );
}

function Secao({ titulo, contagem, voz, acoes, className = "", children }: {
  titulo: string; contagem?: number; voz?: ReactNode; acoes?: ReactNode; className?: string; children: ReactNode;
}) {
  return (
    <section className={`card min-w-0 p-4 @3xl/demo:p-5 ${className}`}>
      <div className="mb-4 flex flex-col gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-heading text-ink">
            <span className="min-w-0">{titulo}</span>
            {contagem != null && <span className="mono rounded-sm bg-sunken px-1.5 text-caption font-semibold text-muted">{contagem}</span>}
          </h3>
          {voz && <p className="mt-1 text-small text-ink-2">{voz}</p>}
        </div>
        {acoes}
      </div>
      {children}
    </section>
  );
}

type Segmento = { valor: number; classe: string };

/** Uma linha de gráfico de barras horizontais: rótulo, barra (em segmentos) e o número. Clicável quando há o que abrir. */
function LinhaDeBarra({ rotulo, falado, selo, segmentos, maximo, mono = false, aoAbrir }: {
  rotulo: string; falado: string; selo?: ReactNode; segmentos: Segmento[]; maximo: number; mono?: boolean; aoAbrir?: () => void;
}) {
  const total = segmentos.reduce((s, x) => s + x.valor, 0);
  const grade = "grid w-full grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 @3xl/demo:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto]";
  const miolo = (
    <>
      <span className="flex min-w-0 flex-col items-start gap-0.5 text-left">
        <span title={rotulo} className={`max-w-full truncate text-small ${mono ? "mono" : ""} ${total ? "text-ink" : "text-muted"}`}>{rotulo}</span>
        {selo}
      </span>
      <span aria-hidden className="flex h-3 min-w-0 overflow-hidden rounded-full bg-sunken">
        {segmentos.filter((s) => s.valor > 0).map((s, i) => (
          <span key={i} className={`h-full ${s.classe}`} style={{ width: `${(s.valor / Math.max(maximo, 1)) * 100}%` }} />
        ))}
      </span>
      <span className="flex items-center gap-1">
        <span className={`mono tabular w-6 text-right text-small ${total ? "font-semibold text-ink" : "text-muted"}`}>{total}</span>
        <ChevronRight size={14} strokeWidth={1.5} aria-hidden className={aoAbrir && total ? "text-muted" : "invisible"} />
      </span>
    </>
  );
  if (!aoAbrir || !total) return <li><div className={`${grade} min-h-9`}><span className="sr-only">{falado}</span>{miolo}</div></li>;
  return (
    <li>
      <button type="button" onClick={aoAbrir} aria-label={`${falado}. Abrir a lista.`} className={`${grade} min-h-10 py-1 transition-quick hover:bg-sunken ${FOCO}`}>
        {miolo}
      </button>
    </li>
  );
}

function Legenda({ itens }: { itens: { classe: string; rotulo: string; valor: number }[] }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-line pt-3 text-small">
      {itens.map((i) => (
        <li key={i.rotulo} className="flex items-center gap-2">
          <span aria-hidden className={`inline-block size-2.5 shrink-0 rounded-sm ${i.classe}`} />
          <span className="text-ink-2">{i.rotulo}</span>
          <span className="mono tabular text-ink">{i.valor}</span>
        </li>
      ))}
    </ul>
  );
}

/** Colunas por mês (seis meses fechados + o mês atual, parcial). */
function ColunasPorMes({ serie, metrica, hoje }: { serie: MesDaSerie[]; metrica: Metrica; hoje: string }) {
  const maximo = Math.max(1, ...serie.map((m) => m[metrica]));
  const atual = hoje.slice(0, 7);
  return (
    <figure>
      <figcaption className="sr-only">{METRICAS.find((m) => m.id === metrica)?.rotulo} por mês</figcaption>
      <ul className="flex items-end gap-2 @3xl/demo:gap-4">
        {serie.map((m) => {
          const v = m[metrica];
          const parcial = m.mes === atual;
          return (
            <li key={m.mes} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
              <div className="flex h-32 w-full flex-col items-center justify-end gap-1">
                <span className="mono tabular text-caption font-semibold text-ink">{v}</span>
                <span aria-hidden className={`w-full max-w-12 rounded-t-md ${parcial ? "border border-b-0 border-dashed border-brand bg-brand-50" : "bg-brand"}`}
                  style={{ height: `${v ? Math.max((v / maximo) * 100, 4) : 0}%` }} />
              </div>
              <span className={`w-full truncate border-t border-line pt-1.5 text-center text-caption ${parcial ? "font-semibold text-ink" : "text-muted"}`}>
                {mesCurto(m.mes)}<span className="sr-only"> ({mesPorExtenso(m.mes)}{parcial ? ", mês em andamento" : ""})</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 flex items-center gap-2 text-caption text-muted">
        <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-sm border border-dashed border-brand bg-brand-50" />
        {mesCurto(atual)} é o mês em andamento: conta até hoje, {dataCurta(hoje)}.
      </p>
    </figure>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Tela                                                                                                     */
/* ------------------------------------------------------------------------------------------------------- */

export function TelaIndicadores() {
  const { dados, hoje, ir, avisar, concluirPrazo, confirmarPrazo } = useDemo();
  const [quem, setQuem] = useState<string>("equipe");
  const [agrupamento, setAgrupamento] = useState<Agrupamento>("fase");
  const [metrica, setMetrica] = useState<Metrica>("publicacoes");
  const [detalhe, setDetalhe] = useState<Detalhe | null>(null);
  /** Prazos que receberam baixa com a gaveta aberta: continuam na lista até ela fechar. */
  const [baixados, setBaixados] = useState<string[]>([]);

  const pessoa = quem === "equipe" ? undefined : pessoaDe(dados, quem);
  const recorte = useMemo(() => recortar(dados, pessoa?.id ?? null), [dados, pessoa?.id]);
  const ind = useMemo(() => indicadores(recorte), [recorte]);
  const geral = useMemo(() => indicadores(dados), [dados]);
  const abertos = useMemo(() => prazosAbertos(recorte), [recorte]);
  const semanas = useMemo(() => montarSemanas(hoje, abertos), [hoje, abertos]);
  const vencidosSemBaixa = abertos.filter((p) => p.status === "confirmado" && p.dataFatal < hoje).length;
  const haDepoisDoLimite = abertos.some((p) => Math.floor(diferencaEmDias(segundaDe(hoje), p.dataFatal) / 7) >= MAXIMO_DE_SEMANAS);

  const tribunais = useMemo(() => {
    const mapa = new Map<string, { tribunal: string; lidas: number; paraLer: number }>();
    for (const p of recorte.publicacoes) {
      const linha = mapa.get(p.tribunal) ?? { tribunal: p.tribunal, lidas: 0, paraLer: 0 };
      if (p.lida) linha.lidas += 1; else linha.paraLer += 1;
      mapa.set(p.tribunal, linha);
    }
    return [...mapa.values()].sort((a, b) => b.lidas + b.paraLer - (a.lidas + a.paraLer) || a.tribunal.localeCompare(b.tribunal));
  }, [recorte.publicacoes]);

  const ativos = useMemo(() => recorte.processos.filter((p) => p.status === "ativo"), [recorte.processos]);
  const grupos = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const p of ativos) mapa.set(chaveDoGrupo(p, agrupamento), (mapa.get(chaveDoGrupo(p, agrupamento)) ?? 0) + 1);
    return [...mapa].map(([chave, quantidade]) => ({ chave, quantidade })).sort((a, b) => b.quantidade - a.quantidade || a.chave.localeCompare(b.chave));
  }, [ativos, agrupamento]);

  const porPessoa = useMemo(() => dados.equipe.map((p) => ({ pessoa: p, n: indicadores(recortar(dados, p.id)) })), [dados]);
  const serie = useMemo(() => serieMensal(dados), [dados]);

  const abasDeQuem = [
    { id: "equipe", rotulo: "Toda a equipe", contagem: geral.prazosAbertos },
    ...dados.equipe.map((p) => ({ id: p.id, rotulo: p.voce ? `${p.tratamento} (você)` : p.tratamento, contagem: geral.cargaDaEquipe.find((c) => c.pessoaId === p.id)?.prazos ?? 0 })),
  ];

  const semMovimento = !recorte.processos.length && !recorte.prazos.length && !recorte.publicacoes.length && !recorte.tarefas.length;
  const maiorSemana = Math.max(1, ...semanas.map((s) => s.confirmados + s.sugeridos));
  const maiorTribunal = Math.max(1, ...tribunais.map((t) => t.lidas + t.paraLer));
  const maiorGrupo = Math.max(1, ...grupos.map((g) => g.quantidade));

  const abrir = (d: Detalhe) => { setBaixados([]); setDetalhe(d); };
  const fechar = () => { setDetalhe(null); setBaixados([]); };

  // Listas da gaveta, sempre recalculadas a partir do estado atual.
  const semanaAberta = detalhe?.tipo === "semana" ? semanas[detalhe.indice] : undefined;
  const prazosDaGaveta: Prazo[] = detalhe?.tipo === "semana"
    ? recorte.prazos
        .filter((p) => (p.status !== "concluido" || baixados.includes(p.id)) && indiceDaSemana(hoje, p.dataFatal, semanas.length) === detalhe.indice)
        .sort((a, b) => a.dataFatal.localeCompare(b.dataFatal) || a.id.localeCompare(b.id))
    : [];
  const publicacoesDaGaveta: Publicacao[] = detalhe?.tipo === "tribunal"
    ? recorte.publicacoes.filter((p) => p.tribunal === detalhe.tribunal).sort((a, b) => Number(a.lida) - Number(b.lida) || b.disponibilizadaEm.localeCompare(a.disponibilizadaEm))
    : [];
  const processosDaGaveta: Processo[] = detalhe?.tipo === "grupo" ? ativos.filter((p) => chaveDoGrupo(p, detalhe.por) === detalhe.chave) : [];

  const tituloDaGaveta = !detalhe ? "" : detalhe.tipo === "semana"
    ? `Prazos: ${semanaAberta ? semanaAberta.rotulo.toLowerCase() : ""}`
    : detalhe.tipo === "tribunal" ? `Publicações do ${detalhe.tribunal}` : `Processos: ${detalhe.chave}`;
  const subtituloDaGaveta = !detalhe ? undefined : detalhe.tipo === "semana"
    ? semanaAberta && `Semana de ${dataCompleta(semanaAberta.inicio)}${detalhe.indice === 0 ? ", com o que já venceu" : ""} · ${plural(prazosDaGaveta.length, "prazo", "prazos")}`
    : detalhe.tipo === "tribunal" ? `${plural(publicacoesDaGaveta.length, "publicação", "publicações")} · ${publicacoesDaGaveta.filter((p) => !p.lida).length} para ler`
    : `${plural(processosDaGaveta.length, "processo ativo", "processos ativos")}`;

  const darBaixa = (p: Prazo) => {
    setBaixados((ids) => (ids.includes(p.id) ? ids : [...ids, p.id]));
    concluirPrazo(p.id);
    avisar(`Baixa registrada: ${p.titulo}.`);
  };
  const confirmar = (p: Prazo) => {
    confirmarPrazo(p.id);
    avisar("Prazo confirmado na agenda.");
  };

  return (
    <>
      <CabecalhoDaTela
        titulo="Indicadores"
        subtitulo="Onde está o risco de perder prazo: o que vence em cada semana, o que está parado na caixa e como a carteira se distribui."
        acoes={
          <button type="button" className="btn-ghost h-10 px-3" onClick={() => avisar("Na demonstração não há exportação. Crie sua conta para usar de verdade.", "info")}>
            <Download size={16} strokeWidth={1.5} aria-hidden />Exportar CSV
          </button>
        }
      />

      <div className="-mt-2 mb-5 space-y-2">
        <Abas abas={abasDeQuem} atual={pessoa ? pessoa.id : "equipe"} aoMudar={setQuem} rotulo="De quem" />
        <p className="flex items-center gap-1.5 text-small text-muted">
          <CalendarRange size={14} strokeWidth={1.5} aria-hidden className="shrink-0" />
          <span>Posição de hoje, <span className="mono tabular">{dataCompleta(hoje)}</span> · {pessoa ? pessoa.nome : dados.escritorio.nome}</span>
        </p>
      </div>

      {pessoa && (
        <p className="mb-4 flex gap-2 text-small text-ink-2">
          <Info size={15} strokeWidth={1.5} aria-hidden className="mt-0.5 shrink-0" />
          <span>Só os números de {pessoa.nome}: processos, prazos e tarefas sob {pessoa.voce ? "a sua responsabilidade" : `a responsabilidade de ${pessoa.tratamento}`} e as publicações desses processos.</span>
        </p>
      )}

      {semMovimento ? (
        <EstadoVazio icone={BarChart3} titulo="Sem movimento para mostrar"
          descricao={`${pessoa?.tratamento ?? "Esta pessoa"} não tem processos, prazos, publicações nem tarefas sob responsabilidade. Os indicadores aparecem conforme o trabalho é distribuído.`}
          acao={<button type="button" className="btn-ghost h-10 px-3" onClick={() => setQuem("equipe")}>Ver toda a equipe</button>} />
      ) : (
        <>
          <ul className="mb-6 grid grid-cols-2 gap-2.5 @3xl/demo:mb-8 @3xl/demo:grid-cols-5 @3xl/demo:gap-3">
            <Kpi titulo="Processos ativos" icone={Scale} valor={ind.processosAtivos} aoAbrir={() => ir("processos")}
              detalhe={<>de {plural(ind.processosNoTotal, "processo", "processos")} · {plural(ind.clientes, "cliente", "clientes")}</>} />
            <Kpi titulo="Prazos em aberto" icone={CalendarClock} valor={ind.prazosAbertos} aoAbrir={() => ir("agenda")}
              detalhe={ind.prazosAConfirmar ? <>{ind.prazosConfirmados} confirmados · {ind.prazosAConfirmar} a confirmar</> : <>Todos confirmados</>} />
            <Kpi titulo="Vencem em 5 dias úteis" icone={AlarmClock} valor={ind.prazosDaSemana} tom={ind.prazosDeHoje ? "alerta" : "normal"} aoAbrir={() => ir("agenda")}
              detalhe={ind.prazosDeHoje ? <>{ind.prazosDeHoje} para hoje ou já vencido{ind.prazosDeHoje === 1 ? "" : "s"}</> : "Nenhum para hoje"} />
            <Kpi titulo="Cumpridos no prazo" icone={CheckCircle2} valor={ind.prazosConcluidos ? porcentagem(ind.cumpridosNoPrazo) : "—"}
              tom={ind.prazosConcluidos && ind.cumpridosNoPrazo >= 0.8 ? "bom" : "normal"} aoAbrir={() => ir("agenda")}
              detalhe={ind.prazosConcluidos ? <>{plural(ind.prazosConcluidos, "prazo com baixa", "prazos com baixa")} até a data fatal</> : "Nenhum prazo com baixa ainda"} />
            <Kpi titulo="Caixa para ler" icone={Inbox} className="col-span-2 @3xl/demo:col-span-1" valor={ind.publicacoesNaoLidas}
              tom={ind.publicacoesNaoLidas ? "normal" : "bom"} aoAbrir={() => ir("publicacoes")}
              detalhe={ind.publicacoesNaoLidas ? <>de {plural(ind.publicacoesNoTotal, "publicação recebida", "publicações recebidas")}</> : "Nada esperando leitura"} />
          </ul>

          <div className="grid grid-cols-1 gap-4 @3xl/demo:grid-cols-2 @3xl/demo:gap-6">
            <Secao titulo="Prazos por semana" contagem={abertos.length} voz="Prazos em aberto, pela semana da data fatal. Toque numa semana para ver a lista.">
              {abertos.length ? (
                <>
                  <ul className="space-y-1">
                    {semanas.map((s) => (
                      <LinhaDeBarra key={s.indice} mono={s.indice > 1}
                        rotulo={s.indice === semanas.length - 1 && haDepoisDoLimite ? `${dataCurta(s.inicio)} em diante` : s.rotulo}
                        falado={`${s.rotulo}: ${plural(s.confirmados + s.sugeridos, "prazo", "prazos")}${s.suspensa ? ", semana de suspensão de prazos" : ""}`}
                        selo={s.suspensa ? <span className="text-caption text-muted">suspensão</span> : undefined}
                        segmentos={[{ valor: s.confirmados, classe: "bg-brand" }, { valor: s.sugeridos, classe: "bg-warn" }]}
                        maximo={maiorSemana} aoAbrir={() => abrir({ tipo: "semana", indice: s.indice })} />
                    ))}
                  </ul>
                  <Legenda itens={[
                    { classe: "bg-brand", rotulo: "Confirmados", valor: ind.prazosConfirmados },
                    { classe: "bg-warn", rotulo: "A confirmar", valor: ind.prazosAConfirmar },
                  ]} />
                  {vencidosSemBaixa > 0 && (
                    <p className="mt-2 text-small font-semibold text-danger">
                      {vencidosSemBaixa === 1 ? "1 prazo confirmado venceu sem baixa" : `${vencidosSemBaixa} prazos confirmados venceram sem baixa`}: confira na semana de hoje.
                    </p>
                  )}
                  {semanas.some((s) => s.suspensa) && (
                    <p className="mt-2 text-caption text-muted">De 20/12 a 20/01 os prazos ficam suspensos: nenhuma data fatal cai nessas semanas.</p>
                  )}
                  <p className="mt-3 text-small"><button type="button" className={`btn-link inline-flex min-h-10 items-center ${FOCO}`} onClick={() => ir("agenda")}>Ver os prazos na agenda</button></p>
                </>
              ) : <p className="text-small text-muted">Nenhum prazo em aberto.</p>}
            </Secao>

            <Secao titulo="Publicações por tribunal" contagem={recorte.publicacoes.length} voz="O que chegou de cada tribunal e quanto ainda espera leitura.">
              {tribunais.length ? (
                <>
                  <ul className="space-y-1">
                    {tribunais.map((t) => (
                      <LinhaDeBarra key={t.tribunal} mono rotulo={t.tribunal}
                        falado={`${t.tribunal}: ${plural(t.lidas + t.paraLer, "publicação", "publicações")}, ${t.paraLer} para ler`}
                        selo={t.paraLer ? <span className="text-caption text-warn-700">{t.paraLer} para ler</span> : undefined}
                        segmentos={[{ valor: t.lidas, classe: "bg-brand" }, { valor: t.paraLer, classe: "bg-warn" }]}
                        maximo={maiorTribunal} aoAbrir={() => abrir({ tipo: "tribunal", tribunal: t.tribunal })} />
                    ))}
                  </ul>
                  <Legenda itens={[
                    { classe: "bg-brand", rotulo: "Lidas", valor: ind.publicacoesNoTotal - ind.publicacoesNaoLidas },
                    { classe: "bg-warn", rotulo: "Para ler", valor: ind.publicacoesNaoLidas },
                  ]} />
                  {ind.publicacoesNaoLidas > 0 && (
                    <p className="mt-3 text-small"><button type="button" className={`btn-link inline-flex min-h-10 items-center ${FOCO}`} onClick={() => ir("publicacoes")}>Abrir a caixa de publicações</button></p>
                  )}
                </>
              ) : <p className="text-small text-muted">Nenhuma publicação chegou para estes processos.</p>}
            </Secao>

            <Secao titulo={`Processos ${ROTULO_DO_AGRUPAMENTO[agrupamento].toLowerCase()}`} contagem={ativos.length} voz="Só os processos ativos."
              acoes={<Abas rotulo="Agrupar processos" atual={agrupamento} aoMudar={setAgrupamento}
                abas={(Object.keys(ROTULO_DO_AGRUPAMENTO) as Agrupamento[]).map((id) => ({ id, rotulo: ROTULO_DO_AGRUPAMENTO[id] }))} />}>
              {grupos.length ? (
                <ul className="space-y-1">
                  {grupos.map((g) => (
                    <LinhaDeBarra key={g.chave} rotulo={g.chave} mono={agrupamento === "tribunal"}
                      falado={`${g.chave}: ${plural(g.quantidade, "processo", "processos")}`}
                      segmentos={[{ valor: g.quantidade, classe: "bg-brand" }]} maximo={maiorGrupo}
                      aoAbrir={() => abrir({ tipo: "grupo", por: agrupamento, chave: g.chave })} />
                  ))}
                </ul>
              ) : <p className="text-small text-muted">Nenhum processo ativo.</p>}
            </Secao>

            <Secao titulo="Movimento por mês" voz={<>{METRICAS.find((m) => m.id === metrica)?.legenda} Números do escritório inteiro.</>}
              acoes={<Abas rotulo="O que contar" atual={metrica} aoMudar={setMetrica} abas={METRICAS.map(({ id, rotulo }) => ({ id, rotulo }))} />}>
              <ColunasPorMes serie={serie} metrica={metrica} hoje={hoje} />
            </Secao>
          </div>

          {!pessoa && (
            <section className="mt-6 @3xl/demo:mt-8">
              <h3 className="mb-3 flex items-center gap-2 text-heading text-ink">
                Por pessoa<span className="mono rounded-sm bg-sunken px-1.5 text-caption font-semibold text-muted">{porPessoa.length}</span>
              </h3>
              <div className="card hidden overflow-hidden @3xl/demo:block">
                <table className="w-full border-collapse">
                  <caption className="sr-only">Carga de trabalho por pessoa da equipe</caption>
                  <thead className="border-b border-line bg-sunken">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-left text-caption font-semibold text-ink-2">Pessoa</th>
                      {["Processos ativos", "Prazos em aberto", "A confirmar", "Vencem em 5 dias úteis", "Tarefas abertas"].map((c) => (
                        <th key={c} scope="col" className="whitespace-nowrap px-3 py-2 text-right text-caption font-semibold text-ink-2">{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {porPessoa.map(({ pessoa: p, n }) => (
                      <tr key={p.id}>
                        <th scope="row" className="px-3 py-1.5 text-left font-normal">
                          <button type="button" onClick={() => setQuem(p.id)} aria-label={`Ver só os números de ${p.nome}`}
                            className={`inline-flex min-h-10 max-w-full items-center gap-2 rounded-lg pr-2 text-left hover:underline ${FOCO}`}>
                            <Avatar pessoa={p} />
                            <span className="min-w-0">
                              <span className="block truncate text-small font-medium text-ink">{p.nome}{p.voce ? " (você)" : ""}</span>
                              <span className="block text-caption text-muted">{p.cargo}</span>
                            </span>
                          </button>
                        </th>
                        <td className="mono tabular px-3 py-2 text-right text-small text-ink">{n.processosAtivos}</td>
                        <td className="mono tabular px-3 py-2 text-right text-small text-ink">{n.prazosAbertos}</td>
                        <td className={`mono tabular px-3 py-2 text-right text-small ${n.prazosAConfirmar ? "font-semibold text-warn-700" : "text-ink"}`}>{n.prazosAConfirmar}</td>
                        <td className={`mono tabular px-3 py-2 text-right text-small ${n.prazosDeHoje ? "font-semibold text-danger" : "text-ink"}`}>{n.prazosDaSemana}</td>
                        <td className="mono tabular px-3 py-2 text-right text-small text-ink">{n.tarefasAbertas}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="space-y-2.5 @3xl/demo:hidden">
                {porPessoa.map(({ pessoa: p, n }) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => setQuem(p.id)} aria-label={`Ver só os números de ${p.nome}`} className={`card block w-full p-3.5 text-left ${FOCO}`}>
                      <span className="flex items-center gap-2.5">
                        <Avatar pessoa={p} tamanho="md" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-ui font-medium text-ink">{p.nome}{p.voce ? " (você)" : ""}</span>
                          <span className="block text-caption text-muted">{p.cargo}</span>
                        </span>
                        <ChevronRight size={16} strokeWidth={1.5} aria-hidden className="shrink-0 text-muted" />
                      </span>
                      <span className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-small">
                        {([["Processos ativos", n.processosAtivos, ""], ["Prazos em aberto", n.prazosAbertos, ""], ["A confirmar", n.prazosAConfirmar, n.prazosAConfirmar ? "font-semibold text-warn-700" : ""],
                          ["Em 5 dias úteis", n.prazosDaSemana, n.prazosDeHoje ? "font-semibold text-danger" : ""], ["Tarefas abertas", n.tarefasAbertas, ""]] as const).map(([rotulo, valor, classe]) => (
                          <span key={rotulo} className="flex min-w-0 items-baseline justify-between gap-2">
                            <span className="min-w-0 truncate text-ink-2">{rotulo}</span>
                            <span className={`mono tabular ${classe || "text-ink"}`}>{valor}</span>
                          </span>
                        ))}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <details className="card mt-6 p-4 text-small text-ink-2 @3xl/demo:mt-8 @3xl/demo:p-5">
            <summary className={`flex min-h-10 cursor-pointer items-center rounded-sm text-ui text-ink ${FOCO}`}>Como calculamos</summary>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li><strong className="font-semibold text-ink">Prazos em aberto</strong>: confirmados ou a confirmar, ainda sem baixa. Contam para o responsável pelo prazo.</li>
              <li><strong className="font-semibold text-ink">Vencem em 5 dias úteis</strong>: prazos confirmados, contando só dias com expediente forense. Inclui os de hoje e os já vencidos.</li>
              <li><strong className="font-semibold text-ink">Cumpridos no prazo</strong>: prazos com baixa registrada até a data fatal, sobre todos os que tiveram baixa.</li>
              <li><strong className="font-semibold text-ink">Caixa para ler</strong>: publicações que ninguém marcou como lidas, de qualquer data.</li>
              <li><strong className="font-semibold text-ink">Prazos por semana</strong>: a semana vai de segunda a sexta. O que já venceu sem baixa aparece na semana de hoje.</li>
              <li>Na demonstração os dados são fictícios e os números mudam conforme você confirma prazos, dá baixa ou lê publicações.</li>
            </ul>
          </details>
        </>
      )}

      <Gaveta aberta={!!detalhe} aoFechar={fechar} titulo={tituloDaGaveta} subtitulo={subtituloDaGaveta} largura="lg"
        rodape={detalhe && (
          <>
            <button type="button" className="btn-ghost h-10 px-3" onClick={() => avisar(AVISO_SO_NA_CONTA, "info")}>
              <Download size={16} strokeWidth={1.5} aria-hidden />Exportar lista
            </button>
            <button type="button" className="btn-primary h-10 px-4" data-foco-inicial
              onClick={() => ir(detalhe.tipo === "semana" ? "agenda" : detalhe.tipo === "tribunal" ? "publicacoes" : "processos")}>
              {detalhe.tipo === "semana" ? "Abrir a agenda" : detalhe.tipo === "tribunal" ? "Abrir as publicações" : "Abrir os processos"}
            </button>
          </>
        )}>
        {detalhe?.tipo === "semana" && (prazosDaGaveta.length ? (
          <ul className="space-y-3">
            {prazosDaGaveta.map((p) => {
              const processo = processoDe(dados, p.processoId);
              const responsavel = pessoaDe(dados, p.responsavelId);
              return (
                <li key={p.id} className="card p-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <SeloDoPrazo prazo={p} comData />
                    <Etiqueta cor={p.status === "sugerido" ? "warn" : p.status === "concluido" ? "success" : "brand"}>{ROTULO_DO_STATUS_DO_PRAZO[p.status]}</Etiqueta>
                    <span className="ml-auto"><Avatar pessoa={responsavel} /></span>
                  </div>
                  <button type="button" onClick={() => ir({ tela: "agenda", id: p.id })}
                    className={`mt-1.5 flex min-h-10 w-full items-center rounded-sm text-left text-ui font-medium text-ink [overflow-wrap:anywhere] hover:underline ${FOCO}`}>
                    {p.titulo}
                  </button>
                  {processo && (
                    <button type="button" onClick={() => ir({ tela: "processos", id: processo.id })} aria-label={`Abrir o processo ${tituloDoProcesso(processo)}`}
                      className={`flex min-h-10 w-full flex-col items-start justify-center rounded-sm text-left hover:underline ${FOCO}`}>
                      <span className="text-small text-ink-2 [overflow-wrap:anywhere]">{tituloDoProcesso(processo)}</span>
                      <Cnj numero={processo.cnj} className="text-caption" />
                    </button>
                  )}
                  <p className="mt-1 text-caption text-muted">{p.dias} dias {p.contagem === "uteis" ? "úteis" : "corridos"} · {p.fundamento}</p>
                  {p.status !== "concluido" && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {p.status === "sugerido" && <button type="button" className="btn-brand h-10 px-3" onClick={() => confirmar(p)}>Confirmar prazo</button>}
                      {p.status === "confirmado" && <button type="button" className="btn-brand h-10 px-3" onClick={() => darBaixa(p)}>Dar baixa</button>}
                      {p.publicacaoId && <button type="button" className="btn-ghost h-10 px-3" onClick={() => ir({ tela: "publicacoes", id: p.publicacaoId })}>Ver a publicação</button>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : <EstadoVazio icone={CalendarClock} titulo="Nenhum prazo nesta semana" descricao="Não há data fatal em aberto neste intervalo." />)}

        {detalhe?.tipo === "tribunal" && (publicacoesDaGaveta.length ? (
          <ul className="space-y-3">
            {publicacoesDaGaveta.map((pub) => {
              const processo = processoDe(dados, pub.processoId);
              return (
                <li key={pub.id} className="card p-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Etiqueta cor={pub.lida ? "stone" : "warn"}>{pub.lida ? "Lida" : "Para ler"}</Etiqueta>
                    <Etiqueta>{ROTULO_DA_CATEGORIA[pub.categoria]}</Etiqueta>
                    <span className="mono tabular ml-auto text-caption text-muted">{dataCurta(pub.disponibilizadaEm)}</span>
                  </div>
                  <button type="button" onClick={() => ir({ tela: "publicacoes", id: pub.id })}
                    className={`mt-1.5 flex min-h-10 w-full items-center rounded-sm text-left text-ui font-medium text-ink [overflow-wrap:anywhere] hover:underline ${FOCO}`}>
                    {pub.titulo}
                  </button>
                  {processo && (
                    <button type="button" onClick={() => ir({ tela: "processos", id: processo.id })} aria-label={`Abrir o processo ${tituloDoProcesso(processo)}`}
                      className={`flex min-h-10 w-full flex-col items-start justify-center rounded-sm text-left hover:underline ${FOCO}`}>
                      <span className="text-small text-ink-2 [overflow-wrap:anywhere]">{tituloDoProcesso(processo)}</span>
                      <Cnj numero={processo.cnj} className="text-caption" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : <EstadoVazio icone={Inbox} titulo="Nenhuma publicação deste tribunal" />)}

        {detalhe?.tipo === "grupo" && (processosDaGaveta.length ? (
          <ul className="space-y-3">
            {processosDaGaveta.map((processo) => {
              const cliente = clienteDe(dados, processo.clienteId);
              const emAberto = dados.prazos.filter((p) => p.processoId === processo.id && p.status !== "concluido");
              const proximo = [...emAberto].sort((a, b) => a.dataFatal.localeCompare(b.dataFatal))[0];
              return (
                <li key={processo.id} className="card p-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Etiqueta cor="brand">{processo.fase}</Etiqueta>
                    <Etiqueta>{processo.area}</Etiqueta>
                    <span className="mono ml-auto text-caption text-muted">{processo.tribunal}</span>
                  </div>
                  <button type="button" onClick={() => ir({ tela: "processos", id: processo.id })}
                    className={`mt-1.5 flex min-h-10 w-full flex-col items-start justify-center rounded-sm text-left hover:underline ${FOCO}`}>
                    <span className="text-ui font-medium text-ink [overflow-wrap:anywhere]">{tituloDoProcesso(processo)}</span>
                    <Cnj numero={processo.cnj} className="text-caption" />
                  </button>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    {cliente && (
                      <button type="button" onClick={() => ir({ tela: "clientes", id: cliente.id })}
                        className={`btn-link inline-flex min-h-10 min-w-0 items-center text-left text-small [overflow-wrap:anywhere] ${FOCO}`}>
                        {cliente.nome}
                      </button>
                    )}
                    {proximo
                      ? <SeloDoPrazo prazo={proximo} comData className="ml-auto" />
                      : <span className="ml-auto text-caption text-muted">Sem prazo em aberto</span>}
                  </div>
                  {proximo && diasUteisAte(dados, proximo.dataFatal) <= 5 && (
                    <p className="mt-1 text-caption text-muted [overflow-wrap:anywhere]">Próximo prazo: {proximo.titulo}</p>
                  )}
                </li>
              );
            })}
          </ul>
        ) : <EstadoVazio icone={Scale} titulo="Nenhum processo neste grupo" />)}
      </Gaveta>
    </>
  );
}
