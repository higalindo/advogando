/**
 * Número único do processo (Resolução CNJ 65/2008): NNNNNNN-DD.AAAA.J.TR.OOOO
 *  - DD: dígito verificador (ISO 7064 mod 97-10)
 *  - J: segmento da Justiça; TR: tribunal; OOOO: unidade de origem
 * Sem dependências de servidor — pode ser usado no cliente (máscara e DV ao digitar).
 */

export const cnjDigits = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "");

/** Resto da divisão por 97 de um número em string (sem BigInt). */
function mod97(digits: string) {
  let r = 0;
  for (const c of digits) r = (r * 10 + Number(c)) % 97;
  return r;
}

/** Calcula o DV a partir dos 18 dígitos sem DV (NNNNNNN + AAAA J TR OOOO). */
export function dvCNJ(semDv: string) {
  const d = cnjDigits(semDv);
  if (d.length !== 18) return null;
  const dv = 98 - mod97(d.slice(0, 7) + d.slice(7) + "00");
  return String(dv).padStart(2, "0");
}

export function isValidCNJ(numero: string | null | undefined) {
  const d = cnjDigits(numero);
  if (d.length !== 20) return false;
  return dvCNJ(d.slice(0, 7) + d.slice(9)) === d.slice(7, 9);
}

/** Máscara do número completo (20 dígitos). Outros valores voltam como vieram. */
export function maskCNJ(numero: string) {
  const d = cnjDigits(numero);
  if (d.length !== 20) return numero;
  return `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16)}`;
}

/** Máscara progressiva para digitação. */
export function maskCNJInput(input: string | null | undefined) {
  const d = cnjDigits(input).slice(0, 20);
  const cuts: [number, string][] = [[7, "-"], [9, "."], [13, "."], [14, "."], [16, "."]];
  let out = "";
  for (let i = 0; i < d.length; i++) {
    const cut = cuts.find(([pos]) => pos === i);
    if (cut) out += cut[1];
    out += d[i];
  }
  return out;
}

export type CNJParts = { numero: string; sequencial: string; dv: string; ano: number; j: string; tr: string; origem: string };

export function parseCNJ(input: string | null | undefined): CNJParts | null {
  const d = cnjDigits(input);
  if (d.length !== 20) return null;
  return { numero: d, sequencial: d.slice(0, 7), dv: d.slice(7, 9), ano: Number(d.slice(9, 13)), j: d.slice(13, 14), tr: d.slice(14, 16), origem: d.slice(16) };
}

/** UFs na ordem do código TR (Justiça Estadual e Eleitoral). */
const UF_POR_TR = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SE", "SP", "TO"];

export const SEGMENTOS: Record<string, string> = {
  "1": "Supremo Tribunal Federal",
  "2": "Conselho Nacional de Justiça",
  "3": "Superior Tribunal de Justiça",
  "4": "Justiça Federal",
  "5": "Justiça do Trabalho",
  "6": "Justiça Eleitoral",
  "7": "Justiça Militar da União",
  "8": "Justiça Estadual",
  "9": "Justiça Militar Estadual",
};

/** Sigla do tribunal deduzida do segmento J.TR (ex.: 8.26 → TJSP, 5.02 → TRT2, 4.03 → TRF3). */
export function tribunalFromCNJ(input: string | null | undefined): string | null {
  const p = parseCNJ(input);
  if (!p) return null;
  const tr = Number(p.tr);
  const uf = tr >= 1 && tr <= 27 ? UF_POR_TR[tr - 1] : null;
  switch (p.j) {
    case "1": return "STF";
    case "2": return "CNJ";
    case "3": return "STJ";
    case "4": return tr === 0 ? "CJF" : tr >= 1 && tr <= 6 ? `TRF${tr}` : null;
    case "5": return tr === 0 ? "TST" : tr >= 1 && tr <= 24 ? `TRT${tr}` : null;
    case "6": return tr === 0 ? "TSE" : uf ? `TRE-${uf}` : null;
    case "7": return "STM";
    case "8": return uf === "DF" ? "TJDFT" : uf ? `TJ${uf}` : null;
    case "9": return tr === 13 ? "TJMMG" : tr === 21 ? "TJMRS" : tr === 26 ? "TJMSP" : null;
    default: return null;
  }
}

/** Extrai números CNJ válidos de um texto livre (colar lista). Devolve válidos únicos e quantos inválidos. */
export function extractCNJs(texto: string) {
  const found = String(texto ?? "").match(/\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}/g) ?? [];
  const validos = new Set<string>();
  let invalidos = 0;
  for (const f of found) {
    const d = cnjDigits(f);
    if (isValidCNJ(d)) validos.add(d); else invalidos++;
  }
  return { validos: [...validos], invalidos };
}

/* ---------- Calendário de contagem (item 17) ---------- */

/** Tribunais em que valem também os feriados da Justiça Federal (Lei 5.010/66). Igual a isJusticaFederal (sync.ts). */
export function isJusticaFederalSigla(tribunal?: string | null) {
  return !!tribunal && /^(TRF\d|STJ|STF|CJF|STM)$/i.test(tribunal.trim());
}

/** Escopos da tabela `holidays` usados na conta de prazo desse tribunal (mesma regra de holidaysFor). */
export function escoposFeriados(tribunal?: string | null) {
  const t = tribunal?.trim().toUpperCase() || null;
  return ["NACIONAL", ...(t ? [t] : []), ...(isJusticaFederalSigla(t) ? ["JF"] : [])];
}

export type CalendarioContagem = {
  /** "tribunal": há feriados/suspensões do próprio tribunal cadastrados; "nacional": só nacionais; "desconhecido": sem tribunal. */
  tipo: "tribunal" | "nacional" | "desconhecido";
  tribunal: string | null;
  titulo: string;
  detalhe: string;
};

/**
 * Qual calendário entra na conta de prazo do processo.
 * `escoposComFeriados`: escopos com pelo menos um registro na tabela holidays
 * (ex.: resultado de `select scope from holidays where scope in (escoposFeriados(t))`).
 */
export function calendarioContagem(tribunal: string | null | undefined, escoposComFeriados: Iterable<string>): CalendarioContagem {
  const t = tribunal?.trim().toUpperCase() || null;
  if (!t) {
    return { tipo: "desconhecido", tribunal: null, titulo: "Tribunal não identificado", detalhe: "A conta usa só feriados nacionais e o recesso de 20/12 a 20/01. Informe o tribunal para incluir os feriados locais." };
  }
  const have = new Set([...escoposComFeriados].map((s) => s.toUpperCase()));
  const proprio = have.has(t);
  const jf = isJusticaFederalSigla(t) && have.has("JF");
  if (proprio || jf) {
    const extra = jf && !proprio ? " (feriados da Justiça Federal)" : jf ? " e da Justiça Federal" : "";
    return { tipo: "tribunal", tribunal: t, titulo: `Calendário do ${t}`, detalhe: `A conta inclui feriados nacionais, o recesso e as suspensões cadastradas do ${t}${extra}. Feriado municipal e suspensão de uma vara específica ainda precisam ser conferidos.` };
  }
  return { tipo: "nacional", tribunal: t, titulo: "Só feriados nacionais", detalhe: `Ainda não temos o calendário do ${t}. A conta usa feriados nacionais e o recesso; confira feriados e suspensões locais no tribunal.` };
}
