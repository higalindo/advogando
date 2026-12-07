/**
 * Filtros, abas e ordenação da lista de processos (view process_overview).
 * Usado pela página (/app/processos) e pela exportação CSV (/app/processos/exportar),
 * para a planilha sair exatamente com o que está na tela.
 */
import { normalizeBusca } from "@/lib/doc";
import { AREAS, FASES } from "./dados";
import { paradoDoLink, somarDias } from "@/lib/controle-avisos";

export type Aba = "precisam" | "novidade" | "ativos" | "encerrados" | "todos";
export const ABAS: [Aba, string][] = [
  ["precisam", "Precisam de você"],
  ["novidade", "Com novidade"],
  ["ativos", "Todos os ativos"],
  ["encerrados", "Encerrados"],
  ["todos", "Todos"],
];

export type Ordem = "prazo" | "parado" | "processo" | "numero" | "cliente";
export const ORDENS: [Ordem, string][] = [
  ["prazo", "Próximo prazo"],
  ["parado", "Parado há mais tempo"],
  ["processo", "Processo A–Z"],
  ["numero", "Número"],
  ["cliente", "Cliente A–Z"],
];

export type FiltrosSP = { q?: string; aba?: string; trib?: string; area?: string; fase?: string; resp?: string; sem?: string; ordem?: string; dir?: string; parado?: string };

export type Filtros = {
  busca: string;
  trib: string;
  area: string;
  fase: string;
  /** id do responsável já resolvido ("eu" vira o id de quem está logado) */
  resp: string;
  respEu: boolean;
  semCliente: boolean;
  /** ?parado=N (link do aviso de processo parado): só os parados há N dias ou mais (30, 60, 90 ou 180). */
  parado: number | null;
  ordem: Ordem;
  /** Ordem invertida (clique de novo no cabeçalho da coluna) */
  desc: boolean;
  abaPedida: Aba | null;
  temFiltro: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function lerFiltros(sp: FiltrosSP, userId: string): Filtros {
  const ordem: Ordem = ORDENS.some(([k]) => k === sp.ordem) ? (sp.ordem as Ordem) : "prazo";
  const area = AREAS.some(([k]) => k === sp.area) ? String(sp.area) : "";
  const fase = FASES.some(([k]) => k === sp.fase) ? String(sp.fase) : "";
  const trib = String(sp.trib ?? "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20);
  const respEu = sp.resp === "eu";
  const resp = respEu ? userId : UUID.test(sp.resp ?? "") ? String(sp.resp) : "";
  const busca = String(sp.q ?? "").trim().slice(0, 80);
  const semCliente = sp.sem === "cliente";
  const parado = paradoDoLink(sp.parado);
  const abaPedida = ABAS.some(([k]) => k === sp.aba) ? (sp.aba as Aba) : null;
  const desc = sp.dir === "desc";
  return { busca, trib, area, fase, resp, respEu, semCliente, parado, ordem, desc, abaPedida, temFiltro: !!(busca || trib || area || fase || resp || semCliente || parado) };
}

/** Termo de busca no formato de processes.search_text (sem acento; número só com dígitos). */
export function termoBusca(busca: string) {
  const digits = busca.replace(/\D/g, "");
  const letras = busca.replace(/[\d\s.\-/]/g, "");
  const needle = digits.length >= 4 && !letras
    ? digits
    : normalizeBusca(busca).replace(/[%_,()\\]/g, " ").replace(/\s+/g, " ").trim();
  return needle.length >= 2 ? needle : "";
}

/**
 * Como a busca pode olhar o cliente. Sem cliente.ver, só as colunas do próprio processo.
 * `clienteIds`: clientes cujo CPF/CNPJ bate com a busca (de `clientesDaBusca`, lido de clients sob RLS).
 */
export type BuscaCliente = { verClientes: boolean; clienteIds?: string[] };

/**
 * Clientes do escritório cujo CPF/CNPJ (ou telefone) bate com uma busca só de dígitos.
 * O documento do cliente não fica em processes.search_text: a busca por CPF/CNPJ passa por clients,
 * que só devolve linhas a quem tem cliente.ver.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function clientesDaBusca(sb: any, officeId: string, f: Filtros, verClientes: boolean): Promise<string[]> {
  if (!verClientes || !f.busca) return [];
  const needle = termoBusca(f.busca);
  if (!/^\d{4,}$/.test(needle)) return [];
  const { data, error } = await sb.from("clients").select("id").eq("office_id", officeId).ilike("search_text", `%${needle}%`).limit(200);
  if (error) return [];
  return ((data ?? []) as { id: string }[]).map((c) => c.id);
}

/**
 * Aplica aba, filtros e ordem numa consulta de process_overview.
 * O query builder do Supabase não tem tipo do banco neste projeto; por isso o `any`.
 * `legado`: visão antiga (sem as colunas titulo/encerrado da migração 20261210000500_1).
 * "Encerrados" = arquivado ou na fase Encerrado; "Todos os ativos" = o resto.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function aplicarFiltros(query: any, f: Filtros, aba: Aba, legado = false, cli: BuscaCliente = { verClientes: false }): any {
  let q = query;
  if (aba === "precisam") q = q.eq("precisa", true);
  else if (aba === "novidade") q = q.eq("novidade", true);
  else if (aba === "ativos") q = legado ? q.neq("status", "arquivado") : q.eq("encerrado", false);
  else if (aba === "encerrados") q = legado ? q.eq("status", "arquivado") : q.eq("encerrado", true);
  if (f.trib) q = q.eq("tribunal", f.trib);
  if (f.area) q = q.eq("area", f.area);
  if (f.fase) q = q.eq("etapa", f.fase);
  if (f.resp) q = q.eq("responsible_id", f.resp);
  if (f.semCliente) q = q.is("client_id", null);
  // parado_desde = o mais recente entre a última publicação e o último andamento do DataJud (ou o cadastro), no fuso de Brasília
  if (f.parado) q = q.lte("parado_desde", somarDias(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()), -f.parado));
  const needle = f.busca ? termoBusca(f.busca) : "";
  if (needle && !cli.verClientes) {
    // Sem cliente.ver: só número, tribunal, classe, órgão e nome curto (search_text traz o nome do cliente).
    const bruto = f.busca.replace(/[%_,()\\"*:]/g, " ").replace(/\s+/g, " ").trim();
    const campos = [
      /^\d+$/.test(needle) ? `numero.ilike.%${needle}%` : null,
      ...(bruto.length >= 2 ? ["numero_mask", "tribunal", "classe", "orgao", ...(legado ? [] : ["nome_curto"])].map((c) => `${c}.ilike.%${bruto}%`) : []),
    ].filter(Boolean);
    if (campos.length) q = q.or(campos.join(","));
  } else if (needle) {
    // CPF/CNPJ do cliente: não fica em search_text; entra pelos ids lidos de clients (RLS de cliente.ver).
    const ids = (cli.clienteIds ?? []).filter((id) => UUID.test(id));
    q = ids.length ? q.or(`search_text.ilike.%${needle}%,client_id.in.(${ids.join(",")})`) : q.ilike("search_text", `%${needle}%`);
  }
  const asc = !f.desc;
  if (f.ordem === "prazo") q = q.order("prox_fim", { ascending: asc, nullsFirst: false }).order("novas", { ascending: false }).order("numero");
  else if (f.ordem === "parado") q = q.order("parado_desde", { ascending: asc }).order("numero");
  else if (f.ordem === "cliente") q = q.order("client_name", { ascending: asc, nullsFirst: false }).order("numero");
  else if (f.ordem === "processo" && !legado) q = q.order("titulo", { ascending: asc, nullsFirst: false }).order("numero", { ascending: asc });
  else q = q.order("numero", { ascending: asc });
  return q;
}
