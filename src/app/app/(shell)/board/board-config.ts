/**
 * Board: colunas, regras e vocabulário (tipos de tarefa, áreas, etapas, cores de etiqueta).
 * Módulo puro: usado pela página (servidor), pelos componentes cliente e pelas ações (_actions/board.ts).
 */

/* ---------- Prazos: etapas de trabalho de um prazo confirmado ---------- */

export type EtapaPrazo = "a_fazer" | "fazendo" | "conferir" | "esperando" | "avisar_cliente" | "concluido";
export const ETAPAS_PRAZO: { key: EtapaPrazo; label: string; opcional: boolean; dica: string }[] = [
  { key: "a_fazer", label: "A fazer", opcional: false, dica: "Prazo confirmado, ninguém começou." },
  { key: "fazendo", label: "Em andamento", opcional: false, dica: "Peça sendo preparada." },
  { key: "conferir", label: "Conferência", opcional: false, dica: "Outra pessoa confere antes de protocolar." },
  { key: "esperando", label: "Aguardando terceiro", opcional: true, dica: "Depende do cliente, de perito ou de outro escritório." },
  { key: "avisar_cliente", label: "Avisar o cliente", opcional: true, dica: "Protocolado; falta comunicar o cliente." },
  { key: "concluido", label: "Cumprido", opcional: false, dica: "Prazo cumprido. Sai do quadro depois dos dias configurados." },
];
export const ETAPA_PRAZO_KEYS = ETAPAS_PRAZO.map((e) => e.key);
export const isEtapaPrazo = (v: unknown): v is EtapaPrazo => typeof v === "string" && (ETAPA_PRAZO_KEYS as string[]).includes(v);

/* ---------- Tarefas: colunas (enum task_column no banco) ---------- */

export type TaskCol = "a_fazer" | "fazendo" | "revisao" | "feito";
export const TASK_COLS: { key: TaskCol; label: string; opcional: boolean }[] = [
  { key: "a_fazer", label: "A fazer", opcional: false },
  { key: "fazendo", label: "Em andamento", opcional: false },
  { key: "revisao", label: "Em revisão", opcional: true },
  { key: "feito", label: "Feito", opcional: false },
];
export const TASK_COL_KEYS = TASK_COLS.map((c) => c.key);
export const isTaskCol = (v: unknown): v is TaskCol => typeof v === "string" && (TASK_COL_KEYS as string[]).includes(v);

/* ---------- Processos: etapa processual ---------- */

export type EtapaProcesso = "conhecimento" | "instrucao" | "sentenca" | "recursal" | "cumprimento" | "encerrado";
/** Ordem do fluxo (as regras só sugerem avançar; "encerrado" vale de qualquer etapa). Precisa bater com processes_etapa_check. */
export const ETAPAS_PROCESSO: { key: EtapaProcesso; label: string; opcional: boolean }[] = [
  { key: "conhecimento", label: "Conhecimento", opcional: false },
  { key: "instrucao", label: "Instrução", opcional: true },
  { key: "sentenca", label: "Sentença", opcional: true },
  { key: "recursal", label: "Recurso", opcional: true },
  { key: "cumprimento", label: "Cumprimento de sentença", opcional: true },
  { key: "encerrado", label: "Encerrado", opcional: false },
];
export const ETAPA_PROCESSO_KEYS = ETAPAS_PROCESSO.map((e) => e.key);
export const isEtapaProcesso = (v: unknown): v is EtapaProcesso => typeof v === "string" && (ETAPA_PROCESSO_KEYS as string[]).includes(v);

// Áreas: fonte única em processos/areas.ts (também reexportada por processos/dados.ts).
// Import com extensão .ts: o teste em node (tests/board-semana.test.ts) carrega este arquivo direto.
export { AREAS, AREA_KEYS, areaLabel } from "../processos/areas.ts";

/* ---------- Tarefas: tipo, recorrência, etiquetas, checklist ---------- */

export const TIPOS_TAREFA: [string, string][] = [
  ["peca", "Peça ou petição"], ["diligencia", "Diligência"], ["cliente", "Cliente"], ["documento", "Documento"],
  ["administrativo", "Administrativo"], ["audiencia", "Audiência"], ["reuniao", "Reunião"],
  ["ligacao", "Ligação ou mensagem"], ["outro", "Outro"],
];
/** Tipo já escolhido ao abrir "Nova tarefa" (dá para trocar por "Sem tipo"). */
export const TIPO_PADRAO = "outro";
export const TIPO_KEYS = TIPOS_TAREFA.map(([k]) => k);
export const tipoLabel = (k?: string | null) => TIPOS_TAREFA.find(([t]) => t === k)?.[1] ?? null;

export const RECORRENCIAS: [string, string][] = [["semanal", "Toda semana"], ["quinzenal", "A cada 15 dias"], ["mensal", "Todo mês"]];
export const RECORRENCIA_KEYS = RECORRENCIAS.map(([k]) => k);

export const LABEL_COLORS = ["slate", "red", "amber", "green", "teal", "blue", "violet", "pink"] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];
export const LABEL_COLOR_NAME: Record<LabelColor, string> = {
  slate: "Cinza", red: "Vermelho", amber: "Âmbar", green: "Verde", teal: "Verde-água", blue: "Azul", violet: "Violeta", pink: "Rosa",
};
/** Classes literais (o Tailwind só gera o que aparece escrito no código). Legíveis no tema claro e no escuro. */
/* Etiquetas pastel (tokens tag-*: fundo, borda e tinta escura próprias, AA no claro e no escuro). */
export const LABEL_CLASS: Record<LabelColor, string> = {
  slate: "border-tag-stone-line bg-tag-stone text-tag-stone-ink",
  red: "border-deadline-critical-line bg-deadline-critical-bg text-danger-700",
  amber: "border-tag-amber-line bg-tag-amber text-tag-amber-ink",
  green: "border-tag-lime-line bg-tag-lime text-tag-lime-ink",
  teal: "border-tag-teal-line bg-tag-teal text-tag-teal-ink",
  blue: "border-tag-sky-line bg-tag-sky text-tag-sky-ink",
  violet: "border-tag-violet-line bg-tag-violet text-tag-violet-ink",
  pink: "border-tag-rose-line bg-tag-rose text-tag-rose-ink",
};
export const LABEL_DOT: Record<LabelColor, string> = {
  slate: "bg-slate-500", red: "bg-red-500", amber: "bg-amber-500", green: "bg-green-600",
  teal: "bg-teal-500", blue: "bg-blue-500", violet: "bg-violet-500", pink: "bg-pink-500",
};
export const isLabelColor = (v: unknown): v is LabelColor => typeof v === "string" && (LABEL_COLORS as readonly string[]).includes(v);

export const MAX_LABELS_POR_TAREFA = 5;
/** Pessoas de apoio por tarefa (tasks_apoio_ids_max_check). */
export const MAX_APOIOS = 5;
export const MAX_CHECKLIST = 30;

export type ChecklistItem = { id: string; text: string; done: boolean };
export function parseChecklist(v: unknown): ChecklistItem[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    const o = x as Partial<ChecklistItem> | null;
    if (!o || typeof o.text !== "string" || typeof o.id !== "string") return [];
    return [{ id: o.id, text: o.text, done: !!o.done }];
  }).slice(0, MAX_CHECKLIST);
}

/** Campos editáveis de uma tarefa (createTaskV2 lê do FormData; updateTaskV2 recebe este objeto). */
export type TaskInput = {
  title: string; description?: string; tipo?: string; assigned_to?: string;
  /** Legado (um apoio só). Quando `apoio_ids` vem, ele manda. */
  apoio_id?: string;
  /** Apoio: até MAX_APOIOS pessoas da equipe, diferentes do responsável. */
  apoio_ids?: string[];
  requested_by?: string;
  due_date?: string; priority?: string; process_id?: string; client_id?: string; labels?: string[]; recorrencia?: string;
};

export type Label = { id: string; name: string; color: LabelColor; archived: boolean };
export type Template = { id: string; name: string; steps: string[]; keywords: string[]; archived: boolean };

/** Modelo de checklist cujas palavras aparecem no título da tarefa (sem acento, sem caixa). */
export function sugerirModelo(titulo: string, modelos: Template[]): Template | null {
  const t = semAcento(titulo);
  if (t.trim().length < 3) return null;
  for (const m of modelos) {
    if (m.archived) continue;
    if (m.keywords.some((k) => { const kk = semAcento(k).trim(); return kk.length >= 3 && t.includes(kk); })) return m;
  }
  return null;
}

export const semAcento = (s: string | null | undefined) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/* ---------- Configuração do quadro (board_settings.config) ---------- */

export type BoardConfig = {
  prazos: { rotulos: Partial<Record<EtapaPrazo, string>>; ocultas: EtapaPrazo[] };
  tarefas: { rotulos: Partial<Record<TaskCol, string>>; ocultas: TaskCol[] };
  processos: { rotulos: Partial<Record<EtapaProcesso, string>>; ocultas: EtapaProcesso[] };
  /** Dias que um item concluído continua visível (1 a 30), contados de quando foi concluído. */
  diasNoQuadro: number;
  /** Prazo só vai para "Cumprido" depois de conferido por outra pessoa. */
  exigirConferencia: boolean;
  /** Sócios podem concluir sem a conferência (exceção). */
  sociosDispensam: boolean;
  /** Limite de itens "Em andamento" por coluna (0 = sem limite). Só avisa, não bloqueia. */
  limiteAndamento: number;
};

export const DEFAULT_CONFIG: BoardConfig = {
  prazos: { rotulos: {}, ocultas: [] },
  tarefas: { rotulos: {}, ocultas: [] },
  processos: { rotulos: {}, ocultas: [] },
  diasNoQuadro: 14,
  exigirConferencia: true,
  sociosDispensam: true,
  limiteAndamento: 0,
};

export const ROTULO_MAX = 28;

function rotulos<K extends string>(raw: unknown, keys: K[]): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const k of keys) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, ROTULO_MAX);
  }
  return out;
}
function ocultas<K extends string>(raw: unknown, permitidas: K[]): K[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((x): x is K => typeof x === "string" && (permitidas as string[]).includes(x)))];
}
const int = (v: unknown, min: number, max: number, def: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : def;

/** Colunas que podem ser ocultadas. "Conferência" só some se a regra de conferência estiver desligada. */
export function ocultaveisPrazo(exigirConferencia: boolean): EtapaPrazo[] {
  return ETAPAS_PRAZO.filter((e) => e.opcional || (e.key === "conferir" && !exigirConferencia)).map((e) => e.key);
}
export const OCULTAVEIS_TAREFA = TASK_COLS.filter((c) => c.opcional).map((c) => c.key);
export const OCULTAVEIS_PROCESSO = ETAPAS_PROCESSO.filter((c) => c.opcional).map((c) => c.key);

/** Lê o JSON salvo, aceitando valores antigos ou incompletos (sempre devolve uma configuração válida). */
export function normalizeConfig(raw: unknown): BoardConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const sec = (k: string) => ((r[k] && typeof r[k] === "object" ? r[k] : {}) as Record<string, unknown>);
  const exigir = typeof r.exigirConferencia === "boolean" ? r.exigirConferencia : DEFAULT_CONFIG.exigirConferencia;
  return {
    prazos: { rotulos: rotulos(sec("prazos").rotulos, ETAPA_PRAZO_KEYS), ocultas: ocultas(sec("prazos").ocultas, ocultaveisPrazo(exigir)) },
    tarefas: { rotulos: rotulos(sec("tarefas").rotulos, TASK_COL_KEYS), ocultas: ocultas(sec("tarefas").ocultas, OCULTAVEIS_TAREFA) },
    processos: { rotulos: rotulos(sec("processos").rotulos, ETAPA_PROCESSO_KEYS), ocultas: ocultas(sec("processos").ocultas, OCULTAVEIS_PROCESSO) },
    diasNoQuadro: int(r.diasNoQuadro, 1, 30, DEFAULT_CONFIG.diasNoQuadro),
    exigirConferencia: exigir,
    sociosDispensam: typeof r.sociosDispensam === "boolean" ? r.sociosDispensam : DEFAULT_CONFIG.sociosDispensam,
    limiteAndamento: int(r.limiteAndamento, 0, 50, DEFAULT_CONFIG.limiteAndamento),
  };
}

export const labelEtapaPrazo = (cfg: BoardConfig, k: EtapaPrazo) => cfg.prazos.rotulos[k] ?? ETAPAS_PRAZO.find((e) => e.key === k)!.label;
export const labelTaskCol = (cfg: BoardConfig, k: TaskCol) => cfg.tarefas.rotulos[k] ?? TASK_COLS.find((e) => e.key === k)!.label;
export const labelEtapaProcesso = (cfg: BoardConfig, k: EtapaProcesso) => cfg.processos.rotulos[k] ?? ETAPAS_PROCESSO.find((e) => e.key === k)!.label;

/** Etapas visíveis (na ordem), já com o rótulo do escritório. */
export function colunasPrazo(cfg: BoardConfig) {
  return ETAPAS_PRAZO.filter((e) => !cfg.prazos.ocultas.includes(e.key)).map((e) => ({ key: e.key, label: labelEtapaPrazo(cfg, e.key) }));
}
export function colunasTarefa(cfg: BoardConfig) {
  return TASK_COLS.filter((e) => !cfg.tarefas.ocultas.includes(e.key)).map((e) => ({ key: e.key, label: labelTaskCol(cfg, e.key) }));
}
export function colunasProcesso(cfg: BoardConfig) {
  return ETAPAS_PROCESSO.filter((e) => !cfg.processos.ocultas.includes(e.key)).map((e) => ({ key: e.key, label: labelEtapaProcesso(cfg, e.key) }));
}

/* ---------- Regra de conferência (espelha o gatilho deadlines_regras no banco) ---------- */

export type ConferenciaInput = {
  exigir: boolean; sociosDispensam: boolean; souSocio: boolean; equipeDeUm: boolean;
  conferidoPor: string | null; enviadoPor: string | null; responsavel: string | null;
  /** Permissão "board.protocolar_direto": vale a mesma exceção dos sócios (com "Sócios dispensam" ligado). */
  protocolarDireto?: boolean;
};
/** Pode concluir? Devolve null se pode ou a frase que explica o motivo. */
export function bloqueioConclusao(i: ConferenciaInput): string | null {
  if (!i.exigir) return i.souSocio ? null : "Só sócios marcam prazo como cumprido.";
  if ((i.souSocio || i.protocolarDireto) && i.sociosDispensam) return null;
  if (i.equipeDeUm) return null;
  if (!i.conferidoPor) return "Falta a conferência. Mova para a coluna de conferência e peça para outra pessoa conferir.";
  if (i.conferidoPor === i.enviadoPor || i.conferidoPor === i.responsavel) return "A conferência precisa ser feita por outra pessoa, não por quem fez o trabalho.";
  return null;
}
/** Quem pode conferir (além da permissão "board.conferir"): qualquer membro diferente de quem enviou e do responsável (ou o único membro). */
export function podeConferir(userId: string, enviadoPor: string | null, responsavel: string | null, equipeDeUm: boolean) {
  if (equipeDeUm) return true;
  return userId !== enviadoPor && userId !== responsavel;
}

/* ---------- Sugestão de etapa processual (regras; nunca move sozinho) ---------- */

export type PubResumo = { tipo_documento?: string | null; classe?: string | null; ai_ato?: string | null; ai_title?: string | null; ai_summary?: string | null; data?: string | null };
/** `ia`: lida com IA (processes.etapa_sugerida), com o trecho literal da publicação; sem `ia`: regra local. */
export type SugestaoEtapa = {
  etapa: EtapaProcesso; motivo: string; trecho?: string | null; ia?: boolean;
  /** Publicação que embasa a sugestão: data (AAAA-MM-DD) e um resumo curto. */
  fonte?: { data: string | null; resumo: string | null } | null;
};

/**
 * Sugestão a mostrar: a da IA (gravada no processo) tem prioridade sobre a das regras.
 * Nunca sugere a etapa atual nem a que foi dispensada em "Agora não".
 */
export function sugestaoFinal(
  atual: EtapaProcesso, ignorada: unknown,
  ia: { etapa: unknown; motivo: unknown; trecho: unknown },
  regra: SugestaoEtapa | null,
): SugestaoEtapa | null {
  if (isEtapaProcesso(ia.etapa) && ia.etapa !== atual && ia.etapa !== ignorada) {
    const bruto = typeof ia.motivo === "string" && ia.motivo.trim() ? ia.motivo.trim() : "A leitura das publicações indica outra etapa.";
    // a leitura com IA grava "motivo (publicação de dd/mm/aaaa)": a data vira a fonte
    const m = /\s*\(publica[çc][ãa]o de (\d{2})\/(\d{2})\/(\d{4})\)\.?\s*$/i.exec(bruto);
    const trecho = typeof ia.trecho === "string" && ia.trecho.trim() ? ia.trecho : null;
    return {
      etapa: ia.etapa, ia: true, motivo: (m ? bruto.slice(0, m.index).trim() : "") || bruto, trecho,
      fonte: m || trecho ? { data: m ? `${m[3]}-${m[2]}-${m[1]}` : null, resumo: trecho } : null,
    };
  }
  return regra && regra.etapa !== atual && regra.etapa !== ignorada ? regra : null;
}

const RE_CUMPRIMENTO = /cumprimento de senten|execu[cç][aã]o (de t[ií]tulo|fiscal|de alimentos|contra a fazenda)|\bexecu[cç][aã]o\b/;
const RE_RECURSAL = /apela[cç][aã]o|agravo|recurso (especial|extraordin|ordin|inominado)|embargos de diverg|recurso de revista|\bac[oó]rd[aã]o\b/;
const RE_ENCERRADO = /arquivem-se|arquive-se|baixa definitiva|arquivamento definitivo|remessa ao arquivo|extin[cç][aã]o da execu[cç][aã]o/;

const RE_SENTENCA = /\bsenten[cç]a\b|julgo (parcialmente )?(im)?procedente|julgo extint|resolvo o m[eé]rito/;
const RE_INSTRUCAO = /audi[eê]ncia de instru[cç][aã]o|instru[cç][aã]o e julgamento|per[ií]cia|laudo pericial|especifica[cç][aã]o de provas|especifiquem as provas|produ[cç][aã]o de prova|oitiva de testemunha/;

/** Posição da etapa no fluxo (as regras só sugerem avançar). */
export const ordemEtapa = (e: EtapaProcesso) => ETAPA_PROCESSO_KEYS.indexOf(e);
const antesDe = (atual: EtapaProcesso, alvo: EtapaProcesso) => ordemEtapa(atual) < ordemEtapa(alvo);

/**
 * Sugere a etapa a partir da classe do processo e das publicações mais recentes (a primeira é a mais nova).
 * Só sugere; quem decide é o advogado. Devolve null se não houver sinal claro ou se já está na etapa.
 * As regras só sugerem avançar no fluxo ("encerrado" vale de qualquer etapa) e citam a publicação usada (`fonte`).
 */
export function sugerirEtapa(atual: EtapaProcesso, classe: string | null | undefined, pubs: PubResumo[]): SugestaoEtapa | null {
  const recentes = pubs.slice(0, 3);
  for (const p of recentes) {
    // as expressões aceitam a grafia com e sem acento; basta baixar a caixa
    const txt = [p.tipo_documento, p.ai_ato, p.ai_title, p.ai_summary].filter(Boolean).join(" ").toLowerCase();
    const quando = p.data ? ` (publicação de ${p.data.slice(0, 10).split("-").reverse().join("/")})` : "";
    const resumo = String(p.ai_summary || p.ai_title || p.ai_ato || p.tipo_documento || "").replace(/\s+/g, " ").trim().slice(0, 240) || null;
    const fonte = { data: p.data ? p.data.slice(0, 10) : null, resumo };
    if (RE_ENCERRADO.test(txt) && atual !== "encerrado") return { etapa: "encerrado", motivo: `Uma publicação recente fala em arquivamento ou baixa${quando}.`, fonte };
    const cls = (p.classe ?? "").toLowerCase();
    if (RE_CUMPRIMENTO.test(cls) && antesDe(atual, "cumprimento")) return { etapa: "cumprimento", motivo: `Classe na publicação: ${p.classe}${quando}.`, fonte };
    if (RE_RECURSAL.test(`${cls} ${txt}`) && antesDe(atual, "recursal")) return { etapa: "recursal", motivo: `Há recurso ou acórdão na publicação${quando}.`, fonte };
    if (RE_SENTENCA.test(txt.replace(/cumprimento de senten[cç]a/g, "")) && antesDe(atual, "sentenca")) return { etapa: "sentenca", motivo: `A publicação traz sentença${quando}.`, fonte };
    if (RE_INSTRUCAO.test(txt) && antesDe(atual, "instrucao")) return { etapa: "instrucao", motivo: `A publicação trata de provas ou de audiência de instrução${quando}.`, fonte };
  }
  const c = (classe ?? "").toLowerCase();
  if (RE_CUMPRIMENTO.test(c) && antesDe(atual, "recursal")) return { etapa: "cumprimento", motivo: `Classe do processo: ${classe}.` };
  if (RE_RECURSAL.test(c) && antesDe(atual, "recursal")) return { etapa: "recursal", motivo: `Classe do processo: ${classe}.` };
  return null;
}

/* ---------- Datas dos filtros ---------- */

/**
 * Semana de calendário (segunda a domingo) que contém `hoje` (AAAA-MM-DD, já no fuso de São Paulo: use hojeBR()).
 * Usada em "Vence esta semana".
 */
export function semanaAtual(hoje: string): { de: string; ate: string } {
  const [y, m, d] = hoje.split("-").map(Number);
  const dia = Date.UTC(y, m - 1, d);
  const desdeSegunda = (new Date(dia).getUTCDay() + 6) % 7; // 0 = segunda … 6 = domingo
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  const ini = dia - desdeSegunda * 86_400_000;
  return { de: iso(ini), ate: iso(ini + 6 * 86_400_000) };
}

/** Data AAAA-MM-DD válida (ou null). */
export function isoValida(v: string | null | undefined): string | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [y, m, d] = v.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? v : null;
}
