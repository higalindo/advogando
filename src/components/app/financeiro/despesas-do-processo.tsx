import Link from "@/components/link";
import type { ReactNode } from "react";
import { Paperclip, Plus } from "lucide-react";
import { finContext } from "./guard";
import { CATEGORIA_DESPESA, QUEM_PAGOU, STATUS_TITULO, TIPO_CONTRATO, TIPO_LEVANTAMENTO, TIPO_RECEITA, brl, situacaoTitulo } from "./money";

type Exp = { id: string; description: string; category: string; amount_cents: number; spent_on: string; paid_by: string; reimbursable: boolean; receipt_path: string | null };
type Ent = {
  id: string; description: string; amount_cents: number; paid_cents: number; open_cents: number; due_date: string | null; tipo: string | null;
  expense_id: string | null; status: string; installment_no: number | null; installments_total: number | null;
};
type Lev = { id: string; kind: string; received_on: string; gross_cents: number; client_cents: number; transfer_status: string };
type Contrato = { id: string; kind: string; description: string; total_cents: number | null; monthly_cents: number | null; installments: number | null; success_pct: number | null; status: string };

const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const hojeBR = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const quemPagou = (k: string) => (QUEM_PAGOU[k] ?? k).toLowerCase();
const STATUS_CONTRATO: Record<string, string> = { ativo: "Ativo", encerrado: "Encerrado", cancelado: "Cancelado" };

function valorContrato(k: Contrato) {
  if (k.kind === "exito") return k.success_pct ? `${String(k.success_pct).replace(".", ",")}% do êxito` : "Êxito";
  if (k.kind === "mensal") return k.monthly_cents ? `${brl(k.monthly_cents)}/mês` : "—";
  return k.total_cents ? `${brl(k.total_cents)}${k.kind === "parcelado" && k.installments ? ` em ${k.installments}x` : ""}` : "—";
}

function Total({ rotulo, valor, nota, tom }: { rotulo: string; valor: string; nota?: ReactNode; tom?: "warn" | "danger" }) {
  return (
    <div className={`card min-w-0 p-3.5 sm:p-4 ${tom === "danger" ? "border-deadline-critical-line bg-deadline-critical-bg" : ""}`}>
      <dt className="eyebrow">{rotulo}</dt>
      <dd className={`mono mt-1.5 text-[1.0625rem] font-semibold leading-6 [overflow-wrap:anywhere] sm:text-[1.375rem] sm:leading-7 ${tom === "danger" ? "text-danger" : tom === "warn" ? "text-warn" : "text-ink"}`}>{valor}</dd>
      {nota ? <dd className="hint mt-0.5">{nota}</dd> : null}
    </div>
  );
}

/** Situação do título como selo, nas mesmas cores do financeiro. */
function SeloTitulo({ status, due, hoje }: { status: string; due: string | null; hoje: string }) {
  const s = STATUS_TITULO[situacaoTitulo(status, due, hoje)];
  return <span className={`badge rounded-md ${s.cls}`}>{s.label}</span>;
}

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
    <section className="space-y-4" aria-labelledby={`fin-proc-${processId}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={`fin-proc-${processId}`} className="text-heading text-ink">Despesas do processo</h2>
        <span className="ml-auto"><Link href={novaDespesa} className="btn-ghost px-2 py-1 text-xs"><Plus size={12} aria-hidden className="shrink-0" />Despesa</Link></span>
      </div>
      <dl className="grid gap-3 sm:grid-cols-3">
        <Total rotulo="Lançadas por você" valor={brl(total)} nota={<><span className="font-mono tabular-nums">{exps.length}</span> despesa{exps.length === 1 ? "" : "s"}</>} />
      </dl>
      {exps.length ? (
        <TabelaDespesas exps={exps.map((e) => ({ ...e, reimbursable: false }))} reembolsoDe={new Map()} />
      ) : (
        <p className="rounded-[14px] border border-dashed border-line px-5 py-5 text-small text-muted">Nenhuma despesa lançada por você. <Link href={novaDespesa} className="btn-link">Lançar custas ou diligência</Link></p>
      )}
      <p className="text-caption"><Link href={`/app/financeiro?tab=despesas&processo=${processId}`} className="btn-link">Ver suas despesas</Link></p>
    </section>
  );
}

/** Despesas: lista no celular, tabela a partir de lg. */
function TabelaDespesas({ exps, reembolsoDe }: { exps: Exp[]; reembolsoDe: Map<string, Ent> }) {
  const reembolso = (e: Exp) => {
    const r = reembolsoDe.get(e.id);
    if (!r) return null;
    return r.status === "pago" ? "Reembolsado" : r.status === "cancelado" ? "Reembolso cancelado" : `Reembolso em aberto ${brl(r.open_cents)}`;
  };
  const comprovante = (e: Exp) => e.receipt_path ? (
    <a href={`/api/financeiro/comprovante?despesa=${e.id}`} target="_blank" rel="noopener" className="btn-link text-xs" aria-label={`Comprovante de ${e.description}`}>
      <Paperclip size={12} aria-hidden className="inline" />
    </a>
  ) : null;
  return (
    <>
      <ul className="card divide-y divide-line text-sm lg:hidden">
        {exps.map((e) => {
          const r = reembolso(e);
          return (
            <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
              <span className="min-w-0 flex-1">
                {e.description}
                <span className="block text-caption text-muted">
                  {dmy(e.spent_on)} · {CATEGORIA_DESPESA[e.category] ?? e.category} · pago por {quemPagou(e.paid_by)}{r ? ` · ${r.toLowerCase()}` : ""}
                </span>
              </span>
              {comprovante(e)}
              <span className="text-data">{brl(e.amount_cents)}</span>
            </li>
          );
        })}
      </ul>
      <div className="card relative hidden max-w-full overflow-x-auto lg:block">
        <table className="data-table">
          <caption className="sr-only">Despesas do processo</caption>
          <thead>
            <tr>
              <th scope="col">Descrição</th>
              <th scope="col">Data</th>
              <th scope="col">Categoria</th>
              <th scope="col">Pago por</th>
              <th scope="col">Reembolso</th>
              <th scope="col" className="text-right">Valor</th>
              <th scope="col"><span className="sr-only">Comprovante</span></th>
            </tr>
          </thead>
          <tbody>
            {exps.map((e) => (
              <tr key={e.id}>
                <td>{e.description}</td>
                <td className="font-mono whitespace-nowrap">{dmy(e.spent_on)}</td>
                <td>{CATEGORIA_DESPESA[e.category] ?? e.category}</td>
                <td>{QUEM_PAGOU[e.paid_by] ?? e.paid_by}</td>
                <td className="text-muted">{reembolso(e) ?? "—"}</td>
                <td className="mono whitespace-nowrap text-right">{brl(e.amount_cents)}</td>
                <td>{comprovante(e)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/**
 * Bloco "Financeiro do processo" para a ficha do processo (server component).
 * Totais no topo (a receber, recebido, despesas, levantamentos), contratos de honorários, valores a receber,
 * despesas (com reembolso) e levantamentos. Quem só tem "fin.despesas" vê a versão reduzida (só as próprias
 * despesas). Não aparece para quem não tem nenhum dos dois.
 * Uso: <DespesasDoProcesso processId={p.id} />
 */
export async function DespesasDoProcesso({ processId }: { processId: string }) {
  if (!/^[0-9a-f-]{36}$/i.test(processId)) return null;
  const ctx = await finContext();
  if (!ctx.canFinance) return ctx.fin.despesas ? <MinhasDespesasDoProcesso processId={processId} ctx={ctx} /> : null;
  const { supabase, office } = ctx;
  const [expR, entR, levR, ctrR] = await Promise.all([
    supabase.from("fin_expenses").select("id, description, category, amount_cents, spent_on, paid_by, reimbursable, receipt_path")
      .eq("office_id", office.id).eq("process_id", processId).order("spent_on", { ascending: false }).limit(50),
    supabase.from("financial_entries").select("id, description, amount_cents, paid_cents, open_cents, due_date, tipo, expense_id, status, installment_no, installments_total")
      .eq("office_id", office.id).eq("process_id", processId).eq("kind", "receita").order("due_date", { ascending: true, nullsFirst: false }).limit(1000),
    supabase.from("fin_levantamentos").select("id, kind, received_on, gross_cents, client_cents, transfer_status")
      .eq("office_id", office.id).eq("process_id", processId).order("received_on", { ascending: false }).limit(20),
    supabase.from("fin_contracts").select("id, kind, description, total_cents, monthly_cents, installments, success_pct, status")
      .eq("office_id", office.id).eq("process_id", processId).order("created_at", { ascending: false }).limit(50),
  ]);
  // Migração do financeiro ainda não aplicada: não mostra nada em vez de quebrar a ficha.
  if (expR.error || entR.error || levR.error) return null;
  const exps = (expR.data ?? []) as Exp[];
  const ents = (entR.data ?? []) as Ent[];
  const levs = (levR.data ?? []) as Lev[];
  const contratos = (ctrR.error ? [] : ctrR.data ?? []) as Contrato[];
  const hoje = hojeBR();

  const totalDesp = exps.reduce((s, e) => s + e.amount_cents, 0);
  const abertoReceber = ents.filter((e) => e.tipo !== "reembolso").reduce((s, e) => s + e.open_cents, 0);
  const abertoReembolso = ents.filter((e) => e.tipo === "reembolso").reduce((s, e) => s + e.open_cents, 0);
  const vencido = ents.filter((e) => e.open_cents > 0 && e.due_date && e.due_date < hoje).reduce((s, e) => s + e.open_cents, 0);
  const recebido = ents.reduce((s, e) => s + Number(e.paid_cents || 0), 0);
  const reembolsoDe = new Map(ents.filter((e) => e.expense_id).map((e) => [e.expense_id as string, e]));
  const totalLev = levs.reduce((s, l) => s + l.gross_cents, 0);
  const aRepassar = levs.filter((l) => l.transfer_status === "a_repassar").reduce((s, l) => s + Math.max(0, l.client_cents), 0);
  // Valores a receber: os que não vieram de despesa (esses aparecem como reembolso na despesa) e não cancelados.
  const titulos = ents.filter((e) => !e.expense_id && e.status !== "cancelado");
  const titulosVisiveis = titulos.slice(0, 30);
  const novaDespesa = `/app/financeiro?tab=despesas&novo=1&processo=${processId}`;
  const parcela = (e: Ent) => e.installment_no && e.installments_total ? ` · parcela ${e.installment_no}/${e.installments_total}` : "";

  return (
    <section className="space-y-6" aria-labelledby={`fin-proc-${processId}`}>
      <div className="flex flex-wrap items-center gap-2">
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

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Total rotulo="A receber" valor={brl(abertoReceber + abertoReembolso)} tom={vencido ? "warn" : undefined}
          nota={vencido ? <span className="text-danger">{brl(vencido)} vencido</span> : abertoReembolso ? <>{brl(abertoReembolso)} de reembolso</> : "Honorários e reembolsos"} />
        <Total rotulo="Recebido" valor={brl(recebido)} nota="Pagamentos deste processo" />
        <Total rotulo="Despesas" valor={brl(totalDesp)} nota={<><span className="font-mono tabular-nums">{exps.length}</span> lançada{exps.length === 1 ? "" : "s"}</>} />
        <Total rotulo="Levantamentos" valor={brl(totalLev)} tom={aRepassar ? "danger" : undefined}
          nota={aRepassar ? <span className="font-semibold text-danger">Repassar {brl(aRepassar)} ao cliente</span> : levs.length ? "Nada a repassar" : "Nenhum ainda"} />
      </dl>

      {contratos.length > 0 && (
        <div className="space-y-2">
          <h3 className="eyebrow">Contratos de honorários</h3>
          <ul className="card divide-y divide-line text-sm">
            {contratos.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                <span className="min-w-0 flex-1">
                  {k.description}
                  <span className="block text-caption text-muted">{TIPO_CONTRATO[k.kind] ?? k.kind}</span>
                </span>
                {k.status !== "ativo" && <span className="badge rounded-md border-line bg-sunken text-muted">{STATUS_CONTRATO[k.status] ?? k.status}</span>}
                <span className="text-data">{valorContrato(k)}</span>
              </li>
            ))}
          </ul>
          <p className="text-caption"><Link href="/app/financeiro/contratos" className="btn-link">Ver contratos</Link></p>
        </div>
      )}

      <div className="space-y-2">
        <h3 className="eyebrow">A receber</h3>
        {titulos.length ? (
          <>
            <ul className="card divide-y divide-line text-sm lg:hidden">
              {titulosVisiveis.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                  <span className="min-w-0 flex-1">
                    {e.description}
                    <span className="block text-caption text-muted">
                      {e.due_date ? `vence ${dmy(e.due_date)}` : "sem vencimento"} · {TIPO_RECEITA[e.tipo ?? ""] ?? "Honorário"}{parcela(e)}
                    </span>
                  </span>
                  <SeloTitulo status={e.status} due={e.due_date} hoje={hoje} />
                  <span className="text-data">{brl(e.open_cents > 0 ? e.open_cents : e.amount_cents)}</span>
                </li>
              ))}
            </ul>
            <div className="card relative hidden max-w-full overflow-x-auto lg:block">
              <table className="data-table">
                <caption className="sr-only">Valores a receber deste processo</caption>
                <thead>
                  <tr>
                    <th scope="col">Descrição</th>
                    <th scope="col">Tipo</th>
                    <th scope="col">Vencimento</th>
                    <th scope="col">Situação</th>
                    <th scope="col" className="text-right">Valor</th>
                    <th scope="col" className="text-right">Em aberto</th>
                  </tr>
                </thead>
                <tbody>
                  {titulosVisiveis.map((e) => (
                    <tr key={e.id}>
                      <td>{e.description}{e.installment_no && e.installments_total ? <span className="text-caption text-muted"> · {e.installment_no}/{e.installments_total}</span> : null}</td>
                      <td>{TIPO_RECEITA[e.tipo ?? ""] ?? "Honorário"}</td>
                      <td className="font-mono whitespace-nowrap">{e.due_date ? dmy(e.due_date) : "—"}</td>
                      <td><SeloTitulo status={e.status} due={e.due_date} hoje={hoje} /></td>
                      <td className="mono whitespace-nowrap text-right">{brl(e.amount_cents)}</td>
                      <td className="mono whitespace-nowrap text-right">{e.open_cents > 0 ? brl(e.open_cents) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {titulos.length > titulosVisiveis.length && (
              <p className="text-caption text-muted">Mostrando {titulosVisiveis.length} de {titulos.length}.</p>
            )}
          </>
        ) : (
          <p className="rounded-[14px] border border-dashed border-line px-5 py-4 text-small text-muted">Nenhum valor a receber neste processo.</p>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="eyebrow">Despesas</h3>
        {exps.length ? (
          <TabelaDespesas exps={exps} reembolsoDe={reembolsoDe} />
        ) : (
          <p className="rounded-[14px] border border-dashed border-line px-5 py-4 text-small text-muted">Nenhuma despesa lançada.{ctx.fin.despesas && <> <Link href={novaDespesa} className="btn-link">Lançar custas ou diligência</Link></>}</p>
        )}
      </div>

      {levs.length > 0 && (
        <div className="space-y-2">
          <h3 className="eyebrow">Levantamentos</h3>
          <ul className="card divide-y divide-line text-sm">
            {levs.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                <span className="min-w-0 flex-1">{TIPO_LEVANTAMENTO[l.kind] ?? l.kind} <span className="text-caption text-muted">· {dmy(l.received_on)}</span></span>
                <span className={`text-caption ${l.transfer_status === "a_repassar" && l.client_cents > 0 ? "font-semibold text-danger" : "text-muted"}`}>
                  {l.client_cents <= 0 ? "sem repasse" : l.transfer_status === "repassado" ? "repassado" : `repassar ${brl(l.client_cents)}`}
                </span>
                <span className="text-data">{brl(l.gross_cents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-caption"><Link href={`/app/financeiro?tab=receber&processo=${processId}`} className="btn-link">Ver no financeiro</Link></p>
    </section>
  );
}
