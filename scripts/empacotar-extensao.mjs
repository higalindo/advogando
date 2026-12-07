// Gera o .zip da extensão do Chrome para enviar à Chrome Web Store.
// Uso: node scripts/empacotar-extensao.mjs  →  extensao/dist/advogando-extensao-<versão>.zip
// Leva só o que a extensão usa (sem nucleo.d.ts, sem dist/). Zip escrito à mão (deflate do zlib), sem dependências.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "extensao");
const ARQUIVOS = ["manifest.json", "fundo.js", "nucleo.js", "ponte.js", "popup.html", "popup.css", "popup.js", "icones/16.png", "icones/32.png", "icones/48.png", "icones/128.png"];
const manifesto = JSON.parse(fs.readFileSync(path.join(RAIZ, "manifest.json"), "utf8"));
for (const f of ARQUIVOS) if (!fs.existsSync(path.join(RAIZ, f))) throw new Error("Falta " + f);
// Todo arquivo citado no manifesto precisa ir no pacote
const citados = [manifesto.background.service_worker, manifesto.action.default_popup, ...Object.values(manifesto.icons), ...Object.values(manifesto.action.default_icon), ...manifesto.content_scripts.flatMap((c) => c.js)];
for (const c of citados) if (!ARQUIVOS.includes(c)) throw new Error("Manifesto cita arquivo fora do pacote: " + c);

const crcTab = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTab[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

const locais = [], central = [];
let pos = 0;
for (const nome of ARQUIVOS) {
  const dados = fs.readFileSync(path.join(RAIZ, nome));
  const comp = zlib.deflateRawSync(dados, { level: 9 });
  const nomeBuf = Buffer.from(nome, "utf8");
  const crc = crc32(dados);
  const loc = Buffer.alloc(30);
  loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(20, 4); loc.writeUInt16LE(0x0800, 6); loc.writeUInt16LE(8, 8);
  loc.writeUInt16LE(0, 10); loc.writeUInt16LE(0x21, 12); loc.writeUInt32LE(crc, 14); loc.writeUInt32LE(comp.length, 18);
  loc.writeUInt32LE(dados.length, 22); loc.writeUInt16LE(nomeBuf.length, 26); loc.writeUInt16LE(0, 28);
  locais.push(loc, nomeBuf, comp);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10);
  cen.writeUInt16LE(0, 12); cen.writeUInt16LE(0x21, 14); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(dados.length, 24);
  cen.writeUInt16LE(nomeBuf.length, 28); cen.writeUInt32LE(pos, 42);
  central.push(cen, nomeBuf);
  pos += 30 + nomeBuf.length + comp.length;
}
const tamCentral = central.reduce((s, b) => s + b.length, 0);
const fim = Buffer.alloc(22);
fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(ARQUIVOS.length, 8); fim.writeUInt16LE(ARQUIVOS.length, 10);
fim.writeUInt32LE(tamCentral, 12); fim.writeUInt32LE(pos, 16);
const saida = path.join(RAIZ, "dist", `advogando-extensao-${manifesto.version}.zip`);
fs.mkdirSync(path.dirname(saida), { recursive: true });
fs.writeFileSync(saida, Buffer.concat([...locais, ...central, fim]));
console.log("ok", saida, fs.statSync(saida).size, "bytes");
