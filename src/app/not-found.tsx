import type { Metadata } from "next";
import Link from "@/components/link";
import { ArrowRight } from "lucide-react";
import { Lupa } from "@/components/illustrations";
import { MarketingHeader } from "@/components/marketing/header";
import { MarketingFooter } from "@/components/marketing/footer";
import { SITE } from "@/lib/site";
import { PLANS, brl } from "@/lib/plans";

export const metadata: Metadata = { title: "Página não encontrada", robots: { index: false, follow: true } };

export default function NotFound() {
  return (
    <div className="force-light min-h-dvh">
      <MarketingHeader />
      <main id="conteudo" className="mx-auto max-w-3xl px-4 py-20 text-center sm:py-28">
        <Lupa size={148} className="mx-auto text-ink-2" />
        <p className="overline-rule mt-6 justify-center text-overline text-muted">Erro 404</p>
        <h1 className="mt-5 font-display text-[2.25rem] leading-[1.04] font-semibold tracking-[-0.03em] text-ink sm:text-[3rem]">Esta página não existe.<br /><em className="font-serif font-medium italic text-brand-700">Vamos achar outro caminho.</em></h1>
        <p className="mx-auto mt-6 max-w-xl text-[1.0625rem] leading-7 text-ink-2">O endereço pode ter mudado ou ter sido digitado com erro. Estes caminhos costumam ajudar:</p>
        <ul className="mt-12 grid gap-3 text-left sm:grid-cols-2">
          {[
            { href: "/", t: "Página inicial", d: `Como o ${SITE.name} lê o DJEN e conta prazos.` },
            { href: "/calculadora-de-prazo-processual", t: "Calculadora de prazo", d: "Grátis, com a conta explicada." },
            { href: "/planos", t: "Planos e preços", d: `A partir de ${brl(PLANS.autonomo.priceCents)}/mês, usuários ilimitados.` },
            { href: "/blog", t: "Blog e guias", d: "DJEN, contagem de prazo e recesso." },
          ].map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="group flex h-full items-start justify-between gap-3 rounded-[14px] border border-line bg-sheet p-6 shadow-sheet transition-settle hover:-translate-y-0.5 hover:shadow-raised focus-visible:outline-2 focus-visible:outline-brand">
                <span>
                  <span className="block text-heading text-ink">{l.t}</span>
                  <span className="mt-1 block text-small text-ink-2">{l.d}</span>
                </span>
                <ArrowRight className="mt-1 size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-ink" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-12 flex flex-wrap justify-center gap-3">
          <Link href="/comecar" className="btn-primary px-6 py-3">Testar 7 dias grátis</Link>
          <Link href="/entrar" className="btn-ghost px-6 py-3">Entrar no app</Link>
        </div>
      </main>
      <MarketingFooter />
    </div>
  );
}
