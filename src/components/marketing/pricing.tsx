"use client";

import { noApp } from "@/lib/dominio";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import {
  PLANS, PLAN_FEATURES, EXTRA_OAB_CENTS, EXTRA_OAB_PLAN, ANNUAL_FREE_MONTHS, preco as brl, allowsExtraOabs, planTotalCents, cycleSuffix,
  type BillingCycle,
} from "@/lib/plans";

const plans = Object.values(PLANS);
/** Valor anual de 1 OAB extra (10 mensalidades). */
const EXTRA_OAB_ANUAL_CENTS = planTotalCents(EXTRA_OAB_PLAN, 1, "annual") - planTotalCents(EXTRA_OAB_PLAN, 0, "annual");

// useLayoutEffect só no navegador (no servidor vira useEffect, sem aviso).
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Seletor Mensal/Anual. Começa no mensal (mesmo HTML no servidor e no navegador).
 * Depois de medir os botões, um "trilho" escuro desliza até a opção escolhida; antes disso (HTML do servidor,
 * sem JS) o botão ativo tem o próprio fundo.
 */
function CicloSeletor({ ciclo, onChange }: { ciclo: BillingCycle; onChange: (c: BillingCycle) => void }) {
  const opcoes: { c: BillingCycle; label: string }[] = [
    { c: "monthly", label: "Mensal" },
    { c: "annual", label: "Anual" },
  ];
  const botoes = useRef<Record<string, HTMLButtonElement | null>>({});
  const [trilho, setTrilho] = useState<{ x: number; w: number } | null>(null);

  useIsoLayoutEffect(() => {
    const medir = () => {
      const b = botoes.current[ciclo];
      if (b) setTrilho({ x: b.offsetLeft, w: b.offsetWidth });
    };
    medir();
    if (!("ResizeObserver" in window)) return;
    const ro = new ResizeObserver(medir);
    Object.values(botoes.current).forEach((b) => b && ro.observe(b));
    return () => ro.disconnect();
  }, [ciclo]);

  return (
    <div className="mb-8 flex flex-col items-center gap-2">
      <div role="group" aria-label="Forma de cobrança" className="relative inline-flex rounded-full border border-line bg-sheet p-1 shadow-sheet">
        {trilho && (
          <span
            aria-hidden
            className="absolute inset-y-1 left-0 rounded-full bg-ink transition-[translate,width] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)]"
            style={{ translate: `${trilho.x}px 0`, width: trilho.w }}
          />
        )}
        {opcoes.map((o) => (
          <button
            key={o.c}
            ref={(el) => { botoes.current[o.c] = el; }}
            type="button"
            aria-pressed={ciclo === o.c}
            onClick={() => onChange(o.c)}
            className={`relative rounded-full px-5 py-1.5 text-small font-semibold transition-colors duration-300 ${ciclo === o.c ? `text-on-primary ${trilho ? "" : "bg-ink"}` : "text-ink-2 hover:text-ink"}`}
          >
            {o.label}
            {o.c === "annual" && <span className={`ml-2 rounded-full px-2 py-0.5 text-caption font-normal ${ciclo === o.c ? "bg-sheet/20" : "bg-brand-50 text-brand-700"}`}>{ANNUAL_FREE_MONTHS} meses grátis</span>}
          </button>
        ))}
      </div>
      <p key={ciclo} className="sx-entra text-caption text-muted" aria-live="polite">
        {ciclo === "annual" ? "12 meses pelo preço de 10, cobrados de uma vez no cartão." : "Cobrado todo mês no cartão. Sem fidelidade."}
      </p>
    </div>
  );
}

/**
 * Valor em reais que "rola" do valor anterior ao novo ao trocar Mensal/Anual (~450 ms).
 * Começa já no valor certo (servidor e primeira pintura); com "reduzir movimento" troca direto.
 */
function ValorAnimado({ cents }: { cents: number }) {
  const [mostrado, setMostrado] = useState(cents);
  const atual = useRef(cents);
  useEffect(() => {
    const de = atual.current;
    if (de === cents) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { atual.current = cents; setMostrado(cents); return; }
    const t0 = performance.now();
    let raf = 0;
    const passo = (t: number) => {
      const p = Math.min(1, (t - t0) / 450);
      const v = Math.round(de + (cents - de) * (1 - Math.pow(1 - p, 3)));
      atual.current = v;
      setMostrado(v);
      if (p < 1) raf = requestAnimationFrame(passo);
    };
    raf = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(raf);
  }, [cents]);
  // Arredonda para reais inteiros durante a rolagem (sem centavos piscando); o valor final é o exato.
  return <>{brl(mostrado === cents ? cents : Math.round(mostrado / 100) * 100)}</>;
}

export function Pricing({ headingLevel = 3 }: { headingLevel?: 2 | 3 }) {
  const H = headingLevel === 2 ? "h2" : "h3";
  const [ciclo, setCiclo] = useState<BillingCycle>("monthly");
  const anual = ciclo === "annual";
  return (
    <div>
      <CicloSeletor ciclo={ciclo} onChange={setCiclo} />
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map((p) => {
          const total = planTotalCents(p.code, 0, ciclo);
          return (
            <li key={p.code} className={`cartao-vivo relative flex flex-col rounded-[14px] border bg-sheet p-6 ${p.recommended ? "border-ink shadow-landing lg:-mt-2 lg:mb-2" : "border-line shadow-sheet"}`}>
              {p.recommended && <span className="sx-carimbo rv-espera absolute -top-3 left-6 rounded-full bg-ink px-2.5 py-0.5 text-caption text-on-primary" style={{ animationDelay: "650ms" }}>Mais escolhido</span>}
              <H className="font-display text-[1.375rem] leading-7 font-semibold text-ink">{p.name}</H>
              <p className="mt-1 min-h-10 text-small text-muted">{p.tagline}</p>

              <p className="mt-5 flex flex-wrap items-baseline gap-x-1">
                <span className="font-display text-[2.25rem] font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink lg:text-[1.75rem] xl:text-[2.25rem]"><ValorAnimado cents={total} /></span>
                <span className="text-small text-muted">{cycleSuffix(ciclo)}</span>
              </p>
              <p key={ciclo} className="sx-entra mt-1.5 min-h-5 text-caption text-muted">
                {anual
                  ? <>Equivale a {brl(Math.round(total / 12))}/mês · <span className="text-brand-700">{ANNUAL_FREE_MONTHS} meses grátis</span></>
                  : <>ou {brl(planTotalCents(p.code, 0, "annual"))}/ano no plano anual</>}
              </p>

              <dl className="mt-5 space-y-2 border-t border-line pt-4 text-small">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-ink-2">OABs monitoradas</dt>
                  <dd className="text-data font-semibold text-ink">{p.oabs === 1 ? "1" : `até ${p.oabs}`}</dd>
                </div>
                {p.oabs > 1 && (
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-ink-2">Por OAB</dt>
                    <dd className="text-data text-ink">{brl(Math.round(total / p.oabs))}{anual ? "/ano" : ""}</dd>
                  </div>
                )}
                {allowsExtraOabs(p.code) && (
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-ink-2">OAB extra</dt>
                    <dd className="text-data text-ink">+ {brl(anual ? EXTRA_OAB_ANUAL_CENTS : EXTRA_OAB_CENTS)}{cycleSuffix(ciclo)}</dd>
                  </div>
                )}
              </dl>

              <div className="mt-auto pt-6">
                <Link
                  href={noApp(anual ? `/comecar?plano=${p.code}&ciclo=anual` : `/comecar?plano=${p.code}`)}
                  className={`w-full ${p.recommended ? "btn-primary" : "btn-ghost"}`}
                  aria-label={`Testar o plano ${p.name} por 7 dias grátis`}
                >
                  Testar 7 dias grátis
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="mt-8 rounded-[14px] border border-line bg-canvas p-6 sm:p-8">
        <p className="text-overline text-muted">Incluso em todos os planos</p>
        <ul className="revela-grupo mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          {PLAN_FEATURES.map((f) => (
            <li key={f} className="flex items-start gap-2.5 text-small text-ink-2"><Check className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden />{f}</li>
          ))}
        </ul>
      </div>
      <p className="mt-4 text-center text-small text-muted">7 dias grátis · 1ª cobrança só no 8º dia · Só cartão de crédito, processado pela Stripe · Sem fidelidade · Cancele em 1 clique</p>
    </div>
  );
}

/** Tabela comparativa linha a linha (página /planos). */
export function PricingTable() {
  const rows: { label: string; values: string[]; num?: boolean }[] = [
    { label: "Preço mensal", values: plans.map((p) => brl(p.priceCents)), num: true },
    { label: `Preço anual (${ANNUAL_FREE_MONTHS} meses grátis)`, values: plans.map((p) => brl(planTotalCents(p.code, 0, "annual"))), num: true },
    { label: "OABs monitoradas no DJEN", values: plans.map((p) => (allowsExtraOabs(p.code) ? `${p.oabs} + extras` : String(p.oabs))), num: true },
    { label: "Custo por OAB", values: plans.map((p) => brl(Math.round(p.priceCents / p.oabs))), num: true },
    { label: "OAB extra", values: plans.map((p) => (allowsExtraOabs(p.code) ? `${brl(EXTRA_OAB_CENTS)}/mês` : "Via plano maior")) },
    { label: "Usuários", values: plans.map(() => "Ilimitados") },
    { label: "Todos os recursos da lista acima", values: plans.map(() => "✓") },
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
        <tbody className="revela-grupo">
          {rows.map((r, ri) => (
            <tr key={r.label} className={`border-line hover:bg-sunken/60 ${ri === 0 ? "" : "border-t"}`}>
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
