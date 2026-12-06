import type { Metadata } from "next";
import { Suspense } from "react";
import { ShieldCheck, CreditCard, UserCheck } from "lucide-react";
import { Logo } from "@/components/logo";
import { SITE } from "@/lib/site";
import { pageMeta } from "@/lib/seo";
import { TRIAL_RULE, trialEndsAtFrom, trialDates, ddmm } from "@/lib/plans";
import { SignupWizard } from "./wizard";

export const metadata: Metadata = pageMeta({
  title: "Comece seus 7 dias grátis",
  // ≤ 155 caracteres (snippet do Google)
  description: `Crie sua conta no ${SITE.name} em um minuto. 7 dias grátis com cartão; a 1ª cobrança é só no 8º dia. Veja as publicações do DJEN da sua OAB em minutos.`,
  path: "/comecar",
});

// As datas de exemplo ("se cadastrar o cartão hoje") dependem do dia do acesso.
// O teste começa quando o cartão é cadastrado no app (Escritório › Plano), não no cadastro.
export const dynamic = "force-dynamic";

export default function ComecarPage() {
  const { lastDay, chargeDay } = trialDates(trialEndsAtFrom());
  const timeline = [
    { t: "Hoje", d: "Você cria o acesso. O cartão é cadastrado depois, no app, e os 7 dias grátis começam nessa hora. Nada é cobrado agora." },
    { t: "Em poucos minutos", d: "Buscamos no DJEN as publicações da sua OAB dos últimos 30 dias." },
    { t: "Todo dia útil", d: "Publicações lidas, resumidas e com prazo sugerido, de hora em hora." },
    { t: "7º dia depois do cartão", d: `Último dia do teste (cartão cadastrado hoje: ${ddmm(lastDay)}). Se não quiser continuar, cancele em 1 clique em Escritório › Plano.` },
    { t: "8º dia", d: `Primeira cobrança, só se você não cancelar (cartão cadastrado hoje: ${ddmm(chargeDay)}). A cobrança é automática se o plano não for cancelado no teste.` },
  ];
  return (
    <div className="force-light grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <main className="paper-glow px-4 py-8 sm:px-10 lg:px-16">
        <Logo />
        <div className="mx-auto mt-12 max-w-xl lg:mx-0">
          <Suspense><SignupWizard /></Suspense>
        </div>
        {/* Resumo para celular (o painel lateral só aparece em telas grandes) */}
        <details className="card mx-auto mt-10 max-w-xl p-5 lg:hidden">
          <summary className="cursor-pointer text-ui text-ink">O que acontece depois do cadastro</summary>
          <ol className="mt-4 space-y-3">
            {timeline.map((s) => <li key={s.t}><span className="block text-overline text-brand-700">{s.t}</span> <span className="text-small text-ink-2">{s.d}</span></li>)}
          </ol>
        </details>
      </main>
      <aside aria-label="O que acontece depois" className="relative hidden overflow-hidden bg-panel px-12 py-24 text-white lg:block">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(36rem_24rem_at_80%_10%,rgb(14_159_142/0.16),transparent_70%)]" />
        <p className="overline-rule relative text-overline text-panel-accent">O que acontece depois</p>
        <ol className="relative mt-10 space-y-8 border-l border-dashed border-white/20 pl-8">
          {timeline.map((s) => (
            <li key={s.t} className="relative">
              <span aria-hidden className="absolute -left-[39px] top-1 h-3.5 w-3.5 rounded-full border-2 border-panel-accent bg-panel" />
              <p className="text-data font-medium text-panel-accent">{s.t}</p>
              <p className="mt-1.5 text-heading text-white">{s.d}</p>
            </li>
          ))}
        </ol>
        <ul className="relative mt-12 space-y-3 rounded-[14px] border border-white/12 bg-white/[0.04] p-5 text-small text-white/85">
          <li className="flex gap-2.5"><CreditCard className="mt-0.5 size-4 shrink-0 text-panel-accent" aria-hidden /> {TRIAL_RULE}</li>
          <li className="flex gap-2.5"><UserCheck className="mt-0.5 size-4 shrink-0 text-panel-accent" aria-hidden /> Você confirma cada prazo; a IA só sugere.</li>
          <li className="flex gap-2.5"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-panel-accent" aria-hidden /> Sem fidelidade e sem multa. Prefere Pix? Assine direto, sem teste.</li>
        </ul>
      </aside>
    </div>
  );
}
