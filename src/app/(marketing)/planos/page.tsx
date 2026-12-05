import type { Metadata } from "next";
import Link from "next/link";
import { Building2, User, Users } from "lucide-react";
import { Pricing, PricingTable } from "@/components/marketing/pricing";
import { CtaBand, IconTile, SectionHeader } from "@/components/marketing/section";
import { FaqList } from "@/components/marketing/faq-list";
import { JsonLd } from "@/components/json-ld";
import { FAQ_COBRANCA } from "@/lib/faq";
import { PLANS, PLAN_FEATURES, brl } from "@/lib/plans";
import { SITE } from "@/lib/site";
import { pageMeta, cheapestPlan, softwareApplicationLd, breadcrumbLd } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Planos e preços",
  // ≤ 155 caracteres (snippet do Google)
  description: `Planos do ${SITE.name} a partir de ${brl(cheapestPlan().priceCents)}/mês, com usuários ilimitados e sem fidelidade. 7 dias grátis com cartão; a 1ª cobrança é só no 8º dia.`,
  path: "/planos",
});

export default function PlanosPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 pb-4 pt-14">
      {/* SoftwareApplication com uma oferta por plano (PLANS) + trilha. */}
      <JsonLd data={[softwareApplicationLd(), breadcrumbLd([{ name: "Planos e preços", path: "/planos" }])]} />
      <SectionHeader
        as="h1"
        center
        title="Planos e preços"
        lead="Todos os recursos em todos os planos. Só muda quantas OABs acompanhamos no DJEN. A equipe entra sem custo."
        className="max-w-3xl"
      />
      <div className="mt-12"><Pricing headingLevel={2} /></div>

      <section aria-labelledby="qual-plano" className="mt-20">
        <SectionHeader id="qual-plano" eyebrow="Para escolher" title="Qual plano escolher?" />
        <ul className="mt-8 grid gap-4 md:grid-cols-3">
          {[
            { icon: User, t: "Advoga sozinho", d: `O plano ${PLANS.autonomo.name} acompanha a sua OAB. Se o estagiário ou a secretária usam o sistema, eles entram sem custo.` },
            { icon: Users, t: "Tem sócios ou associados", d: `Some as OABs que precisam de captura. Até 3, plano ${PLANS.escritorio.name}; até 5, plano ${PLANS.equipe.name}.` },
            { icon: Building2, t: "Mais de 5 OABs", d: `O plano ${PLANS.banca.name} inclui 10 OABs e aceita OABs extras, cobradas à parte.` },
          ].map((x) => (
            <li key={x.t} className="card p-5 sm:p-6">
              <IconTile icon={x.icon} />
              <h3 className="mt-4 text-ui font-semibold text-ink">{x.t}</h3>
              <p className="mt-1.5 text-small text-ink-2">{x.d}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="comparativo" className="mt-20">
        <SectionHeader
          id="comparativo"
          eyebrow="Linha a linha"
          title="Comparativo dos planos"
          lead={`Os ${PLAN_FEATURES.length} recursos abaixo estão em todos os planos. A diferença é o número de OABs monitoradas.`}
        />
        <div className="mt-8"><PricingTable /></div>
      </section>

      <section aria-labelledby="duvidas-cobranca" className="mt-20 grid gap-10 lg:grid-cols-[1fr_2fr]">
        <div>
          <SectionHeader id="duvidas-cobranca" eyebrow="Cobrança" title="Dúvidas sobre cobrança" />
          <p className="mt-4 text-small text-ink-2">Outras dúvidas? Veja as <Link href="/perguntas-frequentes" className="font-semibold text-brand-700 underline underline-offset-4">perguntas frequentes</Link> ou escreva para <a href={`mailto:${SITE.email}`} className="break-all font-semibold text-brand-700 underline underline-offset-4">{SITE.email}</a>.</p>
        </div>
        <FaqList items={FAQ_COBRANCA} />
      </section>

      <div className="mt-20">
        <CtaBand title="Comece o teste com a sua OAB." lead="Em poucos minutos você vê as publicações dos últimos 30 dias da sua OAB, resumidas e com o prazo contado." note="7 dias grátis · 1ª cobrança só no 8º dia · Cancele em 1 clique" />
      </div>
    </div>
  );
}
