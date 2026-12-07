import type { Metadata } from "next";
import { FaqList } from "@/components/marketing/faq-list";
import { Breadcrumb, CtaBand, SectionHeader } from "@/components/marketing/section";
import { JsonLd } from "@/components/json-ld";
import { FAQ, FAQ_COBRANCA } from "@/lib/faq";
import { SITE } from "@/lib/site";
import { breadcrumbLd, faqLd, pageMeta } from "@/lib/seo";
import Link from "next/link";

export const metadata: Metadata = pageMeta({
  title: "Perguntas frequentes",
  description: `Tire suas dúvidas sobre o ${SITE.name}: teste grátis, DJEN, contagem de prazos, lembretes, IA, planos, pagamento e segurança dos dados.`,
  path: "/perguntas-frequentes",
});

export default function FaqPage() {
  // Uma única marcação FAQPage por página (sem duplicar perguntas)
  const all = [...FAQ, ...FAQ_COBRANCA.filter((c) => !FAQ.some((f) => f.q === c.q))];
  return (
    <div className="mx-auto max-w-6xl px-4 pt-12 sm:pt-16">
      <Breadcrumb items={[{ href: "/", label: "Início" }, { label: "Perguntas frequentes" }]} />
      <SectionHeader
        as="h1"
        className="mt-10"
        eyebrow="Dúvidas"
        title="Perguntas frequentes"
        voice="respondidas sem rodeio."
        lead={<>Não achou sua dúvida? Use o chat no canto da tela ou escreva para <a href={`mailto:${SITE.email}`} className="break-all font-semibold text-brand-700 underline underline-offset-4">{SITE.email}</a>.</>}
      />
      <nav aria-label="Temas" className="mt-8 flex flex-wrap gap-2">
        <a href="#produto" className="btn-ghost py-2">Produto <span className="mono text-muted">{FAQ.length}</span></a>
        <a href="#cobranca" className="btn-ghost py-2">Cobrança <span className="mono text-muted">{FAQ_COBRANCA.length}</span></a>
      </nav>
      <section aria-labelledby="produto" className="mt-20 grid scroll-mt-24 gap-6 lg:grid-cols-[1fr_1.6fr] lg:gap-20">
        <h2 id="produto" className="revela scroll-mt-24 font-display text-[1.75rem] leading-[1.12] font-semibold tracking-[-0.02em] text-ink sm:text-[2.25rem]">Produto</h2>
        <FaqList items={FAQ} withSchema={false} />
      </section>
      <section aria-labelledby="cobranca" className="mt-20 grid gap-6 lg:grid-cols-[1fr_1.6fr] lg:gap-20">
        <h2 id="cobranca" className="revela scroll-mt-24 font-display text-[1.75rem] leading-[1.12] font-semibold tracking-[-0.02em] text-ink sm:text-[2.25rem]">Cobrança</h2>
        <FaqList items={FAQ_COBRANCA} withSchema={false} />
      </section>
      <JsonLd data={[faqLd(all), breadcrumbLd([{ name: "Perguntas frequentes", path: "/perguntas-frequentes" }])]} />
      <section aria-labelledby="guias" className="revela-tela mt-20 rounded-[14px] border border-line bg-sheet p-6 shadow-sheet sm:p-8">
        <h2 id="guias" className="text-title-2 text-ink">Dúvidas sobre prazos e DJEN?</h2>
        <p className="mt-2 text-small text-ink-2">Os guias do blog explicam as regras com exemplos: <Link href="/blog/como-contar-prazo-processual-em-dias-uteis" className="font-medium text-brand-700 underline underline-offset-4">contagem em dias úteis</Link>, <Link href="/blog/intimacao-pelo-portal-x-djen-qual-prevalece" className="font-medium text-brand-700 underline underline-offset-4">intimação pelo portal x DJEN</Link> e <Link href="/blog/prazos-recursais-no-cpc-tabela" className="font-medium text-brand-700 underline underline-offset-4">prazos recursais no CPC</Link>. Para uma conta rápida, use a <Link href="/calculadora-de-prazo-processual" className="font-medium text-brand-700 underline underline-offset-4">calculadora de prazo</Link>.</p>
      </section>
      <div className="mt-24"><CtaBand title="Ficou alguma dúvida? Teste com a sua OAB." note="7 dias grátis · 1ª cobrança só no 8º dia · cancele em 1 clique" /></div>
    </div>
  );
}
