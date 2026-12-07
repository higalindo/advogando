/**
 * Financeiro: valores, rótulos e utilitários puros (sem servidor; servem a páginas, ações e componentes do cliente).
 */

/** R$ 1.234,56 */
export const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** "1.234,56" (sem símbolo) — valor inicial de campos. */
export const centsToInput = (cents: number | null | undefined) =>
  cents == null ? "" : (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Lê "1.234,56", "1234,5", "1234.56", "R$ 1.234" e devolve centavos inteiros; null se inválido ou não positivo.
 * Regra: a última vírgula é a decimal; sem vírgula, ponto seguido de 1–2 dígitos no fim também é decimal.
 */
export function parseMoney(raw: unknown): number | null {
  let s = String(raw ?? "").replace(/[R$\s ]/g, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (!/^\d+\.\d{1,2}$/.test(s)) s = s.replace(/\./g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

/** Percentual "20", "20,5" → 20.5; null se fora de (0, 100]. */
export function parsePct(raw: unknown): number | null {
  const s = String(raw ?? "").replace("%", "").trim().replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 && n <= 100 ? n : null;
}

export const TIPO_RECEITA: Record<string, string> = {
  honorario: "Honorário",
  consulta: "Consulta",
  acordo: "Acordo",
  exito: "Êxito",
  reembolso: "Reembolso",
  multa: "Multa",
  outro: "Outro",
};

export const METODO: Record<string, string> = {
  pix: "Pix",
  transferencia: "Transferência",
  dinheiro: "Dinheiro",
  boleto: "Boleto",
  cartao: "Cartão",
  cheque: "Cheque",
  deposito: "Depósito",
  retencao: "Retido em levantamento",
  outro: "Outro",
};

export const STATUS_TITULO: Record<string, { label: string; cls: string }> = {
  aberto: { label: "Em aberto", cls: "border-line bg-sunken text-ink-2" },
  vencido: { label: "Vencido", cls: "border-danger/30 bg-danger-50 text-danger" },
  parcial: { label: "Parcial", cls: "border-warn/40 bg-warn-50 text-ink" },
  pago: { label: "Pago", cls: "border-brand/30 bg-brand-50 text-brand" },
  cancelado: { label: "Cancelado", cls: "border-line bg-sunken text-muted line-through" },
};

export const CATEGORIA_DESPESA: Record<string, string> = {
  custas: "Custas e taxas",
  copias: "Cópias e certidões",
  diligencia: "Diligência e deslocamento",
  pericia: "Perícia",
  correspondente: "Correspondente",
  correios: "Correios",
  outro: "Outra",
  // Chaves antigas: continuam válidas nos registros que já existem, mas não aparecem para lançar.
  deslocamento: "Deslocamento",
  cartorio: "Cartório",
};

/** Categorias oferecidas ao lançar e filtrar (as antigas entram no filtro da categoria equivalente). */
export const CATEGORIAS_DESPESA_ATUAIS = ["custas", "copias", "diligencia", "pericia", "correspondente", "correios", "outro"] as const;
/** Filtro por categoria: inclui as chaves antigas equivalentes (deslocamento → diligência, cartório → cópias e certidões). */
export const CATEGORIA_FILTRO: Record<string, string[]> = {
  diligencia: ["diligencia", "deslocamento"],
  copias: ["copias", "cartorio"],
};

export const QUEM_PAGOU: Record<string, string> = {
  escritorio: "Escritório",
  cliente: "Cliente",
  advogado: "Advogado(a)",
};

export const TIPO_LEVANTAMENTO: Record<string, string> = {
  alvara: "Alvará",
  rpv: "RPV",
  precatorio: "Precatório",
  acordo: "Acordo",
  outro: "Outro depósito judicial",
};

export const TIPO_CONTRATO: Record<string, string> = {
  fixo: "Valor fixo",
  parcelado: "Parcelado",
  mensal: "Mensal",
  exito: "Êxito",
};

export const CANAL_CONTATO: Record<string, string> = {
  whatsapp: "WhatsApp",
  email: "E-mail",
  telefone: "Telefone",
  pessoalmente: "Pessoalmente",
  outro: "Outro",
};

/** Situação exibida: título em aberto/parcial com vencimento passado aparece como "vencido". */
export function situacaoTitulo(status: string, due: string | null | undefined, hoje: string) {
  if ((status === "aberto" || status === "parcial") && due && due < hoje) return status === "parcial" ? "parcial" : "vencido";
  return status in STATUS_TITULO ? status : "aberto";
}

/* ---------- datas (YYYY-MM-DD, sem fuso) ---------- */

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Soma meses mantendo o dia (limitado ao último dia do mês). */
export function addMonthsISO(iso: string, n: number, day?: number) {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12), nm = (total % 12) + 1;
  return isoOf(ny, nm, Math.min(day ?? d, lastDay(ny, nm)));
}

export const addDaysISO = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + n * 86_400_000);
  return isoOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
};

/** Dias corridos de `de` até `ate` (negativo quando `ate` já passou). Só apresentação: não entra em nenhum cálculo de valores. */
export const diasEntre = (de: string, ate: string) => {
  const t = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split("-").map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((t(ate) - t(de)) / 86_400_000);
};

/** Vencimento em linguagem relativa ("vence em 3 dias", "venceu há 12 dias"), para títulos ainda em aberto. */
export function vencimentoRelativo(due: string | null | undefined, hoje: string): string | null {
  if (!due) return null;
  const n = diasEntre(hoje, due);
  if (n === 0) return "vence hoje";
  if (n === 1) return "vence amanhã";
  if (n > 1) return `vence em ${n} dias`;
  if (n === -1) return "venceu ontem";
  return `venceu há ${-n} dias`;
}

/** Primeiro e último dia do mês "AAAA-MM". */
export function monthRange(mes: string): [string, string] {
  const [y, m] = mes.split("-").map(Number);
  return [isoOf(y, m, 1), isoOf(y, m, lastDay(y, m))];
}

export const shiftMonth = (mes: string, n: number) => addMonthsISO(`${mes}-01`, n).slice(0, 7);

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export const mesExtenso = (mes: string) => { const [y, m] = mes.split("-").map(Number); return `${MESES[m - 1]} de ${y}`; };
export const mesCurto = (mes: string) => MESES_CURTOS[Number(mes.slice(5, 7)) - 1] ?? mes;
export const dataExtenso = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return `${d} de ${MESES[m - 1]} de ${y}`; };

/**
 * Vencimento da parcela `i` (0 = primeira) de um contrato que começa em `first`, no `day` informado
 * (ou no dia de `first`). A 1ª parcela nunca vence antes de `first`: se o dia escolhido já passou no mês
 * de `first` (ex.: 1º vencimento 20/12 com dia 5), a série começa no mês seguinte (05/01).
 */
export function vencimentoParcela(first: string, i: number, day?: number | null): string {
  const d = day ?? undefined;
  const pula = addMonthsISO(first, 0, d) < first ? 1 : 0;
  return addMonthsISO(first, i + pula, d);
}

/**
 * Datas das parcelas de um contrato: `n` vencimentos a partir de `first`, um por mês,
 * no `day` informado (ou no dia de `first`), nunca antes de `first`.
 */
export function parcelas(first: string, n: number, day?: number | null): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(vencimentoParcela(first, i, day));
  return out;
}

/** Divide `total` em `n` parcelas inteiras; a diferença dos centavos vai na primeira. */
export function dividir(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  const resto = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i === 0 ? resto : 0));
}

/* ---------- valor por extenso (recibo) ---------- */

const UN = ["", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const DZ = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const CT = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];

function ate999(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "cem";
  const c = Math.floor(n / 100), r = n % 100;
  const parts: string[] = [];
  if (c) parts.push(CT[c]);
  if (r) {
    if (r < 20) parts.push(UN[r]);
    else { const d = Math.floor(r / 10), u = r % 10; parts.push(u ? `${DZ[d]} e ${UN[u]}` : DZ[d]); }
  }
  return parts.join(" e ");
}

function inteiroExtenso(n: number): string {
  if (n === 0) return "zero";
  const grupos: number[] = [];
  for (let x = n; x > 0; x = Math.floor(x / 1000)) grupos.push(x % 1000);
  const nomes: [string, string][] = [["", ""], ["mil", "mil"], ["milhão", "milhões"], ["bilhão", "bilhões"]];
  const partes: string[] = [];
  for (let i = grupos.length - 1; i >= 0; i--) {
    const g = grupos[i];
    if (!g) continue;
    if (i === 1 && g === 1) { partes.push("mil"); continue; }
    const nome = i === 0 ? "" : g === 1 ? nomes[i][0] : nomes[i][1];
    partes.push(`${ate999(g)}${nome ? ` ${nome}` : ""}`);
  }
  // "e" antes do último grupo quando ele é < 100 ou centena redonda (ex.: mil e cem, dois mil e cinco)
  if (partes.length > 1) {
    const ult = grupos[0];
    if (ult && (ult < 100 || ult % 100 === 0)) {
      const last = partes.pop()!;
      return `${partes.join(" ")} e ${last}`;
    }
  }
  return partes.join(" ");
}

/** 1234,56 → "mil duzentos e trinta e quatro reais e cinquenta e seis centavos" */
export function valorExtenso(cents: number): string {
  const reais = Math.floor(Math.abs(cents) / 100), cent = Math.abs(cents) % 100;
  const r = reais ? `${inteiroExtenso(reais)}${reais % 1_000_000 === 0 && reais >= 1_000_000 ? " de" : ""} ${reais === 1 ? "real" : "reais"}` : "";
  const c = cent ? `${inteiroExtenso(cent)} ${cent === 1 ? "centavo" : "centavos"}` : "";
  return r && c ? `${r} e ${c}` : r || c || "zero reais";
}

/**
 * Mensagem de cobrança: troca {cliente}, {valor}, {vencimento}, {descricao}, {parcela}, {pix}, {escritorio} e {assinatura}.
 * {parcela} vira " (parcela 2 de 10)" quando o título é parcela de contrato (vazio nos demais);
 * {assinatura} é a linha de fecho configurada (sem ela, o nome do escritório).
 */
export const MENSAGEM_PADRAO =
  "Olá, {cliente}! Passando para lembrar do pagamento de {valor} referente a {descricao}{parcela}, com vencimento em {vencimento}.\n\nPix copia e cola:\n{pix}\n\nQualquer dúvida, estou à disposição.\n{assinatura}";

/** " (parcela 2 de 10)" para parcelas de contrato; "" quando não há número de parcela. */
export const textoParcela = (n: number | null | undefined, total: number | null | undefined) =>
  n && total && total > 1 ? ` (parcela ${n} de ${total})` : n && !total ? ` (parcela ${n})` : "";

export function montarMensagem(tpl: string | null | undefined, vars: Record<string, string>) {
  vars = { parcela: "", ...vars, assinatura: vars.assinatura?.trim() || vars.escritorio || "" };
  let t = tpl?.trim() || MENSAGEM_PADRAO;
  // Sem Pix configurado: some a linha "{pix}" e o rótulo logo acima dela (ex.: "Pix copia e cola:"), em vez de um rótulo vazio
  if (!vars.pix) t = t.replace(/(^|\n)[^\n{}]*:[ \t]*\n[ \t]*\{pix\}[ \t]*(?=\n|$)/g, "$1").replace(/(^|\n)[ \t]*\{pix\}[ \t]*(?=\n|$)/g, "$1");
  return t.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m)).replace(/\n{3,}/g, "\n\n").trim();
}
