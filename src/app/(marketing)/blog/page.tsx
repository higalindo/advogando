import type { Metadata } from "next";
import Link from "next/link";
import { getAllPosts, getCategories } from "@/lib/blog";
import { JsonLd } from "@/components/json-ld";
import { Breadcrumb, SectionHeader } from "@/components/marketing/section";
import { PostList } from "@/components/marketing/post-list";
import { SITE, abs } from "@/lib/site";
import { ORG_ID, SITE_ID, breadcrumbLd, pageMeta } from "@/lib/seo";

const base = pageMeta({
  title: "Blog sobre prazos processuais e DJEN",
  description: "Guias práticos sobre contagem de prazo processual, DJEN, intimações eletrônicas, recesso forense, feriados e rotina de controle de prazos no escritório.",
  path: "/blog",
});
export const metadata: Metadata = {
  ...base,
  alternates: { ...base.alternates, types: { "application/rss+xml": [{ url: abs("/blog/feed.xml"), title: `Blog do ${SITE.name}` }] } },
};

export default function BlogIndex() {
  const posts = getAllPosts();
  const categories = getCategories();
  return (
    <div className="mx-auto max-w-5xl px-4 pt-12 sm:pt-16">
      <JsonLd data={[
        {
          "@context": "https://schema.org", "@type": "Blog", "@id": `${abs("/blog")}#blog`, name: `Blog do ${SITE.name}`, url: abs("/blog"), inLanguage: "pt-BR",
          description: base.description, publisher: { "@id": ORG_ID }, isPartOf: { "@id": SITE_ID },
          blogPost: posts.map((p) => ({ "@type": "BlogPosting", "@id": `${abs(`/blog/${p.slug}`)}#artigo`, headline: p.title, url: abs(`/blog/${p.slug}`), datePublished: p.date, dateModified: p.updated ?? p.date })),
        },
        breadcrumbLd([{ name: "Blog", path: "/blog" }]),
      ]} />
      <Breadcrumb items={[{ href: "/", label: "Início" }, { label: "Blog" }]} />
      <SectionHeader as="h1" eyebrow="Guias" title="Blog sobre prazos e DJEN" lead="Prazos, DJEN e rotina de escritório, explicados com a lei, exemplos com datas e fontes oficiais." className="mt-10" />
      {categories.length > 1 && (
        <nav aria-label="Categorias do blog" className="mt-8 flex flex-wrap gap-2">
          {categories.map((c) => (
            <Link key={c.slug} href={`/blog/categoria/${c.slug}`} className="btn-ghost py-2">
              {c.label} <span className="mono text-muted">{c.posts.length}</span>
            </Link>
          ))}
        </nav>
      )}
      {posts.length === 0 ? (
        <p className="mt-12 rounded-2xl border border-dashed border-line-strong/60 p-8 text-center text-body text-muted">Os primeiros guias estão a caminho.</p>
      ) : (
        <PostList posts={posts} />
      )}
      <p className="mt-10 text-small text-muted">
        Prefere receber por RSS? Assine o <a href="/blog/feed.xml" className="font-medium text-brand-700 underline underline-offset-4">feed do blog</a>.
      </p>
    </div>
  );
}
