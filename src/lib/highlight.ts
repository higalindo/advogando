/**
 * Destaques no texto integral da publicação (prazos, ordens, datas, valores) e
 * localização de trechos citados ("Ver no texto"). Puro: roda no servidor e no cliente.
 * Toda saída HTML é escapada — segura para innerHTML.
 */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type HlCategoria = "prazo" | "ordem" | "data" | "valor";
export const HL_CATEGORIAS: HlCategoria[] = ["prazo", "ordem", "data", "valor"];
export const HL_ROTULO: Record<HlCategoria, string> = { prazo: "Prazo", ordem: "Ordem", data: "Data", valor: "Valor" };

const RULES: { cat: HlCategoria; re: RegExp }[] = [
  { cat: "prazo", re: /(no prazo de|prazo de|em até|dentro de|no prazo comum de)\s+\d{1,3}\s*(\([a-zà-ú\s]+\))?\s*dias?(\s+(úteis|corridos))?/gi },
  { cat: "ordem", re: /\b(intime-se|intimem-se|cite-se|citem-se|manifeste-se|manifestem-se|cumpra-se|junte-se|apresente|especifiquem|recolha|deposite|comprove)\b/gi },
  { cat: "data", re: /\b\d{2}\/\d{2}\/\d{4}(\s+(às|as)\s+\d{1,2}(h|:)\d{0,2})?/g },
  { cat: "valor", re: /R\$\s?\d{1,3}(\.\d{3})*(,\d{2})?/g },
];

/** Regex tolerante a espaços, aspas e travessões para achar um trecho citado no texto. */
function trechoRegex(trecho: string): RegExp | null {
  const t = String(trecho ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
  if (t.length < 3) return null;
  const parts = t.split(" ").map((w) => w
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/["“”]/g, "[\"“”]")
    .replace(/['‘’]/g, "['‘’]")
    .replace(/[-–—]/g, "[-–—]"));
  try { return new RegExp(parts.join("\\s+"), "i"); } catch { return null; }
}

/** Posição do trecho no texto (ignora caixa e diferenças de espaço/aspas). `null` se não estiver lá. */
export function acharTrecho(texto: string | null | undefined, trecho: string | null | undefined): { start: number; end: number } | null {
  if (!texto || !trecho) return null;
  const re = trechoRegex(trecho);
  if (!re) return null;
  const m = re.exec(texto);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

export type HighlightResultado = { html: string; contagem: Record<HlCategoria, number>; focoAchado: boolean };

/**
 * Destaques com contagem por categoria.
 * - `destaques: false` desliga os realces (o foco continua).
 * - `foco`: trecho a realçar e rolar ("Ver no texto"); recebe id="pub-foco".
 * Cada realce tem marcação de início e fim para leitores de tela.
 */
export function highlightDetalhado(text: string, opts?: { destaques?: boolean; foco?: string | null }): HighlightResultado {
  type Span = { start: number; end: number; cat: HlCategoria | "foco" };
  const spans: Span[] = [];
  const contagem: Record<HlCategoria, number> = { prazo: 0, ordem: 0, data: 0, valor: 0 };
  const foco = opts?.foco ? acharTrecho(text, opts.foco) : null;
  if (foco) spans.push({ ...foco, cat: "foco" });
  for (const { cat, re } of RULES) {
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0, end = start + m[0].length;
      if (spans.some((s) => start < s.end && end > s.start)) continue;
      contagem[cat]++;
      if (opts?.destaques !== false) spans.push({ start, end, cat });
    }
  }
  spans.sort((a, b) => a.start - b.start);
  let out = "", pos = 0;
  for (const s of spans) {
    const inner = esc(text.slice(s.start, s.end));
    out += esc(text.slice(pos, s.start));
    if (s.cat === "foco") {
      out += `<mark id="pub-foco" tabindex="-1" class="rounded bg-[#cfe0ff] px-0.5 text-[#0b1b33] outline-none ring-2 ring-info"><span class="sr-only">Início do trecho citado: </span>${inner}<span class="sr-only"> (fim do trecho citado)</span></mark>`;
    } else {
      out += `<mark class="hl-${s.cat}" data-hl="${s.cat}"><span class="sr-only">[${HL_ROTULO[s.cat]}] </span>${inner}<span class="sr-only"> [fim]</span></mark>`;
    }
    pos = s.end;
  }
  return { html: (out + esc(text.slice(pos))).replace(/\n/g, "<br/>"), contagem, focoAchado: !!foco };
}

/** Destaca prazos, ordens, datas e valores no texto (HTML escapado — seguro para innerHTML). */
export function highlight(text: string) {
  return highlightDetalhado(text).html;
}
