/**
 * Leitor de CSV simples e tolerante (planilhas salvas pelo Excel, Google Planilhas, LibreOffice).
 * - Detecta o separador (; , ou tab) pela primeira linha, fora das aspas.
 * - Aceita aspas duplas com "" escapado, quebras de linha dentro de aspas, CRLF e BOM.
 * Sem dependências: roda no navegador e no servidor.
 */

export type Delimiter = ";" | "," | "\t";

export function detectDelimiter(text: string): Delimiter {
  const firstLine: string[] = [];
  let inQ = false;
  for (let i = 0; i < text.length && i < 10_000; i++) {
    const c = text[i];
    if (c === '"') inQ = !inQ;
    else if (!inQ && (c === "\n" || c === "\r")) break;
    firstLine.push(inQ ? "" : c);
  }
  const line = firstLine.join("");
  const count = (d: string) => line.split(d).length - 1;
  const cands: [Delimiter, number][] = [[";", count(";")], [",", count(",")], ["\t", count("\t")]];
  cands.sort((a, b) => b[1] - a[1]);
  return cands[0][1] > 0 ? cands[0][0] : ";";
}

/** Converte o texto em linhas de células. Linhas totalmente vazias são descartadas. */
export function parseCSV(input: string, opts?: { delimiter?: Delimiter; maxRows?: number }): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const d = opts?.delimiter ?? detectDelimiter(text);
  const max = opts?.maxRows ?? Infinity;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQ = false;
  const pushRow = () => {
    row.push(cell);
    cell = "";
    if (row.some((c) => c.trim() !== "")) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false;
      } else cell += c;
      continue;
    }
    if (c === '"' && cell.trim() === "") { cell = ""; inQ = true; }
    else if (c === d) { row.push(cell); cell = ""; }
    else if (c === "\r") { if (text[i + 1] === "\n") i++; pushRow(); if (rows.length >= max) return rows; }
    else if (c === "\n") { pushRow(); if (rows.length >= max) return rows; }
    else cell += c;
  }
  if (cell !== "" || row.length) pushRow();
  return rows;
}

/** Decodifica bytes de arquivo: UTF-8 se válido; senão Windows-1252 (CSV do Excel em português). */
export function decodeBytes(buf: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("windows-1252").decode(buf);
  }
}
