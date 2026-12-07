import "server-only";
import { requireOffice } from "@/lib/auth";
import { permsFor } from "@/lib/permissions";
import { hojeBR } from "@/lib/sync";
import { monthRange } from "./money";

/**
 * Permissões do financeiro. `despesas` ("fin.despesas"): lançar e ver as PRÓPRIAS despesas de processo,
 * sem abrir o resto do financeiro (não depende de "fin.ver"). Quem tem "fin.lancar" também lança despesas.
 */
export type FinPerms = { lancar: boolean; baixar: boolean; excluir: boolean; contratos: boolean; exportar: boolean; configurar: boolean; despesas: boolean };
export type FinCtx = Awaited<ReturnType<typeof requireOffice>> & { canFinance: boolean; isSocio: boolean; fin: FinPerms };

type Ctx = Awaited<ReturnType<typeof requireOffice>>;

/**
 * office_members.can_finance da pessoa. Fail-closed: erro na leitura = sem acesso.
 * Exceção: coluna ausente (migração do financeiro não aplicada, código 42703) vale o padrão (acesso liberado).
 */
async function flagFinanceiro(ctx: Ctx): Promise<boolean> {
  const { data, error } = await ctx.supabase.from("office_members").select("can_finance").eq("office_id", ctx.office.id).eq("user_id", ctx.user.id).maybeSingle();
  if (error) {
    const msg = error.message ?? "";
    if (error.code === "42703" || (/can_finance/i.test(msg) && /column|does not exist|schema cache/i.test(msg))) return true;
    console.error("[financeiro] leitura de can_finance falhou; acesso negado", error.code, error.message);
    return false;
  }
  return (data as { can_finance?: boolean | null } | null)?.can_finance !== false;
}

/**
 * Contexto do financeiro: usuário, escritório e o que a pessoa pode fazer no financeiro.
 *  - Titular e sócios (owner/admin) sempre acessam e podem tudo.
 *  - Demais: precisam de office_members.can_finance (padrão: sim; o banco aplica o mesmo via RLS can_finance())
 *    e da permissão "fin.ver" da função; lançar/baixar/excluir seguem "fin.lancar"/"fin.baixar"/"fin.excluir".
 *  - "fin.despesas" (com can_finance) libera só as despesas de processo da própria pessoa, mesmo sem "fin.ver".
 */
/**
 * Só a pergunta "esta pessoa vê o financeiro?", para quem já tem o contexto (layout, Clientes).
 * Mesma regra de finContext: sócio sempre; demais precisam de can_finance e de "fin.ver".
 */
export async function podeVerFinanceiro(ctx: Ctx): Promise<boolean> {
  if (ctx.role === "owner" || ctx.role === "admin") return true;
  const [flag, perms] = await Promise.all([flagFinanceiro(ctx), permsFor(ctx)]);
  return flag && perms.has("fin.ver");
}

export async function finContext(): Promise<FinCtx> {
  const ctx = await requireOffice();
  const isSocio = ctx.role === "owner" || ctx.role === "admin";
  if (isSocio) return { ...ctx, canFinance: true, isSocio, fin: { lancar: true, baixar: true, excluir: true, contratos: true, exportar: true, configurar: true, despesas: true } };
  const [flag, perms] = await Promise.all([flagFinanceiro(ctx), permsFor(ctx)]);
  const canFinance = flag && perms.has("fin.ver");
  const lancar = canFinance && perms.has("fin.lancar");
  return {
    ...ctx, canFinance, isSocio,
    fin: {
      lancar, baixar: canFinance && perms.has("fin.baixar"), excluir: canFinance && perms.has("fin.excluir"),
      // Permissões finas (Escritório › Funções): contratos/levantamentos, exportar relatórios, configurar o financeiro.
      contratos: canFinance && perms.has("fin.contratos"), exportar: canFinance && perms.has("fin.exportar"), configurar: canFinance && perms.has("fin.configurar"),
      despesas: lancar || (flag && perms.has("fin.despesas")),
    },
  };
}

/**
 * Quantas contas do escritório estão vencidas (mesmo critério do filtro "Vencidos" de A pagar). Só a contagem,
 * sem trazer linhas; chame apenas quando o resumo já indicou valor vencido. Erro na leitura = 0 (sem selo).
 */
export async function contasVencidasQtd(ctx: Ctx, hoje: string): Promise<number> {
  const { count, error } = await ctx.supabase.from("financial_entries").select("id", { count: "exact", head: true })
    .eq("office_id", ctx.office.id).eq("kind", "despesa").in("status", ["aberto", "parcial"]).lt("due_date", hoje);
  return error ? 0 : count ?? 0;
}

/** Selos das abas do financeiro (vencidos em "A receber" e "A pagar", repasses pendentes em "Levantamentos"). Erro na leitura = sem selo. */
export async function finBadges(ctx: Ctx): Promise<Record<string, number>> {
  const hoje = hojeBR();
  const [ini, fim] = monthRange(hoje.slice(0, 7));
  const { data } = await ctx.supabase.rpc("fin_resumo", { p_office: ctx.office.id, p_hoje: hoje, p_ini: ini, p_fim: fim });
  const r = (data ?? {}) as { vencido_qtd?: number | string; repasses_pendentes?: number | string; a_pagar_vencido?: number | string };
  const pagar = Number(r.a_pagar_vencido ?? 0) > 0 ? await contasVencidasQtd(ctx, hoje) : 0;
  return { receber: Number(r.vencido_qtd ?? 0), levantamentos: Number(r.repasses_pendentes ?? 0), pagar };
}

/** Lê todas as páginas de uma consulta (o PostgREST devolve no máximo 1000 linhas). Teto de segurança: 50 mil. */
export async function fetchAllRows<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, max = 50_000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
