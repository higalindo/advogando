/**
 * Fluxos de trabalho por tipo de ato (item 3.2) — regras puras, sem banco.
 *
 * Um modelo de fluxo diz: "quando um prazo de CONTESTAÇÃO for confirmado, crie estas tarefas no Board".
 * Cada passo tem título, responsável (quem cuida do prazo, quem confirmou ou uma pessoa fixa), data
 * relativa ao vencimento em dias úteis (D-5 minutar, D-2 revisar, D-1 protocolar), coluna e checklist.
 *
 * Regras:
 *  - O tipo do ato sai do título do prazo e da leitura da publicação (ai_ato / ai_providencia), com as
 *    mesmas palavras que a IA e o motor de prazos usam ("Contestação", "Apelação", "Réplica"...).
 *  - A categoria da publicação (sentença, decisão, acórdão...) pode restringir o gatilho.
 *  - Vale um modelo por prazo: o mais específico (tipo do ato + categoria > só tipo > qualquer prazo).
 *  - Dias úteis: não contam sábado, domingo e feriados do tribunal. O recesso (20/12 a 20/01) CONTA:
 *    ele suspende o prazo, não o trabalho do escritório.
 *  - Data que cairia no passado (prazo curto) vira hoje, com aviso na descrição da tarefa.
 *
 * Usado pela tela Escritório › Fluxos de trabalho, pela confirmação do prazo (src/lib/fluxos-servidor.ts)
 * e pelo Board. Testado em tests/fluxos.test.ts.
 */
import { fromISO, toISO } from "./prazos.ts";

/* ---------------------------------------------------------------------
 * Tipos de ato (gatilho)
 * ------------------------------------------------------------------- */

export type TipoAto =
  | "contestacao" | "replica" | "recurso" | "contrarrazoes" | "embargos_declaracao"
  | "manifestacao" | "emenda" | "cumprimento" | "alegacoes_finais";

/**
 * Ordem importa: o primeiro que casar vale. "Contrarrazões de apelação" é contrarrazões (não recurso);
 * "Réplica à contestação" é réplica (não contestação); embargos de declaração vêm antes de recurso.
 */
export const TIPOS_ATO: { key: TipoAto; label: string; exemplos: string; padrao: RegExp }[] = [
  { key: "contrarrazoes", label: "Contrarrazões", exemplos: "contrarrazões de apelação, contraminuta de agravo", padrao: /\bcontra[\s-]?(razo|razoe|minuta)|\bcontrarraz/ },
  { key: "embargos_declaracao", label: "Embargos de declaração", exemplos: "embargos de declaração, declaratórios", padrao: /\bembargos? (de )?declara|\bdeclaratorios?\b/ },
  { key: "replica", label: "Réplica", exemplos: "réplica, impugnação à contestação", padrao: /\breplica\b|\bimpugna\w* (a|da|à) contesta/ },
  { key: "contestacao", label: "Contestação", exemplos: "contestação, defesa, resposta do réu", padrao: /\bcontesta|\bresposta (do reu|a acao)|\bapresentar defesa\b/ },
  { key: "alegacoes_finais", label: "Alegações finais", exemplos: "alegações finais, memoriais", padrao: /\balegacoes finais\b|\bmemoriais\b|\brazoes finais\b/ },
  { key: "recurso", label: "Recurso", exemplos: "apelação, agravo, recurso especial, recurso inominado", padrao: /\bapela|\bagravo|\brecurso|\bembargos (infringentes|de divergencia)/ },
  { key: "emenda", label: "Emenda à inicial", exemplos: "emendar a inicial, juntar documento indispensável", padrao: /\bemend\w* (a |da )?(peticao )?inicial|\bemenda\b/ },
  { key: "cumprimento", label: "Pagamento ou cumprimento", exemplos: "pagar, depositar, cumprir a obrigação", padrao: /\bpagamento|\bpagar\b|\bdeposit|\bcumprimento|\bcumprir\b|\brecolher custas|\bpreparo\b/ },
  { key: "manifestacao", label: "Manifestação", exemplos: "manifestar-se, falar nos autos, especificar provas, vista", padrao: /\bmanifest|\bfalar (nos autos|sobre)|\bespecifi\w* (as )?provas|\bvista\b|\bciencia e manifesta|\bimpugn/ },
];
export const TIPO_ATO_KEYS = TIPOS_ATO.map((t) => t.key);
export const isTipoAto = (v: unknown): v is TipoAto => typeof v === "string" && (TIPO_ATO_KEYS as string[]).includes(v);
export const tipoAtoLabel = (k: string | null | undefined) => TIPOS_ATO.find((t) => t.key === k)?.label ?? null;

export type GatilhoAto = TipoAto | "qualquer";
export const isGatilhoAto = (v: unknown): v is GatilhoAto => v === "qualquer" || isTipoAto(v);

/** Categorias da publicação (as finas que a IA e o pré-classificador gravam) que podem restringir o gatilho. */
export const CATEGORIAS_GATILHO: { key: string; label: string }[] = [
  { key: "sentenca", label: "Sentença" },
  { key: "decisao", label: "Decisão" },
  { key: "acordao", label: "Acórdão" },
  { key: "despacho", label: "Despacho" },
  { key: "citacao", label: "Citação" },
  { key: "edital", label: "Edital" },
];
export const isCategoriaGatilho = (v: unknown): v is string => typeof v === "string" && CATEGORIAS_GATILHO.some((c) => c.key === v);
export const categoriaGatilhoLabel = (k: string | null | undefined) => CATEGORIAS_GATILHO.find((c) => c.key === k)?.label ?? null;

const semAcento = (s: string | null | undefined) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Tipo do ato a partir dos textos, na ordem dada (título do prazo, ato lido pela IA, providência).
 * O primeiro texto que casar com algum tipo decide. null = não deu para dizer.
 */
export function classificarAto(...textos: (string | null | undefined)[]): TipoAto | null {
  for (const t of textos) {
    const s = semAcento(t).replace(/\s+/g, " ").trim();
    if (s.length < 3) continue;
    for (const tipo of TIPOS_ATO) if (tipo.padrao.test(s)) return tipo.key;
  }
  return null;
}

/* ---------------------------------------------------------------------
 * Modelo e passos
 * ------------------------------------------------------------------- */

export type ResponsavelPasso = "prazo" | "confirmou" | "pessoa";
export const RESPONSAVEIS: { key: ResponsavelPasso; label: string }[] = [
  { key: "prazo", label: "Quem cuida do prazo" },
  { key: "confirmou", label: "Quem confirmou o prazo" },
  { key: "pessoa", label: "Uma pessoa fixa" },
];
/** Colunas em que a tarefa pode nascer ("Feito" não faz sentido). */
export type ColunaPasso = "a_fazer" | "fazendo" | "revisao";
export const COLUNAS_PASSO: ColunaPasso[] = ["a_fazer", "fazendo", "revisao"];
export type Ancora = "fim" | "meta";
export const ANCORAS: { key: Ancora; label: string; dica: string }[] = [
  { key: "fim", label: "Vencimento (data fatal)", dica: "D-1 é o dia útil antes da data fatal." },
  { key: "meta", label: "Meta interna", dica: "D-1 é o dia útil antes da meta interna do escritório." },
];

export type PassoFluxo = {
  titulo: string;
  /** Dias úteis em relação à âncora: -5 = cinco dias úteis antes; 0 = no dia; 1 = um dia útil depois. */
  dias: number;
  responsavel: ResponsavelPasso;
  /** Só quando responsavel = "pessoa". */
  pessoa: string | null;
  coluna: ColunaPasso;
  checklist: string[];
  prioridade: "normal" | "alta";
};

export type ModeloFluxo = {
  id: string | null;
  nome: string;
  ativo: boolean;
  gatilhoAto: GatilhoAto;
  gatilhoCategoria: string | null;
  ancora: Ancora;
  passos: PassoFluxo[];
  /** Chave do modelo sugerido de onde veio (null = criado pelo escritório). */
  sugestaoKey: string | null;
};

export const LIMITES = { nome: [2, 80], titulo: [2, 120], passos: 12, checklist: 20, itemChecklist: 200, diasMin: -60, diasMax: 30 } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const texto = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** Lê um passo gravado (jsonb), aceitando valores antigos ou incompletos. null = inaproveitável. */
export function lerPasso(raw: unknown): PassoFluxo | null {
  const o = obj(raw);
  const titulo = texto(o.titulo).slice(0, LIMITES.titulo[1]);
  if (titulo.length < LIMITES.titulo[0]) return null;
  const d = typeof o.dias === "number" ? o.dias : Number(o.dias);
  const dias = Number.isFinite(d) ? Math.max(LIMITES.diasMin, Math.min(LIMITES.diasMax, Math.trunc(d))) : 0;
  const responsavel: ResponsavelPasso = o.responsavel === "confirmou" || o.responsavel === "pessoa" ? o.responsavel : "prazo";
  const pessoa = responsavel === "pessoa" && typeof o.pessoa === "string" && UUID.test(o.pessoa) ? o.pessoa.toLowerCase() : null;
  const coluna: ColunaPasso = (COLUNAS_PASSO as unknown[]).includes(o.coluna) ? (o.coluna as ColunaPasso) : "a_fazer";
  const checklist = (Array.isArray(o.checklist) ? o.checklist : [])
    .map((x) => texto(x).slice(0, LIMITES.itemChecklist)).filter(Boolean).slice(0, LIMITES.checklist);
  return { titulo, dias, responsavel: pessoa || responsavel !== "pessoa" ? responsavel : "prazo", pessoa, coluna, checklist, prioridade: o.prioridade === "alta" ? "alta" : "normal" };
}

/** Lê uma linha de fluxo_modelos. */
export function lerModelo(row: unknown): ModeloFluxo {
  const r = obj(row);
  const passos = (Array.isArray(r.passos) ? r.passos : []).map(lerPasso).filter((p): p is PassoFluxo => !!p).slice(0, LIMITES.passos);
  return {
    id: typeof r.id === "string" ? r.id : null,
    nome: texto(r.nome).slice(0, LIMITES.nome[1]) || "Fluxo sem nome",
    ativo: r.ativo === true,
    gatilhoAto: isGatilhoAto(r.gatilho_ato) ? r.gatilho_ato : "qualquer",
    gatilhoCategoria: isCategoriaGatilho(r.gatilho_categoria) ? (r.gatilho_categoria as string) : null,
    ancora: r.ancora === "meta" ? "meta" : "fim",
    passos,
    sugestaoKey: typeof r.sugestao_key === "string" && r.sugestao_key ? r.sugestao_key : null,
  };
}

export type ErroValidacao = { ok: false; error: string; field?: string };

/**
 * Valida o que veio da tela. Mensagens prontas para mostrar. `membros`: ids da equipe (para "pessoa fixa").
 */
export function validarModelo(input: unknown, membros: string[]): { ok: true; modelo: Omit<ModeloFluxo, "id" | "sugestaoKey"> } | ErroValidacao {
  const o = obj(input);
  const nome = texto(o.nome);
  if (nome.length < LIMITES.nome[0]) return { ok: false, error: "Dê um nome ao fluxo, como \"Contestação\".", field: "nome" };
  if (nome.length > LIMITES.nome[1]) return { ok: false, error: `Nome com até ${LIMITES.nome[1]} letras.`, field: "nome" };
  if (!isGatilhoAto(o.gatilhoAto)) return { ok: false, error: "Escolha o tipo de prazo que dispara o fluxo.", field: "gatilhoAto" };
  const cat = o.gatilhoCategoria === "" || o.gatilhoCategoria == null ? null : o.gatilhoCategoria;
  if (cat !== null && !isCategoriaGatilho(cat)) return { ok: false, error: "Escolha a categoria da publicação ou \"Qualquer\".", field: "gatilhoCategoria" };
  const ancora: Ancora = o.ancora === "meta" ? "meta" : "fim";
  const brutos = Array.isArray(o.passos) ? o.passos : [];
  if (brutos.length === 0) return { ok: false, error: "Inclua pelo menos uma tarefa.", field: "passos" };
  if (brutos.length > LIMITES.passos) return { ok: false, error: `Até ${LIMITES.passos} tarefas por fluxo.`, field: "passos" };
  const equipe = new Set(membros.map((m) => m.toLowerCase()));
  const passos: PassoFluxo[] = [];
  for (let i = 0; i < brutos.length; i++) {
    const b = obj(brutos[i]);
    const n = i + 1;
    const titulo = texto(b.titulo);
    if (titulo.length < LIMITES.titulo[0]) return { ok: false, error: `Tarefa ${n}: diga o que precisa ser feito.`, field: `passo-${i}-titulo` };
    if (titulo.length > LIMITES.titulo[1]) return { ok: false, error: `Tarefa ${n}: título com até ${LIMITES.titulo[1]} letras.`, field: `passo-${i}-titulo` };
    const d = typeof b.dias === "number" ? b.dias : Number(String(b.dias ?? "").replace(",", "."));
    if (!Number.isInteger(d)) return { ok: false, error: `Tarefa ${n}: informe os dias úteis como número inteiro (ex.: -5).`, field: `passo-${i}-dias` };
    if (d < LIMITES.diasMin || d > LIMITES.diasMax) return { ok: false, error: `Tarefa ${n}: use de ${LIMITES.diasMin} a +${LIMITES.diasMax} dias úteis.`, field: `passo-${i}-dias` };
    const responsavel = b.responsavel;
    if (responsavel !== "prazo" && responsavel !== "confirmou" && responsavel !== "pessoa") return { ok: false, error: `Tarefa ${n}: escolha o responsável.`, field: `passo-${i}-responsavel` };
    let pessoa: string | null = null;
    if (responsavel === "pessoa") {
      pessoa = typeof b.pessoa === "string" ? b.pessoa.toLowerCase() : "";
      if (!pessoa || !equipe.has(pessoa)) return { ok: false, error: `Tarefa ${n}: escolha uma pessoa da equipe.`, field: `passo-${i}-pessoa` };
    }
    if (!(COLUNAS_PASSO as unknown[]).includes(b.coluna)) return { ok: false, error: `Tarefa ${n}: escolha a coluna do Board.`, field: `passo-${i}-coluna` };
    const itens = (Array.isArray(b.checklist) ? b.checklist : typeof b.checklist === "string" ? b.checklist.split(/\r?\n/) : [])
      .map((x) => texto(x).replace(/^[-*•]\s*/, "")).filter(Boolean);
    if (itens.length > LIMITES.checklist) return { ok: false, error: `Tarefa ${n}: até ${LIMITES.checklist} itens no checklist.`, field: `passo-${i}-checklist` };
    if (itens.some((x) => x.length > LIMITES.itemChecklist)) return { ok: false, error: `Tarefa ${n}: cada item do checklist com até ${LIMITES.itemChecklist} letras.`, field: `passo-${i}-checklist` };
    passos.push({ titulo, dias: d, responsavel, pessoa, coluna: b.coluna as ColunaPasso, checklist: itens, prioridade: b.prioridade === "alta" ? "alta" : "normal" });
  }
  return { ok: true, modelo: { nome, ativo: o.ativo === true, gatilhoAto: o.gatilhoAto, gatilhoCategoria: cat as string | null, ancora, passos } };
}

/** Linha para gravar em fluxo_modelos (sem office_id e autoria). */
export function linhaDoModelo(m: Omit<ModeloFluxo, "id">) {
  return {
    nome: m.nome, ativo: m.ativo, gatilho_ato: m.gatilhoAto, gatilho_categoria: m.gatilhoCategoria, ancora: m.ancora,
    passos: m.passos.map((p) => ({ ...p, pessoa: p.responsavel === "pessoa" ? p.pessoa : null })),
    sugestao_key: m.sugestaoKey,
  };
}

/** Frase do gatilho: "Prazo de Contestação confirmado (publicação: Decisão)". */
export function descreverGatilho(m: Pick<ModeloFluxo, "gatilhoAto" | "gatilhoCategoria">): string {
  const ato = m.gatilhoAto === "qualquer" ? "Qualquer prazo confirmado" : `Prazo de ${tipoAtoLabel(m.gatilhoAto)} confirmado`;
  const cat = categoriaGatilhoLabel(m.gatilhoCategoria);
  return cat ? `${ato}, vindo de ${cat.toLowerCase()}` : ato;
}

/** "5 dias úteis antes do vencimento", "No dia da meta interna", "1 dia útil depois do vencimento". */
export function rotuloDias(dias: number, ancora: Ancora = "fim"): string {
  const alvo = ancora === "meta" ? "da meta interna" : "do vencimento";
  if (dias === 0) return `No dia ${alvo}`;
  const n = Math.abs(dias);
  return `${n} ${n === 1 ? "dia útil" : "dias úteis"} ${dias < 0 ? "antes" : "depois"} ${alvo}`;
}
/** Forma curta para o cartão: D-5, D0, D+1. */
export const rotuloCurto = (dias: number) => (dias === 0 ? "D0" : dias < 0 ? `D${dias}` : `D+${dias}`);

/**
 * Modelo que vale para o prazo: só os ligados; casa o tipo do ato e (se houver) a categoria da publicação.
 * Mais específico ganha; empate fica com o primeiro da lista (a tela e o servidor ordenam por criação).
 */
export function escolherModelo<M extends Pick<ModeloFluxo, "ativo" | "gatilhoAto" | "gatilhoCategoria" | "passos">>(
  modelos: M[], prazo: { ato: TipoAto | null; categoria: string | null | undefined },
): M | null {
  let melhor: M | null = null;
  let pontos = -1;
  for (const m of modelos) {
    if (!m.ativo || m.passos.length === 0) continue;
    if (m.gatilhoAto !== "qualquer" && m.gatilhoAto !== prazo.ato) continue;
    if (m.gatilhoCategoria && m.gatilhoCategoria !== (prazo.categoria ?? null)) continue;
    const p = (m.gatilhoAto !== "qualquer" ? 2 : 0) + (m.gatilhoCategoria ? 1 : 0);
    if (p > pontos) { melhor = m; pontos = p; }
  }
  return melhor;
}

/* ---------------------------------------------------------------------
 * Datas em dias úteis
 * ------------------------------------------------------------------- */

const DIA = 86_400_000;

/** Dia útil para o trabalho do escritório: não é sábado, domingo nem feriado da lista. */
export function ehDiaUtil(iso: string, feriados: Set<string>): boolean {
  const d = fromISO(iso);
  const dow = d.getUTCDay();
  return dow !== 0 && dow !== 6 && !feriados.has(iso);
}

/**
 * Soma `n` dias úteis a `baseISO` (negativo volta). Com n = 0: a própria data se for útil;
 * senão, o dia útil anterior (a tarefa não pode ficar para depois da âncora).
 */
export function somarDiasUteis(baseISO: string, n: number, feriados: Set<string>): string {
  let d = fromISO(baseISO);
  if (n === 0) {
    for (let guarda = 0; guarda < 30 && !ehDiaUtil(toISO(d), feriados); guarda++) d = new Date(d.getTime() - DIA);
    return toISO(d);
  }
  const passo = n < 0 ? -DIA : DIA;
  let faltam = Math.abs(n);
  for (let guarda = 0; faltam > 0 && guarda < 400; guarda++) {
    d = new Date(d.getTime() + passo);
    if (ehDiaUtil(toISO(d), feriados)) faltam--;
  }
  return toISO(d);
}

/**
 * Data da tarefa: âncora ± dias úteis. Se cair antes de hoje, vai para o primeiro dia útil a partir de hoje
 * (`antecipada`), sem passar do vencimento: com a âncora entre hoje e esse dia útil (prazo num feriado,
 * confirmado no plantão), fica hoje mesmo.
 */
export function dataDoPasso(ancoraISO: string, dias: number, feriados: Set<string>, hoje: string): { data: string; antecipada: boolean } {
  const data = somarDiasUteis(ancoraISO, dias, feriados);
  if (data >= hoje) return { data, antecipada: false };
  let d = fromISO(hoje);
  for (let guarda = 0; guarda < 30 && !ehDiaUtil(toISO(d), feriados); guarda++) d = new Date(d.getTime() + DIA);
  const util = toISO(d);
  return { data: ancoraISO >= hoje && util > ancoraISO ? hoje : util, antecipada: true };
}

/** Data de referência do fluxo: vencimento ou meta interna (sem meta, o vencimento). */
export const dataAncora = (ancora: Ancora, prazo: { dataFim: string; metaInterna?: string | null }) =>
  ancora === "meta" && prazo.metaInterna ? prazo.metaInterna : prazo.dataFim;

/* ---------------------------------------------------------------------
 * Montagem das tarefas
 * ------------------------------------------------------------------- */

export type PrazoParaFluxo = {
  id: string;
  titulo: string;
  dataFim: string;
  metaInterna: string | null;
  responsavel: string | null;
  confirmadoPor: string | null;
  processId: string | null;
};

export type TarefaMontada = {
  passo: number;
  dias: number;
  title: string;
  description: string;
  due_date: string;
  assigned_to: string | null;
  col: ColunaPasso;
  priority: "normal" | "alta";
  tipo: string;
  checklist: { id: string; text: string; done: boolean }[];
  process_id: string | null;
  position: number;
};

const dmy = (iso: string) => iso.split("-").reverse().join("/");

/** Quem fica com a tarefa. Sempre alguém da equipe, ou null (sem responsável). */
export function responsavelDoPasso(p: Pick<PassoFluxo, "responsavel" | "pessoa">, prazo: Pick<PrazoParaFluxo, "responsavel" | "confirmadoPor">, membros: Set<string>): string | null {
  const ok = (id: string | null | undefined) => (id && membros.has(id) ? id : null);
  if (p.responsavel === "pessoa") return ok(p.pessoa) ?? ok(prazo.responsavel) ?? ok(prazo.confirmadoPor);
  if (p.responsavel === "confirmou") return ok(prazo.confirmadoPor) ?? ok(prazo.responsavel);
  return ok(prazo.responsavel) ?? ok(prazo.confirmadoPor);
}

/** Tipo da tarefa no Board: peça para minutar/revisar/protocolar; cliente/documento quando o título diz. */
export function tipoDaTarefa(titulo: string): string {
  const t = semAcento(titulo);
  if (/\bcliente\b|\bligar\b|\bavisar\b/.test(t)) return "cliente";
  if (/\bdocumento|\bprocuracao|\bguia\b|\bcustas\b|\bpreparo\b/.test(t)) return "documento";
  if (/\bminut|\brevis|\bprotocol|\belabor|\bredig|\bpeca\b|\bpeticao/.test(t)) return "peca";
  return "outro";
}

/**
 * Tarefas de um fluxo para um prazo confirmado. Pura: o servidor grava o resultado.
 * `agora` (ms) ordena as tarefas no quadro na ordem dos passos.
 */
export function montarTarefas(i: {
  modelo: Pick<ModeloFluxo, "nome" | "ancora" | "passos">;
  prazo: PrazoParaFluxo;
  membros: Iterable<string>;
  feriados: Set<string>;
  hoje: string;
  agora: number;
}): TarefaMontada[] {
  const equipe = new Set(i.membros);
  const ancora = dataAncora(i.modelo.ancora, i.prazo);
  const ancoraUsada: Ancora = i.modelo.ancora === "meta" && i.prazo.metaInterna ? "meta" : "fim";
  return i.modelo.passos.map((p, n) => {
    const { data, antecipada } = dataDoPasso(ancora, p.dias, i.feriados, i.hoje);
    const linhas = [
      `Criada pelo fluxo "${i.modelo.nome}" ao confirmar o prazo "${i.prazo.titulo}" (vence em ${dmy(i.prazo.dataFim)}).`,
      `Data da tarefa: ${rotuloCurto(p.dias)}, ${rotuloDias(p.dias, ancoraUsada)}.`,
      antecipada ? `A conta dava ${dmy(somarDiasUteis(ancora, p.dias, i.feriados))}, que já passou: a tarefa ficou para hoje.` : null,
      `Prazo no Board: /app/board?tab=prazos&card=d.${i.prazo.id}`,
    ].filter(Boolean);
    return {
      passo: n,
      dias: p.dias,
      title: p.titulo,
      description: linhas.join("\n"),
      due_date: data,
      assigned_to: responsavelDoPasso(p, i.prazo, equipe),
      col: p.coluna,
      priority: p.prioridade,
      tipo: tipoDaTarefa(p.titulo),
      checklist: p.checklist.map((text, k) => ({ id: `fluxo-${n + 1}-${k + 1}`, text, done: false })),
      process_id: i.prazo.processId,
      position: i.agora + n,
    };
  });
}

/**
 * Novas datas das tarefas ainda abertas quando o prazo muda (reajuste). Concluídas ficam como estão.
 * Devolve só as que mudam.
 */
export function reajustarDatas(i: {
  tarefas: { id: string; dias: number; due: string | null; concluida: boolean }[];
  ancora: Ancora;
  prazo: { dataFim: string; metaInterna?: string | null };
  feriados: Set<string>;
  hoje: string;
}): { id: string; de: string | null; para: string }[] {
  const base = dataAncora(i.ancora, i.prazo);
  const out: { id: string; de: string | null; para: string }[] = [];
  for (const t of i.tarefas) {
    if (t.concluida) continue;
    const { data } = dataDoPasso(base, t.dias, i.feriados, i.hoje);
    if (data !== t.due) out.push({ id: t.id, de: t.due, para: data });
  }
  return out;
}

/* ---------------------------------------------------------------------
 * Modelos sugeridos (vêm desligados)
 * ------------------------------------------------------------------- */

const passo = (titulo: string, dias: number, extra: Partial<PassoFluxo> = {}): PassoFluxo => ({
  titulo, dias, responsavel: "prazo", pessoa: null, coluna: "a_fazer", checklist: [], prioridade: "normal", ...extra,
});

export const MODELOS_SUGERIDOS: (Omit<ModeloFluxo, "id" | "ativo"> & { sugestaoKey: string; resumo: string })[] = [
  {
    sugestaoKey: "contestacao", nome: "Contestação", gatilhoAto: "contestacao", gatilhoCategoria: null, ancora: "fim",
    resumo: "Pede os documentos ao cliente, minuta, revisa e protocola um dia antes do vencimento.",
    passos: [
      passo("Pedir documentos e informações ao cliente", -8, { checklist: ["Procuração e documentos pessoais", "Versão do cliente sobre os fatos", "Provas que o cliente tem (contratos, conversas, recibos)"] }),
      passo("Minutar a contestação", -5, { checklist: ["Preliminares", "Mérito: impugnar fato por fato", "Impugnar os documentos do autor", "Pedido de provas", "Reconvenção? (avaliar)"] }),
      passo("Revisar a contestação", -2, { responsavel: "confirmou", coluna: "revisao", checklist: ["Conferir prazo e tempestividade", "Conferir pedidos e documentos anexos"] }),
      passo("Protocolar a contestação", -1, { prioridade: "alta", checklist: ["Anexos em PDF pesquisável", "Protocolar no sistema do tribunal", "Salvar o comprovante no processo"] }),
    ],
  },
  {
    sugestaoKey: "recurso", nome: "Recurso (apelação, agravo)", gatilhoAto: "recurso", gatilhoCategoria: null, ancora: "fim",
    resumo: "Analisa a decisão, confere o preparo, minuta, revisa e protocola um dia antes.",
    passos: [
      passo("Analisar a decisão e decidir se recorre", -10, { responsavel: "confirmou", checklist: ["Pontos a atacar", "Conversar com o cliente sobre custos e chances"] }),
      passo("Emitir e pagar a guia do preparo", -6, { checklist: ["Valor do preparo e porte de remessa", "Guia paga e comprovante salvo"] }),
      passo("Minutar o recurso", -5, { checklist: ["Tempestividade e preparo", "Razões do recurso", "Pedido de efeito suspensivo? (avaliar)"] }),
      passo("Revisar o recurso", -2, { responsavel: "confirmou", coluna: "revisao" }),
      passo("Protocolar o recurso", -1, { prioridade: "alta", checklist: ["Juntar a guia e o comprovante do preparo", "Protocolar no sistema do tribunal", "Salvar o comprovante no processo"] }),
    ],
  },
  {
    sugestaoKey: "replica", nome: "Réplica", gatilhoAto: "replica", gatilhoCategoria: null, ancora: "fim",
    resumo: "Lê a contestação, minuta, revisa e protocola um dia antes.",
    passos: [
      passo("Ler a contestação e os documentos juntados", -5, { checklist: ["Preliminares levantadas pelo réu", "Documentos novos a impugnar"] }),
      passo("Minutar a réplica", -3),
      passo("Revisar a réplica", -2, { responsavel: "confirmou", coluna: "revisao" }),
      passo("Protocolar a réplica", -1, { prioridade: "alta", checklist: ["Protocolar no sistema do tribunal", "Salvar o comprovante no processo"] }),
    ],
  },
];

/**
 * Lista da tela: os modelos gravados (sem os excluídos) e, depois, os sugeridos que o escritório ainda
 * não usou, desligados. Sugestão já usada (mesmo que depois excluída) não volta.
 */
export function modelosDaTela(gravados: (ModeloFluxo & { excluido?: boolean })[]): (ModeloFluxo & { sugerido: boolean; resumo?: string })[] {
  const usadas = new Set(gravados.map((m) => m.sugestaoKey).filter(Boolean));
  const vivos = gravados.filter((m) => !m.excluido).map((m) => ({ ...m, sugerido: false }));
  const sugeridos = MODELOS_SUGERIDOS.filter((s) => !usadas.has(s.sugestaoKey))
    .map((s) => ({ ...s, id: null, ativo: false, sugerido: true }));
  return [...vivos, ...sugeridos];
}
