import "server-only";
import { requireOffice } from "@/lib/auth";
import { permsFor } from "@/lib/permissions";

export type FinPerms = { lancar: boolean; baixar: boolean; excluir: boolean; contratos: boolean; exportar: boolean; configurar: boolean };
export type FinCtx = Awaited<ReturnType<typeof requireOffice>> & { canFinance: boolean; isSocio: boolean; fin: FinPerms };

/**
 * Contexto do financeiro: usuário, escritório e o que a pessoa pode fazer no financeiro.
 *  - Titular e sócios (owner/admin) sempre acessam e podem tudo.
 *  - Demais: precisam de office_members.can_finance (padrão: sim; o banco aplica o mesmo via RLS can_finance())
 *    e da permissão "fin.ver" da função; lançar/baixar/excluir seguem "fin.lancar"/"fin.baixar"/"fin.excluir".
 * Sem a migração aplicada (coluna ausente), vale o padrão (acesso liberado).
 */
/**
 * Só a pergunta "esta pessoa vê o financeiro?", para quem já tem o contexto (layout, Clientes).
 * Mesma regra de finContext: sócio sempre; demais precisam de can_finance e de "fin.ver".
 */
export async function podeVerFinanceiro(ctx: Awaited<ReturnType<typeof requireOffice>>): Promise<boolean> {
  if (ctx.role === "owner" || ctx.role === "admin") return true;
  const [{ data, error }, perms] = await Promise.all([
    ctx.supabase.from("office_members").select("can_finance").eq("office_id", ctx.office.id).eq("user_id", ctx.user.id).maybeSingle(),
    permsFor(ctx),
  ]);
  const flag = error ? true : (data as { can_finance?: boolean | null } | null)?.can_finance !== false;
  return flag && perms.has("fin.ver");
}

export async function finContext(): Promise<FinCtx> {
  const ctx = await requireOffice();
  const isSocio = ctx.role === "owner" || ctx.role === "admin";
  if (isSocio) return { ...ctx, canFinance: true, isSocio, fin: { lancar: true, baixar: true, excluir: true, contratos: true, exportar: true, configurar: true } };
  const [{ data, error }, perms] = await Promise.all([
    ctx.supabase.from("office_members").select("can_finance").eq("office_id", ctx.office.id).eq("user_id", ctx.user.id).maybeSingle(),
    permsFor(ctx),
  ]);
  const flag = error ? true : (data as { can_finance?: boolean | null } | null)?.can_finance !== false;
  const canFinance = flag && perms.has("fin.ver");
  return {
    ...ctx, canFinance, isSocio,
    fin: {
      lancar: canFinance && perms.has("fin.lancar"), baixar: canFinance && perms.has("fin.baixar"), excluir: canFinance && perms.has("fin.excluir"),
      // Permissões finas (Escritório › Funções): contratos/levantamentos, exportar relatórios, configurar o financeiro.
      contratos: canFinance && perms.has("fin.contratos"), exportar: canFinance && perms.has("fin.exportar"), configurar: canFinance && perms.has("fin.configurar"),
    },
  };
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
