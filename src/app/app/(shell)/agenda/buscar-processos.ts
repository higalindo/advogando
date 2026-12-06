"use server";
import { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { onlyDigits, normalizeBusca } from "@/lib/doc";
import { buscaValida } from "@/components/app/busca-regras";
import type { ProcessoOpcao } from "./processo-combobox";
import { opcoesDeProcessos, PROC_COLS, type ProcRow } from "./processos-opcoes";

/*
 * Busca de processo para os campos "Processo" da Agenda (diálogo Novo, filtro, gaveta).
 * Sempre no servidor e só do escritório de quem pede: a tela não precisa carregar centenas de processos.
 * Nome de cliente só aparece (e só entra na busca) para quem tem cliente.ver. Nunca lança: erro = lista vazia.
 */

const LIMITE = 30;
const RECENTES = 20;

/**
 * `q` vazio: os processos mais recentes. Com texto: número (4+ dígitos), partes, cliente (com cliente.ver),
 * classe, órgão ou tribunal. Mínimo: 2 letras ou 4 números.
 */
export async function buscarProcessosAction(q: string): Promise<ProcessoOpcao[]> {
  try {
    const term = String(q ?? "").trim().slice(0, 60).replace(/[%_,()\\"*:]/g, " ").replace(/\s+/g, " ").trim();
    if (term && !buscaValida(term)) return [];
    const ctx = await requireOffice();
    const sb = ctx.supabase;
    const oid = ctx.office.id;
    const verClientes = await can(ctx, "cliente.ver");

    let rows: ProcRow[] = [];
    if (!term) {
      rows = ((await sb.from("processes").select(PROC_COLS).eq("office_id", oid).order("created_at", { ascending: false }).limit(RECENTES)).data ?? []) as ProcRow[];
    } else {
      const digits = onlyDigits(term);
      const soNumero = digits.length >= 4 && term.replace(/[\d\s.\-/]/g, "").length === 0;
      if (soNumero) {
        rows = ((await sb.from("processes").select(PROC_COLS).eq("office_id", oid).ilike("numero", `%${digits}%`).limit(LIMITE)).data ?? []) as ProcRow[];
      } else {
        // search_text junta partes, cliente, classe e órgão (sem acento); sem cliente.ver, só colunas do processo + partes.
        const porTexto = async (): Promise<ProcRow[]> => {
          if (verClientes) {
            const r = await sb.from("processes").select(PROC_COLS).eq("office_id", oid).ilike("search_text", `%${normalizeBusca(term)}%`).limit(LIMITE);
            if (!r.error) return (r.data ?? []) as ProcRow[];
          }
          return ((await sb.from("processes").select(PROC_COLS).eq("office_id", oid)
            .or(`numero_mask.ilike.%${term}%,tribunal.ilike.%${term}%,classe.ilike.%${term}%,orgao.ilike.%${term}%`).limit(LIMITE)).data ?? []) as ProcRow[];
        };
        const porParte = async (): Promise<ProcRow[]> => {
          const r = await sb.from("process_parties").select("process_id").eq("office_id", oid).ilike("nome", `%${term}%`).limit(LIMITE);
          const ids = [...new Set(((r.data ?? []) as { process_id: string }[]).map((x) => x.process_id))];
          if (!ids.length) return [];
          return ((await sb.from("processes").select(PROC_COLS).eq("office_id", oid).in("id", ids).limit(LIMITE)).data ?? []) as ProcRow[];
        };
        const [a, b] = await Promise.all([porTexto(), porParte()]);
        const vistos = new Set<string>();
        rows = [...a, ...b].filter((p) => (vistos.has(p.id) ? false : (vistos.add(p.id), true))).slice(0, LIMITE);
      }
    }
    return await opcoesDeProcessos(sb, oid, verClientes, rows);
  } catch {
    return [];
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Um processo pelo id (só do escritório de quem pede), para mostrar o escolhido quando ele não está entre os
 * recentes que a tela recebeu (ex.: editar na gaveta um compromisso ligado a um processo antigo). Nunca lança.
 */
export async function processoPorIdAction(id: string): Promise<ProcessoOpcao | null> {
  try {
    if (!UUID.test(String(id ?? ""))) return null;
    const ctx = await requireOffice();
    const { data, error } = await ctx.supabase.from("processes").select(PROC_COLS).eq("office_id", ctx.office.id).eq("id", id).maybeSingle();
    if (error || !data) return null;
    const verClientes = await can(ctx, "cliente.ver");
    return (await opcoesDeProcessos(ctx.supabase, ctx.office.id, verClientes, [data as ProcRow]))[0] ?? null;
  } catch {
    return null;
  }
}
