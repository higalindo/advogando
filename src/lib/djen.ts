import "server-only";
import { decodeHTML } from "entities";
import { UFS } from "@/lib/plans";

/**
 * Cliente da API pública do DJEN (Comunica PJe / CNJ).
 * Docs: https://comunicaapi.pje.jus.br/swagger/index.html
 * Observações:
 *  - Sem autenticação para consulta pública.
 *  - A API costuma bloquear IPs fora do Brasil → rode as funções na região gru1 (Vercel).
 *  - Limite: X-RateLimit-Limit (20) requisições por minuto por IP. Usamos UM throttle
 *    por instância para todas as chamadas a /comunicacao (60000/limite + 200 ms).
 *  - Datas SEMPRE em yyyy-mm-dd: dd/mm/yyyy não dá erro, mas é lido como yyyy-dd-mm.
 *  - Itens vêm do mais novo para o mais antigo; buscas têm teto de 10.000 resultados.
 */
const BASE = "https://comunicaapi.pje.jus.br/api/v1/comunicacao";
export const DJEN_MAX_RESULTS = 10_000;
export const DJEN_PAGE_SIZE = 100;
const PAGE_SIZE = DJEN_PAGE_SIZE;

export type DjenAdvogado = { id?: number; nome: string; numero_oab: string; uf_oab: string };

export type DjenItem = {
  id: number;
  hash: string;
  data_disponibilizacao: string;      // YYYY-MM-DD
  datadisponibilizacao?: string;      // DD/MM/YYYY
  siglaTribunal: string;
  tipoComunicacao?: string;
  nomeOrgao?: string;
  idOrgao?: number | null;
  texto?: string;                     // documento HTML completo
  numero_processo?: string;
  numeroprocessocommascara?: string;
  meio?: string;                      // 'D' | 'E'
  meiocompleto?: string;
  link?: string | null;
  tipoDocumento?: string;
  nomeClasse?: string;
  codigoClasse?: string | number | null;
  numeroComunicacao?: string | number | null;
  ativo?: boolean;
  status?: string | null;
  motivo_cancelamento?: string | null;
  data_cancelamento?: string | null;
  destinatarios?: { nome: string; polo?: string }[];
  destinatarioadvogados?: { advogado: DjenAdvogado }[];
};

export type DjenQuery = {
  numeroOab?: string;
  ufOab?: string;
  numeroProcesso?: string;
  /** Nome completo exato do advogado (pega OAB digitada errado pelo tribunal). */
  nomeAdvogado?: string;
  /** Nome completo exato da parte. */
  nomeParte?: string;
  siglaTribunal?: string;
  dataInicio?: string; // YYYY-MM-DD
  dataFim?: string;    // YYYY-MM-DD
  meio?: "D" | "E";    // omitido = Diário e Editais
  pagina?: number;
  itensPorPagina?: number;
};

export type DjenFetchOpts = {
  /** Instante (epoch ms) até quando a chamada pode demorar. Sem folga para esperar o 429 → RetryLater. */
  deadline?: number;
};

/** O DJEN pediu pausa (429) ou o orçamento de tempo acabou: tente na próxima execução. */
export class RetryLater extends Error {
  constructor(message = "DJEN pediu uma pausa (limite de requisições). Continua na próxima rodada.") {
    super(message);
    this.name = "RetryLater";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- Throttle único (por instância) ----------
let intervalMs = 60_000 / 20 + 200;
let nextSlot = 0;

async function waitTurn(deadline?: number) {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + intervalMs;
  const wait = at - now;
  if (deadline && now + wait > deadline) {
    nextSlot -= intervalMs; // devolve a vaga
    throw new RetryLater("Tempo da rodada esgotado antes da próxima consulta ao DJEN.");
  }
  if (wait > 0) await sleep(wait);
}

function readLimit(res: Response) {
  const limit = Number(res.headers.get("x-ratelimit-limit"));
  if (Number.isFinite(limit) && limit > 0) intervalMs = Math.ceil(60_000 / limit) + 200;
  const remaining = Number(res.headers.get("x-ratelimit-remaining"));
  // Quase sem vagas na janela: empurra a próxima chamada para não levar 429.
  if (Number.isFinite(remaining) && remaining <= 1) nextSlot = Math.max(nextSlot, Date.now() + 20_000);
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Guard: a API aceita dd/mm/yyyy em silêncio e devolve dados errados. */
export function assertIsoDate(s: string | undefined, campo: string) {
  if (s === undefined) return;
  if (!ISO_RE.test(s)) throw new Error(`DJEN: ${campo} precisa estar em yyyy-mm-dd (recebido "${s}").`);
}

/** Validação de OAB para formulário e consulta: UF válida e 1 a 6 dígitos (sufixo de letra é avisado). */
export function validarOabFormato(uf: string, numero: string):
  | { ok: true; uf: string; numero: string; aviso?: string }
  | { ok: false; error: string } {
  const u = (uf ?? "").trim().toUpperCase();
  if (!(UFS as readonly string[]).includes(u)) return { ok: false, error: "UF inválida." };
  const bruto = (numero ?? "").toUpperCase().replace(/[\s.\-/]/g, "");
  const m = /^(\d{1,7})([A-Z])?$/.exec(bruto);
  if (!m) return { ok: false, error: "Número da OAB inválido. Use só os números da inscrição." };
  const digitos = m[1].replace(/^0+/, "");
  if (!digitos || digitos.length > 6) return { ok: false, error: "O número da OAB tem de 1 a 6 dígitos." };
  const aviso = m[2]
    ? `O DJEN busca só pelos números (${digitos}). Confira se as publicações encontradas são desta inscrição (${m[2]}).`
    : undefined;
  return { ok: true, uf: u, numero: digitos, aviso };
}

/** Comunicação cancelada pelo tribunal. */
export function isCancelada(i: Pick<DjenItem, "ativo" | "data_cancelamento" | "status">) {
  return i.ativo === false || !!i.data_cancelamento || /cancel/i.test(i.status ?? "");
}

export async function fetchDjenPage(
  q: DjenQuery,
  opts: DjenFetchOpts = {},
  attempt = 0,
): Promise<{ count: number; items: DjenItem[]; rawLength: number }> {
  assertIsoDate(q.dataInicio, "dataInicio");
  assertIsoDate(q.dataFim, "dataFim");
  const params = new URLSearchParams({
    pagina: String(q.pagina ?? 1),
    itensPorPagina: String(q.itensPorPagina ?? PAGE_SIZE),
  });
  if (q.numeroOab !== undefined) {
    const n = q.numeroOab.replace(/\D/g, "").replace(/^0+/, "");
    if (!n || n.length > 7) throw new Error("DJEN: número de OAB inválido.");
    params.set("numeroOab", n);
  }
  if (q.ufOab) params.set("ufOab", q.ufOab.toUpperCase());
  if (q.numeroProcesso) params.set("numeroProcesso", q.numeroProcesso.replace(/\D/g, ""));
  if (q.nomeAdvogado) params.set("nomeAdvogado", q.nomeAdvogado.trim().replace(/\s+/g, " "));
  if (q.nomeParte) params.set("nomeParte", q.nomeParte.trim().replace(/\s+/g, " "));
  if (q.siglaTribunal) params.set("siglaTribunal", q.siglaTribunal);
  if (q.dataInicio) params.set("dataDisponibilizacaoInicio", q.dataInicio);
  if (q.dataFim) params.set("dataDisponibilizacaoFim", q.dataFim);
  if (q.meio) params.set("meio", q.meio);

  await waitTurn(opts.deadline);
  const res = await fetch(`${BASE}?${params}`, {
    headers: { Accept: "application/json", "User-Agent": "Advogando/1.0 (+monitoramento de publicacoes)" },
    cache: "no-store",
    signal: AbortSignal.timeout(25_000),
  });
  readLimit(res);

  if (res.status === 429) {
    // A doc manda esperar 1 minuto. Só espera se houver folga; senão, deixa para a próxima rodada.
    nextSlot = Math.max(nextSlot, Date.now() + 61_000);
    const folga = opts.deadline ? opts.deadline - Date.now() : Infinity;
    if (attempt >= 1 || folga < 61_000 + 30_000) throw new RetryLater();
    return fetchDjenPage(q, opts, attempt + 1);
  }
  if (res.status >= 500 && attempt < 3) {
    const espera = 2000 * 2 ** attempt;
    if (opts.deadline && Date.now() + espera > opts.deadline) throw new RetryLater(`DJEN ${res.status}: instável. Continua na próxima rodada.`);
    await sleep(espera);
    return fetchDjenPage(q, opts, attempt + 1);
  }
  if (res.status === 403) throw new Error("DJEN 403: IP bloqueado (a função precisa rodar no Brasil — região gru1).");
  if (!res.ok) throw new Error(`DJEN ${res.status}: ${(await res.text()).slice(0, 200)}`);

  const json = (await res.json()) as { count?: number; items?: DjenItem[] };
  const items = json.items ?? [];
  return { count: Number(json.count ?? 0), items, rawLength: items.length };
}

/** PDF da certidão oficial da comunicação (público). */
export const certidaoUrl = (hash: string) => `https://comunicaapi.pje.jus.br/api/v1/comunicacao/${encodeURIComponent(hash)}/certidao`;

/**
 * Busca todas as páginas da consulta (inclui itens cancelados — use `isCancelada`).
 * Para pelo tamanho BRUTO da página ou ao alcançar min(count, 10.000).
 * `truncated` = o DJEN tem 10.000 ou mais resultados para a consulta (refine a janela).
 */
export async function fetchDjenAll(
  q: Omit<DjenQuery, "pagina" | "itensPorPagina">,
  opts: DjenFetchOpts & { primeiraPagina?: { count: number; items: DjenItem[]; rawLength: number } } = {},
): Promise<{ items: DjenItem[]; count: number; truncated: boolean }> {
  const all: DjenItem[] = [];
  let count = 0;
  for (let pagina = 1; ; pagina++) {
    const r = pagina === 1 && opts.primeiraPagina
      ? opts.primeiraPagina
      : await fetchDjenPage({ ...q, pagina, itensPorPagina: PAGE_SIZE }, { deadline: opts.deadline });
    if (pagina === 1) count = r.count;
    all.push(...r.items);
    const alvo = Math.min(count, DJEN_MAX_RESULTS);
    if (r.rawLength < PAGE_SIZE || pagina * PAGE_SIZE >= alvo) break;
  }
  // Mesmo item pode repetir entre páginas se chegar comunicação nova durante a paginação.
  const seen = new Set<string>();
  const items = all.filter((i) => {
    const k = i.hash ?? String(i.id);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { items, count, truncated: count >= DJEN_MAX_RESULTS };
}

/**
 * Converte o HTML do DJEN em texto: remove head/style/script, mantém parágrafos,
 * decodifica entidades (&Atilde; etc.) e colapsa espaços.
 */
export function cleanDjenText(t?: string | null) {
  if (!t) return "";
  const semTags = t
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(head|style|script|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|table|thead|tbody|blockquote|section|article|ul|ol)\s*>/gi, "\n")
    .replace(/<(p|div|tr|li|h[1-6]|table|blockquote|section|article)\b[^>]*>/gi, "\n")
    .replace(/<\/t[dh]\s*>/gi, " ")
    .replace(/<[^>]+>/g, "");
  return decodeHTML(semTags)
    .replace(/ /g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .split("\n").map((l) => l.trim()).join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Para textos gravados por versões antigas (sem o HTML original): decodifica entidades e tira CSS do início. */
export function repararTextoAntigo(t?: string | null) {
  if (!t) return "";
  return decodeHTML(t)
    .replace(/^\s*(?:[^{}\n]{0,300}\{[^{}]*\}\s*)+/, "")
    .replace(/ /g, " ")
    .replace(/[ \t\f\v]+/g, " ")
    .split("\n").map((l) => l.trim()).join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Valida número CNJ (NNNNNNN-DD.AAAA.J.TR.OOOO) pelo dígito verificador mod 97. */
export function isValidCNJ(numero: string) {
  const d = numero.replace(/\D/g, "");
  if (d.length !== 20) return false;
  const n = d.slice(0, 7), dv = d.slice(7, 9), rest = d.slice(9);
  const calc = 98 - Number(BigInt(n + rest + "00") % 97n);
  return calc === Number(dv);
}

export function maskCNJ(numero: string) {
  const d = numero.replace(/\D/g, "");
  if (d.length !== 20) return numero;
  return `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16)}`;
}

// ---------------------------------------------------------------------
// /comunicacao/tribunal e /caderno (sem cabeçalhos de limite; chamadas raras, uma de cada vez)
// ---------------------------------------------------------------------

const API = "https://comunicaapi.pje.jus.br/api/v1";
const UA = { Accept: "application/json", "User-Agent": "Advogando/1.0 (+monitoramento de publicacoes)" };

export type DjenTribunal = { sigla: string; nome: string | null; uf: string | null; dataUltimoEnvio: string | null; ativo: boolean | null };

/**
 * Tribunais com a data do último envio ao DJEN.
 * Formato real: [{ uf, nomeEstado, instituicoes: [{ sigla, nome, dataUltimoEnvio: 'DD/MM/YYYY', active? }] }]
 * (uf '' = nacionais). Devolve `dataUltimoEnvio` em AAAA-MM-DD.
 */
export async function fetchDjenTribunais(): Promise<DjenTribunal[]> {
  const res = await fetch(`${BASE}/tribunal`, { headers: UA, cache: "no-store", signal: AbortSignal.timeout(25_000) });
  if (res.status === 403) throw new Error("DJEN 403: IP bloqueado (a função precisa rodar no Brasil — região gru1).");
  if (res.status === 429) throw new RetryLater();
  if (!res.ok) throw new Error(`DJEN tribunal ${res.status}`);
  const json = (await res.json()) as unknown;
  const ufs: unknown[] = Array.isArray(json)
    ? json
    : Array.isArray((json as { items?: unknown })?.items) ? (json as { items: unknown[] }).items : [];
  const out = new Map<string, DjenTribunal>();
  for (const u of ufs as { uf?: unknown; instituicoes?: unknown }[]) {
    const insts = Array.isArray(u?.instituicoes) ? (u.instituicoes as Record<string, unknown>[]) : [];
    for (const i of insts) {
      const sigla = String(i?.sigla ?? "").trim().toUpperCase();
      if (!sigla || sigla.length > 20) continue;
      const bruto = String(i?.dataUltimoEnvio ?? "");
      const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(bruto);
      const iso = /^(\d{4}-\d{2}-\d{2})/.exec(bruto);
      const data = br ? `${br[3]}-${br[2]}-${br[1]}` : iso ? iso[1] : null;
      const anterior = out.get(sigla);
      // A mesma sigla pode aparecer em mais de uma UF: fica a data mais recente
      if (anterior && (anterior.dataUltimoEnvio ?? "") >= (data ?? "")) continue;
      out.set(sigla, {
        sigla,
        nome: i?.nome ? String(i.nome).slice(0, 200) : null,
        uf: typeof u?.uf === "string" && u.uf ? u.uf.slice(0, 2).toUpperCase() : null,
        dataUltimoEnvio: data,
        ativo: typeof i?.active === "boolean" ? i.active : null,
      });
    }
  }
  return [...out.values()];
}

export type DjenCaderno = { status: string | null; versao: string | null; total: number | null; hash: string | null };

/**
 * Metadados do caderno do dia (`/caderno/{sigla}/{data}/{meio}`). Não baixa o ZIP (pesado demais):
 * só lê status, versão, total e hash. 404 → null (sem caderno nesse dia).
 */
export async function fetchDjenCaderno(sigla: string, dia: string, meio: "D" | "E" = "D"): Promise<DjenCaderno | null> {
  assertIsoDate(dia, "dia");
  if (!/^[A-Z0-9-]{2,20}$/i.test(sigla)) throw new Error("DJEN: sigla de tribunal inválida.");
  const res = await fetch(`${API}/caderno/${encodeURIComponent(sigla.toUpperCase())}/${dia}/${meio}`, {
    headers: UA, cache: "no-store", signal: AbortSignal.timeout(25_000),
  });
  if (res.status === 404) return null;
  if (res.status === 429) throw new RetryLater();
  if (res.status === 403) throw new Error("DJEN 403: IP bloqueado (a função precisa rodar no Brasil — região gru1).");
  if (!res.ok) throw new Error(`DJEN caderno ${res.status}`);
  const json = (await res.json()) as Record<string, unknown> | null;
  // Os campos podem vir no topo, em "data" ou em "items[0]"
  const alvo: Record<string, unknown> =
    (Array.isArray(json?.items) ? (json.items as Record<string, unknown>[])[0] : null) ??
    ((json?.data && typeof json.data === "object") ? (json.data as Record<string, unknown>) : null) ??
    json ?? {};
  const pick = (keys: string[]) => {
    for (const k of keys) if (alvo[k] != null && alvo[k] !== "") return alvo[k];
    return null;
  };
  const totalBruto = pick(["total_comunicacoes", "totalComunicacoes", "total"]);
  const total = totalBruto == null ? NaN : Number(totalBruto);
  const status = pick(["status", "situacao"]);
  const versao = pick(["versao", "version"]);
  const hash = pick(["hash", "sha256"]);
  return {
    status: status != null ? String(status).slice(0, 60) : null,
    versao: versao != null ? String(versao).slice(0, 60) : null,
    total: Number.isFinite(total) ? total : null,
    hash: hash != null ? String(hash).slice(0, 128) : null,
  };
}
