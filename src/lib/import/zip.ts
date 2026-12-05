/**
 * Leitor mínimo de ZIP e de planilha .xlsx, sem dependências e sem APIs de servidor:
 * roda no navegador (DecompressionStream "deflate-raw") e no servidor (zlib.inflateRawSync),
 * recebendo a função de descompactar por parâmetro.
 * Usado na importação do backup do Astrea (.zip com planilhas .xlsx ou .csv).
 */

export type Inflate = (data: Uint8Array, maxOut: number) => Promise<Uint8Array> | Uint8Array;
export type ZipEntry = { name: string; method: number; flags: number; compSize: number; size: number; offset: number };

export class ZipError extends Error {}

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

function nome(bytes: Uint8Array, utf8: boolean) {
  if (utf8) return new TextDecoder("utf-8").decode(bytes);
  // Sem o bit UTF-8, o padrão é CP437; nomes com acento de zips do Windows costumam vir em CP1252/UTF-8.
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}

/** Lista os arquivos do ZIP pelo diretório central. */
export function listZip(buf: Uint8Array): ZipEntry[] {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (u32(buf, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError("not-zip");
  const count = u16(buf, eocd + 10);
  let p = u32(buf, eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new ZipError("zip64");
  const out: ZipEntry[] = [];
  for (let i = 0; i < count && p + 46 <= buf.length; i++) {
    if (u32(buf, p) !== 0x02014b50) throw new ZipError("bad-zip");
    const flags = u16(buf, p + 8);
    const method = u16(buf, p + 10);
    const compSize = u32(buf, p + 20);
    const size = u32(buf, p + 24);
    const nameLen = u16(buf, p + 28);
    const extraLen = u16(buf, p + 30);
    const commentLen = u16(buf, p + 32);
    const offset = u32(buf, p + 42);
    const name = nome(buf.subarray(p + 46, p + 46 + nameLen), (flags & 0x0800) !== 0);
    out.push({ name, method, flags, compSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** Conteúdo descompactado de um arquivo do ZIP (limite de tamanho por arquivo). */
export async function readZipEntry(buf: Uint8Array, e: ZipEntry, inflate: Inflate, maxOut: number): Promise<Uint8Array> {
  if (e.flags & 0x1) throw new ZipError("encrypted");
  if (e.size > maxOut) throw new ZipError("too-big");
  if (u32(buf, e.offset) !== 0x04034b50) throw new ZipError("bad-zip");
  const nameLen = u16(buf, e.offset + 26);
  const extraLen = u16(buf, e.offset + 28);
  const start = e.offset + 30 + nameLen + extraLen;
  const data = buf.subarray(start, start + e.compSize);
  if (e.method === 0) return data.slice();
  if (e.method === 8) {
    const out = await inflate(data, maxOut);
    if (out.length > maxOut) throw new ZipError("too-big");
    return out;
  }
  throw new ZipError("unsupported-compression");
}

/** Descompactação no navegador (Chrome 80+, Firefox 113+, Safari 16.4+). */
export async function inflateNoNavegador(data: Uint8Array, maxOut: number): Promise<Uint8Array> {
  const DS = (globalThis as { DecompressionStream?: new (f: string) => TransformStream<Uint8Array, Uint8Array> }).DecompressionStream;
  if (!DS) throw new ZipError("no-decompression");
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DS("deflate-raw"));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxOut) { await reader.cancel(); throw new ZipError("too-big"); }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export const navegadorDescompacta = () =>
  typeof (globalThis as { DecompressionStream?: unknown }).DecompressionStream === "function" && (() => {
    try { new (globalThis as unknown as { DecompressionStream: new (f: string) => unknown }).DecompressionStream("deflate-raw"); return true; } catch { return false; }
  })();

// ---------------------------------------------------------------- .xlsx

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

/**
 * Primeira aba de um .xlsx (bytes) em linhas de texto.
 * `usado.bytes` soma o que foi de fato descompactado (para o limite total de quem chama).
 */
export async function xlsxRows(bytes: Uint8Array, inflate: Inflate, opts: { maxRows: number; maxUnzipped: number; usado?: { bytes: number } }): Promise<string[][]> {
  const entries = new Map(listZip(bytes).map((e) => [e.name, e]));
  let budget = opts.maxUnzipped;
  if (budget <= 0) throw new ZipError("too-big");
  const get = async (name: string) => {
    const e = entries.get(name);
    if (!e) return null;
    const raw = await readZipEntry(bytes, e, inflate, Math.max(1, budget));
    budget -= raw.length;
    if (opts.usado) opts.usado.bytes += raw.length;
    if (budget < 0) throw new ZipError("too-big");
    return new TextDecoder("utf-8").decode(raw);
  };
  let sheetPath = "xl/worksheets/sheet1.xml";
  const wb = await get("xl/workbook.xml");
  const first = wb?.match(/<sheet\b([^>]*)\/?>/);
  if (first) {
    const rid = attr(first[1], "r:id");
    const rels = await get("xl/_rels/workbook.xml.rels");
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
  const xml = await get(sheetPath);
  if (!xml) throw new ZipError("no-sheet");
  const shared: string[] = [];
  const ss = await get("xl/sharedStrings.xml");
  if (ss) for (const m of ss.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]));
  const rows: string[][] = [];
  for (const rm of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    if (!rm[1]) continue;
    const row: string[] = [];
    let next = 0;
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = cm[1];
      const body = cm[2] ?? "";
      const idx = colIndex(attr(a, "r"), next);
      next = idx + 1;
      if (idx > 200) continue;
      const t = attr(a, "t");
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
    if (rows.length >= opts.maxRows) break;
  }
  return rows;
}
