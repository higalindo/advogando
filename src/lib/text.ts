/**
 * Utilitários de texto para exibição. Sem dependências de servidor (usável no cliente).
 * Item 126: o DJEN manda nomes em CAIXA ALTA ("MARIA DA SILVA LTDA"); mostramos "Maria da Silva LTDA".
 * Não altera o dado gravado — só a exibição.
 */

/** Partículas que ficam em minúscula no meio do nome. */
const PARTICULAS = new Set(["a", "as", "o", "os", "da", "das", "de", "do", "dos", "e", "em", "na", "nas", "no", "nos", "di", "du", "del", "della", "la", "le", "van", "von", "der", "y", "à", "às", "ao", "aos", "com", "para", "por"]);

/** Siglas comuns em nomes de partes que devem continuar em maiúsculas. */
const SIGLAS = new Set([
  "LTDA", "ME", "EPP", "EIRELI", "SA", "S/A", "S.A", "S.A.", "CIA", "MEI", "SPE", "SS", "EI", "SLU",
  "INSS", "MP", "MPF", "MPT", "MPE", "MPSP", "CEF", "BB", "BNDES", "OAB", "CPF", "CNPJ", "FGTS", "SUS",
  "DPU", "DPE", "AGU", "PGE", "PGFN", "PGM", "PFN", "UF", "DF", "CNJ", "TJ", "STJ", "STF", "TRF", "TRT", "TST",
  "ICMS", "IPTU", "IPVA", "ISS", "DETRAN", "DNIT", "IBAMA", "ANATEL", "ANEEL", "ANS", "ANVISA",
  "CEMIG", "SABESP", "CPFL", "COPEL", "CELESC", "ONG", "LTDA.", "ME.", "S.A.,", "SC", "SP", "RJ", "MG",
  "BR", "USA", "EUA", "TV", "RH", "TI", "IA",
]);

const ROMANO = /^(I{1,3}|IV|V|VI{1,3}|IX|X{1,3}|XI{1,3}|XIV|XV)$/;
const VOGAL = /[AEIOUÁÉÍÓÚÂÊÔÃÕÀÜY]/i;

function capitalizar(p: string) {
  if (!p) return p;
  const lower = p.toLocaleLowerCase("pt-BR");
  return lower.charAt(0).toLocaleUpperCase("pt-BR") + lower.slice(1);
}

function palavra(tok: string, primeira: boolean): string {
  const limpa = tok.replace(/[,;:()]/g, "");
  const up = limpa.toLocaleUpperCase("pt-BR");
  if (!limpa) return tok;
  if (SIGLAS.has(up) || /\d/.test(limpa) || ROMANO.test(up)) return tok.toLocaleUpperCase("pt-BR");
  // sigla sem vogal (ex.: "JRS", "PJ") continua em maiúsculas
  if (limpa.length >= 2 && limpa.length <= 5 && !VOGAL.test(limpa) && /^[A-Z]+$/i.test(limpa)) return tok.toLocaleUpperCase("pt-BR");
  const lower = tok.toLocaleLowerCase("pt-BR");
  if (!primeira && PARTICULAS.has(lower)) return lower;
  // compostos: "JOSÉ-MARIA", "D'ÁVILA"
  return tok.split(/([-'’])/).map((s, i, arr) => {
    if (s === "-" || s === "'" || s === "’") return s;
    // "D'" em "D'ÁVILA" fica maiúsculo ("D'Ávila"); "d'" no meio de nome também
    if (s.length === 1 && arr[i + 1] && /['’]/.test(arr[i + 1])) return s.toLocaleUpperCase("pt-BR");
    return capitalizar(s);
  }).join("");
}

/**
 * Nome próprio legível a partir de texto em caixa alta.
 * Se o nome já vier com minúsculas (formatado por alguém), só limpa os espaços.
 */
export function normalizarNome(nome: string | null | undefined): string {
  const s = String(nome ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const letras = s.replace(/[^A-Za-zÀ-ÿ]/g, "");
  const minusculas = letras.replace(/[^a-zà-ÿ]/g, "").length;
  // Já tem formatação (mais de 20% em minúsculas): respeita.
  if (letras.length && minusculas / letras.length > 0.2) return s;
  return s.split(" ").map((t, i) => palavra(t, i === 0)).join(" ");
}

/** Lista de nomes normalizados, sem vazios e sem repetidos (ignorando caixa). */
export function normalizarNomes(nomes: (string | null | undefined)[]): string[] {
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const n of nomes) {
    const v = normalizarNome(n);
    const k = v.toLocaleLowerCase("pt-BR");
    if (v && !vistos.has(k)) { vistos.add(k); out.push(v); }
  }
  return out;
}

/** Sem acentos e em minúsculas (comparações e busca no cliente). */
export function semAcento(s: string): string {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** "1 publicação" / "3 publicações". */
export function plural(n: number, um: string, varios: string): string {
  return `${n} ${n === 1 ? um : varios}`;
}
