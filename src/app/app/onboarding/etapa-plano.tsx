"use client";
import { useRef, useState } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Check, Loader2 } from "lucide-react";
import {
  PLANS, PLAN_FEATURES, EXTRA_OAB_CENTS, ANNUAL_FREE_MONTHS, ANNUAL_MONTHS_CHARGED, allowsExtraOabs, planTotalCents, preco as brl,
  cycleSuffix, trialDates, trialEndsAtFrom, ddmm, type PlanCode, type BillingCycle,
} from "@/lib/plans";
import { escolherPlanoAction } from "./actions";

/**
 * Etapa 1 do cadastro: o plano para testar, com os diferenciais e os valores (mensal ou anual), no mesmo padrão da
 * página de planos do site. O ?plano= vindo do site já chega marcado. Nada é cobrado nesta etapa.
 */
export function EtapaPlano({ inicial, semTeste, trocando }: {
  inicial: { plan: PlanCode; extra: number; cycle: BillingCycle };
  /** O e-mail (ou o rascunho) já não tem teste grátis: a cobrança é feita ao cadastrar o cartão. */
  semTeste: boolean;
  /** Voltou do cartão para trocar o plano. */
  trocando: boolean;
}) {
  const router = useRouter();
  const [plan, setPlan] = useState<PlanCode>(inicial.plan);
  const [cycle, setCycle] = useState<BillingCycle>(inicial.cycle);
  const [extra, setExtra] = useState(allowsExtraOabs(inicial.plan) ? inicial.extra : 0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const trava = useRef(false);
  const anual = cycle === "annual";
  const extraOabs = allowsExtraOabs(plan) ? extra : 0;
  const total = planTotalCents(plan, extraOabs, cycle);
  const datas = trialDates(trialEndsAtFrom());

  async function continuar() {
    if (trava.current) return;
    trava.current = true;
    setBusy(true); setErr(null);
    let ok = false;
    try {
      const r = await escolherPlanoAction({ plan, extraOabs, cycle });
      if (!r.ok) {
        if (r.entrar) { router.replace("/entrar?next=/app/onboarding"); return; }
        setErr(r.error);
        return;
      }
      ok = true;
      router.replace("/app/onboarding");
      router.refresh();
    } catch {
      setErr("Sem conexão. Confira sua internet e tente de novo.");
    } finally {
      trava.current = false;
      if (!ok) setBusy(false); // com sucesso, o botão fica travado até a próxima etapa abrir
    }
  }

  return (
    <div>
      <p className="eyebrow">Etapa 1 de 3 · {trocando ? "Trocar o plano" : "Conta criada"}</p>
      <h1 className="mt-2 text-title-1 text-ink">Escolha o plano para testar</h1>
      <p className="mt-1.5 font-voice text-[1.125rem] leading-[1.625rem]">Todos os recursos em todos os planos. Só muda quantas OABs acompanhamos no DJEN.</p>

      <div className="mt-6 inline-flex max-w-full flex-wrap gap-1 rounded-full border border-line bg-sunken p-1" role="radiogroup" aria-label="Mensal ou anual">
        {([["monthly", "Mensal"], ["annual", `Anual · ${ANNUAL_FREE_MONTHS} meses grátis`]] as const).map(([k, l]) => (
          <label key={k} className={`inline-flex min-h-9 cursor-pointer items-center justify-center rounded-full px-3.5 text-ui transition-quick focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand ${cycle === k ? "bg-sheet text-ink shadow-sheet ring-1 ring-line" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>
            <input type="radio" name="ciclo" className="sr-only" checked={cycle === k} onChange={() => setCycle(k)} disabled={busy} />{l}
          </label>
        ))}
      </div>

      <fieldset className="mt-5">
        <legend className="sr-only">Plano</legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Object.values(PLANS).map((p) => {
            const valor = planTotalCents(p.code, 0, cycle);
            const marcado = plan === p.code;
            return (
              <label key={p.code} className={`relative flex cursor-pointer flex-col rounded-[14px] border bg-sheet p-5 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${marcado ? "border-ink shadow-raised ring-1 ring-ink" : "border-line shadow-sheet hover:border-line-strong/60"}`}>
                <input type="radio" name="plan" className="sr-only" checked={marcado} onChange={() => setPlan(p.code)} disabled={busy} />
                {marcado && <span aria-hidden className="absolute right-3 top-3 grid size-6 place-items-center rounded-full bg-ink text-sheet"><Check className="size-3.5" /></span>}
                <span className="flex flex-wrap items-center gap-2 pr-8 font-display text-[1.1875rem] font-semibold leading-[1.625rem] text-ink">
                  {p.name}{p.recommended && <span className="badge border-brand/30 bg-brand-50 font-sans text-brand-700">Mais escolhido</span>}
                </span>
                <span className="mt-1 text-small text-muted">{p.tagline}</span>
                <span className="mt-4 flex items-baseline gap-1">
                  <span className="font-display text-[1.75rem] font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink">{brl(valor)}</span>
                  <span className="text-small text-muted">{cycleSuffix(cycle)}</span>
                </span>
                <span className="mt-1 min-h-5 text-caption text-muted">
                  {anual ? <>Equivale a {brl(Math.round(valor / 12))}/mês</> : <>ou {brl(planTotalCents(p.code, 0, "annual"))}/ano no anual</>}
                </span>
                <span className="mt-4 space-y-1.5 border-t border-line pt-3 text-small">
                  <span className="flex items-baseline justify-between gap-3"><span className="text-ink-2">OABs monitoradas</span><span className="text-data font-semibold text-ink">{p.oabs === 1 ? "1" : `até ${p.oabs}`}</span></span>
                  {p.oabs > 1 && <span className="flex items-baseline justify-between gap-3"><span className="text-ink-2">Por OAB</span><span className="text-data text-ink">{brl(Math.round(valor / p.oabs))}{anual ? "/ano" : ""}</span></span>}
                  {allowsExtraOabs(p.code) && <span className="flex items-baseline justify-between gap-3"><span className="text-ink-2">OAB extra</span><span className="text-data text-ink">+ {brl(EXTRA_OAB_CENTS * (anual ? ANNUAL_MONTHS_CHARGED : 1))}{cycleSuffix(cycle)}</span></span>}
                  <span className="flex items-baseline justify-between gap-3"><span className="text-ink-2">Usuários</span><span className="text-ink">Ilimitados</span></span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {allowsExtraOabs(plan) && (
        <div className="mt-4 rounded-[14px] border border-line bg-sheet p-4">
          <label className="label" htmlFor="extra">OABs além das {PLANS[plan].oabs} do plano {PLANS[plan].name}</label>
          <input id="extra" type="number" min={0} max={90} inputMode="numeric" className="input w-28 tabular-nums" value={extra} disabled={busy}
            onChange={(e) => setExtra(Math.max(0, Math.min(90, Math.trunc(Number(e.target.value)) || 0)))} aria-describedby="extra-h" />
          <p id="extra-h" className="hint">{brl(EXTRA_OAB_CENTS * (anual ? ANNUAL_MONTHS_CHARGED : 1))}{cycleSuffix(cycle)} cada. Deixe 0 se não precisar.</p>
        </div>
      )}

      <div className="mt-6 rounded-[14px] border border-line bg-canvas p-5 sm:p-6">
        <p className="text-overline text-muted">Incluso em todos os planos</p>
        <ul className="mt-3 grid gap-x-8 gap-y-2.5 sm:grid-cols-2">
          {PLAN_FEATURES.map((f) => (
            <li key={f} className="flex items-start gap-2.5 text-small text-ink-2"><Check className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden />{f}</li>
          ))}
        </ul>
      </div>

      <div className="card mt-6 flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="min-w-0" aria-live="polite">
          <p className="text-ui font-semibold text-ink">Plano {PLANS[plan].name} · {anual ? "Anual" : "Mensal"} · <span className="text-data">{brl(total)}{cycleSuffix(cycle)}</span></p>
          <p className="mt-0.5 text-small text-ink-2">{semTeste
            ? "Este e-mail já usou o teste grátis de 7 dias: a assinatura é cobrada ao cadastrar o cartão, no próximo passo."
            : `Nada é cobrado hoje. 7 dias grátis; a 1ª cobrança é só em ${ddmm(datas.chargeDay)} (se cadastrar o cartão hoje). Sem fidelidade.`}</p>
        </div>
        <button type="button" onClick={continuar} disabled={busy} aria-busy={busy} className="btn-brand w-full shrink-0 py-3 sm:w-auto sm:px-6">
          {busy ? <><Loader2 className="size-4 animate-spin" aria-hidden /> Salvando…</> : "Continuar para o cartão"}
        </button>
      </div>
      {err && <p role="alert" className="mt-4 rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger">{err}</p>}
    </div>
  );
}
