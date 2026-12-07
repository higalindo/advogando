/**
 * Contas derivadas dos dados da demonstração (funções puras, sem "use client").
 * As telas importam de "@/components/demo/pecas", que reexporta este arquivo. Use estes seletores em vez de
 * refazer a conta: é o que garante que Hoje, Agenda, Financeiro, Indicadores e os selos do menu mostrem os
 * MESMOS números. Todos recebem `dados` (o estado atual de useDemo()) e não guardam nada.
 */
import { diasUteisAte as diasUteisDoMotor } from "@/lib/prazos";
import { dataCurta, numeroDoDiaDaSemana, somarDias } from "@/components/demo/formato";
import type {
  Andamento, Cliente, DadosDemo, Documento, Evento, Feriado, Lancamento, MesDaSerie, Pessoa, Prazo, Processo, Publicacao,
  Tarefa, TelaId, TomDePrazo,
} from "@/components/demo/tipos";

const porId = <T extends { id: string }>(lista: T[], id: string | undefined | null): T | undefined =>
  id ? lista.find((x) => x.id === id) : undefined;

export const processoDe = (dados: DadosDemo, id?: string | null): Processo | undefined => porId(dados.processos, id);
export const clienteDe = (dados: DadosDemo, id?: string | null): Cliente | undefined => porId(dados.clientes, id);
export const pessoaDe = (dados: DadosDemo, id?: string | null): Pessoa | undefined => porId(dados.equipe, id);
export const publicacaoDe = (dados: DadosDemo, id?: string | null): Publicacao | undefined => porId(dados.publicacoes, id);
export const prazoDe = (dados: DadosDemo, id?: string | null): Prazo | undefined => porId(dados.prazos, id);
export const eventoDe = (dados: DadosDemo, id?: string | null): Evento | undefined => porId(dados.eventos, id);

/** "Autor x Réu" */
export const tituloDoProcesso = (p: Pick<Processo, "autor" | "reu">) => `${p.autor} x ${p.reu}`;

// ---------------------------------------------------------------------------------------------------------
// Calendário
// ---------------------------------------------------------------------------------------------------------
const cacheDeFeriados = new WeakMap<Feriado[], Set<string>>();
/** Feriados nacionais (os da Justiça Federal só entram na conta dos prazos do TRF, já calculada em dados.ts). */
function feriadosNacionais(dados: DadosDemo): Set<string> {
  let s = cacheDeFeriados.get(dados.feriados);
  if (!s) { s = new Set(dados.feriados.filter((f) => f.escopo === "NACIONAL").map((f) => f.dia)); cacheDeFeriados.set(dados.feriados, s); }
  return s;
}

/** Feriado nacional na data, se houver. */
export const feriadoEm = (dados: DadosDemo, iso: string): Feriado | undefined =>
  dados.feriados.find((f) => f.dia === iso && f.escopo === "NACIONAL");

/** Dentro da suspensão de prazos de 20/12 a 20/01. */
export function ehSuspensao(iso: string): boolean {
  const mes = Number(iso.slice(5, 7)), dia = Number(iso.slice(8, 10));
  return (mes === 12 && dia >= 20) || (mes === 1 && dia <= 20);
}

/** Dia com expediente forense: não é fim de semana nem feriado nacional. */
export function ehDiaUtil(dados: DadosDemo, iso: string): boolean {
  const d = numeroDoDiaDaSemana(iso);
  return d !== 0 && d !== 6 && !feriadosNacionais(dados).has(iso);
}

/**
 * Dias úteis de hoje (exclusivo) até `iso` (inclusivo), como o motor de prazos conta: sem fins de semana,
 * feriados nacionais e a suspensão de 20/12 a 20/01. 0 = é hoje; negativo = já passou.
 */
export const diasUteisAte = (dados: DadosDemo, iso: string): number => diasUteisDoMotor(dados.hoje, iso, feriadosNacionais(dados));

// ---------------------------------------------------------------------------------------------------------
// Prazos
// ---------------------------------------------------------------------------------------------------------
export type SituacaoDoPrazo = { tom: TomDePrazo; texto: string; diasUteis: number };

/**
 * Tom e texto do selo de um prazo.
 *  - concluído: "concluído em 02/12" (ok);
 *  - vencido: "venceu há N dias úteis" (critical);
 *  - hoje / amanhã (critical); até 5 dias úteis (soon); depois, "faltam N dias úteis" (ok).
 * Prazo "sugerido" usa a mesma régua (a tela acrescenta "a confirmar" se quiser, com prazo.status).
 */
export function situacaoDoPrazo(dados: DadosDemo, prazo: Prazo): SituacaoDoPrazo {
  const diasUteis = diasUteisAte(dados, prazo.dataFatal);
  if (prazo.status === "concluido") return { tom: "ok", texto: `concluído em ${dataCurta(prazo.concluidoEm ?? prazo.dataFatal)}`, diasUteis };
  if (prazo.dataFatal < dados.hoje) return { tom: "critical", texto: diasUteis === -1 ? "venceu há 1 dia útil" : `venceu há ${-diasUteis} dias úteis`, diasUteis };
  if (prazo.dataFatal === dados.hoje) return { tom: "critical", texto: "vence hoje", diasUteis };
  if (prazo.dataFatal === somarDias(dados.hoje, 1) || diasUteis <= 1) return { tom: "critical", texto: prazo.dataFatal === somarDias(dados.hoje, 1) ? "vence amanhã" : "falta 1 dia útil", diasUteis };
  return { tom: diasUteis <= 5 ? "soon" : "ok", texto: `faltam ${diasUteis} dias úteis`, diasUteis };
}

const porDataFatal = (a: Prazo, b: Prazo) => a.dataFatal.localeCompare(b.dataFatal) || a.id.localeCompare(b.id);

/** Prazos não concluídos (sugeridos e confirmados), do mais próximo ao mais distante. */
export const prazosAbertos = (dados: DadosDemo): Prazo[] => dados.prazos.filter((p) => p.status !== "concluido").sort(porDataFatal);
/** Prazos sugeridos pela leitura das publicações, aguardando a confirmação da pessoa. */
export const prazosAConfirmar = (dados: DadosDemo): Prazo[] => dados.prazos.filter((p) => p.status === "sugerido").sort(porDataFatal);
/** Prazos confirmados e ainda não cumpridos. */
export const prazosConfirmados = (dados: DadosDemo): Prazo[] => dados.prazos.filter((p) => p.status === "confirmado").sort(porDataFatal);
/** Prazos confirmados que vencem em até `dias` dias úteis (padrão 5), incluindo hoje e os vencidos. */
export const prazosDaSemana = (dados: DadosDemo, dias = 5): Prazo[] => prazosConfirmados(dados).filter((p) => diasUteisAte(dados, p.dataFatal) <= dias);

export const publicacoesNaoLidas = (dados: DadosDemo): Publicacao[] => dados.publicacoes.filter((p) => !p.lida);

/**
 * "Para ler e decidir": publicações não lidas SEM prazo em andamento (as que têm prazo sugerido ou confirmado já
 * estão em "A confirmar" ou na Agenda). É o mesmo critério no bloco do Hoje e na aba "Leia e decida" de Publicações.
 */
export function publicacoesParaDecidir(dados: DadosDemo): Publicacao[] {
  const comPrazoAberto = new Set(dados.prazos.filter((p) => p.status !== "concluido" && p.publicacaoId).map((p) => p.publicacaoId as string));
  return dados.publicacoes.filter((p) => !p.lida && !comPrazoAberto.has(p.id));
}

// ---------------------------------------------------------------------------------------------------------
// Por processo e por cliente
// ---------------------------------------------------------------------------------------------------------
export const prazosDoProcesso = (dados: DadosDemo, processoId: string): Prazo[] => dados.prazos.filter((p) => p.processoId === processoId).sort(porDataFatal);
export const publicacoesDoProcesso = (dados: DadosDemo, processoId: string): Publicacao[] =>
  dados.publicacoes.filter((p) => p.processoId === processoId).sort((a, b) => b.disponibilizadaEm.localeCompare(a.disponibilizadaEm));
export const eventosDoProcesso = (dados: DadosDemo, processoId: string): Evento[] =>
  dados.eventos.filter((e) => e.processoId === processoId).sort((a, b) => (a.data + a.hora).localeCompare(b.data + b.hora));
export const tarefasDoProcesso = (dados: DadosDemo, processoId: string): Tarefa[] => dados.tarefas.filter((t) => t.processoId === processoId);
/** Mais recente primeiro. */
export const andamentosDoProcesso = (dados: DadosDemo, processoId: string): Andamento[] => dados.andamentos.filter((a) => a.processoId === processoId);
export const documentosDoProcesso = (dados: DadosDemo, processoId: string): Documento[] =>
  dados.documentos.filter((d) => d.processoId === processoId).sort((a, b) => b.data.localeCompare(a.data));
export const lancamentosDoProcesso = (dados: DadosDemo, processoId: string): Lancamento[] => dados.lancamentos.filter((l) => l.processoId === processoId);
export const processosDoCliente = (dados: DadosDemo, clienteId: string): Processo[] => dados.processos.filter((p) => p.clienteId === clienteId);
export const lancamentosDoCliente = (dados: DadosDemo, clienteId: string): Lancamento[] => dados.lancamentos.filter((l) => l.clienteId === clienteId);

// ---------------------------------------------------------------------------------------------------------
// Agenda
// ---------------------------------------------------------------------------------------------------------
export type ItemDaAgenda =
  | { tipo: "prazo"; id: string; data: string; hora: null; prazo: Prazo }
  | { tipo: "evento"; id: string; data: string; hora: string; evento: Evento };

/**
 * Prazos (na data fatal) e eventos numa lista só, por data e hora (prazos primeiro no dia).
 * Inclui sugeridos e concluídos: a tela filtra por prazo.status / evento.status se precisar.
 */
export function itensDaAgenda(dados: DadosDemo): ItemDaAgenda[] {
  const itens: ItemDaAgenda[] = [
    ...dados.prazos.map((prazo) => ({ tipo: "prazo" as const, id: prazo.id, data: prazo.dataFatal, hora: null, prazo })),
    ...dados.eventos.map((evento) => ({ tipo: "evento" as const, id: evento.id, data: evento.data, hora: evento.hora, evento })),
  ];
  return itens.sort((a, b) => a.data.localeCompare(b.data) || (a.hora ?? "").localeCompare(b.hora ?? "") || a.id.localeCompare(b.id));
}
/** Itens de um dia (mesma ordem de itensDaAgenda). */
export const agendaDoDia = (dados: DadosDemo, iso: string): ItemDaAgenda[] => itensDaAgenda(dados).filter((i) => i.data === iso);

// ---------------------------------------------------------------------------------------------------------
// Financeiro
// ---------------------------------------------------------------------------------------------------------
export type SituacaoDoLancamento = "pago" | "atrasado" | "vence_hoje" | "a_vencer";
export const ROTULO_DA_SITUACAO_DO_LANCAMENTO: Record<SituacaoDoLancamento, string> = {
  pago: "Pago", atrasado: "Atrasado", vence_hoje: "Vence hoje", a_vencer: "A vencer",
};

export function situacaoDoLancamento(dados: DadosDemo, l: Lancamento): SituacaoDoLancamento {
  if (l.status === "pago") return "pago";
  if (l.vencimento < dados.hoje) return "atrasado";
  return l.vencimento === dados.hoje ? "vence_hoje" : "a_vencer";
}

const soma = (lista: Lancamento[]) => lista.reduce((s, l) => s + l.valor, 0);

export type ResumoFinanceiro = {
  /** Receitas pendentes (inclui as atrasadas). Centavos. */
  aReceber: number;
  /** Receitas pendentes com vencimento antes de hoje. */
  atrasado: number;
  quantidadeAtrasada: number;
  /** Receitas pagas no mês de hoje. */
  recebidoNoMes: number;
  /** Despesas pagas no mês de hoje. */
  despesasDoMes: number;
  /** Despesas pendentes. */
  aPagar: number;
  /** recebidoNoMes − despesasDoMes. */
  saldoDoMes: number;
};

export function resumoFinanceiro(dados: DadosDemo): ResumoFinanceiro {
  const mes = dados.hoje.slice(0, 7);
  const receitas = dados.lancamentos.filter((l) => l.tipo === "receita");
  const despesas = dados.lancamentos.filter((l) => l.tipo === "despesa");
  const pendentes = receitas.filter((l) => l.status === "pendente");
  const atrasadas = pendentes.filter((l) => l.vencimento < dados.hoje);
  const pagoNoMes = (l: Lancamento) => l.status === "pago" && l.pagoEm?.slice(0, 7) === mes;
  const recebidoNoMes = soma(receitas.filter(pagoNoMes));
  const despesasDoMes = soma(despesas.filter(pagoNoMes));
  return {
    aReceber: soma(pendentes), atrasado: soma(atrasadas), quantidadeAtrasada: atrasadas.length, recebidoNoMes, despesasDoMes,
    aPagar: soma(despesas.filter((l) => l.status === "pendente")), saldoDoMes: recebidoNoMes - despesasDoMes,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Indicadores
// ---------------------------------------------------------------------------------------------------------
/** O mês atual, calculado ao vivo a partir do que está nas telas (muda quando a pessoa age na demonstração). */
export function mesAtualDaSerie(dados: DadosDemo): MesDaSerie {
  const mes = dados.hoje.slice(0, 7);
  const doMes = (iso?: string) => !!iso && iso.slice(0, 7) === mes;
  const r = resumoFinanceiro(dados);
  return {
    mes, receita: r.recebidoNoMes, despesa: r.despesasDoMes,
    publicacoes: dados.publicacoes.filter((p) => doMes(p.disponibilizadaEm)).length,
    prazosConcluidos: dados.prazos.filter((p) => p.status === "concluido" && doMes(p.concluidoEm)).length,
    processosNovos: dados.processos.filter((p) => doMes(p.distribuidoEm)).length,
  };
}

/** Seis meses fechados (dados.historico) + o mês atual (parcial), do mais antigo ao mais recente. */
export const serieMensal = (dados: DadosDemo): MesDaSerie[] => [...dados.historico, mesAtualDaSerie(dados)];

export type Indicadores = {
  processosAtivos: number;
  processosNoTotal: number;
  clientes: number;
  publicacoesNaoLidas: number;
  publicacoesNoTotal: number;
  prazosAbertos: number;
  prazosAConfirmar: number;
  prazosConfirmados: number;
  /** Confirmados que vencem hoje ou já venceram. */
  prazosDeHoje: number;
  /** Confirmados que vencem em até 5 dias úteis (inclui os de hoje). */
  prazosDaSemana: number;
  prazosConcluidos: number;
  /** Concluídos até a data fatal ÷ concluídos (1 = todos no prazo; 1 se ainda não há concluídos). */
  cumpridosNoPrazo: number;
  /** Eventos confirmados de hoje em diante. */
  compromissosFuturos: number;
  audienciasFuturas: number;
  tarefasAbertas: number;
  tarefasConcluidas: number;
  financeiro: ResumoFinanceiro;
  /** Por pessoa da equipe: prazos abertos e tarefas abertas sob responsabilidade dela. */
  cargaDaEquipe: { pessoaId: string; prazos: number; tarefas: number }[];
  /** Processos ativos por área, do maior para o menor. */
  processosPorArea: { area: string; quantidade: number }[];
};

export function indicadores(dados: DadosDemo): Indicadores {
  const abertos = prazosAbertos(dados);
  const confirmados = abertos.filter((p) => p.status === "confirmado");
  const concluidos = dados.prazos.filter((p) => p.status === "concluido");
  const ativos = dados.processos.filter((p) => p.status === "ativo");
  const futuros = dados.eventos.filter((e) => e.status === "confirmado" && e.data >= dados.hoje);
  const tarefasAbertas = dados.tarefas.filter((t) => t.coluna !== "concluido");
  const porArea = new Map<string, number>();
  for (const p of ativos) porArea.set(p.area, (porArea.get(p.area) ?? 0) + 1);
  return {
    processosAtivos: ativos.length,
    processosNoTotal: dados.processos.length,
    clientes: dados.clientes.length,
    publicacoesNaoLidas: publicacoesNaoLidas(dados).length,
    publicacoesNoTotal: dados.publicacoes.length,
    prazosAbertos: abertos.length,
    prazosAConfirmar: abertos.length - confirmados.length,
    prazosConfirmados: confirmados.length,
    prazosDeHoje: confirmados.filter((p) => p.dataFatal <= dados.hoje).length,
    prazosDaSemana: confirmados.filter((p) => diasUteisAte(dados, p.dataFatal) <= 5).length,
    prazosConcluidos: concluidos.length,
    cumpridosNoPrazo: concluidos.length ? concluidos.filter((p) => (p.concluidoEm ?? p.dataFatal) <= p.dataFatal).length / concluidos.length : 1,
    compromissosFuturos: futuros.length,
    audienciasFuturas: futuros.filter((e) => e.tipo === "audiencia" || e.tipo === "sessao").length,
    tarefasAbertas: tarefasAbertas.length,
    tarefasConcluidas: dados.tarefas.length - tarefasAbertas.length,
    financeiro: resumoFinanceiro(dados),
    cargaDaEquipe: dados.equipe.map((pessoa) => ({
      pessoaId: pessoa.id,
      prazos: abertos.filter((p) => p.responsavelId === pessoa.id).length,
      tarefas: tarefasAbertas.filter((t) => t.responsavelId === pessoa.id).length,
    })),
    processosPorArea: [...porArea].map(([area, quantidade]) => ({ area, quantidade })).sort((a, b) => b.quantidade - a.quantidade || a.area.localeCompare(b.area)),
  };
}

/**
 * Selos do menu (0 = sem selo), como no painel real:
 *  hoje = prazos sugeridos aguardando confirmação; publicacoes = não lidas; financeiro = receitas atrasadas.
 */
export function contadores(dados: DadosDemo): Record<TelaId, number> {
  return {
    hoje: prazosAConfirmar(dados).length,
    publicacoes: publicacoesNaoLidas(dados).length,
    agenda: 0,
    board: 0,
    processos: 0,
    clientes: 0,
    financeiro: resumoFinanceiro(dados).quantidadeAtrasada,
    indicadores: 0,
  };
}
