/**
 * Extração simples do texto de um PDF, sem dependências (só node:zlib). Feita para intimações e despachos
 * exportados do PJe, eproc, e-SAJ e Domicílio: PDFs gerados por sistema, com texto de verdade.
 *
 * O que cobre: objetos soltos e dentro de "object streams" (PDF 1.5+), conteúdo comprimido (FlateDecode),
 * fontes com tabela ToUnicode (o caso comum: Identity-H com subconjunto da fonte) e fontes simples em
 * WinAnsi. A ordem das páginas segue a árvore /Pages.
 *
 * O que NÃO cobre (devolve um motivo, e a tela pede para colar o texto): PDF digitalizado (imagem, sem
 * texto), PDF protegido por senha/criptografia e fontes sem tabela de caracteres (o texto sairia ilegível).
 *
 * Puro (sem banco e sem rede): testado em tests/pdf-texto.test.ts.
 */
import { inflateSync, constants as zc } from "node:zlib";

export type MotivoPdfSemTexto = "nao_pdf" | "criptografado" | "sem_texto" | "ilegivel" | "grande_demais";
export type ResultadoPdf = { ok: true; texto: string; paginas: number } | { ok: false; motivo: MotivoPdfSemTexto };

/** Mensagens para a tela, em linguagem simples. */
export const MENSAGEM_PDF: Record<MotivoPdfSemTexto, string> = {
  nao_pdf: "O arquivo não parece ser um PDF. Envie o PDF da intimação ou cole o texto.",
  criptografado: "Este PDF está protegido e não dá para ler o texto dele. Abra a intimação no sistema do tribunal, copie o texto e cole aqui.",
  sem_texto: "Este PDF é uma imagem (documento digitalizado), sem texto para ler. Copie o texto da intimação no sistema do tribunal e cole aqui.",
  ilegivel: "Não conseguimos ler o texto deste PDF (a fonte dele não traz os caracteres). Copie o texto da intimação e cole aqui.",
  grande_demais: "O PDF é grande demais para ler aqui. Envie só a intimação (poucas páginas) ou cole o texto.",
};

/** Teto do conteúdo descomprimido somado (evita "bomba" de compressão). */
const MAX_DESCOMPRIMIDO = 40 * 1024 * 1024;
/** Páginas lidas no máximo: intimação tem poucas; o resto é anexo. */
const MAX_PAGINAS = 60;
/** Objetos lidos no máximo: PDF de intimação tem centenas; dezenas de milhares é arquivo montado para travar. */
const MAX_OBJETOS = 20_000;
/** Tempo máximo de leitura dos objetos (ms): estourou, devolve "grande demais" em vez de prender a função. */
const MAX_MS = 3_000;

/** `bruto`: bytes do stream ainda comprimidos; a descompressão é sob demanda (imagens e fontes nunca são abertas). */
type Obj = { dict: string; bruto: Buffer | null; dec?: Buffer | null };

/** cp1252 nas posições 0x80–0x9F (o resto coincide com latin1). */
const CP1252: Record<number, string> = {
  0x80: "€", 0x82: "‚", 0x83: "ƒ", 0x84: "„", 0x85: "…", 0x86: "†", 0x87: "‡", 0x88: "ˆ", 0x89: "‰", 0x8a: "Š",
  0x8b: "‹", 0x8c: "Œ", 0x8e: "Ž", 0x91: "‘", 0x92: "’", 0x93: "“", 0x94: "”", 0x95: "•", 0x96: "–", 0x97: "—",
  0x98: "˜", 0x99: "™", 0x9a: "š", 0x9b: "›", 0x9c: "œ", 0x9e: "ž", 0x9f: "Ÿ",
};
const byteParaChar = (b: number) => CP1252[b] ?? String.fromCharCode(b);

class Orcamento {
  usado = 0;
  gastar(n: number) {
    this.usado += n;
    if (this.usado > MAX_DESCOMPRIMIDO) throw new Error("grande_demais");
  }
}

/** Descomprime FlateDecode tolerando final truncado. Outros filtros (imagens) ficam de fora. */
function decodificar(dict: string, bruto: Buffer, orc: Orcamento): Buffer | null {
  const filtro = /\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(dict)?.[1] ?? "";
  if (!filtro) return bruto;
  const filtros = filtro.match(/\/\w+/g) ?? [];
  if (filtros.length !== 1 || !/^\/(FlateDecode|Fl)$/.test(filtros[0])) return null;
  try {
    const out = inflateSync(bruto, { finishFlush: zc.Z_SYNC_FLUSH, maxOutputLength: MAX_DESCOMPRIMIDO });
    orc.gastar(out.length);
    return out;
  } catch (e) {
    if ((e as Error).message === "grande_demais") throw e;
    return null;
  }
}

/** Stream descomprimido do objeto (com cache). */
function streamDe(o: Obj | undefined, orc: Orcamento): Buffer | null {
  if (!o?.bruto) return null;
  if (o.dec === undefined) o.dec = decodificar(o.dict, o.bruto, orc);
  return o.dec;
}

/** Lê todos os objetos "N G obj ... endobj" (e os de dentro dos object streams). */
function lerObjetos(s: string, buf: Buffer, orc: Orcamento): Map<number, Obj> {
  const objs = new Map<number, Obj>();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  const inicio = Date.now();
  let lidos = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (++lidos > MAX_OBJETOS || (lidos % 500 === 0 && Date.now() - inicio > MAX_MS)) throw new Error("grande_demais");
    const num = Number(m[1]);
    const ini = m.index + m[0].length;
    const fimObj = s.indexOf("endobj", ini);
    if (fimObj < 0) break;
    // "stream" só dentro deste objeto: procurar até o fim do arquivo deixaria a leitura quadrática
    const rel = s.slice(ini, fimObj).indexOf("stream");
    const st = rel >= 0 ? ini + rel : -1;
    if (st >= 0) {
      const dict = s.slice(ini, st);
      let dados = st + 6;
      if (s[dados] === "\r") dados++;
      if (s[dados] === "\n") dados++;
      // /Length direto, se bater com "endstream"; senão procura a palavra
      const len = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
      let fimDados = -1;
      if (len) {
        const cand = dados + Number(len[1]);
        if (/^\s*endstream/.test(s.slice(cand, cand + 20))) fimDados = cand;
      }
      if (fimDados < 0) {
        fimDados = s.indexOf("endstream", dados);
        if (fimDados < 0) break;
        while (fimDados > dados && (s[fimDados - 1] === "\n" || s[fimDados - 1] === "\r")) fimDados--;
      }
      const fimStream = s.indexOf("endstream", fimDados);
      const proximo = s.indexOf("endobj", fimStream >= 0 ? fimStream : fimDados);
      const obj: Obj = { dict, bruto: buf.subarray(dados, fimDados) };
      objs.set(num, obj);
      re.lastIndex = proximo >= 0 ? proximo + 6 : fimDados;
      // Object stream: objetos comprimidos dentro dele
      const stream = /\/Type\s*\/ObjStm/.test(dict) ? streamDe(obj, orc) : null;
      if (stream) {
        const n = Number(/\/N\s+(\d+)/.exec(dict)?.[1] ?? 0);
        const first = Number(/\/First\s+(\d+)/.exec(dict)?.[1] ?? 0);
        const conteudo = stream.toString("latin1");
        const cab = conteudo.slice(0, first).trim().split(/\s+/).map(Number);
        for (let k = 0; k < n && 2 * k + 1 < cab.length; k++) {
          const onum = cab[2 * k], off = cab[2 * k + 1];
          const prox = 2 * k + 3 < cab.length ? cab[2 * k + 3] : conteudo.length - first;
          if (!objs.has(onum)) objs.set(onum, { dict: conteudo.slice(first + off, first + prox), bruto: null });
        }
      }
    } else {
      objs.set(num, { dict: s.slice(ini, fimObj), bruto: null });
      re.lastIndex = fimObj + 6;
    }
  }
  return objs;
}

// ---------------------------------------------------------------------------
// Dicionários (o mínimo para achar páginas, recursos e fontes)
// ---------------------------------------------------------------------------

/** Conteúdo do dicionário << >> que segue a chave (balanceado), ou null. */
function subDict(dict: string, chave: string): string | null {
  const i = dict.search(new RegExp(`\\/${chave}\\s*<<`));
  if (i < 0) return null;
  let p = dict.indexOf("<<", i);
  let prof = 0;
  const ini = p;
  for (; p < dict.length - 1; p++) {
    if (dict[p] === "<" && dict[p + 1] === "<") { prof++; p++; continue; }
    if (dict[p] === ">" && dict[p + 1] === ">") { prof--; p++; if (prof === 0) return dict.slice(ini + 2, p - 1); }
  }
  return null;
}
const refDe = (dict: string, chave: string): number | null => {
  const m = new RegExp(`\\/${chave}\\s+(\\d+)\\s+\\d+\\s+R`).exec(dict);
  return m ? Number(m[1]) : null;
};
/** Valor da chave: dicionário direto ou o dicionário do objeto referenciado. */
function dictOuRef(objs: Map<number, Obj>, dict: string, chave: string): string | null {
  const direto = subDict(dict, chave);
  if (direto !== null) return direto;
  const r = refDe(dict, chave);
  return r !== null ? objs.get(r)?.dict ?? null : null;
}

// ---------------------------------------------------------------------------
// ToUnicode
// ---------------------------------------------------------------------------

type CMap = { largura: number; mapa: Map<number, string> };

const hexParaTexto = (h: string) => {
  const limpo = h.replace(/[^0-9a-f]/gi, "");
  let out = "";
  for (let i = 0; i + 3 < limpo.length + 0; i += 4) out += String.fromCharCode(parseInt(limpo.slice(i, i + 4), 16));
  if (limpo.length % 4 === 2) out += String.fromCharCode(parseInt(limpo.slice(-2), 16));
  return out;
};

export function lerCMap(texto: string): CMap {
  const mapa = new Map<number, string>();
  let largura = 1;
  const cs = /begincodespacerange([\s\S]*?)endcodespacerange/.exec(texto);
  if (cs) {
    const h = /<([0-9a-fA-F]+)>/.exec(cs[1]);
    if (h) largura = Math.max(1, Math.ceil(h[1].length / 2));
  }
  for (const bloco of texto.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of bloco[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) {
      mapa.set(parseInt(m[1], 16), hexParaTexto(m[2]));
      if (!cs) largura = Math.max(largura, Math.ceil(m[1].length / 2));
    }
  }
  for (const bloco of texto.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of bloco[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)) {
      const lo = parseInt(m[1], 16), hi = parseInt(m[2], 16);
      if (!cs) largura = Math.max(largura, Math.ceil(m[1].length / 2));
      if (hi < lo || hi - lo > 65_535) continue;
      if (m[3].startsWith("[")) {
        const itens = [...m[3].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => hexParaTexto(x[1]));
        itens.forEach((t, k) => { if (lo + k <= hi) mapa.set(lo + k, t); });
      } else {
        const base = m[3].slice(1, -1);
        const ultimo = parseInt(base.slice(-4) || "0", 16);
        const prefixo = hexParaTexto(base.slice(0, Math.max(0, base.length - 4)));
        for (let c = lo; c <= hi; c++) mapa.set(c, prefixo + String.fromCharCode(ultimo + (c - lo)));
      }
    }
  }
  return { largura, mapa };
}

// ---------------------------------------------------------------------------
// Conteúdo da página
// ---------------------------------------------------------------------------

type Token = { t: "str"; v: number[] } | { t: "num"; v: number } | { t: "nome"; v: string } | { t: "op"; v: string } | { t: "arr"; v: Token[] };

const ESPACO = (c: number) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09 || c === 0x0c || c === 0x00;
const DELIM = (c: number) => ESPACO(c) || c === 0x28 || c === 0x29 || c === 0x3c || c === 0x3e || c === 0x5b || c === 0x5d || c === 0x2f || c === 0x7b || c === 0x7d || c === 0x25;

/** Tokeniza um content stream (bytes). Pula imagens embutidas (BI … ID … EI) e dicionários inline. */
function* tokens(b: Buffer): Generator<Token> {
  let i = 0;
  const n = b.length;
  const pilhaArr: Token[][] = [];
  const emitir = function* (tk: Token): Generator<Token> {
    if (pilhaArr.length) pilhaArr[pilhaArr.length - 1].push(tk);
    else yield tk;
  };
  while (i < n) {
    const c = b[i];
    if (ESPACO(c)) { i++; continue; }
    if (c === 0x25) { while (i < n && b[i] !== 0x0a && b[i] !== 0x0d) i++; continue; } // comentário
    if (c === 0x28) { // (literal)
      const out: number[] = [];
      let prof = 1; i++;
      while (i < n && prof > 0) {
        const d = b[i];
        if (d === 0x5c) {
          const e = b[i + 1];
          i += 2;
          if (e === 0x6e) out.push(0x0a); else if (e === 0x72) out.push(0x0d); else if (e === 0x74) out.push(0x09);
          else if (e === 0x62) out.push(0x08); else if (e === 0x66) out.push(0x0c);
          else if (e === 0x0d) { if (b[i] === 0x0a) i++; }
          else if (e === 0x0a) { /* continuação de linha */ }
          else if (e >= 0x30 && e <= 0x37) {
            let oct = e - 0x30, k = 0;
            while (k < 2 && b[i] >= 0x30 && b[i] <= 0x37) { oct = oct * 8 + (b[i] - 0x30); i++; k++; }
            out.push(oct & 0xff);
          } else if (e !== undefined) out.push(e);
          continue;
        }
        if (d === 0x28) prof++;
        else if (d === 0x29) { prof--; if (prof === 0) { i++; break; } }
        out.push(d); i++;
      }
      yield* emitir({ t: "str", v: out });
      continue;
    }
    if (c === 0x3c && b[i + 1] === 0x3c) { // << dicionário inline >>: pula balanceado
      let prof = 0;
      while (i < n) {
        if (b[i] === 0x3c && b[i + 1] === 0x3c) { prof++; i += 2; continue; }
        if (b[i] === 0x3e && b[i + 1] === 0x3e) { prof--; i += 2; if (prof === 0) break; continue; }
        if (b[i] === 0x28) { // string dentro do dicionário
          let p = 1; i++;
          while (i < n && p > 0) { if (b[i] === 0x5c) { i += 2; continue; } if (b[i] === 0x28) p++; else if (b[i] === 0x29) p--; i++; }
          continue;
        }
        i++;
      }
      continue;
    }
    if (c === 0x3c) { // <hex>
      let j = i + 1, hex = "";
      while (j < n && b[j] !== 0x3e) { const ch = String.fromCharCode(b[j]); if (/[0-9a-fA-F]/.test(ch)) hex += ch; j++; }
      if (hex.length % 2) hex += "0";
      const out: number[] = [];
      for (let k = 0; k < hex.length; k += 2) out.push(parseInt(hex.slice(k, k + 2), 16));
      i = j + 1;
      yield* emitir({ t: "str", v: out });
      continue;
    }
    if (c === 0x5b) { pilhaArr.push([]); i++; continue; }
    if (c === 0x5d) {
      i++;
      const arr = pilhaArr.pop();
      if (arr) yield* emitir({ t: "arr", v: arr });
      continue;
    }
    if (c === 0x2f) { // /Nome
      let j = i + 1;
      while (j < n && !DELIM(b[j])) j++;
      yield* emitir({ t: "nome", v: b.toString("latin1", i + 1, j) });
      i = j;
      continue;
    }
    if (c === 0x7b || c === 0x7d || c === 0x3e || c === 0x29) { i++; continue; }
    let j = i;
    while (j < n && !DELIM(b[j])) j++;
    if (j === i) { i++; continue; }
    const palavra = b.toString("latin1", i, j);
    i = j;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(palavra)) { yield* emitir({ t: "num", v: Number(palavra) }); continue; }
    if (palavra === "BI") { // imagem embutida: pula até " EI"
      const fim = b.indexOf("EI", i);
      let k = fim;
      while (k >= 0 && !(ESPACO(b[k - 1] ?? 0x20) && (k + 2 >= n || ESPACO(b[k + 2])))) k = b.indexOf("EI", k + 2);
      i = k < 0 ? n : k + 2;
      continue;
    }
    yield* emitir({ t: "op", v: palavra });
  }
}

type Fonte = { cmap: CMap | null };

function textoDaPagina(conteudo: Buffer, fontes: Map<string, Fonte>): string {
  let out = "";
  let fonte: Fonte | null = null;
  let ultimoY: number | null = null;
  let ultimoX = 0;
  const ops: Token[] = [];
  const nl = () => { if (out && !out.endsWith("\n")) out += "\n"; };
  const sp = () => { if (out && !/[\s]$/.test(out)) out += " "; };
  const decod = (bytes: number[]) => {
    const cm = fonte?.cmap;
    if (cm && cm.mapa.size) {
      let s = "";
      for (let k = 0; k + cm.largura <= bytes.length; k += cm.largura) {
        let code = 0;
        for (let q = 0; q < cm.largura; q++) code = code * 256 + bytes[k + q];
        s += cm.mapa.get(code) ?? "";
      }
      return s;
    }
    return bytes.map(byteParaChar).join("");
  };
  for (const tk of tokens(conteudo)) {
    if (tk.t !== "op") { ops.push(tk); if (ops.length > 64) ops.shift(); continue; }
    const op = tk.v;
    const arg = (k: number) => ops[ops.length - k];
    switch (op) {
      case "Tf": {
        const nome = ops.length >= 2 && ops[ops.length - 2].t === "nome" ? (ops[ops.length - 2] as { v: string }).v : null;
        fonte = nome ? fontes.get(nome) ?? null : null;
        break;
      }
      case "Tj": { const s = arg(1); if (s?.t === "str") out += decod(s.v); break; }
      case "'": case "\"": { nl(); const s = arg(1); if (s?.t === "str") out += decod(s.v); break; }
      case "TJ": {
        const a = arg(1);
        if (a?.t === "arr") for (const e of a.v) {
          if (e.t === "str") out += decod(e.v);
          else if (e.t === "num" && e.v < -250) sp();
        }
        break;
      }
      case "Td": case "TD": {
        const ty = arg(1), tx = arg(2);
        if (ty?.t === "num" && Math.abs(ty.v) > 0.5) nl();
        else if (tx?.t === "num" && tx.v > 0.5) sp();
        break;
      }
      case "T*": nl(); break;
      case "Tm": {
        const y = arg(1), x = arg(2);
        if (y?.t === "num") {
          if (ultimoY !== null && Math.abs(y.v - ultimoY) > 1) nl();
          else if (ultimoY !== null && x?.t === "num" && x.v < ultimoX) sp();
          if (x?.t === "num") ultimoX = x.v;
          ultimoY = y.v;
        }
        break;
      }
      case "BT": break;
      case "ET": break;
      default: break;
    }
    ops.length = 0;
  }
  return out;
}

/** Fontes da página: nome do recurso → tabela ToUnicode (se houver). */
function fontesDaPagina(objs: Map<number, Obj>, recursos: string | null, cache: Map<number, CMap | null>, orc: Orcamento): Map<string, Fonte> {
  const fontes = new Map<string, Fonte>();
  if (!recursos) return fontes;
  const dictFontes = dictOuRef(objs, recursos, "Font");
  if (!dictFontes) return fontes;
  for (const m of dictFontes.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
    const fobj = objs.get(Number(m[2]));
    const tu = fobj ? refDe(fobj.dict, "ToUnicode") : null;
    let cmap: CMap | null = null;
    if (tu !== null) {
      if (!cache.has(tu)) {
        const st = streamDe(objs.get(tu), orc);
        cache.set(tu, st ? lerCMap(st.toString("latin1")) : null);
      }
      cmap = cache.get(tu) ?? null;
    }
    fontes.set(m[1], { cmap });
  }
  return fontes;
}

/** Páginas na ordem da árvore /Pages (ou na ordem do arquivo, se a árvore não for achada). */
function paginasEmOrdem(objs: Map<number, Obj>): number[] {
  const ehPagina = (d: string) => /\/Type\s*\/Page(?!s)/.test(d);
  let raiz: number | null = null;
  for (const [, o] of objs) {
    if (/\/Type\s*\/Catalog/.test(o.dict)) { raiz = refDe(o.dict, "Pages"); break; }
  }
  const out: number[] = [];
  const visto = new Set<number>();
  const andar = (num: number, prof: number) => {
    if (visto.has(num) || prof > 30 || out.length >= MAX_PAGINAS) return;
    visto.add(num);
    const o = objs.get(num);
    if (!o) return;
    if (ehPagina(o.dict)) { out.push(num); return; }
    const kids = /\/Kids\s*\[([^\]]*)\]/.exec(o.dict)?.[1] ?? "";
    for (const k of kids.matchAll(/(\d+)\s+\d+\s+R/g)) andar(Number(k[1]), prof + 1);
  };
  if (raiz !== null) andar(raiz, 0);
  if (!out.length) for (const [num, o] of objs) { if (ehPagina(o.dict) && out.length < MAX_PAGINAS) out.push(num); }
  return out;
}

/** Recursos da página (herdados do /Pages pai quando a página não tem). */
function recursosDaPagina(objs: Map<number, Obj>, dict: string): string | null {
  let d: string | null = dict;
  for (let k = 0; d && k < 30; k++) {
    const r = dictOuRef(objs, d, "Resources");
    if (r) return r;
    const pai = refDe(d, "Parent");
    d = pai !== null ? objs.get(pai)?.dict ?? null : null;
  }
  return null;
}

/** Arruma o texto: espaços repetidos, linhas vazias em série, hífen de quebra de linha. */
export function arrumarTexto(t: string): string {
  return t
    .replace(/ /g, " ")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/(\p{Ll})-\n(\p{Ll})/gu, "$1$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** O texto tem cara de texto (letras e pontuação), e não de códigos de fonte sem tabela? */
export function pareceTexto(t: string): boolean {
  const semEspaco = t.replace(/\s/g, "");
  if (semEspaco.length < 40) return false;
  const letras = (semEspaco.match(/\p{L}/gu) ?? []).length;
  const bons = (semEspaco.match(/[\p{L}\p{N}.,;:!?()[\]{}"'“”‘’ºª§°%$&@#*/\\+\-–—_=<>|]/gu) ?? []).length;
  return letras >= 30 && bons / semEspaco.length >= 0.9;
}

export function extrairTextoPdf(entrada: Uint8Array): ResultadoPdf {
  const buf = Buffer.from(entrada.buffer, entrada.byteOffset, entrada.byteLength);
  if (buf.subarray(0, 1024).indexOf("%PDF-") < 0) return { ok: false, motivo: "nao_pdf" };
  const s = buf.toString("latin1");
  if (/\/Encrypt\s+(\d+\s+\d+\s+R|<<)/.test(s)) return { ok: false, motivo: "criptografado" };
  const orc = new Orcamento();
  try {
    const objs = lerObjetos(s, buf, orc);
    const paginas = paginasEmOrdem(objs);
    const cache = new Map<number, CMap | null>();
    const partes: string[] = [];
    for (const num of paginas) {
      const pg = objs.get(num)!;
      const fontes = fontesDaPagina(objs, recursosDaPagina(objs, pg.dict), cache, orc);
      const refs: number[] = [];
      const arr = /\/Contents\s*\[([^\]]*)\]/.exec(pg.dict);
      if (arr) for (const r of arr[1].matchAll(/(\d+)\s+\d+\s+R/g)) refs.push(Number(r[1]));
      else { const r = refDe(pg.dict, "Contents"); if (r !== null) refs.push(r); }
      const conteudo = Buffer.concat(refs.map((r) => streamDe(objs.get(r), orc)).filter((x): x is Buffer => !!x).flatMap((b) => [b, Buffer.from("\n")]));
      partes.push(textoDaPagina(conteudo, fontes));
    }
    const texto = arrumarTexto(partes.join("\n\n"));
    if (texto.replace(/\s/g, "").length < 40) return { ok: false, motivo: "sem_texto" };
    if (!pareceTexto(texto)) return { ok: false, motivo: "ilegivel" };
    return { ok: true, texto, paginas: paginas.length };
  } catch (e) {
    if ((e as Error).message === "grande_demais") return { ok: false, motivo: "grande_demais" };
    return { ok: false, motivo: "ilegivel" };
  }
}
