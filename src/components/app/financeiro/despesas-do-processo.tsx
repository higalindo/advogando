import Link from "next/link";
import { Paperclip, Plus } from "lucide-react";
import { finContext } from "./guard";
import { CATEGORIA_DESPESA, QUEM_PAGOU, TIPO_LEVANTAMENTO, brl } from "./money";

type Exp = { id: string; description: string; category: string; amount_cents: number; spent_on: string; paid_by: string; reimbursable: boolean; receipt_path: string | null };
type Ent = { id: string; open_cents: number; tipo: string | null; expense_id: string | null; status: string };
type Lev = { id: string; kind: string; received_on: string; gross_cents: number; client_cents: number; transfer_status: string };

const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/**
 * Versão reduzida para quem só lança despesas ("fin.despesas", sem "fin.ver"): as despesas que a própria
 * pessoa lançou neste processo, sem títulos, reembolsos nem levantamentos.
 */
async function MinhasDespesasDoProcesso({ processId, ctx }: { processId: string; ctx: Awaited<ReturnType<typeof finContext>> }) {
  const { data, error } = await ctx.supabase.from("fin_expenses").select("id, description, category, amount_cents, spent_on, paid_by, receipt_path")
    .eq("office_id", ctx.office.id).eq("process_id", processId).eq("created_by", ctx.user.id).order("spent_on", { ascending: false }).limit(50);
  if (error) return null;
  const exps = (data ?? []) as Omit<Exp, "reimbursable">[];
  const novaDespesa = `/app/financeiro?tab=despesas&novo=1&processo=${processId}`;
  const total = exps.reduce((s, e) => s + e.amount_cents, 0);
  return (
    <section className="card p-5" aria-labelledby={`fin-proc-${processId}`}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 id={`fin-proc-${processId}`} className="text-heading text-ink">Despesas do processo</h2>
        <span className="ml-auto"><Link href={novaDespesa} className="btn-ghost px-2 py-1 text-xs"><Plus size={12} aria-hidden className="shrink-0" />Despesa</Link></span>
      </div>
      {exps.length ? (
        <>
          <p className="mb-2 text-caption text-muted">Lançadas por você: <span className="text-data font-semibold text-ink">{brl(total)}</span></p>
          <ul className="divide-y divide-line text-sm">
            {exps.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="min-w-0 flex-1">
                  {e.description}
                  <span className="block text-caption text-muted">
                    {dmy(e.spent_on)} · {CATEGORIA_DESPESA[e.category] ?? e.category} · pago por {(QUEM_PAGOU[e.paid_by] ?? e.paid_by).toLowerCase()}
                  </span>
                </span>
                {e.receipt_path && (
                  <a href={`/api/financeiro/comprovante?despesa=${e.id}`} target="_blank" rel="noopener" className="btn-link text-xs" aria-label={`Comprovante de ${e.description}`}>
                    <Paperclip size={12} aria-hidden className="inline" />
                  </a>
                )}
                <span className="text-data">{brl(e.amount_cents)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-muted">Nenhuma despesa lançada por você. <Link href={novaDespesa} className="btn-link">Lançar custas ou diligência</Link></p>
      )}
      <p className="mt-3 text-caption"><Link href={`/app/financeiro?tab=despesas&processo=${processId}`} className="btn-link">Ver suas despesas</Link></p>
    </section>
  );
}

/**
 * Bloco "Financeiro do processo" para a ficha do processo (server component).
 * Mostra despesas (com reembolso), títulos em aberto e levantamentos. Quem só tem "fin.despesas" vê a versão
 * reduzida (só as próprias despesas). Não aparece para quem não tem nenhum dos dois.
 * Uso: <DespesasDoProcesso processId={p.id} />
 */
export async function DespesasDoProcesso({ processId }: { processId: string }) {
  if (!/^[0-9a-f-]{36}$/i.test(processId)) return null;
  const ctx = await finContext();
  if (!ctx.canFinance) return ctx.fin.despesas ? <MinhasDespesasDoProcesso processId={processId} ctx={ctx} /> : null;
  const { supabase, office } = ctx;
  const [expR, entR, levR] = await Promise.all([
    supabase.from("fin_expenses").select("id, description, category, amount_cents, spent_on, paid_by, reimbursable, receipt_path")
      .eq("office_id", office.id).eq("process_id", processId).order("spent_on", { ascending: false }).limit(50),
    supabase.from("financial_entries").select("id, open_cents, tipo, expense_id, status")
      .eq("office_id", office.id).eq("process_id", processId).eq("kind", "receita").limit(1000),
    supabase.from("fin_levantamentos").select("id, kind, received_on, gross_cents, client_cents, transfer_status")
      .eq("office_id", office.id).eq("process_id", processId).order("received_on", { ascending: false }).limit(20),
  ]);
  // Migração do financeiro ainda não aplicada: não mostra nada em vez de quebrar a ficha.
  if (expR.error || entR.error || levR.error) return null;
  const exps = (expR.data ?? []) as Exp[];
  const ents = (entR.data ?? []) as Ent[];
  const levs = (levR.data ?? []) as Lev[];

  const totalDesp = exps.reduce((s, e) => s + e.amount_cents, 0);
  const abertoReceber = ents.filter((e) => e.tipo !== "reembolso").reduce((s, e) => s + e.open_cents, 0);
  const abertoReembolso = ents.filter((e) => e.tipo === "reembolso").reduce((s, e) => s + e.open_cents, 0);
  const reembolsoDe = new Map(ents.filter((e) => e.expense_id).map((e) => [e.expense_id as string, e]));
  const aRepassar = levs.filter((l) => l.transfer_status === "a_repassar").reduce((s, l) => s + l.client_cents, 0);
  const novaDespesa = `/app/financeiro?tab=despesas&novo=1&processo=${processId}`;

  return (
    <section className="card p-5" aria-labelledby={`fin-proc-${processId}`}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 id={`fin-proc-${processId}`} className="text-heading text-ink">Financeiro do processo</h2>
        <span className="ml-auto flex flex-wrap gap-1">
          {ctx.fin.despesas && <Link href={novaDespesa} className="btn-ghost px-2 py-1 text-xs"><Plus size={12} aria-hidden className="shrink-0" />Despesa</Link>}
          {ctx.fin.baixar && ctx.fin.contratos && (
            <Link href={`/app/financeiro?tab=levantamentos&novo=1&processo=${processId}`} className="btn-ghost px-2 py-1 text-xs">
              <Plus size={12} aria-hidden className="shrink-0" />Levantamento
            </Link>
          )}
        </span>
      </div>

      <dl className="mb-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div><dt className="text-caption text-muted">Despesas</dt><dd className="text-data font-semibold">{brl(totalDesp)}</dd></div>
        <div><dt className="text-caption text-muted">Reembolso a receber</dt><dd className={`text-data font-semibold ${abertoReembolso ? "text-warn" : ""}`}>{brl(abertoReembolso)}</dd></div>
        <div><dt className="text-caption text-muted">Honorários em aberto</dt><dd className="text-data font-semibold">{brl(abertoReceber)}</dd></div>
        <div><dt className="text-caption text-muted">A repassar ao cliente</dt><dd className={`text-data font-semibold ${aRepassar ? "text-danger" : ""}`}>{brl(aRepassar)}</dd></div>
      </dl>

      {exps.length ? (
        <ul className="divide-y divide-line text-sm">
          {exps.map((e) => {
            const r = reembolsoDe.get(e.id);
            return (
              <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="min-w-0 flex-1">
                  {e.description}
                  <span className="block text-caption text-muted">
                    {dmy(e.spent_on)} · {CATEGORIA_DESPESA[e.category] ?? e.category} · pago por {(QUEM_PAGOU[e.paid_by] ?? e.paid_by).toLowerCase()}
                    {r ? (r.status === "pago" ? " · reembolsado" : r.status === "cancelado" ? " · reembolso cancelado" : ` · reembolso em aberto ${brl(r.open_cents)}`) : ""}
                  </span>
                </span>
                {e.receipt_path && (
                  <a href={`/api/financeiro/comprovante?despesa=${e.id}`} target="_blank" rel="noopener" className="btn-link text-xs" aria-label={`Comprovante de ${e.description}`}>
                    <Paperclip size={12} aria-hidden className="inline" />
                  </a>
                )}
                <span className="text-data">{brl(e.amount_cents)}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted">Nenhuma despesa lançada.{ctx.fin.lancar && <> <Link href={novaDespesa} className="btn-link">Lançar custas ou diligência</Link></>}</p>
      )}

      {levs.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <h3 className="eyebrow mb-2">Levantamentos</h3>
          <ul className="space-y-1 text-sm">
            {levs.map((l) => (
              <li key={l.id} className="flex flex-wrap gap-2">
                <span>{TIPO_LEVANTAMENTO[l.kind] ?? l.kind} · {dmy(l.received_on)}</span>
                <span className="text-data">{brl(l.gross_cents)}</span>
                <span className={`ml-auto text-caption ${l.transfer_status === "a_repassar" && l.client_cents > 0 ? "font-semibold text-danger" : "text-muted"}`}>
                  {l.client_cents <= 0 ? "sem repasse" : l.transfer_status === "repassado" ? "repassado" : `repassar ${brl(l.client_cents)}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-3 text-caption"><Link href={`/app/financeiro?tab=receber&processo=${processId}`} className="btn-link">Ver no financeiro</Link></p>
    </section>
  );
}
