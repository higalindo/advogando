import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getAllPosts, getPost } from "@/lib/blog";
import { JsonLd } from "@/components/json-ld";
import { FaqList } from "@/components/marketing/faq-list";
import { SITE, abs } from "@/lib/site";
import { OG_IMAGE } from "@/lib/seo";

export function generateStaticParams() { return getAllPosts().map((p) => ({ slug: p.slug })); }

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const p = getPost((await params).slug);
  if (!p) return {};
  return {
    title: p.title, description: p.description, keywords: p.keywords,
    alternates: { canonical: `/blog/${p.slug}` },
    twitter: { card: "summary_large_image", title: p.title, description: p.description, images: [OG_IMAGE.url] },
    openGraph: { type: "article", locale: SITE.locale, siteName: SITE.name, title: p.title, description: p.description, url: abs(`/blog/${p.slug}`), publishedTime: p.date, modifiedTime: p.updated ?? p.date, authors: [SITE.name], images: [OG_IMAGE] },
  };
}

export default async function PostPage({ params }: { params: Promise<{ slug: string }> }) {
  const p = getPost((await params).slug);
  if (!p) notFound();
  const related = getAllPosts().filter((x) => x.slug !== p.slug).slice(0, 3);
  return (
    <article className="mx-auto max-w-3xl px-4 py-14">
      <JsonLd data={[
        {
          "@context": "https://schema.org", "@type": "BlogPosting", headline: p.title, description: p.description,
          datePublished: p.date, dateModified: p.updated ?? p.date, inLanguage: "pt-BR", mainEntityOfPage: abs(`/blog/${p.slug}`),
          author: { "@type": "Organization", name: `Equipe ${SITE.name}`, url: SITE.url },
          publisher: { "@type": "Organization", name: SITE.name, logo: { "@type": "ImageObject", url: abs("/icon-512.png") } },
          keywords: p.keywords.join(", "), citation: p.sources.map((s) => s.url),
        },
        {
          "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [
            { "@type": "ListItem", position: 1, name: "Início", item: abs("/") },
            { "@type": "ListItem", position: 2, name: "Blog", item: abs("/blog") },
            { "@type": "ListItem", position: 3, name: p.title, item: abs(`/blog/${p.slug}`) },
          ],
        },
      ]} />
      <nav aria-label="Trilha" className="text-sm text-muted"><Link href="/blog" className="hover:underline">Blog</Link> › {p.category}</nav>
      <h1 className="mt-3 font-display text-4xl leading-tight sm:text-5xl">{p.title}</h1>
      <p className="mt-3 text-sm text-muted">Equipe {SITE.name} · <time dateTime={p.updated ?? p.date}>{new Date((p.updated ?? p.date) + "T12:00:00").toLocaleDateString("pt-BR")}</time> · {p.readingMinutes} min de leitura</p>

      {p.summary.length > 0 && (
        <aside className="mt-8 rounded-2xl border border-brand/30 bg-brand-50 p-5">
          <p className="eyebrow text-brand-700">Em resumo</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6">{p.summary.map((s) => <li key={s}>{s}</li>)}</ul>
        </aside>
      )}

      <div className="prose-adv mt-8" dangerouslySetInnerHTML={{ __html: p.html }} />

      <div className="card mt-10 flex flex-col items-start gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div><p className="font-semibold">Quer essa conta feita sozinha, todo dia?</p><p className="text-sm text-ink-2">O {SITE.name} lê suas publicações e mostra o prazo contado.</p></div>
        <Link href="/comecar" className="btn-primary shrink-0">Testar 7 dias grátis</Link>
      </div>

      {p.faq.length > 0 && (<section className="mt-12"><h2 className="mb-5 font-display text-3xl">Perguntas frequentes</h2><FaqList items={p.faq} /></section>)}

      {p.sources.length > 0 && (
        <section className="mt-10">
          <h2 className="font-display text-2xl">Fontes</h2>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">{p.sources.map((s) => <li key={s.url + s.label}><a href={s.url} rel="noopener nofollow" target="_blank" className="text-brand-700 underline">{s.label}</a></li>)}</ul>
        </section>
      )}

      {related.length > 0 && (
        <section className="mt-12 border-t border-line pt-8">
          <h2 className="font-display text-2xl">Leia também</h2>
          <ul className="mt-4 space-y-2">{related.map((r) => <li key={r.slug}><Link href={`/blog/${r.slug}`} className="font-semibold hover:underline">{r.title}</Link></li>)}</ul>
        </section>
      )}
    </article>
  );
}
