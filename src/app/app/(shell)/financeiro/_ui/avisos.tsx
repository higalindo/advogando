import "server-only";
import Link from "@/components/link";
import { createAdminClient } from "@/lib/supabase/server";
import type { FinCtx } from "@/components/app/financeiro/guard";
import { MIGRACAO_ENCARGOS, lerConfigFinanceira, reajustesPendentes } from "../_lib/dados";

/**
 * Avisos de servidor do financeiro (encargos, reajuste anual, divisão de honorários).
 * Componentes de servidor: leem o banco e não lançam (falha = aviso não aparece).
 */

/** Para quem configura o financeiro: a migração dos recursos novos ainda não foi aplicada. */
export async function AvisoMigracaoEncargos({ ctx }: { ctx: FinCtx }) {
  if (!ctx.isSocio && !ctx.fin.configurar) return null;
  const cfg = await lerConfigFinanceira(ctx.supabase, ctx.office.id).catch(() => null);
  if (!cfg || cfg.disponivel) return null;
  return (
    <p role="status" className="mb-4 rounded-[14px] border border-warn/40 bg-warn-50 px-4 py-3 text-small text-warn-700">
      Juros e multa por atraso, reajuste anual e divisão de honorários estão desligados: falta aplicar a migração{" "}
      <span className="mono">{MIGRACAO_ENCARGOS}</span> (ou colar <span className="mono">supabase/colar-financeiro.sql</span> no SQL Editor do Supabase).
    </p>
  );
}

/** Reajustes anuais calculados pelo cron e ainda não confirmados. */
export async function AvisoReajustesPendentes({ ctx, naPaginaDeContratos = false }: { ctx: FinCtx; naPaginaDeContratos?: boolean }) {
  const pend = await reajustesPendentes(ctx.supabase, ctx.office.id).catch(() => []);
  if (!pend.length) return null;
  const n = pend.length;
  return (
    <p role="status" className="mb-4 flex flex-wrap items-center gap-2 rounded-[14px] border border-tag-sky-line bg-tag-sky px-4 py-3 text-small text-tag-sky-ink">
      <span className="min-w-0 flex-1">
        {n === 1 ? "1 reajuste anual de contrato aguarda" : `${n} reajustes anuais de contratos aguardam`} confirmação. Nada muda nas parcelas até alguém confirmar.
      </span>
      {!naPaginaDeContratos && <Link href="/app/financeiro/contratos#reajustes" className="btn-link">Revisar</Link>}
    </p>
  );
}

/** Quem não acessa o financeiro: link para a própria parte nos honorários, se já tiver alguma registrada. */
export async function LinkMinhaParte({ officeId, userId }: { officeId: string; userId: string }) {
  try {
    const { count, error } = await createAdminClient().from("fin_payment_shares").select("id", { count: "exact", head: true })
      .eq("office_id", officeId).eq("user_id", userId);
    if (error || !count) return null;
  } catch {
    return null;
  }
  return (
    <p className="mx-auto mt-4 max-w-lg text-center text-sm">
      <Link href="/app/financeiro/divisao" className="btn-link">Ver a minha parte nos honorários</Link>
    </p>
  );
}
