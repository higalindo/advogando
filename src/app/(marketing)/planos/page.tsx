import type { Metadata } from "next";
import Link from "next/link";
import { Pricing, PricingTable } from "@/components/marketing/pricing";
import { FaqList } from "@/components/marketing/faq-list";
import { JsonLd } from "@/components/json-ld";
import { FAQ_COBRANCA } from "@/lib/faq";
import { PLANS, PLAN_FEATURES, brl } from "@/lib/plans";
import { SITE, abs } from "@/lib/site";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Planos e preços",
  description: `Planos do ${SITE.name} a partir de ${brl(PLANS.mesa.priceCents)}/mês: Mesa, Sala, Andar e Sede. Usuários ilimitados, sem fidelidade, cartão ou Pix. 7 dias grátis sem cartão.`,
  path: "/planos",
});

export default function PlanosPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-16">
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "Product", name: SITE.name, description: SITE.description, brand: { "@type": "Brand", name: SITE.name },
        url: abs("/planos"),
        offers: Object.values(PLANS).map((p) => ({
          "@type": "Offer", name: `Plano ${p.name}`, price: (p.priceCents / 100).toFixed(2), priceCurrency: "BRL",
          availability: "https://schema.org/InStock", url: abs(`/comecar?plano=${p.code}`),
          priceSpecification: { "@type": "UnitPriceSpecification", price: (p.priceCents / 100).toFixed(2), priceCurrency: "BRL", billingDuration: "P1M", unitText: "mês" },
        })),
      }} />
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "BreadcrumbList",
        itemListElement: [{ "@type": "ListItem", position: 1, name: "Início", item: abs("/") }, { "@type": "ListItem", position: 2, name: "Planos e preços", item: abs("/planos") }],
      }} />
      <h1 className="text-center font-display text-5xl">Planos e preços</h1>
      <p className="mx-auto mt-4 max-w-2xl text-center text-lg text-ink-2">Todos os recursos em todos os planos. Só muda quantas OABs acompanhamos no DJEN. A equipe entra sem custo.</p>
      <div className="mt-12"><Pricing headingLevel={2} /></div>

      <section aria-labelledby="comparativo" className="mt-20">
        <h2 id="comparativo" className="mb-2 font-display text-3xl">Comparativo linha a linha</h2>
        <p className="mb-6 text-ink-2">Os {PLAN_FEATURES.length} recursos abaixo estão em todos os planos. A diferença é o número de OABs monitoradas.</p>
        <PricingTable />
      </section>

      <section aria-labelledby="qual-plano" className="mt-16 grid gap-4 md:grid-cols-3">
        <h2 id="qual-plano" className="font-display text-3xl md:col-span-3">Qual plano escolher?</h2>
        {[
          { t: "Advoga sozinho", d: `O ${PLANS.mesa.name} acompanha a sua OAB. Se o estagiário ou a secretária usam o sistema, eles entram sem custo.` },
          { t: "Tem sócios ou associados", d: `Some as OABs que precisam de captura. Até 3, ${PLANS.sala.name}; até 5, ${PLANS.andar.name}.` },
          { t: "Mais de 5 OABs", d: `O ${PLANS.sede.name} inclui 10 OABs e aceita OABs extras, cobradas à parte.` },
        ].map((x) => (
          <div key={x.t} className="card p-5">
            <h3 className="font-semibold">{x.t}</h3>
            <p className="mt-1 text-sm leading-6 text-ink-2">{x.d}</p>
          </div>
        ))}
      </section>

      <section aria-labelledby="duvidas-cobranca" className="mx-auto mt-20 max-w-3xl">
        <h2 id="duvidas-cobranca" className="mb-6 font-display text-3xl">Dúvidas sobre cobrança</h2>
        <FaqList items={FAQ_COBRANCA} />
        <p className="mt-6 text-sm text-ink-2">Outras dúvidas? Veja as <Link href="/perguntas-frequentes" className="font-semibold text-brand-700 underline">perguntas frequentes</Link> ou escreva para <a href={`mailto:${SITE.email}`} className="font-semibold text-brand-700 underline">{SITE.email}</a>.</p>
      </section>

      <div className="mt-16 text-center">
        <Link href="/comecar" className="btn-primary px-6 py-3 text-base">Testar 7 dias grátis, sem cartão</Link>
      </div>
    </div>
  );
}
