import { noApp } from "@/lib/dominio";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Check } from "lucide-react";
import { LANDINGS } from "@/lib/landings";
import { FaqList } from "@/components/marketing/faq-list";
import { ProductMock } from "@/components/marketing/product-mock";
import { Pricing } from "@/components/marketing/pricing";
import { InboxScreen } from "@/components/marketing/app-screens";
import { Breadcrumb, CtaBand, Exemplo, Overline, SectionHeader } from "@/components/marketing/section";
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
      <div className="paper-glow">
      <section aria-labelledby="landing-titulo" className="mx-auto grid max-w-6xl items-center gap-14 px-4 pb-24 pt-12 lg:grid-cols-[1fr_1.05fr] lg:gap-16 lg:pt-16">
        <div>
          <Breadcrumb items={[{ href: "/", label: "Início" }, { label: l.navLabel }]} />
          <Overline tone="brand" className="mt-10">{l.navLabel}</Overline>
          <h1 id="landing-titulo" className="mt-5 font-display text-[2.5rem] leading-[1.02] font-semibold tracking-[-0.03em] text-balance text-ink sm:text-[3.25rem] lg:text-[3.75rem]">{l.h1}</h1>
          <p className="mt-7 max-w-xl text-[1.125rem] leading-[1.8rem] text-ink-2">{l.lead}</p>
          <div className="mt-10 flex flex-wrap gap-3">
            <Link href={noApp("/comecar")} className="btn-primary px-6 py-3.5 text-[0.9375rem]">Testar 7 dias grátis</Link>
            <Link href="/planos" className="btn-ghost px-6 py-3.5 text-[0.9375rem]">Ver planos</Link>
          </div>
        </div>
        <div>
          <ProductMock />
          <Exemplo className="mt-4 text-right" />
        </div>
      </section>
      </div>

      <section aria-label="Detalhes" className="border-y border-line bg-sheet">
        <div className="mx-auto max-w-6xl divide-y divide-line px-4">
          {l.sections.map((s, i) => (
            <div key={s.h2} className="revela grid gap-6 py-16 lg:grid-cols-[1fr_1.4fr] lg:gap-20 lg:py-20">
              <div className="flex gap-4">
                <span aria-hidden className="mono pt-2.5 text-small font-medium text-brand-700">{String(i + 1).padStart(2, "0")}</span>
                <h2 className="font-display text-[1.75rem] leading-[1.12] font-semibold tracking-[-0.02em] text-ink sm:text-[2.25rem]">{s.h2}</h2>
              </div>
              <div>
                <p className="max-w-[62ch] text-[1.0625rem] leading-7 text-ink-2">{s.body}</p>
                {s.bullets && (
                  <ul className="revela-grupo mt-6 grid gap-x-6 gap-y-3 sm:grid-cols-2">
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

      <div className="mx-auto max-w-4xl px-4 py-24 lg:py-32">
        <div className="revela-tela"><InboxScreen /></div>
        <Exemplo className="mt-4 text-right" />
      </div>

      <section aria-labelledby="planos-landing" className="border-y border-line bg-sheet">
        <div className="mx-auto max-w-6xl px-4 py-24 lg:py-32">
          <SectionHeader id="planos-landing" size="lg" aside className="revela" eyebrow="Planos" title="Pague pelo número de OABs." voice="A equipe entra sem custo." lead="Todos os recursos em todos os planos. Só muda quantas OABs acompanhamos no DJEN." />
          <div className="revela-tela mt-16"><Pricing /></div>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-12 px-4 py-24 lg:grid-cols-[1fr_1.6fr] lg:gap-20 lg:py-32">
        <SectionHeader className="revela" eyebrow="Dúvidas" title="Perguntas frequentes" />
        <FaqList items={l.faq} />
      </section>

      <section className="mx-auto max-w-6xl space-y-16 px-4">
        {guides.length > 0 && (
          <nav aria-labelledby="guias-relacionados">
            <h2 id="guias-relacionados" className="text-title-2 text-ink">Guias relacionados</h2>
            <ul className="revela-grupo mt-5 grid gap-3 md:grid-cols-2">
              {guides.map((p) => (
                <li key={p.slug}>
                  <Link href={`/blog/${p.slug}`} className="group flex h-full flex-col rounded-[14px] border border-line bg-sheet p-6 shadow-sheet transition-settle hover:-translate-y-0.5 hover:shadow-raised">
                    <span className="text-overline text-muted">{p.category}</span>
                    <span className="mt-3 font-display text-[1.1875rem] leading-[1.625rem] font-semibold text-ink group-hover:underline group-hover:underline-offset-4">{p.title}</span>
                    <span className="mt-1.5 line-clamp-2 text-small text-ink-2">{p.description}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <nav aria-labelledby="veja-tambem">
          <h2 id="veja-tambem" className="text-title-2 text-ink">Veja também</h2>
          <ul className="revela-grupo mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[...others.map((o) => ({ href: `/${o.slug}`, label: o.navLabel })), { href: "/calculadora-de-prazo-processual", label: "Calculadora de prazo grátis" }, { href: "/seguranca", label: "Segurança e LGPD" }].map((o) => (
              <li key={o.href}>
                <Link href={o.href} className="card cartao-vivo group flex items-center justify-between gap-3 p-4 text-ui text-ink">
                  {o.label}<ArrowRight className="size-4 shrink-0 text-muted transition-[color,translate] duration-300 group-hover:translate-x-0.5 group-hover:text-brand-700" aria-hidden />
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
