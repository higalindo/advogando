/**
 * Modo dos prazos vindos de publicação (offices.settings.prazos_publicacao), escolhido no 1º acesso:
 *  - "confirmar": a IA sugere e uma pessoa confirma cada prazo (comportamento de sempre; o padrão);
 *  - "automatico": prazo de leitura segura já entra CONFIRMADO na Agenda, com lembretes, marcado
 *    auto_agendado = true até alguém Manter (revisado_em) ou Descartar na tela Hoje.
 * Funções puras, testadas em tests/prazos-modo.test.ts. Sem import de servidor: usadas no sync, nas ações e nas telas.
 */
export type ModoPrazos = "confirmar" | "automatico";

export type PrazosPublicacaoConfig = {
  modo: ModoPrazos;
  escolhido_em?: string;
  escolhido_por?: string;
  /** Escritório que já existia quando o modo foi criado (migração): fica em "confirmar" sem ver a pergunta. */
  legado?: boolean;
  /** "Decidir depois" na tela de escolha: vale "confirmar" e a tela não volta. */
  adiado?: boolean;
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Modo escolhido, ou null quando o escritório ainda não escolheu (aí vale "confirmar" e a tela de escolha aparece). */
export function modoPrazos(settings: unknown): ModoPrazos | null {
  const m = obj(obj(settings).prazos_publicacao).modo;
  return m === "confirmar" || m === "automatico" ? m : null;
}

/** Modo efetivo: sem escolha explícita nada é agendado sozinho. */
export const modoEfetivo = (settings: unknown): ModoPrazos => modoPrazos(settings) ?? "confirmar";

/** O escritório ainda precisa responder a pergunta do 1º acesso? */
export const precisaEscolherModo = (settings: unknown): boolean => modoPrazos(settings) === null;

/** Avisos do cálculo que pedem olho humano antes de agendar (os demais são informativos e saem em todo prazo). */
const AVISO_BLOQUEIA = /calculados por regra|possível duplicata|já foi (colada|informada)|confira a data/i;

/** Algum aviso do cálculo pede conferência humana? (o mesmo critério que impede o agendamento automático) */
export const avisoPedeConferencia = (avisos: readonly string[]): boolean => avisos.some((a) => AVISO_BLOQUEIA.test(a));

export type EntradaElegivel = {
  /** Leitura da IA. */
  exigeProvidencia: boolean;
  prazoDias: number | null | undefined;
  confianca: "alta" | "baixa" | null | undefined;
  /** Data fatal calculada (AAAA-MM-DD) e hoje em Brasília (AAAA-MM-DD). */
  dataFim: string | null | undefined;
  hoje: string;
  /** Publicação ainda ativa no DJEN (não cancelada durante a leitura). */
  ativa: boolean;
  /** Possível duplicata (intimação colada parecida ou outro prazo aberto da mesma publicação/processo no mesmo dia). */
  duplicata: boolean;
  /** Aviso da regra do dobro (dobro afastado ou duvidoso). */
  avisoDobro: string | null | undefined;
  /** Avisos do cálculo (calcularPrazo). */
  avisos: readonly string[];
  /** Processo ligado arquivado ou encerrado. */
  processoEncerrado: boolean;
};

export type MotivoNaoAuto =
  | "sem_providencia" | "sem_dias" | "confianca" | "sem_data" | "vencido" | "cancelada"
  | "duplicata" | "dobro" | "aviso" | "processo_encerrado";

/**
 * Este prazo pode ser agendado sozinho? Só quando TUDO está claro; qualquer dúvida devolve o motivo
 * e o prazo segue como "sugerido", esperando uma pessoa confirmar.
 */
export function motivoNaoAuto(e: EntradaElegivel): MotivoNaoAuto | null {
  if (!e.exigeProvidencia) return "sem_providencia";
  if (!e.prazoDias || !Number.isFinite(e.prazoDias) || e.prazoDias <= 0) return "sem_dias";
  if (e.confianca !== "alta") return "confianca";
  const fim = String(e.dataFim ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fim)) return "sem_data";
  if (fim < e.hoje) return "vencido";
  if (!e.ativa) return "cancelada";
  if (e.duplicata) return "duplicata";
  if (e.avisoDobro) return "dobro";
  if (avisoPedeConferencia(e.avisos)) return "aviso";
  if (e.processoEncerrado) return "processo_encerrado";
  return null;
}

export const elegivelAuto = (e: EntradaElegivel): boolean => motivoNaoAuto(e) === null;

/** Motivos do descarte de um prazo agendado automaticamente (gravados no activity_log). */
export const MOTIVOS_DESCARTE_AUTO = {
  sem_prazo: "Não há prazo a cumprir",
  nao_cliente: "Não é cliente do escritório",
  ja_cumprido: "Já foi cumprido",
  outro: "Outro motivo",
} as const;
export type MotivoDescarteAuto = keyof typeof MOTIVOS_DESCARTE_AUTO;
export const motivoDescarteValido = (v: unknown): v is MotivoDescarteAuto => typeof v === "string" && v in MOTIVOS_DESCARTE_AUTO;

/** Erro de coluna ausente (migração 20261217000100_1 ainda não aplicada): o código cai no modo "confirmar". */
export const colunaAutoAusente = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42703" || e.code === "PGRST204" || /auto_agendado|revisado_(em|por)/i.test(e.message ?? "") && /does not exist|could not find|schema cache/i.test(e.message ?? ""));
