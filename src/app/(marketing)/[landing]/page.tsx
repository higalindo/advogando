import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Check } from "lucide-react";
import { LANDINGS } from "@/lib/landings";
import { FaqList } from "@/components/marketing/faq-list";
import { ProductMock } from "@/components/marketing/product-mock";
import { Pricing } from "@/components/marketing/pricing";
import { InboxScreen } from "@/components/marketing/app-screens";
import { Breadcrumb, CtaBand, SectionHeader } from "@/components/marketing/section";
import { JsonLd } from "@/components/json-ld";
import { breadcrumbLd, pageMeta, webPageLd } from "@/lib/seo";
import { getPost } from "@/lib/blog";

export function generateStaticParams() { return LANDINGS.map((l) => ({ landing: l.slug })); }
// Só os slugs conhecidos: qualquer outro endereço de um segmento vira 404 de verdade (sem render sob demanda).
export const dynamicParams = false;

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
  const guides = l.guides.map(getPost).filter((p) => p !== null);
  return (
    <>
      <JsonLd data={[breadcrumbLd([{ name: l.navLabel, path: `/${l.slug}` }]), webPageLd({ name: l.title, description: l.description, path: `/${l.slug}` })]} />
      <section aria-labelledby="landing-titulo" className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-16 pt-10 lg:grid-cols-2 lg:gap-16 lg:pt-14">
        <div>
          <Breadcrumb items={[{ href: "/", label: "Início" }, { label: l.navLabel }]} />
          <h1 id="landing-titulo" className="mt-6 text-display text-ink">{l.h1}</h1>
          <p className="mt-5 max-w-xl text-[1.0625rem] leading-7 text-ink-2">{l.lead}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/comecar" className="btn-primary px-5 py-3 text-[0.9375rem]">Testar 7 dias grátis</Link>
            <Link href="/planos" className="btn-ghost px-5 py-3 text-[0.9375rem]">Ver planos</Link>
          </div>
        </div>
        <ProductMock />
      </section>

      <section aria-label="Detalhes" className="border-y border-line bg-sheet">
        <div className="mx-auto max-w-6xl divide-y divide-line px-4">
          {l.sections.map((s, i) => (
            <div key={s.h2} className="grid gap-4 py-12 lg:grid-cols-[1fr_1.4fr] lg:gap-14">
              <div className="flex gap-4">
                <span aria-hidden className="mono pt-1.5 text-small text-muted">{String(i + 1).padStart(2, "0")}</span>
                <h2 className="text-title text-ink">{s.h2}</h2>
              </div>
              <div>
                <p className="max-w-[65ch] text-base leading-7 text-ink-2">{s.body}</p>
                {s.bullets && (
                  <ul className="mt-6 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                    {s.bullets.map((b) => (
                      <li key={b} className="flex items-start gap-2.5 text-small text-ink">
                        <Check className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden />{b}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="mx-auto max-w-4xl px-4 py-20">
        <InboxScreen />
      </div>

      <section aria-labelledby="planos-landing" className="border-y border-line bg-sheet">
        <div className="mx-auto max-w-6xl px-4 py-20">
          <SectionHeader id="planos-landing" eyebrow="Planos" title="Pague pelo número de OABs. A equipe entra sem custo." lead="Todos os recursos em todos os planos. Só muda quantas OABs acompanhamos no DJEN." />
          <div className="mt-10"><Pricing /></div>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-10 px-4 py-20 lg:grid-cols-[1fr_2fr]">
        <SectionHeader eyebrow="Dúvidas" title="Perguntas frequentes" />
        <FaqList items={l.faq} />
      </section>

      <section className="mx-auto max-w-6xl space-y-16 px-4">
        {guides.length > 0 && (
          <nav aria-labelledby="guias-relacionados">
            <h2 id="guias-relacionados" className="text-heading text-ink">Guias relacionados</h2>
            <ul className="mt-5 grid gap-3 md:grid-cols-2">
              {guides.map((p) => (
                <li key={p.slug}>
                  <Link href={`/blog/${p.slug}`} className="card group flex h-full flex-col p-5 transition-colors hover:border-line-strong/60">
                    <span className="eyebrow">{p.category}</span>
                    <span className="mt-2 text-ui font-semibold text-ink group-hover:underline group-hover:underline-offset-4">{p.title}</span>
                    <span className="mt-1.5 line-clamp-2 text-small text-ink-2">{p.description}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <nav aria-labelledby="veja-tambem">
          <h2 id="veja-tambem" className="text-heading text-ink">Veja também</h2>
          <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[...others.map((o) => ({ href: `/${o.slug}`, label: o.navLabel })), { href: "/calculadora-de-prazo-processual", label: "Calculadora de prazo grátis" }, { href: "/seguranca", label: "Segurança e LGPD" }].map((o) => (
              <li key={o.href}>
                <Link href={o.href} className="card group flex items-center justify-between gap-3 p-4 text-ui text-ink transition-colors hover:border-line-strong/60">
                  {o.label}<ArrowRight className="size-4 shrink-0 text-muted group-hover:text-brand-700" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <CtaBand title="Veja suas publicações dos últimos 30 dias ainda hoje." />
      </section>
    </>
  );
}
