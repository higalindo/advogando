/**
 * QR Code em SVG, gerado no servidor e sem dependência (item 63, "Leve com você").
 * Codificador mínimo do padrão ISO/IEC 18004: modo byte, correção de erro nível M, versões 1 a 10
 * (até 213 bytes, sobra para um endereço do app). Escolhe a máscara de menor penalidade.
 */

// Nível M, índice = versão (1 a 10)
const ECC_POR_BLOCO = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCOS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const FORMATO_M = 0; // bits do nível M no formato (L=1, M=0, Q=3, H=2)

const bit = (x: number, i: number) => ((x >>> i) & 1) !== 0;

function gfMul(x: number, y: number) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function rsDivisor(grau: number) {
  const r = new Array<number>(grau).fill(0);
  r[grau - 1] = 1;
  let root = 1;
  for (let i = 0; i < grau; i++) {
    for (let j = 0; j < r.length; j++) {
      r[j] = gfMul(r[j], root);
      if (j + 1 < r.length) r[j] ^= r[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return r;
}

function rsResto(data: number[], divisor: number[]) {
  const r = divisor.map(() => 0);
  for (const b of data) {
    const fator = b ^ (r.shift() as number);
    r.push(0);
    for (let i = 0; i < divisor.length; i++) r[i] ^= gfMul(divisor[i], fator);
  }
  return r;
}

function modulosBrutos(ver: number) {
  let n = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const na = Math.floor(ver / 7) + 2;
    n -= (25 * na - 10) * na - 55;
    if (ver >= 7) n -= 36;
  }
  return n;
}

const codewordsDeDados = (ver: number) => Math.floor(modulosBrutos(ver) / 8) - ECC_POR_BLOCO[ver] * BLOCOS[ver];

function posicoesAlinhamento(ver: number, size: number) {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2;
  const passo = Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
  const r = [6];
  for (let p = size - 7; r.length < n; p -= passo) r.splice(1, 0, p);
  return r;
}

/** Codewords finais (dados + correção, intercalados). */
function codewords(bytes: number[], ver: number) {
  const capBits = codewordsDeDados(ver) * 8;
  const bits: number[] = [];
  const push = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  push(0b0100, 4);
  push(bytes.length, ver < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capBits - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capBits; pad ^= 0xec ^ 0x11) push(pad, 8);
  const dados: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    dados.push(v);
  }

  const nBlocos = BLOCOS[ver], eccLen = ECC_POR_BLOCO[ver];
  const brutos = Math.floor(modulosBrutos(ver) / 8);
  const curtos = nBlocos - (brutos % nBlocos);
  const tamCurto = Math.floor(brutos / nBlocos);
  const div = rsDivisor(eccLen);
  const blocos: number[][] = [];
  for (let i = 0, k = 0; i < nBlocos; i++) {
    const dat = dados.slice(k, k + tamCurto - eccLen + (i < curtos ? 0 : 1));
    k += dat.length;
    const ecc = rsResto(dat, div);
    if (i < curtos) dat.push(0);
    blocos.push(dat.concat(ecc));
  }
  const out: number[] = [];
  for (let i = 0; i < blocos[0].length; i++) {
    for (let j = 0; j < blocos.length; j++) {
      if (i !== tamCurto - eccLen || j >= curtos) out.push(blocos[j][i]);
    }
  }
  return out;
}

const MASCARAS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function montar(ver: number, cw: number[], mascara: number): boolean[][] {
  const size = ver * 4 + 17;
  const mod: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fn: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => { mod[y][x] = dark; fn[y][x] = true; };

  // Temporização
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  // Localizadores (com separador)
  const finder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || x >= size || y < 0 || y >= size) continue;
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      set(x, y, d !== 2 && d !== 4);
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  // Alinhamento
  const pos = posicoesAlinhamento(ver, size);
  for (let i = 0; i < pos.length; i++) for (let j = 0; j < pos.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  // Formato (nível + máscara)
  const dataF = (FORMATO_M << 3) | mascara;
  let rem = dataF;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const fbits = ((dataF << 10) | rem) ^ 0x5412;
  for (let i = 0; i <= 5; i++) set(8, i, bit(fbits, i));
  set(8, 7, bit(fbits, 6)); set(8, 8, bit(fbits, 7)); set(7, 8, bit(fbits, 8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(fbits, i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(fbits, i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(fbits, i));
  set(8, size - 8, true);
  // Versão (7 em diante)
  if (ver >= 7) {
    let r = ver;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const vbits = (ver << 12) | r;
    for (let i = 0; i < 18; i++) {
      const b = bit(vbits, i), a = size - 11 + (i % 3), c = Math.floor(i / 3);
      set(a, c, b); set(c, a, b);
    }
  }
  // Dados em zigue-zague
  let k = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
      const x = right - j;
      const subindo = ((right + 1) & 2) === 0;
      const y = subindo ? size - 1 - v : v;
      if (!fn[y][x] && k < cw.length * 8) {
        mod[y][x] = bit(cw[k >>> 3], 7 - (k & 7));
        k++;
      }
    }
  }
  // Máscara (só nos módulos de dados)
  const m = MASCARAS[mascara];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && m(x, y)) mod[y][x] = !mod[y][x];
  return mod;
}

/** Penalidade (regras N1 a N4 do padrão, versão direta). */
function penalidade(mod: boolean[][]) {
  const size = mod.length;
  let p = 0;
  const linhas: string[] = [];
  for (let y = 0; y < size; y++) linhas.push(mod[y].map((d) => (d ? "1" : "0")).join(""));
  for (let x = 0; x < size; x++) linhas.push(mod.map((row) => (row[x] ? "1" : "0")).join(""));
  for (const l of linhas) {
    for (const run of l.match(/0{5,}|1{5,}/g) ?? []) p += 3 + (run.length - 5);
    for (const pat of [/(?=10111010000)/g, /(?=00001011101)/g]) p += 40 * (l.match(pat)?.length ?? 0);
  }
  for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
    const c = mod[y][x];
    if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) p += 3;
  }
  let escuros = 0;
  for (const row of mod) for (const d of row) if (d) escuros++;
  p += 10 * Math.floor(Math.abs((escuros * 100) / (size * size) - 50) / 5);
  return p;
}

/** Matriz do QR (true = módulo escuro) ou null se o texto não couber na versão 10. */
export function qrMatrix(texto: string): boolean[][] | null {
  const bytes = Array.from(new TextEncoder().encode(texto));
  let ver = 1;
  for (; ver <= 10; ver++) {
    if (4 + (ver < 10 ? 8 : 16) + bytes.length * 8 <= codewordsDeDados(ver) * 8) break;
  }
  if (ver > 10) return null;
  const cw = codewords(bytes, ver);
  let melhor: boolean[][] | null = null, menor = Infinity;
  for (let m = 0; m < 8; m++) {
    const mod = montar(ver, cw, m);
    const p = penalidade(mod);
    if (p < menor) { menor = p; melhor = mod; }
  }
  return melhor;
}

/** QR em SVG, escuro sobre branco (também no tema escuro, para a câmera ler). */
export function QrCode({ text, label, className = "" }: { text: string; label: string; className?: string }) {
  const m = qrMatrix(text);
  if (!m) return null;
  const q = 4; // zona de silêncio
  const n = m.length + q * 2;
  let d = "";
  m.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x + q} ${y + q}h1v1h-1z`; }));
  return (
    <svg viewBox={`0 0 ${n} ${n}`} role="img" aria-label={label} shapeRendering="crispEdges" className={className}>
      <rect width={n} height={n} fill="#ffffff" />
      <path d={d} fill="#101828" />
    </svg>
  );
}
