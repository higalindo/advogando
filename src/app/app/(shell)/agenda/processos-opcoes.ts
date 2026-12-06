import type { ProcessoOpcao } from "./processo-combobox";

/*
 * Monta as opções do campo "Processo" da Agenda (número, cliente, partes) a partir de linhas de processes.
 * Módulo comum (sem "use client"/"use server"): usado pela página da Agenda e pela busca no servidor.
 */

export type ProcRow = { id: string; numero: string; numero_mask: string | null; tribunal: string | null; client_id: string | null };
export const PROC_COLS = "id, numero, numero_mask, tribunal, client_id";

/** "Fulano x Beltrano e outros" a partir das partes do processo (polo ativo primeiro). */
export function partesTexto(ps: { nome: string; polo: string }[]): string | null {
  if (!ps.length) return null;
  const ativos = ps.filter((p) => p.polo === "ativo"), passivos = ps.filter((p) => p.polo === "passivo");
  const a = ativos[0]?.nome, b = passivos[0]?.nome;
  const base = a && b ? `${a} x ${b}` : (a ?? b ?? ps[0].nome);
  const usados = (a ? 1 : 0) + (b ? 1 : 0) || 1;
  return ps.length > usados ? `${base} e outros` : base;
}

/**
 * Partes e nome do cliente dos processos (o nome do cliente só com cliente.ver: dado pessoal).
 * `sb`: cliente Supabase da sessão (RLS vale); tudo filtrado pelo escritório.
 */
export async function opcoesDeProcessos(
  sb: any, // eslint-disable-line @typescript-eslint/no-explicit-any
  officeId: string, verClientes: boolean, rows: ProcRow[],
): Promise<ProcessoOpcao[]> {
  if (!rows.length) return [];
  const ids = rows.map((p) => p.id);
  const cliIds = verClientes ? [...new Set(rows.map((p) => p.client_id).filter((v): v is string => !!v))] : [];
  const [partesR, cliR] = await Promise.all([
    sb.from("process_parties").select("process_id, nome, polo").eq("office_id", officeId).in("process_id", ids).limit(Math.max(100, ids.length * 20)),
    cliIds.length ? sb.from("clients").select("id, name").eq("office_id", officeId).in("id", cliIds) : Promise.resolve({ data: [], error: null }),
  ]);
  const partes = new Map<string, { nome: string; polo: string }[]>();
  if (!partesR.error) for (const r of (partesR.data ?? []) as { process_id: string; nome: string; polo: string }[]) {
    partes.set(r.process_id, [...(partes.get(r.process_id) ?? []), { nome: r.nome, polo: r.polo }]);
  }
  const nomeCliente = new Map(((cliR.data ?? []) as { id: string; name: string }[]).map((c) => [c.id, c.name] as const));
  return rows.map((p) => {
    const ps = partes.get(p.id) ?? [];
    const cliente = verClientes && p.client_id ? nomeCliente.get(p.client_id) ?? null : null;
    const numero = p.numero_mask ?? p.numero;
    return {
      id: p.id, label: `${numero}${cliente ? ` · ${cliente}` : ""}`, tribunal: p.tribunal,
      numero, partes: partesTexto(ps), busca: [p.numero, cliente, ...ps.map((x) => x.nome)].filter(Boolean).join(" "),
    };
  });
}
