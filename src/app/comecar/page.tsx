import type { Metadata } from "next";
import { Suspense } from "react";
import { ShieldCheck, CreditCard, UserCheck } from "lucide-react";
import { Logo } from "@/components/logo";
import { SITE } from "@/lib/site";
import { pageMeta } from "@/lib/seo";
import { SignupWizard } from "./wizard";

export const metadata: Metadata = pageMeta({
  title: "Comece seus 7 dias grátis",
  description: `Crie sua conta no ${SITE.name} em um minuto, sem cartão. As publicações do DJEN dos últimos 30 dias da sua OAB aparecem em poucos minutos.`,
  path: "/comecar",
});

// A data do fim do teste depende do dia do acesso
export const dynamic = "force-dynamic";

function fimDoTeste() {
  const d = new Date(Date.now() + 7 * 86_400_000);
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" });
}

export default function ComecarPage() {
  const timeline = [
    { t: "Hoje", d: "Você entra sem cartão, se for o seu primeiro teste." },
    { t: "Em poucos minutos", d: "Buscamos no DJEN as publicações da sua OAB dos últimos 30 dias." },
    { t: "Todo dia útil", d: "Publicações lidas, resumidas e com prazo sugerido, de hora em hora." },
    { t: fimDoTeste(), d: "Fim do teste. Dentro do app, uma faixa mostra quantos dias faltam. Para continuar, assine em Escritório › Plano." },
  ];
  return (
    <div className="force-light grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <main className="px-4 py-8 sm:px-10 lg:px-16">
        <Logo />
        <div className="mx-auto mt-8 max-w-xl lg:mx-0">
          <Suspense><SignupWizard /></Suspense>
        </div>
        {/* Resumo para celular (o painel lateral só aparece em telas grandes) */}
        <details className="mx-auto mt-10 max-w-xl rounded-2xl border border-line bg-sheet p-4 lg:hidden">
          <summary className="cursor-pointer font-semibold">O que acontece depois do cadastro</summary>
          <ol className="mt-3 space-y-3 text-sm">
            {timeline.map((s) => <li key={s.t}><strong>{s.t}:</strong> <span className="text-ink-2">{s.d}</span></li>)}
          </ol>
        </details>
      </main>
      <aside aria-label="O que acontece depois" className="hidden bg-[#0b1b33] px-12 py-24 text-white lg:block">
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#7fe3d4]">O que acontece depois</p>
        <ol className="mt-8 space-y-8 border-l border-white/15 pl-8">
          {timeline.map((s) => (
            <li key={s.t} className="relative">
              <span aria-hidden className="absolute -left-[39px] top-1 h-3.5 w-3.5 rounded-full border-2 border-[#7fe3d4] bg-[#0b1b33]" />
              <p className="text-sm font-semibold text-[#7fe3d4]">{s.t}</p>
              <p className="mt-1 font-display text-2xl leading-snug">{s.d}</p>
            </li>
          ))}
        </ol>
        <ul className="mt-12 space-y-3 rounded-2xl border border-white/15 bg-white/5 p-5 text-sm text-white/85">
          <li className="flex gap-2"><CreditCard className="h-4 w-4 shrink-0 text-[#7fe3d4]" aria-hidden /> 7 dias sem cartão. Depois, cartão ou Pix pelo Pagar.me.</li>
          <li className="flex gap-2"><UserCheck className="h-4 w-4 shrink-0 text-[#7fe3d4]" aria-hidden /> Você confirma cada prazo; a IA só sugere.</li>
          <li className="flex gap-2"><ShieldCheck className="h-4 w-4 shrink-0 text-[#7fe3d4]" aria-hidden /> Cancele quando quiser, sem multa.</li>
        </ul>
      </aside>
    </div>
  );
}
