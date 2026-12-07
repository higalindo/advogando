import { noApp } from "@/lib/dominio";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Calculator } from "lucide-react";
import { getAllPosts, getPost, getRelated, postModified } from "@/lib/blog";
import { JsonLd } from "@/components/json-ld";
import { FaqList } from "@/components/marketing/faq-list";
import { Breadcrumb } from "@/components/marketing/section";
import { SITE, abs } from "@/lib/site";
import { ORG_ID, SITE_ID, breadcrumbLd, pageMeta } from "@/lib/seo";

export function generateStaticParams() { return getAllPosts().map((p) => ({ slug: p.slug })); }
export const dynamicParams = false;

const ogImage = (slug: string, title: string) => ({ url: abs(`/blog/${slug}/og`), width: 1200, height: 630, alt: title });

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const p = getPost((await params).slug);
  if (!p) return {};
  return pageMeta({
    title: p.seoTitle, description: p.description, path: `/blog/${p.slug}`, type: "article", keywords: p.keywords,
    image: ogImage(p.slug, p.title),
    publishedTime: `${p.date}T09:00:00-03:00`, modifiedTime: `${postModified(p)}T09:00:00-03:00`,
    authors: [abs(`/blog/autor/${p.author.slug}`)], section: p.category, tags: p.tags.map((t) => t.label),
  });
}

const fmt = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });

export default async function PostPage({ params }: { params: Promise<{ slug: string }> }) {
  const p = getPost((await params).slug);
  if (!p) notFound();
  const related = getRelated(p, 3);
  const url = abs(`/blog/${p.slug}`);
  const authorUrl = abs(`/blog/autor/${p.author.slug}`);
  return (
    <article className="mx-auto max-w-[calc(720px+2rem)] px-4 pt-12 sm:pt-16">
      <JsonLd data={[
        {
          "@context": "https://schema.org", "@type": "BlogPosting", "@id": `${url}#artigo`,
          headline: p.title.length > 110 ? p.seoTitle : p.title, description: p.description,
          datePublished: `${p.date}T09:00:00-03:00`, dateModified: `${postModified(p)}T09:00:00-03:00`,
          inLanguage: "pt-BR", url, mainEntityOfPage: { "@type": "WebPage", "@id": url },
          image: { "@type": "ImageObject", url: abs(`/blog/${p.slug}/og`), width: 1200, height: 630 },
          // Autor é a equipe editorial (um grupo, não uma pessoa): Organization ligada à empresa.
          author: { "@type": "Organization", "@id": `${authorUrl}#autor`, name: p.author.name, url: authorUrl, description: p.author.role, parentOrganization: { "@id": ORG_ID } },
          publisher: { "@id": ORG_ID },
          isPartOf: { "@type": "Blog", "@id": `${abs("/blog")}#blog`, name: `Blog do ${SITE.name}`, url: abs("/blog"), publisher: { "@id": ORG_ID }, isPartOf: { "@id": SITE_ID } },
          articleSection: p.category, keywords: p.keywords.join(", "), wordCount: p.wordCount,
          ...(p.sources.length ? { citation: p.sources.map((s) => ({ "@type": "CreativeWork", name: s.label, url: s.url })) } : {}),
        },
        breadcrumbLd([
          { name: "Blog", path: "/blog" },
          { name: p.category, path: `/blog/categoria/${p.categorySlug}` },
          { name: p.title, path: `/blog/${p.slug}` },
        ]),
      ]} />
      <Breadcrumb items={[{ href: "/", label: "Início" }, { href: "/blog", label: "Blog" }, { href: `/blog/categoria/${p.categorySlug}`, label: p.category }, { label: p.title.length > 48 ? `${p.title.slice(0, 46).trimEnd()}…` : p.title }]} />
      <p className="overline-rule mt-10 text-overline text-brand-700">{p.category}</p>
      <h1 className="mt-5 font-display text-[2.25rem] leading-[1.08] font-semibold tracking-[-0.025em] text-balance text-ink sm:text-[3rem]">{p.title}</h1>
      {p.description && <p className="mt-5 font-serif text-[1.1875rem] leading-[1.75rem] italic text-ink-2">{p.description}</p>}
      <p className="mt-7 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line pb-7 text-small text-muted">
        <span>Por <Link href={`/blog/autor/${p.author.slug}`} rel="author" className="font-medium text-ink-2 underline-offset-4 hover:underline">{p.author.name}</Link></span>
        <span aria-hidden>·</span>
        <span>Publicado em <time dateTime={p.date} className="mono">{fmt(p.date)}</time></span>
        {p.updated && p.updated !== p.date && (<><span aria-hidden>·</span><span>Atualizado em <time dateTime={p.updated} className="mono">{fmt(p.updated)}</time></span></>)}
        <span aria-hidden>·</span>
        <span><span className="mono">{p.readingMinutes}</span> min de leitura</span>
      </p>

      {p.summary.length > 0 && (
        <aside aria-label="Em resumo" className="mt-10 rounded-[14px] border border-brand-100 bg-brand-50 p-5 sm:p-7">
          <p className="overline-rule text-overline text-brand-700">Em resumo</p>
          <ul className="mt-3 space-y-2 text-body text-ink">{p.summary.map((s) => <li key={s} className="flex gap-2.5"><span aria-hidden className="mt-2.5 size-1.5 shrink-0 rounded-full bg-brand-700" />{s}</li>)}</ul>
        </aside>
      )}

      {p.toc.length >= 4 && (
        <nav aria-labelledby="sumario" className="mt-6 rounded-[14px] border border-line bg-sheet p-5 shadow-sheet sm:p-7">
          <p id="sumario" className="text-overline text-muted">Neste artigo</p>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-small marker:text-muted">
            {p.toc.map((h) => <li key={h.id}><a href={`#${h.id}`} className="text-ink-2 underline-offset-4 hover:text-ink hover:underline">{h.text}</a></li>)}
          </ol>
        </nav>
      )}

      <div className="prose-adv text-document mt-10 max-w-[720px]!" dangerouslySetInnerHTML={{ __html: p.html }} />

      <p role="note" className="mt-12 rounded-[10px] border border-line bg-sunken px-5 py-4 text-small text-ink-2">
        <strong className="font-semibold text-ink">Aviso:</strong> este texto é informativo e não é aconselhamento jurídico. Leis, resoluções e entendimentos dos tribunais mudam; confira a norma vigente, o calendário do tribunal e o texto da intimação antes de agir.
      </p>

      <div className="revela-tela mt-10 flex flex-col items-start gap-5 rounded-[20px] border border-line bg-sheet p-7 shadow-landing sm:flex-row sm:items-center sm:justify-between sm:p-8">
        <div>
          <p className="font-display text-[1.375rem] leading-7 font-semibold text-ink">Quer essa conta feita sozinha, <em className="font-serif font-medium italic text-brand-700">todo dia?</em></p>
          <p className="mt-1 text-small text-ink-2">O {SITE.name} lê suas publicações do DJEN e mostra o prazo contado. Ou confira agora na <Link href="/calculadora-de-prazo-processual" className="font-medium text-brand-700 underline underline-offset-4">calculadora de prazo grátis</Link>.</p>
        </div>
        <Link href={noApp("/comecar")} className="btn-primary shrink-0">Testar 7 dias grátis</Link>
      </div>

      {p.faq.length > 0 && (<section aria-labelledby="perguntas" className="mt-12"><h2 id="perguntas" className="mb-6 text-title text-ink">Perguntas frequentes</h2><FaqList items={p.faq} /></section>)}

      {p.sources.length > 0 && (
        <section aria-labelledby="fontes" className="mt-12">
          <h2 id="fontes" className="text-heading text-ink">Fontes</h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-small marker:text-muted">{p.sources.map((s) => <li key={s.url + s.label}><a href={s.url} rel="noopener" target="_blank" className="text-brand-700 underline underline-offset-4">{s.label}</a></li>)}</ul>
        </section>
      )}

      {p.tags.length > 0 && (
        <section aria-label="Assuntos" className="mt-10">
          <ul className="flex flex-wrap gap-2">
            {p.tags.map((t) => <li key={t.slug}><Link href={`/blog/tag/${t.slug}`} className="badge border-line bg-sheet text-ink-2 hover:border-line-strong/60 hover:text-ink">{t.label}</Link></li>)}
          </ul>
        </section>
      )}

      <section aria-labelledby="sobre-autor" className="revela mt-10 flex gap-4 rounded-[14px] border border-line bg-sheet p-5 shadow-sheet sm:p-6">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-brand font-display text-[1.125rem] font-semibold text-on-brand">{SITE.name.charAt(0).toUpperCase()}</span>
        <div>
          <h2 id="sobre-autor" className="text-ui font-semibold text-ink"><Link href={`/blog/autor/${p.author.slug}`} rel="author" className="hover:underline underline-offset-4">{p.author.name}</Link></h2>
          <p className="mt-1 text-small text-ink-2">{p.author.short}</p>
        </div>
      </section>

      {related.length > 0 && (
        <nav aria-labelledby="leia-tambem" className="revela mt-12 border-t border-line pt-8">
          <h2 id="leia-tambem" className="text-title-2 text-ink">Leia também</h2>
          <ul className="mt-4 divide-y divide-line">
            {related.map((r) => (
              <li key={r.slug}>
                <Link href={`/blog/${r.slug}`} className="group block rounded-sm py-3">
                  <span className="block font-display text-[1.125rem] leading-[1.5rem] font-semibold text-ink group-hover:text-brand-700 group-hover:underline underline-offset-4">{r.title}</span>
                  <span className="mt-0.5 block text-small text-muted">{r.description}</span>
                </Link>
              </li>
            ))}
          </ul>
          <ul className="mt-6 grid gap-3 sm:grid-cols-2">
            <li><Link href="/calculadora-de-prazo-processual" className="card group flex items-center gap-3 p-4 text-ui text-ink hover:border-line-strong/60"><Calculator className="size-4 shrink-0 text-brand-700" aria-hidden />Calculadora de prazo processual<ArrowRight className="ml-auto size-4 text-muted group-hover:text-brand-700" aria-hidden /></Link></li>
            <li><Link href="/controle-de-prazos" className="card group flex items-center gap-3 p-4 text-ui text-ink hover:border-line-strong/60">Controle de prazos com a conta à mostra<ArrowRight className="ml-auto size-4 text-muted group-hover:text-brand-700" aria-hidden /></Link></li>
          </ul>
        </nav>
      )}
    </article>
  );
}

