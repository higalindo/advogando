import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { formatDoc } from "@/lib/doc";
import { finContext } from "@/components/app/financeiro/guard";
import { SemAcesso } from "@/components/app/financeiro/fin-nav";
import { PrintButton } from "@/components/app/financeiro/print-button";
import { METODO, brl, dataExtenso, valorExtenso } from "@/components/app/financeiro/money";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Título "Não encontrado" quando o recibo não existe (ou é de outro escritório), igual à 404 do app. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const robots = { index: false, follow: false };
  const { id } = await params;
  if (!UUID.test(id)) return { title: "Não encontrado", robots };
  const ctx = await finContext();
  if (!ctx.canFinance) return { title: "Recibo", robots };
  const { data } = await ctx.supabase.from("fin_payments").select("id, financial_entries(kind)")
    .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  const e = one((data as { financial_entries: { kind: string } | { kind: string }[] | null } | null)?.financial_entries);
  return { title: e?.kind === "receita" ? "Recibo" : "Não encontrado", robots };
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

type Pay = {
  id: string; amount_cents: number; paid_on: string; method: string; notes: string | null; receipt_seq: number | null; receipt_no: number | null;
  financial_entries: Entry | Entry[] | null;
};
type Entry = {
  id: string; kind: string; description: string; amount_cents: number; paid_cents: number; open_cents: number; installment_no: number | null; installments_total: number | null;
  clients: { name: string; document: string | null } | { name: string; document: string | null }[] | null;
  processes: { numero_mask: string | null; numero: string } | { numero_mask: string | null; numero: string }[] | null;
};

/** Recibo de pagamento para imprimir ou salvar em PDF. */
export default async function Recibo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const ctx = await finContext();
  if (!ctx.canFinance) return <SemAcesso />;
  const { supabase, office } = ctx;
  const [{ data }, { data: st }] = await Promise.all([
    supabase.from("fin_payments")
      .select("id, amount_cents, paid_on, method, notes, receipt_seq, receipt_no, financial_entries(id, kind, description, amount_cents, paid_cents, open_cents, installment_no, installments_total, clients(name, document), processes(numero_mask, numero))")
      .eq("id", id).eq("office_id", office.id).maybeSingle(),
    supabase.from("fin_settings").select("receipt_header, receipt_signature, pix_city").eq("office_id", office.id).maybeSingle(),
  ]);
  const pay = data as Pay | null;
  const e = one(pay?.financial_entries);
  if (!pay || !e || e.kind !== "receita") notFound();
  const cl = one(e.clients), pr = one(e.processes);
  const s = st as { receipt_header: string | null; receipt_signature: string | null; pix_city: string | null } | null;
  const cidade = office.city ?? s?.pix_city ?? "";
  // Saldo no momento DESTE pagamento (não o de hoje): o texto do recibo não muda depois da quitação.
  // Ordem dos pagamentos: receipt_no (identidade, ordem de registro).
  const { data: anteriores } = await supabase.from("fin_payments").select("amount_cents, receipt_no")
    .eq("office_id", office.id).eq("entry_id", e.id);
  const meuNo = pay.receipt_no;
  const pagoAteAqui = ((anteriores ?? []) as { amount_cents: number; receipt_no: number | null }[])
    .filter((x) => meuNo == null || x.receipt_no == null || Number(x.receipt_no) <= Number(meuNo))
    .reduce((soma, x) => soma + Number(x.amount_cents), 0);
  const saldoNaEpoca = Math.max(0, e.amount_cents - pagoAteAqui);
  const parcial = saldoNaEpoca > 0;
  const signature = s?.receipt_signature?.trim() || office.name;
  const numero = pay.receipt_seq ?? pay.receipt_no;
  // Composição (multa, juros, desconto) da migração 20261214000400_1; sem ela, o recibo sai só com o valor.
  const { data: compRaw, error: compErr } = await supabase.from("fin_payments")
    .select("fine_cents, interest_cents, discount_cents, received_cents, late_days, charges_detail")
    .eq("id", id).eq("office_id", office.id).maybeSingle();
  const comp = compErr ? null : (compRaw as { fine_cents: number; interest_cents: number; discount_cents: number; received_cents: number | null; late_days: number | null; charges_detail: { multa_pct?: number; juros_mes_pct?: number } | null } | null);
  const multa = Number(comp?.fine_cents ?? 0), juros = Number(comp?.interest_cents ?? 0), desconto = Number(comp?.discount_cents ?? 0);
  const temComposicao = multa > 0 || juros > 0 || desconto > 0;
  const total = temComposicao ? pay.amount_cents + multa + juros - desconto : pay.amount_cents;
  const pctBR = (n: number | undefined) => (n ? `${n.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%` : null);

  return (
    <div className="mx-auto max-w-2xl">
      {/* Na impressão, só o recibo aparece (sem menu nem cabeçalho do app) */}
      <style>{`@media print { body * { visibility: hidden !important; } #recibo, #recibo * { visibility: visible !important; } #recibo { position: absolute; left: 0; top: 0; width: 100%; border: 0 !important; box-shadow: none !important; } @page { margin: 18mm; } }`}</style>
      <div className="mb-4 flex flex-wrap items-center gap-2 print:hidden">
        <Link href="/app/financeiro?tab=mes" className="btn-link inline-flex items-center gap-1"><ArrowLeft size={14} aria-hidden />Financeiro</Link>
        <span className="ml-auto"><PrintButton /></span>
      </div>
      <article id="recibo" className="card bg-sheet p-5 text-ink sm:p-8 print:p-8" aria-label={numero != null ? `Recibo nº ${numero}` : "Recibo"}>
        <header className="mb-6 border-b border-line pb-4">
          {s?.receipt_header ? (
            <p className="whitespace-pre-line text-sm">{s.receipt_header}</p>
          ) : (
            <p className="font-display text-lg text-ink">{office.name}{office.city ? <span className="block font-sans text-sm font-normal text-muted">{office.city}</span> : null}</p>
          )}
        </header>
        <div className="mb-6 flex flex-wrap items-baseline gap-x-4 gap-y-2">
          <h1 className="font-display text-[1.75rem] font-semibold tracking-[0.08em]">RECIBO</h1>
          {numero != null && <span className="text-data text-muted">Nº {String(numero).padStart(6, "0")}</span>}
          <span className="mono ml-auto rounded-md border border-line-strong/60 px-3 py-1 text-lg font-semibold">{brl(total)}</span>
        </div>
        <p className="text-document">
          Recebi{cl ? <> de <strong>{cl.name}</strong>{cl.document ? <>, {cl.document.length === 11 ? "CPF" : "CNPJ"} {formatDoc(cl.document)}</> : null},</> : null} a importância de{" "}
          <strong className="tabular">{brl(total)}</strong> ({valorExtenso(total)}), referente a <strong>{e.description}</strong>
          {e.installment_no && e.installments_total ? ` (parcela ${e.installment_no} de ${e.installments_total})` : ""}
          {pr ? <>, processo nº <span className="mono">{pr.numero_mask ?? pr.numero}</span></> : null}.
        </p>
        {temComposicao && (
          <table className="mt-4 w-full max-w-sm text-sm" aria-label="Composição do valor recebido">
            <tbody>
              <tr><td className="py-0.5 text-ink-2">Valor original</td><td className="text-data py-0.5 text-right">{brl(pay.amount_cents)}</td></tr>
              {multa > 0 && <tr><td className="py-0.5 text-ink-2">Multa por atraso{pctBR(comp?.charges_detail?.multa_pct) ? ` (${pctBR(comp?.charges_detail?.multa_pct)})` : ""}</td><td className="text-data py-0.5 text-right">{brl(multa)}</td></tr>}
              {juros > 0 && (
                <tr>
                  <td className="py-0.5 text-ink-2">
                    Juros de mora{pctBR(comp?.charges_detail?.juros_mes_pct) ? ` (${pctBR(comp?.charges_detail?.juros_mes_pct)} ao mês` : ""}
                    {pctBR(comp?.charges_detail?.juros_mes_pct) ? (comp?.late_days ? `, ${comp.late_days} ${comp.late_days === 1 ? "dia" : "dias"})` : ")") : comp?.late_days ? ` (${comp.late_days} ${comp.late_days === 1 ? "dia" : "dias"})` : ""}
                  </td>
                  <td className="text-data py-0.5 text-right">{brl(juros)}</td>
                </tr>
              )}
              {desconto > 0 && <tr><td className="py-0.5 text-ink-2">Desconto</td><td className="text-data py-0.5 text-right">− {brl(desconto)}</td></tr>}
              <tr className="border-t border-line font-semibold"><td className="pt-1">Total recebido</td><td className="text-data pt-1 text-right">{brl(total)}</td></tr>
            </tbody>
          </table>
        )}
        <p className="mt-3 text-sm text-ink-2">
          Forma de pagamento: {METODO[pay.method] ?? pay.method}.
          {parcial && <> Pagamento parcial; saldo em aberto na data deste recibo: {brl(saldoNaEpoca)}.</>}
          {pay.notes ? <> {pay.notes}</> : null}
        </p>
        <p className="mt-3 text-sm text-ink-2">Para clareza, firmo o presente recibo, dando plena quitação do valor recebido.</p>
        <p className="mt-10 text-right font-serif">{cidade ? `${cidade}, ` : ""}{dataExtenso(pay.paid_on)}.</p>
        <div className="mx-auto mt-16 w-72 max-w-full border-t border-ink pt-2 text-center text-sm">
          <p className="whitespace-pre-line">{signature}</p>
        </div>
      </article>
    </div>
  );
}
