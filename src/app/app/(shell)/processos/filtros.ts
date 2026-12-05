/**
 * Filtros, abas e ordenação da lista de processos (view process_overview).
 * Usado pela página (/app/processos) e pela exportação CSV (/app/processos/exportar),
 * para a planilha sair exatamente com o que está na tela.
 */
import { normalizeBusca } from "@/lib/doc";
import { AREAS, FASES } from "./dados";

export type Aba = "precisam" | "novidade" | "ativos" | "encerrados" | "todos";
export const ABAS: [Aba, string][] = [
  ["precisam", "Precisam de você"],
  ["novidade", "Com novidade"],
  ["ativos", "Ativos"],
  ["encerrados", "Arquivados"],
  ["todos", "Todos"],
];

export type Ordem = "prazo" | "parado" | "numero" | "cliente";
export const ORDENS: [Ordem, string][] = [
  ["prazo", "Próximo prazo"],
  ["parado", "Parado há mais tempo"],
  ["numero", "Número"],
  ["cliente", "Cliente A–Z"],
];

export type FiltrosSP = { q?: string; aba?: string; trib?: string; area?: string; fase?: string; resp?: string; sem?: string; ordem?: string };

export type Filtros = {
  busca: string;
  trib: string;
  area: string;
  fase: string;
  /** id do responsável já resolvido ("eu" vira o id de quem está logado) */
  resp: string;
  respEu: boolean;
  semCliente: boolean;
  ordem: Ordem;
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
  const abaPedida = ABAS.some(([k]) => k === sp.aba) ? (sp.aba as Aba) : null;
  return { busca, trib, area, fase, resp, respEu, semCliente, ordem, abaPedida, temFiltro: !!(busca || trib || area || fase || resp || semCliente) };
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
 * Aplica aba, filtros e ordem numa consulta de process_overview.
 * O query builder do Supabase não tem tipo do banco neste projeto; por isso o `any`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function aplicarFiltros(query: any, f: Filtros, aba: Aba): any {
  let q = query;
  if (aba === "precisam") q = q.eq("precisa", true);
  else if (aba === "novidade") q = q.eq("novidade", true);
  else if (aba === "ativos") q = q.neq("status", "arquivado");
  else if (aba === "encerrados") q = q.eq("status", "arquivado");
  if (f.trib) q = q.eq("tribunal", f.trib);
  if (f.area) q = q.eq("area", f.area);
  if (f.fase) q = q.eq("etapa", f.fase);
  if (f.resp) q = q.eq("responsible_id", f.resp);
  if (f.semCliente) q = q.is("client_id", null);
  const needle = f.busca ? termoBusca(f.busca) : "";
  if (needle) q = q.ilike("search_text", `%${needle}%`);
  if (f.ordem === "prazo") q = q.order("prox_fim", { ascending: true, nullsFirst: false }).order("novas", { ascending: false }).order("numero");
  else if (f.ordem === "parado") q = q.order("parado_desde", { ascending: true }).order("numero");
  else if (f.ordem === "cliente") q = q.order("client_name", { ascending: true, nullsFirst: false }).order("numero");
  else q = q.order("numero");
  return q;
}
