/**
 * Regras puras de Clientes (sem banco nem React): iniciais do avatar, telefone com DDD, canais bloqueados (LGPD),
 * título do processo pelas partes e os documentos do cliente (tipos aceitos, caminho no bucket, tamanho legível).
 * Usado pelas telas, pelas server actions (src/app/app/_actions/clientes.ts), pelas rotas e por tests/clientes-paridade.test.ts.
 */

/* ---------- Avatar ---------- */

/** Até duas iniciais: primeira e última palavra ("Maria da Silva" → "MS"). Ignora "da", "de", "dos"... */
export function iniciais(nome: string | null | undefined): string {
  const partes = String(nome ?? "").trim().split(/\s+/).filter((p) => p && !/^(d[aeo]s?|e)$/i.test(p));
  if (!partes.length) return "?";
  const a = partes[0].charAt(0);
  const b = partes.length > 1 ? partes[partes.length - 1].charAt(0) : "";
  return (a + b).toUpperCase();
}

/* ---------- Telefone ---------- */

export const TELEFONE_ERRO = "Telefone inválido. Use DDD e número, ex.: (11) 98765-4321.";

/** Telefone (só dígitos) com DDD: 10 ou 11 dígitos, ou com o 55 do país na frente (12 ou 13). Vazio é válido. */
export function telefoneValido(digitos: string): boolean {
  const n = digitos.length;
  if (!n) return true;
  if (n < 10 || n > 13) return false;
  if (n >= 12 && !digitos.startsWith("55")) return false;
  return true;
}

/* ---------- Canais e LGPD ---------- */

export type CanalLgpd = "whatsapp" | "email" | "ligacao";
export const CANAIS_LGPD: [CanalLgpd, string][] = [["whatsapp", "WhatsApp"], ["email", "E-mail"], ["ligacao", "Ligação"]];
export type Bloqueio = { em: string; motivo: string | null; por: string | null };
export type Bloqueios = Partial<Record<CanalLgpd, Bloqueio>>;

/** Lê clients.canais_bloqueados (jsonb) sem confiar no formato. */
export function lerBloqueios(v: unknown): Bloqueios {
  const out: Bloqueios = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [canal] of CANAIS_LGPD) {
    const b = (v as Record<string, unknown>)[canal];
    if (b && typeof b === "object" && !Array.isArray(b)) {
      const o = b as Record<string, unknown>;
      out[canal] = {
        em: typeof o.em === "string" ? o.em : "",
        motivo: typeof o.motivo === "string" && o.motivo.trim() ? o.motivo : null,
        por: typeof o.por === "string" ? o.por : null,
      };
    }
  }
  return out;
}

/** O canal pode ser usado para falar com o cliente? (não bloqueado e sem "não contatar"). */
export function canalLiberado(canal: CanalLgpd, c: { canais_bloqueados?: unknown; preferred_channel?: string | null }): boolean {
  if (c.preferred_channel === "nenhum") return false;
  return !lerBloqueios(c.canais_bloqueados)[canal];
}

/* ---------- Processo ---------- */

/** "Autor x Réu e outros" a partir das partes (ativo × passivo); null sem as duas pontas. */
export function tituloPorPartes(partes: { nome: string; polo: string }[]): string | null {
  const ativos = partes.filter((p) => p.polo === "ativo");
  const passivos = partes.filter((p) => p.polo === "passivo");
  if (!ativos.length && !passivos.length) return null;
  const a = ativos[0]?.nome ?? null;
  const b = passivos[0]?.nome ?? null;
  const outros = ativos.length + passivos.length > 2 || partes.length > ativos.length + passivos.length ? " e outros" : "";
  if (a && b) return `${a} x ${b}${outros}`;
  return `${a ?? b}${outros}`;
}

/* ---------- Documentos do cliente ---------- */

export const DOC_BUCKET = "clientes-documentos";
/** Por arquivo (o bucket recusa acima disso). */
export const DOC_MAX_BYTES = 30 * 1024 * 1024;
/** Espaço do escritório para documentos de clientes. */
export const DOC_COTA_BYTES = 5 * 1024 * 1024 * 1024;
export const DOC_ACEITA = ".pdf,.jpg,.jpeg,.png,.heic,.heif,.doc,.docx,.xls,.xlsx,.txt,.csv,application/pdf,image/jpeg,image/png,image/heic";

export type TipoDoc = { ext: string; mime: string };
const T = {
  pdf: { ext: "pdf", mime: "application/pdf" },
  jpg: { ext: "jpg", mime: "image/jpeg" },
  png: { ext: "png", mime: "image/png" },
  heic: { ext: "heic", mime: "image/heic" },
  doc: { ext: "doc", mime: "application/msword" },
  docx: { ext: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  xls: { ext: "xls", mime: "application/vnd.ms-excel" },
  xlsx: { ext: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  txt: { ext: "txt", mime: "text/plain" },
  csv: { ext: "csv", mime: "text/csv" },
} satisfies Record<string, TipoDoc>;

/** Extensão normalizada do nome do arquivo (jpeg → jpg, heif → heic); "" se não tiver. */
export function extensaoDe(nome: string): string {
  const e = String(nome ?? "").split(".").pop()?.toLowerCase() ?? "";
  if (!e || e === nome.toLowerCase()) return "";
  return e === "jpeg" ? "jpg" : e === "heif" ? "heic" : e;
}

/** Tipo previsto pelo nome (antes do envio). null = extensão não aceita. */
export function tipoPelaExtensao(nome: string): TipoDoc | null {
  const e = extensaoDe(nome);
  return (T as Record<string, TipoDoc>)[e] ?? null;
}

/**
 * Confere o conteúdo pelos bytes iniciais, junto com a extensão (Word/Excel novos são ZIP; antigos, OLE).
 * Texto: só com extensão .txt/.csv e sem byte nulo na amostra. Devolve o tipo final ou null.
 */
export function conferirDocumento(b: Uint8Array, nome: string): TipoDoc | null {
  const at = (i: number, ...xs: number[]) => b.length >= i + xs.length && xs.every((x, k) => b[i + k] === x);
  const ext = extensaoDe(nome);
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return T.pdf;
  if (at(0, 0xff, 0xd8, 0xff)) return T.jpg;
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return T.png;
  if (at(4, 0x66, 0x74, 0x79, 0x70) && b.length >= 12 && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(String.fromCharCode(...b.slice(8, 12)))) return T.heic;
  if (at(0, 0x50, 0x4b, 0x03, 0x04)) return ext === "docx" ? T.docx : ext === "xlsx" ? T.xlsx : null;
  if (at(0, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return ext === "doc" ? T.doc : ext === "xls" ? T.xls : null;
  if ((ext === "txt" || ext === "csv") && b.length > 0 && !b.includes(0)) return ext === "csv" ? T.csv : T.txt;
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ARQ = /^(\d{10,16})-([a-z0-9]{8})\.(pdf|jpg|png|heic|doc|docx|xls|xlsx|txt|csv)$/;

/** Caminho no bucket: `${officeId}/${timestamp}-${aleatório}.${ext}` (não depende do cliente: sobrevive a juntar cadastros). */
export function caminhoDocumento(officeId: string, ext: string, agora = Date.now(), aleatorio = Math.random().toString(36).slice(2, 10).padEnd(8, "0")): string {
  return `${officeId}/${agora}-${aleatorio.slice(0, 8)}.${ext}`;
}

/** true se `p` é um caminho legítimo deste escritório (sem "../", extensão aceita). */
export function caminhoDocumentoValido(officeId: string, p: unknown): p is string {
  if (typeof p !== "string" || !UUID.test(officeId)) return false;
  const pre = `${officeId}/`;
  return p.startsWith(pre) && ARQ.test(p.slice(pre.length));
}

/** Nome de arquivo seguro para guardar e mostrar. */
export function nomeArquivoLimpo(s: unknown, ext: string): string {
  return String(s ?? "").replace(/[^\p{L}\p{N}._ ()-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 150) || `documento.${ext}`;
}

/** "0 B", "12 KB", "3,4 MB", "5,0 GB" (pt-BR). */
export function tamanhoLegivel(bytes: number): string {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  const un = ["KB", "MB", "GB", "TB"];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < un.length - 1) { v /= 1024; i++; }
  const casas = i === 0 ? 0 : 1;
  return `${v.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas })} ${un[i]}`;
}
