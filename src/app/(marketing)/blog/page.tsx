import type { Metadata } from "next";
import Link from "next/link";
import { getAllPosts } from "@/lib/blog";
import { JsonLd } from "@/components/json-ld";
import { SITE, abs } from "@/lib/site";
import { pageMeta } from "@/lib/seo";

const base = pageMeta({
  title: "Blog: prazos processuais, DJEN e gestão de escritório",
  description: "Guias práticos sobre contagem de prazo processual, DJEN, recesso forense, intimações eletrônicas e gestão de escritório de advocacia.",
  path: "/blog",
});
export const metadata: Metadata = { ...base, alternates: { canonical: "/blog", types: { "application/rss+xml": abs("/blog/feed.xml") } } };

const fmt = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });

export default function BlogIndex() {
  const posts = getAllPosts();
  return (
    <div className="mx-auto max-w-5xl px-4 py-16">
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "Blog", name: `Blog do ${SITE.name}`, url: abs("/blog"), inLanguage: "pt-BR",
        blogPost: posts.map((p) => ({ "@type": "BlogPosting", headline: p.title, url: abs(`/blog/${p.slug}`), datePublished: p.date })),
      }} />
      <h1 className="font-display text-5xl">Blog</h1>
      <p className="mt-3 text-lg text-ink-2">Prazos, DJEN e rotina de escritório, explicados com fonte e exemplo.</p>
      <div className="mt-10 grid gap-5 md:grid-cols-2">
        {posts.map((p) => (
          <article key={p.slug} className="card p-6 transition hover:-translate-y-0.5 hover:shadow-lg">
            <p className="eyebrow">{p.category} · {p.readingMinutes} min</p>
            <h2 className="mt-2 text-xl font-bold leading-snug"><Link href={`/blog/${p.slug}`} className="hover:underline">{p.title}</Link></h2>
            <p className="mt-2 text-sm leading-6 text-ink-2">{p.description}</p>
            <p className="mt-4 text-xs text-muted"><time dateTime={p.date}>{fmt(p.date)}</time></p>
          </article>
        ))}
      </div>
    </div>
  );
}
