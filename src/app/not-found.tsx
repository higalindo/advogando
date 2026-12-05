import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { MarketingHeader } from "@/components/marketing/header";
import { MarketingFooter } from "@/components/marketing/footer";
import { SITE } from "@/lib/site";
import { PLANS, brl } from "@/lib/plans";

export const metadata: Metadata = { title: "Página não encontrada", robots: { index: false, follow: true } };

export default function NotFound() {
  return (
    <div className="force-light min-h-dvh">
      <MarketingHeader />
      <main id="conteudo" className="mx-auto max-w-3xl px-4 py-20 text-center sm:py-24">
        <p className="eyebrow">Erro 404</p>
        <h1 className="mt-3 text-display text-ink">Esta página não existe</h1>
        <p className="mx-auto mt-4 max-w-xl text-body text-ink-2">O endereço pode ter mudado ou ter sido digitado com erro. Estes caminhos costumam ajudar:</p>
        <ul className="mt-8 grid gap-3 text-left sm:grid-cols-2">
          {[
            { href: "/", t: "Página inicial", d: `Como o ${SITE.name} lê o DJEN e conta prazos.` },
            { href: "/calculadora-de-prazo-processual", t: "Calculadora de prazo", d: "Grátis, com a conta explicada." },
            { href: "/planos", t: "Planos e preços", d: `A partir de ${brl(PLANS.autonomo.priceCents)}/mês, usuários ilimitados.` },
            { href: "/blog", t: "Blog e guias", d: "DJEN, contagem de prazo e recesso." },
          ].map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="card group flex h-full items-start justify-between gap-3 p-5 transition-colors hover:border-line-strong/60 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-brand">
                <span>
                  <span className="block text-heading text-ink">{l.t}</span>
                  <span className="mt-1 block text-small text-ink-2">{l.d}</span>
                </span>
                <ArrowRight className="mt-1 size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-ink" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <Link href="/comecar" className="btn-primary px-6 py-3">Testar 7 dias grátis</Link>
          <Link href="/entrar" className="btn-ghost px-6 py-3">Entrar no app</Link>
        </div>
      </main>
      <MarketingFooter />
    </div>
  );
}
