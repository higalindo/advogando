/**
 * Financeiro: encargos por atraso (multa + juros de mora pro rata die) e reajuste anual.
 * Funções PURAS (sem servidor, sem banco, sem imports): servem ao servidor, ao formulário no cliente e aos testes
 * (tests/financeiro-encargos.test.ts).
 *
 * Convenções:
 *  - valores sempre em centavos inteiros;
 *  - percentuais como número (2 = 2%), com até 4 casas;
 *  - arredondamento "meio para cima" (0,5 centavo vira 1), feito em inteiros (BigInt) para não perder precisão;
 *  - datas "AAAA-MM-DD" sem fuso.
 */

/* ---------- utilitários ---------- */

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;

const diaUTC = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/** Dias corridos de `a` até `b` (b − a). */
export function diasEntre(a: string, b: string): number {
  return Math.round((diaUTC(b) - diaUTC(a)) / 86_400_000);
}

/** Percentual → inteiro em décimos de milésimo (2,5% → 25000). Aceita até 4 casas. */
export function pctParaInteiro(pct: number): bigint {
  return BigInt(Math.round(pct * 10_000));
}

/** num / den arredondado meio para cima (num ≥ 0, den > 0). */
function divArred(num: bigint, den: bigint): bigint {
  if (num < 0n) return -divArred(-num, den);
  return (num * 2n + den) / (den * 2n);
}

/** `cents` × `pct`% arredondado ao centavo (meio para cima). */
export function aplicarPct(cents: number, pct: number): number {
  if (!cents || !pct) return 0;
  return Number(divArred(BigInt(cents) * pctParaInteiro(pct), 1_000_000n));
}

/** "2,5" | "2.5" | "2" | 2 → 2.5; null se inválido. Vazio → null. */
export function lerPct(raw: unknown, max = 100): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) && raw >= 0 && raw <= max ? Math.round(raw * 10_000) / 10_000 : null;
  const s = String(raw ?? "").replace("%", "").trim().replace(",", ".");
  if (!s) return null;
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(s)) return null;
  const n = Number(s);
  return n >= 0 && n <= max ? n : null;
}

/** 2.5 → "2,5"; 1 → "1"; 0.0333 → "0,0333" */
export const pctTexto = (pct: number, casas = 4) =>
  (Math.round(pct * 10 ** casas) / 10 ** casas).toLocaleString("pt-BR", { maximumFractionDigits: casas });

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dmy = (iso: string) => iso.split("-").reverse().join("/");

/* =====================================================================
 * Multa e juros de mora
 * ===================================================================== */

/** Configuração de encargos: multa (% única) e juros de mora (% ao mês, pro rata die, mês de 30 dias). */
export type RegraEncargos = { multaPct: number; jurosMesPct: number };

export const ENCARGOS_PADRAO: RegraEncargos = { multaPct: 2, jurosMesPct: 1 };
/** Limites aceitos na configuração (sanidade; o contrato pode prever menos). */
export const MULTA_MAX = 20;
export const JUROS_MES_MAX = 10;

/**
 * Regra que vale para um título: a do contrato (campo a campo; null = segue o escritório),
 * senão a do escritório, senão zero (sem configuração, nada é sugerido).
 */
export function regraEncargos(
  contrato: { multaPct?: number | null; jurosMesPct?: number | null } | null | undefined,
  escritorio: { multaPct?: number | null; jurosMesPct?: number | null } | null | undefined,
): RegraEncargos {
  const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
  const m = num(contrato?.multaPct) ?? num(escritorio?.multaPct) ?? 0;
  const j = num(contrato?.jurosMesPct) ?? num(escritorio?.jurosMesPct) ?? 0;
  return { multaPct: Number.isFinite(m) && m > 0 ? m : 0, jurosMesPct: Number.isFinite(j) && j > 0 ? j : 0 };
}

export type Encargos = {
  /** Dias de atraso: do dia seguinte ao vencimento até a data do pagamento (inclusive). */
  dias: number;
  multaCents: number;
  jurosCents: number;
  /** Juros do período em % (jurosMes × dias / 30). */
  jurosPctPeriodo: number;
  /** principal + multa + juros */
  totalCents: number;
  /** Memória de cálculo em frases curtas, para mostrar na tela e no recibo. */
  memoria: string[];
};

/**
 * Multa e juros de um pagamento atrasado.
 * Atraso conta a partir do dia seguinte ao vencimento: pago no vencimento = 0 dia; no dia seguinte = 1 dia.
 * Multa = principal × multa%. Juros = principal × juros% a.m. × dias / 30 (pro rata die, juros simples).
 * Cada parcela é arredondada ao centavo (meio para cima) separadamente.
 */
export function calcularEncargos(input: { principalCents: number; vencimento: string | null; pagamento: string; regra: RegraEncargos }): Encargos {
  const { principalCents, vencimento, pagamento, regra } = input;
  const zero: Encargos = { dias: 0, multaCents: 0, jurosCents: 0, jurosPctPeriodo: 0, totalCents: Math.max(0, principalCents), memoria: [] };
  if (!vencimento || !ISO.test(vencimento) || !ISO.test(pagamento) || principalCents <= 0) return zero;
  const dias = Math.max(0, diasEntre(vencimento, pagamento));
  if (dias === 0) return zero;
  const multaCents = aplicarPct(principalCents, regra.multaPct);
  // principal × (juros% × dias / 30) → inteiro: principal × jurosInt × dias / (1_000_000 × 30)
  const jurosCents = regra.jurosMesPct > 0
    ? Number(divArred(BigInt(principalCents) * pctParaInteiro(regra.jurosMesPct) * BigInt(dias), 30_000_000n))
    : 0;
  const jurosPctPeriodo = Math.round((regra.jurosMesPct * dias / 30) * 10_000) / 10_000;
  const memoria: string[] = [`${dias} ${dias === 1 ? "dia" : "dias"} de atraso (vencimento ${dmy(vencimento)}, pagamento ${dmy(pagamento)}).`];
  if (regra.multaPct > 0) memoria.push(`Multa: ${pctTexto(regra.multaPct, 2)}% de ${brl(principalCents)} = ${brl(multaCents)}.`);
  if (regra.jurosMesPct > 0) {
    memoria.push(`Juros: ${pctTexto(regra.jurosMesPct, 2)}% ao mês × ${dias}/30 = ${pctTexto(jurosPctPeriodo)}% de ${brl(principalCents)} = ${brl(jurosCents)}.`);
  }
  return { dias, multaCents, jurosCents, jurosPctPeriodo, totalCents: principalCents + multaCents + jurosCents, memoria };
}

/** Composição de um recebimento: o que abate do título (principal) + encargos − desconto = total recebido. */
export type Composicao = { principalCents: number; multaCents: number; jurosCents: number; descontoCents: number };

export const totalRecebido = (c: Composicao) => c.principalCents + c.multaCents + c.jurosCents - c.descontoCents;

/** Confere a composição (todos ≥ 0, principal > 0, desconto não passa do total). Devolve a mensagem de erro ou null. */
export function validarComposicao(c: Composicao): { erro: string; campo: string } | null {
  for (const [k, v] of Object.entries(c)) {
    if (!Number.isSafeInteger(v) || v < 0) return { erro: "Valor inválido.", campo: k };
  }
  if (c.principalCents <= 0) return { erro: "Informe o valor pago do título.", campo: "principalCents" };
  // Encargos muito acima do principal quase sempre é erro de digitação (ex.: vírgula esquecida).
  if (c.multaCents > c.principalCents) return { erro: "Multa maior que o valor do título. Confira o valor.", campo: "multaCents" };
  if (c.jurosCents > c.principalCents * 5) return { erro: "Juros muito acima do valor do título. Confira o valor.", campo: "jurosCents" };
  if (c.descontoCents > c.principalCents + c.multaCents + c.jurosCents) return { erro: "O desconto passa do total.", campo: "descontoCents" };
  return null;
}

/* =====================================================================
 * Reajuste anual
 * ===================================================================== */

export const INDICES = { ipca: "IPCA", inpc: "INPC", igpm: "IGP-M", fixo: "Percentual fixo" } as const;
export type IndiceKey = keyof typeof INDICES;
export const isIndice = (s: unknown): s is IndiceKey => typeof s === "string" && s in INDICES;
/** Séries do SGS do Banco Central (variação mensal em %). */
export const SERIE_SGS: Record<Exclude<IndiceKey, "fixo">, number> = { ipca: 433, inpc: 188, igpm: 189 };

export const MESES_NOME = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "AAAA-MM" deslocado n meses. */
export function somarMeses(mes: string, n: number): string {
  const [y, m] = mes.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** Os 12 meses (ou `n`) anteriores ao mês de referência, do mais antigo ao mais recente. Ref 2026-03 → 2025-03…2026-02. */
export function janelaMeses(refMes: string, n = 12): string[] {
  return Array.from({ length: n }, (_, i) => somarMeses(refMes, i - n));
}

/**
 * Índice acumulado (%) de uma série mensal numa janela de meses: (Π (1 + v/100) − 1) × 100, com 4 casas.
 * Devolve null se faltar algum mês da janela (ex.: índice do último mês ainda não divulgado).
 */
export function acumularIndice(valores: { mes: string; pct: number }[], meses: string[]): number | null {
  if (!meses.length) return null;
  const por = new Map(valores.map((v) => [v.mes, v.pct]));
  let fator = 1;
  for (const m of meses) {
    const v = por.get(m);
    if (v === undefined || !Number.isFinite(v)) return null;
    fator *= 1 + v / 100;
  }
  return Math.round((fator - 1) * 100 * 10_000) / 10_000;
}

/** Resposta do SGS ({ data: "dd/mm/aaaa", valor: "0,39" | "0.39" }) → { mes: "AAAA-MM", pct }. Linhas inválidas são ignoradas. */
export function lerSerieSGS(json: unknown): { mes: string; pct: number }[] {
  if (!Array.isArray(json)) return [];
  const out: { mes: string; pct: number }[] = [];
  for (const r of json) {
    const data = String((r as { data?: unknown })?.data ?? "");
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(data);
    const pct = Number(String((r as { valor?: unknown })?.valor ?? "").replace(",", "."));
    if (!m || !Number.isFinite(pct)) continue;
    out.push({ mes: `${m[3]}-${m[2]}`, pct });
  }
  return out;
}

/** Valor reajustado: cents × (1 + pct/100), arredondado ao centavo. Índice negativo ou zero não reduz o valor. */
export function reajustarCents(cents: number, pct: number): number {
  if (!(pct > 0)) return cents;
  return cents + aplicarPct(cents, pct);
}

export type ParcelaReajuste = {
  id: string; amount_cents: number; paid_cents: number; due_date: string | null; status: string; canceled_at?: string | null;
};
export type ItemReajuste = { entry_id: string; due_date: string; antes: number; depois: number };

/**
 * Parcelas que podem ser reajustadas: futuras (vencimento ≥ hoje), em aberto, sem nenhum pagamento (nem parcial)
 * e não canceladas. Parcela paga NUNCA é reajustada.
 */
export function parcelasReajustaveis<T extends ParcelaReajuste>(entries: T[], hoje: string): T[] {
  return entries.filter((e) =>
    !!e.due_date && e.due_date >= hoje && e.status === "aberto" && !e.canceled_at && Number(e.paid_cents) === 0 && Number(e.amount_cents) > 0);
}

/** Itens do reajuste (antes/depois) das parcelas reajustáveis, em ordem de vencimento. */
export function calcularReajuste(entries: ParcelaReajuste[], pct: number, hoje: string): { itens: ItemReajuste[]; antes: number; depois: number } {
  const itens = parcelasReajustaveis(entries, hoje)
    .map((e) => ({ entry_id: e.id, due_date: e.due_date as string, antes: Number(e.amount_cents), depois: reajustarCents(Number(e.amount_cents), pct) }))
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.entry_id.localeCompare(b.entry_id));
  return { itens, antes: itens.reduce((s, i) => s + i.antes, 0), depois: itens.reduce((s, i) => s + i.depois, 0) };
}

/**
 * O contrato faz aniversário de reajuste neste mês? Precisa de índice e mês configurados, estar ativo,
 * e ter começado há pelo menos 12 meses (início = 1º vencimento ou criação).
 */
export function aniversarioDevido(c: { status: string; adjust_index: string | null; adjust_month: number | null; inicio: string | null }, refMes: string): boolean {
  if (c.status !== "ativo" || !isIndice(c.adjust_index) || !c.adjust_month || !MES.test(refMes)) return false;
  if (Number(refMes.slice(5, 7)) !== Number(c.adjust_month)) return false;
  if (!c.inicio || !ISO.test(c.inicio.slice(0, 10))) return false;
  return c.inicio.slice(0, 7) <= somarMeses(refMes, -12);
}

/** Texto curto da configuração de reajuste: "IPCA em março", "5% fixo em janeiro". */
export function textoReajuste(index: string | null | undefined, mes: number | null | undefined, fixo?: number | null): string | null {
  if (!isIndice(index) || !mes) return null;
  const nome = index === "fixo" ? `${pctTexto(Number(fixo ?? 0), 2)}% fixo` : INDICES[index];
  return `${nome} em ${MESES_NOME[mes - 1] ?? "?"}`;
}
