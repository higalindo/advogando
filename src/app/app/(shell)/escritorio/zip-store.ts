/**
 * Monta um .zip mínimo, sem compressão (método 0), com um arquivo só. Usado para aceitar uma planilha .xlsx
 * avulsa do Astrea no mesmo leitor do backup (.zip). Puro, roda no navegador.
 */

let tabela: Uint32Array | null = null;
function crc32(b: Uint8Array): number {
  if (!tabela) {
    tabela = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; tabela[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = tabela[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipUmArquivo(nome: string, dados: Uint8Array): Uint8Array {
  const n = new TextEncoder().encode(nome);
  const crc = crc32(dados);
  const local = 30 + n.length;
  const central = 46 + n.length;
  const out = new Uint8Array(local + dados.length + central + 22);
  const v = new DataView(out.buffer);
  // cabeçalho local
  v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true);
  v.setUint32(14, crc, true); v.setUint32(18, dados.length, true); v.setUint32(22, dados.length, true); v.setUint16(26, n.length, true);
  out.set(n, 30); out.set(dados, local);
  // diretório central
  const c = local + dados.length;
  v.setUint32(c, 0x02014b50, true); v.setUint16(c + 4, 20, true); v.setUint16(c + 6, 20, true); v.setUint16(c + 8, 0x0800, true);
  v.setUint16(c + 10, 0, true); v.setUint32(c + 16, crc, true); v.setUint32(c + 20, dados.length, true); v.setUint32(c + 24, dados.length, true);
  v.setUint16(c + 28, n.length, true); v.setUint32(c + 42, 0, true); out.set(n, c + 46);
  // fim do diretório
  const e = c + central;
  v.setUint32(e, 0x06054b50, true); v.setUint16(e + 8, 1, true); v.setUint16(e + 10, 1, true);
  v.setUint32(e + 12, central, true); v.setUint32(e + 16, c, true);
  return out;
}
