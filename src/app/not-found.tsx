import type { Metadata } from "next";
import Link from "next/link";
import { MarketingHeader } from "@/components/marketing/header";
import { MarketingFooter } from "@/components/marketing/footer";
import { SITE } from "@/lib/site";
import { PLANS, brl } from "@/lib/plans";

export const metadata: Metadata = { title: "Página não encontrada", robots: { index: false, follow: true } };

export default function NotFound() {
  return (
    <div className="force-light min-h-dvh">
      <MarketingHeader />
      <main id="conteudo" className="mx-auto max-w-3xl px-4 py-24 text-center">
        <p className="eyebrow">Erro 404</p>
        <h1 className="mt-3 font-display text-5xl">Esta página não existe</h1>
        <p className="mx-auto mt-4 max-w-xl text-lg text-ink-2">O endereço pode ter mudado ou ter sido digitado com erro. Estes caminhos costumam ajudar:</p>
        <ul className="mt-8 grid gap-3 text-left sm:grid-cols-2">
          {[
            { href: "/", t: "Página inicial", d: `Como o ${SITE.name} lê o DJEN e conta prazos.` },
            { href: "/calculadora-de-prazo-processual", t: "Calculadora de prazo", d: "Grátis, com a conta explicada." },
            { href: "/planos", t: "Planos e preços", d: `A partir de ${brl(PLANS.mesa.priceCents)}/mês, usuários ilimitados.` },
            { href: "/blog", t: "Blog e guias", d: "DJEN, contagem de prazo e recesso." },
          ].map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="card block h-full p-5 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-brand">
                <span className="font-semibold">{l.t}</span>
                <span className="mt-1 block text-sm text-ink-2">{l.d}</span>
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <Link href="/comecar" className="btn-primary px-6 py-3">Testar 7 dias grátis, sem cartão</Link>
          <Link href="/entrar" className="btn-ghost px-6 py-3">Entrar no app</Link>
        </div>
      </main>
      <MarketingFooter />
    </div>
  );
}
