import "server-only";
import { deflateRawSync } from "node:zlib";

/**
 * ZIP em fluxo (sem dependências): cada arquivo é escrito por inteiro (cabeçalho local com tamanhos e CRC
 * já conhecidos, sem descritor de dados) e o diretório central vai no fim. Memória: um arquivo por vez.
 * Sem ZIP64: o chamador limita o total (bem abaixo de 4 GB) e a quantidade de arquivos (< 65.535).
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d: Date) {
  // horário de Brasília (UTC-3) no carimbo dos arquivos
  const b = new Date(d.getTime() - 3 * 3_600_000);
  const time = (b.getUTCHours() << 11) | (b.getUTCMinutes() << 5) | Math.floor(b.getUTCSeconds() / 2);
  const date = ((b.getUTCFullYear() - 1980) << 9) | ((b.getUTCMonth() + 1) << 5) | b.getUTCDate();
  return { time, date };
}

export class ZipWriter {
  private centrals: Buffer[] = [];
  private offset = 0;
  private count = 0;
  private readonly stamp = dosDateTime(new Date());

  /** Bytes já escritos (para limitar o tamanho do pacote). */
  get size() { return this.offset; }
  get files() { return this.count; }

  /** Devolve os bytes da entrada (cabeçalho local + dados). `store`: sem compressão (PDF e imagens já vêm comprimidos). */
  entry(name: string, data: Buffer, opts: { store?: boolean } = {}): Buffer {
    const nameBuf = Buffer.from(name, "utf8");
    const method = opts.store ? 0 : 8;
    const body = opts.store ? data : deflateRawSync(data);
    const crc = crc32(data);
    const { time, date } = this.stamp;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36); ch.writeUInt32LE(0, 38); ch.writeUInt32LE(this.offset, 42);
    this.centrals.push(ch, nameBuf);
    const out = Buffer.concat([lh, nameBuf, body]);
    this.offset += out.length;
    this.count++;
    return out;
  }

  /** Diretório central + fim do arquivo. */
  finish(): Buffer {
    const cd = Buffer.concat(this.centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6);
    end.writeUInt16LE(this.count, 8); end.writeUInt16LE(this.count, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(this.offset, 16); end.writeUInt16LE(0, 20);
    return Buffer.concat([cd, end]);
  }
}

/** ReadableStream a partir de um gerador assíncrono de pedaços (respeita o ritmo de quem baixa). */
export function streamFrom(gen: AsyncGenerator<Buffer>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await gen.next();
        if (done) controller.close();
        else controller.enqueue(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      } catch (e) {
        controller.error(e);
      }
    },
    async cancel() { await gen.return(undefined); },
  });
}
