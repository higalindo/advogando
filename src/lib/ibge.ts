import { UFS } from "@/lib/plans";
import { normalizarCidade } from "@/lib/municipios";

/**
 * Municípios pela API de localidades do IBGE (fonte oficial), com cache longo:
 *  - no servidor do Next, o fetch fica no cache de dados por 30 dias (revalidate);
 *  - nesta instância, o resultado fica em memória pelo mesmo tempo.
 * Usado pela rota /api/municipios (lista para o autocompletar do cadastro) e pela validação da cidade no servidor.
 * IBGE fora do ar não bloqueia o cadastro: a cidade digitada é aceita e marcada como não confirmada.
 */

export const IBGE_REVALIDATE_S = 30 * 86_400;
const TIMEOUT_MS = 8_000;

export type BuscarFn = (url: string, init?: RequestInit & { next?: { revalidate?: number } }) => Promise<Response>;

const memoria = new Map<string, { em: number; nomes: string[] }>();

/** Limpa o cache em memória (testes). */
export const limparCacheIbge = () => memoria.clear();

export const ufValida = (uf: unknown): uf is (typeof UFS)[number] =>
  typeof uf === "string" && (UFS as readonly string[]).includes(uf.toUpperCase());

export const urlMunicipiosIbge = (uf: string) =>
  `https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf.toUpperCase()}/municipios`;

/**
 * Nomes oficiais dos municípios da UF (ordem alfabética), ou null se o IBGE não respondeu direito.
 * Nunca lança.
 */
export async function municipiosIbge(uf: string, opts: { buscar?: BuscarFn; agora?: number } = {}): Promise<string[] | null> {
  if (!ufValida(uf)) return null;
  const u = uf.toUpperCase();
  const agora = opts.agora ?? Date.now();
  const guardado = memoria.get(u);
  if (guardado && agora - guardado.em < IBGE_REVALIDATE_S * 1000) return guardado.nomes;
  const buscar: BuscarFn = opts.buscar ?? ((url, init) => fetch(url, init));
  try {
    const r = await buscar(urlMunicipiosIbge(u), {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      next: { revalidate: IBGE_REVALIDATE_S },
    });
    if (!r.ok) return null;
    const j = (await r.json()) as unknown;
    if (!Array.isArray(j)) return null;
    const nomes = j
      .map((m) => (m && typeof m === "object" && typeof (m as { nome?: unknown }).nome === "string" ? (m as { nome: string }).nome.trim() : ""))
      .filter((n) => n.length > 0);
    // Toda UF tem municípios: lista vazia é resposta quebrada.
    if (!nomes.length) return null;
    nomes.sort((a, b) => a.localeCompare(b, "pt-BR"));
    memoria.set(u, { em: agora, nomes });
    return nomes;
  } catch {
    return null;
  }
}

export type CidadeConferida =
  | { ok: true; cidade: string; uf: string; confirmada: true }
  /** IBGE fora do ar: aceita o que foi digitado, sem confirmação. */
  | { ok: true; cidade: string; uf: string; confirmada: false }
  | { ok: false; erro: string };

/** Confere a cidade na lista oficial do IBGE da UF. Devolve o nome oficial (com acentos) quando acha. */
export async function validarCidadeIbge(uf: string, cidade: string, opts: { buscar?: BuscarFn; agora?: number } = {}): Promise<CidadeConferida> {
  const nome = String(cidade ?? "").replace(/\s+/g, " ").trim();
  if (!ufValida(uf)) return { ok: false, erro: "Escolha a UF do escritório." };
  const u = uf.toUpperCase();
  if (nome.length < 2) return { ok: false, erro: "Informe a cidade do escritório." };
  if (nome.length > 80) return { ok: false, erro: "A cidade pode ter até 80 caracteres." };
  const lista = await municipiosIbge(u, opts);
  if (!lista) return { ok: true, cidade: nome, uf: u, confirmada: false };
  const alvo = normalizarCidade(nome);
  const achada = lista.find((n) => normalizarCidade(n) === alvo);
  if (!achada) return { ok: false, erro: `Não achamos "${nome}" na lista de municípios de ${u} do IBGE. Escolha a cidade na lista.` };
  return { ok: true, cidade: achada, uf: u, confirmada: true };
}
