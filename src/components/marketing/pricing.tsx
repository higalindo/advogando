import Link from "next/link";
import { Check } from "lucide-react";
import { PLANS, PLAN_FEATURES, EXTRA_OAB_CENTS, brl, allowsExtraOabs } from "@/lib/plans";

const plans = Object.values(PLANS);

export function Pricing({ headingLevel = 3 }: { headingLevel?: 2 | 3 }) {
  const H = headingLevel === 2 ? "h2" : "h3";
  return (
    <div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map((p) => (
          <li key={p.code} className={`relative flex flex-col rounded-[14px] border bg-sheet p-6 ${p.recommended ? "border-ink shadow-landing lg:-translate-y-2" : "border-line shadow-sheet"}`}>
            {p.recommended && <span className="absolute -top-3 left-6 rounded-full bg-ink px-2.5 py-0.5 text-caption text-on-primary">Mais escolhido</span>}
            <H className="font-display text-[1.375rem] leading-7 font-semibold text-ink">{p.name}</H>
            <p className="mt-1 min-h-10 text-small text-muted">{p.tagline}</p>

            <p className="mt-5 flex items-baseline gap-1">
              <span className="font-display text-[2.25rem] font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink">{brl(p.priceCents)}</span>
              <span className="text-small text-muted">/mês</span>
            </p>

            <dl className="mt-5 space-y-2 border-t border-line pt-4 text-small">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-2">OABs monitoradas</dt>
                <dd className="text-data font-semibold text-ink">{p.oabs === 1 ? "1" : `até ${p.oabs}`}</dd>
              </div>
              {p.oabs > 1 && (
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-ink-2">Por OAB</dt>
                  <dd className="text-data text-ink">{brl(Math.round(p.priceCents / p.oabs))}</dd>
                </div>
              )}
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-2">Usuários</dt>
                <dd className="text-ink">Ilimitados</dd>
              </div>
              {allowsExtraOabs(p.code) && (
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-ink-2">OAB extra</dt>
                  <dd className="text-data text-ink">+ {brl(EXTRA_OAB_CENTS)}/mês</dd>
                </div>
              )}
            </dl>

            <div className="mt-auto pt-6">
              <Link
                href={`/comecar?plano=${p.code}`}
                className={`w-full ${p.recommended ? "btn-primary" : "btn-ghost"}`}
                aria-label={`Testar o plano ${p.name} por 7 dias grátis`}
              >
                Testar 7 dias grátis
              </Link>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-8 rounded-[14px] border border-line bg-canvas p-6 sm:p-8">
        <p className="overline-rule text-overline text-muted">Tudo incluso em todos os planos</p>
        <ul className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {PLAN_FEATURES.map((f) => (
            <li key={f} className="flex items-start gap-2.5 text-small text-ink-2"><Check className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden />{f}</li>
          ))}
        </ul>
      </div>
      <p className="mt-4 text-center text-small text-muted">7 dias grátis no cartão · 1ª cobrança só no 8º dia · ou assine direto no Pix · Sem fidelidade · Cancele em 1 clique</p>
    </div>
  );
}

/** Tabela comparativa linha a linha (página /planos). */
export function PricingTable() {
  const rows: { label: string; values: string[]; num?: boolean }[] = [
    { label: "Preço mensal", values: plans.map((p) => brl(p.priceCents)), num: true },
    { label: "OABs monitoradas no DJEN", values: plans.map((p) => (allowsExtraOabs(p.code) ? `${p.oabs} + extras` : String(p.oabs))), num: true },
    { label: "Custo por OAB", values: plans.map((p) => brl(Math.round(p.priceCents / p.oabs))), num: true },
    { label: "OAB extra", values: plans.map((p) => (allowsExtraOabs(p.code) ? `${brl(EXTRA_OAB_CENTS)}/mês` : "Via plano maior")) },
    { label: "Usuários", values: plans.map(() => "Ilimitados") },
    ...PLAN_FEATURES.map((f) => ({ label: f, values: plans.map(() => "✓") })),
  ];
  return (
    <div className="relative overflow-x-auto rounded-[14px] border border-line bg-sheet shadow-sheet">
      <table className="w-full min-w-[640px] text-[0.875rem] tabular-nums">
        <caption className="sr-only">Comparativo dos planos</caption>
        <thead>
          <tr className="border-b border-line bg-sunken">
            <th scope="col" className="w-2/5 px-4 py-3 text-left text-overline text-muted">Recurso</th>
            {plans.map((p) => (
              <th key={p.code} scope="col" className={`px-4 py-3 text-center text-heading ${p.recommended ? "text-brand-700" : "text-ink"}`}>{p.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={r.label} className={`border-line hover:bg-sunken/60 ${ri === 0 ? "" : ri === 5 ? "border-t-2" : "border-t"}`}>
              <th scope="row" className="px-4 py-3 text-left font-normal text-ink-2">{r.label}</th>
              {r.values.map((v, i) => (
                <td key={i} className={`px-4 py-3 text-center ${r.num ? "text-data text-ink" : "text-ink-2"}`}>
                  {v === "✓" ? <><Check className="mx-auto size-4 text-brand-700" aria-hidden /><span className="sr-only">Incluso</span></> : v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
