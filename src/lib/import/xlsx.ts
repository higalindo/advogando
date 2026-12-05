import "server-only";
import { inflateRawSync } from "node:zlib";

/**
 * Leitor mínimo de planilha .xlsx (item 115), sem dependências: lê a PRIMEIRA aba e devolve as células como texto.
 * Suporta textos compartilhados, texto embutido, números e booleanos. Não calcula fórmulas (usa o último valor salvo).
 * Proteções: só arquivos .xlsx (zip), até 40 MB descompactados no total, até 3.000 linhas + título.
 */

export const MAX_XLSX_BYTES = 2_000_000;
const MAX_UNZIPPED = 40_000_000;

type Entry = { name: string; method: number; compSize: number; size: number; offset: number };

function readEntries(buf: Buffer): Map<string, Entry> {
  // fim do diretório central: assinatura 0x06054b50, nos últimos 64 KB + 22 bytes
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not-zip");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Entry>();
  for (let i = 0; i < count && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("bad-zip");
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    out.set(name, { name, method, compSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function readFile(buf: Buffer, e: Entry, budget: { left: number }): string {
  if (buf.readUInt32LE(e.offset) !== 0x04034b50) throw new Error("bad-zip");
  const nameLen = buf.readUInt16LE(e.offset + 26);
  const extraLen = buf.readUInt16LE(e.offset + 28);
  const start = e.offset + 30 + nameLen + extraLen;
  const data = buf.subarray(start, start + e.compSize);
  let raw: Buffer;
  if (e.method === 0) raw = Buffer.from(data);
  else if (e.method === 8) raw = inflateRawSync(data, { maxOutputLength: Math.max(1, budget.left) });
  else throw new Error("unsupported-compression");
  budget.left -= raw.length;
  if (budget.left < 0) throw new Error("too-big");
  return raw.toString("utf8");
}

const decodeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, c: string) => {
    const k = c.toLowerCase();
    if (k === "lt") return "<";
    if (k === "gt") return ">";
    if (k === "amp") return "&";
    if (k === "quot") return '"';
    if (k === "apos") return "'";
    const n = k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
  });

/** Texto de todos os <t> dentro de um trecho (ignora a pronúncia fonética <rPh>). */
const textOf = (xml: string) => {
  const sem = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let s = "";
  for (const m of sem.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) s += m[1];
  return decodeXml(s);
};

const attr = (attrs: string, name: string) => attrs.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? null;

function colIndex(ref: string | null, fallback: number) {
  const letters = ref?.match(/^[A-Z]+/)?.[0];
  if (!letters) return fallback;
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Converte a primeira aba do .xlsx em linhas de células (texto). Lança Error com mensagem curta em caso de arquivo inválido. */
export function xlsxToRows(input: Buffer, maxRows = 3002): { rows: string[][]; sheet: string | null } {
  const entries = readEntries(input);
  const budget = { left: MAX_UNZIPPED };
  const get = (name: string) => { const e = entries.get(name); return e ? readFile(input, e, budget) : null; };

  // primeira aba: workbook.xml → relação → arquivo da planilha
  let sheetPath = "xl/worksheets/sheet1.xml";
  let sheetName: string | null = null;
  const wb = get("xl/workbook.xml");
  if (wb) {
    const first = wb.match(/<sheet\b([^>]*)\/?>/);
    if (first) {
      sheetName = attr(first[1], "name");
      const rid = attr(first[1], "r:id");
      const rels = get("xl/_rels/workbook.xml.rels");
      if (rid && rels) {
        for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
          if (attr(m[1], "Id") === rid) {
            const target = attr(m[1], "Target") ?? "";
            sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
            break;
          }
        }
      }
    }
  }
  const xml = get(sheetPath);
  if (!xml) throw new Error("no-sheet");

  const shared: string[] = [];
  const ss = get("xl/sharedStrings.xml");
  if (ss) for (const m of ss.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]));

  const rows: string[][] = [];
  // <row .../> (linha vazia só com formatação) não pode engolir a linha seguinte
  for (const rm of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    if (!rm[1]) continue;
    const row: string[] = [];
    let next = 0;
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const body = cm[2] ?? "";
      const idx = colIndex(attr(attrs, "r"), next);
      next = idx + 1;
      if (idx > 200) continue; // colunas demais: ignora o excesso
      const t = attr(attrs, "t");
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let val = "";
      if (t === "s") val = v != null ? shared[Number(v)] ?? "" : "";
      else if (t === "inlineStr") val = textOf(body);
      else if (t === "b") val = v === "1" ? "VERDADEIRO" : v === "0" ? "FALSO" : "";
      else val = v != null ? decodeXml(v) : "";
      while (row.length < idx) row.push("");
      row[idx] = val;
    }
    if (row.some((c) => c.trim() !== "")) rows.push(row);
    if (rows.length >= maxRows) break;
  }
  return { rows, sheet: sheetName };
}

/** Linhas → texto CSV com ponto e vírgula (o mesmo formato que a importação já lê). */
export function rowsToCsv(rows: string[][]): string {
  const cell = (s: string) => (/[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return rows.map((r) => r.map(cell).join(";")).join("\r\n");
}
