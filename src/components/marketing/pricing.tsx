import Link from "next/link";
import { Check } from "lucide-react";
import { PLANS, PLAN_FEATURES, EXTRA_OAB_CENTS, brl } from "@/lib/plans";

const plans = Object.values(PLANS);

export function Pricing({ headingLevel = 3 }: { headingLevel?: 2 | 3 }) {
  const H = headingLevel === 2 ? "h2" : "h3";
  return (
    <div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map((p) => (
          <li key={p.code} className={`card relative flex flex-col p-6 ${p.recommended ? "border-2 border-brand-600 shadow-lg shadow-brand/10" : ""}`}>
            {p.recommended && <span className="badge absolute -top-3 left-6 border-brand-600 bg-brand-600 text-white">Recomendado</span>}
            <H className="font-display text-2xl">{p.name}</H>
            <p className="mt-1 text-sm text-muted">{p.tagline}</p>
            <p className="mt-5"><span className="font-display text-4xl">{brl(p.priceCents)}</span><span className="text-sm text-muted">/mês</span></p>
            <p className="mt-2 text-sm font-semibold">{p.oabs === 1 ? "1 OAB monitorada" : `Até ${p.oabs} OABs monitoradas`}</p>
            <p className="text-xs text-muted">
              {p.oabs === 1 ? "Usuários ilimitados" : `${brl(Math.round(p.priceCents / p.oabs))} por OAB · usuários ilimitados`}
            </p>
            {p.code === "sede" && <p className="text-xs text-muted">+ {brl(EXTRA_OAB_CENTS)}/mês por OAB extra</p>}
            <Link
              href={`/comecar?plano=${p.code}`}
              className={`mt-6 ${p.recommended ? "btn bg-brand-600 text-white hover:bg-ink" : "btn-ghost"}`}
              aria-label={`Testar o plano ${p.name} por 7 dias grátis`}
            >
              Testar 7 dias grátis
            </Link>
          </li>
        ))}
      </ul>
      <div className="card mt-6 grid gap-3 p-6 sm:grid-cols-2 lg:grid-cols-3">
        <p className="eyebrow sm:col-span-2 lg:col-span-3">Tudo incluso em todos os planos</p>
        {PLAN_FEATURES.map((f) => (
          <p key={f} className="flex items-start gap-2 text-sm text-ink-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden />{f}</p>
        ))}
      </div>
      <p className="mt-4 text-center text-sm text-muted">Sem cartão para testar · Cartão ou Pix · Sem fidelidade · Cancele quando quiser</p>
    </div>
  );
}

/** Tabela comparativa linha a linha (página /planos). */
export function PricingTable() {
  const rows: { label: string; values: string[] }[] = [
    { label: "Preço mensal", values: plans.map((p) => brl(p.priceCents)) },
    { label: "OABs monitoradas no DJEN", values: plans.map((p) => (p.code === "sede" ? `${p.oabs} + extras` : String(p.oabs))) },
    { label: "Custo por OAB", values: plans.map((p) => brl(Math.round(p.priceCents / p.oabs))) },
    { label: "OAB extra", values: plans.map((p) => (p.code === "sede" ? `${brl(EXTRA_OAB_CENTS)}/mês` : "Via plano maior")) },
    { label: "Usuários", values: plans.map(() => "Ilimitados") },
    ...PLAN_FEATURES.map((f) => ({ label: f, values: plans.map(() => "✓") })),
  ];
  return (
    <div className="relative overflow-x-auto rounded-2xl border border-line bg-sheet">
      <table className="w-full min-w-[640px] text-sm">
        <caption className="sr-only">Comparativo dos planos</caption>
        <thead>
          <tr className="bg-sunken">
            <th scope="col" className="p-4 text-left font-semibold">Recurso</th>
            {plans.map((p) => <th key={p.code} scope="col" className="p-4 text-center font-display text-lg font-normal">{p.name}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-line">
              <th scope="row" className="p-4 text-left font-normal text-ink-2">{r.label}</th>
              {r.values.map((v, i) => (
                <td key={i} className="p-4 text-center">
                  {v === "✓" ? <><Check className="mx-auto h-4 w-4 text-brand-700" aria-hidden /><span className="sr-only">Incluso</span></> : v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
