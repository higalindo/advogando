import type { Metadata } from "next";
import Link from "next/link";
import { Building2, User, Users } from "lucide-react";
import { Pricing, PricingTable } from "@/components/marketing/pricing";
import { CtaBand, IconTile, SectionHeader } from "@/components/marketing/section";
import { FaqList } from "@/components/marketing/faq-list";
import { JsonLd } from "@/components/json-ld";
import { FAQ_COBRANCA } from "@/lib/faq";
import { PLANS, preco as brl } from "@/lib/plans";
import { SITE } from "@/lib/site";
import { pageMeta, cheapestPlan, softwareApplicationLd, breadcrumbLd } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Planos e preços",
  // ≤ 155 caracteres (snippet do Google)
  description: `Planos do ${SITE.name} a partir de ${brl(cheapestPlan().priceCents)}/mês, com usuários ilimitados e sem fidelidade.`,
  path: "/planos",
});

export default function PlanosPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 pb-4 pt-14 sm:pt-20">
      {/* SoftwareApplication com uma oferta por plano (PLANS) + trilha. */}
      <JsonLd data={[softwareApplicationLd(), breadcrumbLd([{ name: "Planos e preços", path: "/planos" }])]} />
      <SectionHeader
        as="h1"
        center
        eyebrow="Sem fidelidade"
        title="Planos e preços."
        voice="A equipe entra sem custo."
        lead="Todos os recursos em todos os planos. Só muda quantas OABs acompanhamos no DJEN."
        className="max-w-3xl"
      />
      <div className="revela-tela mt-16"><Pricing headingLevel={2} /></div>

      <section aria-labelledby="qual-plano" className="mt-28">
        <SectionHeader id="qual-plano" className="revela" eyebrow="Para escolher" title="Qual plano escolher?" voice="Conte as OABs." />
        <ul className="revela-grupo mt-10 grid gap-4 md:grid-cols-3">
          {[
            { icon: User, t: "Advoga sozinho", d: `O plano ${PLANS.autonomo.name} acompanha a sua OAB. Se o estagiário ou a secretária usam o sistema, eles entram sem custo.` },
            { icon: Users, t: "Tem sócios ou associados", d: `Some as OABs que precisam de captura. Até 3, plano ${PLANS.escritorio.name}; até 5, plano ${PLANS.equipe.name}.` },
            { icon: Building2, t: "Mais de 5 OABs", d: `O plano ${PLANS.banca.name} inclui 10 OABs e aceita OABs extras, cobradas à parte.` },
          ].map((x) => (
            <li key={x.t} className="cartao-vivo rounded-[14px] border border-line bg-sheet p-6 shadow-sheet sm:p-7">
              <IconTile icon={x.icon} />
              <h3 className="mt-5 font-display text-[1.1875rem] leading-[1.625rem] font-semibold text-ink">{x.t}</h3>
              <p className="mt-1.5 text-small text-ink-2">{x.d}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="comparativo" className="mt-28 hidden md:block">
        <SectionHeader
          className="revela"
          id="comparativo"
          eyebrow="Linha a linha"
          title="Comparativo dos planos"
          lead="Todos os recursos estão em todos os planos. A diferença é o número de OABs monitoradas."
        />
        <div className="revela-tela mt-10"><PricingTable /></div>
      </section>

      <section aria-labelledby="duvidas-cobranca" className="mt-28 grid gap-10 lg:grid-cols-[1fr_1.6fr] lg:gap-20">
        <div className="revela">
          <SectionHeader id="duvidas-cobranca" eyebrow="Cobrança" title="Dúvidas sobre cobrança" />
          <p className="mt-4 text-small text-ink-2">Outras dúvidas? Veja as <Link href="/perguntas-frequentes" className="font-semibold text-brand-700 underline underline-offset-4">perguntas frequentes</Link> ou escreva para <a href={`mailto:${SITE.email}`} className="break-all font-semibold text-brand-700 underline underline-offset-4">{SITE.email}</a>.</p>
        </div>
        <FaqList items={FAQ_COBRANCA} />
      </section>

      <div className="mt-28">
        <CtaBand title="Comece o teste com a sua OAB." lead="Em poucos minutos você vê as publicações dos últimos 30 dias da sua OAB, resumidas e com o prazo contado." note="7 dias grátis · 1ª cobrança só no 8º dia · Cancele em 1 clique" />
      </div>
    </div>
  );
}
