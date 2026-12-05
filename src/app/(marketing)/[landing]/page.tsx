import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check } from "lucide-react";
import { LANDINGS } from "@/lib/landings";
import { FaqList } from "@/components/marketing/faq-list";
import { ProductMock } from "@/components/marketing/product-mock";
import { Pricing } from "@/components/marketing/pricing";
import { JsonLd } from "@/components/json-ld";
import { abs } from "@/lib/site";
import { pageMeta } from "@/lib/seo";

export function generateStaticParams() { return LANDINGS.map((l) => ({ landing: l.slug })); }

export async function generateMetadata({ params }: { params: Promise<{ landing: string }> }): Promise<Metadata> {
  const { landing } = await params;
  const l = LANDINGS.find((x) => x.slug === landing);
  if (!l) return {};
  return pageMeta({ title: l.title, description: l.description, path: `/${l.slug}` });
}

export default async function LandingPage({ params }: { params: Promise<{ landing: string }> }) {
  const { landing } = await params;
  const l = LANDINGS.find((x) => x.slug === landing);
  if (!l) notFound();
  const others = LANDINGS.filter((x) => x.slug !== l.slug);
  return (
    <>
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "BreadcrumbList",
        itemListElement: [{ "@type": "ListItem", position: 1, name: "Início", item: abs("/") }, { "@type": "ListItem", position: 2, name: l.navLabel, item: abs(`/${l.slug}`) }],
      }} />
      <JsonLd data={{ "@context": "https://schema.org", "@type": "WebPage", name: l.title, description: l.description, url: abs(`/${l.slug}`), inLanguage: "pt-BR", isPartOf: { "@id": abs("/#site") } }} />
      <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-14 lg:grid-cols-2">
        <div>
          <nav aria-label="Trilha" className="text-sm text-muted"><Link href="/" className="hover:underline">Início</Link> › <span aria-current="page">{l.navLabel}</span></nav>
          <h1 className="mt-4 font-display text-5xl leading-tight">{l.h1}</h1>
          <p className="mt-5 text-lg leading-8 text-ink-2">{l.lead}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/comecar" className="btn-primary px-6 py-3">Testar 7 dias grátis, sem cartão</Link>
            <Link href="/planos" className="btn-ghost px-6 py-3">Ver planos</Link>
          </div>
        </div>
        <ProductMock />
      </section>
      <section className="mx-auto max-w-3xl space-y-12 px-4 py-10">
        {l.sections.map((s) => (
          <div key={s.h2}>
            <h2 className="font-display text-3xl">{s.h2}</h2>
            <p className="mt-3 leading-7 text-ink-2">{s.body}</p>
            {s.bullets && (
              <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                {s.bullets.map((b) => <li key={b} className="card flex items-start gap-2 p-3 text-sm"><Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden />{b}</li>)}
              </ul>
            )}
          </div>
        ))}
      </section>
      <section aria-labelledby="planos-landing" className="mx-auto max-w-6xl px-4 py-10">
        <h2 id="planos-landing" className="mb-8 font-display text-3xl">Planos</h2>
        <Pricing />
      </section>
      <section className="mx-auto max-w-3xl space-y-12 px-4 py-10">
        <div>
          <h2 className="mb-6 font-display text-3xl">Perguntas frequentes</h2>
          <FaqList items={l.faq} />
        </div>
        <nav aria-labelledby="veja-tambem">
          <h2 id="veja-tambem" className="font-display text-2xl">Veja também</h2>
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">
            {others.map((o) => <li key={o.slug}><Link href={`/${o.slug}`} className="card block p-4 text-sm font-semibold hover:bg-sunken">{o.navLabel}</Link></li>)}
            <li><Link href="/calculadora-de-prazo-processual" className="card block p-4 text-sm font-semibold hover:bg-sunken">Calculadora de prazo grátis</Link></li>
            <li><Link href="/seguranca" className="card block p-4 text-sm font-semibold hover:bg-sunken">Segurança e LGPD</Link></li>
          </ul>
        </nav>
        <div className="card flex flex-col items-center gap-3 bg-gradient-to-br from-brand-50 to-sheet p-8 text-center">
          <p className="font-display text-3xl">Veja suas publicações dos últimos 30 dias ainda hoje.</p>
          <Link href="/comecar" className="btn-primary px-6 py-3">Testar 7 dias grátis, sem cartão</Link>
        </div>
      </section>
    </>
  );
}
