import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CATEGORY_INFO, getCategories } from "@/lib/blog";
import { JsonLd } from "@/components/json-ld";
import { Breadcrumb, SectionHeader } from "@/components/marketing/section";
import { PostList } from "@/components/marketing/post-list";
import { abs } from "@/lib/site";
import { SITE_ID, breadcrumbLd, pageMeta } from "@/lib/seo";

export function generateStaticParams() { return getCategories().map((c) => ({ categoria: c.slug })); }
export const dynamicParams = false;

function info(slug: string) {
  const c = getCategories().find((x) => x.slug === slug);
  if (!c) return null;
  const i = CATEGORY_INFO[slug] ?? {
    title: `${c.label}: guias do blog`,
    description: `Artigos sobre ${c.label.toLowerCase()} para advogados: regras, exemplos com datas e fontes oficiais.`,
    lead: `Todos os guias da categoria ${c.label}.`,
  };
  return { c, ...i };
}

export async function generateMetadata({ params }: { params: Promise<{ categoria: string }> }): Promise<Metadata> {
  const x = info((await params).categoria);
  if (!x) return {};
  return pageMeta({ title: x.title, description: x.description, path: `/blog/categoria/${x.c.slug}` });
}

export default async function CategoriaPage({ params }: { params: Promise<{ categoria: string }> }) {
  const x = info((await params).categoria);
  if (!x) notFound();
  const path = `/blog/categoria/${x.c.slug}`;
  const others = getCategories().filter((c) => c.slug !== x.c.slug);
  return (
    <div className="mx-auto max-w-5xl px-4 pt-12 sm:pt-16">
      <JsonLd data={[
        {
          "@context": "https://schema.org", "@type": "CollectionPage", "@id": `${abs(path)}#pagina`, name: x.title, description: x.description, url: abs(path),
          inLanguage: "pt-BR", isPartOf: { "@id": SITE_ID },
          mainEntity: { "@type": "ItemList", numberOfItems: x.c.posts.length, itemListElement: x.c.posts.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: abs(`/blog/${p.slug}`), name: p.title })) },
        },
        breadcrumbLd([{ name: "Blog", path: "/blog" }, { name: x.c.label, path }]),
      ]} />
      <Breadcrumb items={[{ href: "/", label: "Início" }, { href: "/blog", label: "Blog" }, { label: x.c.label }]} />
      <SectionHeader as="h1" eyebrow="Categoria" title={x.title} lead={x.lead} className="mt-10" />
      <PostList posts={x.c.posts} />
      {others.length > 0 && (
        <nav aria-labelledby="outras-categorias" className="mt-12">
          <h2 id="outras-categorias" className="text-heading text-ink">Outras categorias</h2>
          <ul className="mt-4 flex flex-wrap gap-2">
            {others.map((c) => <li key={c.slug}><Link href={`/blog/categoria/${c.slug}`} className="btn-ghost py-2">{c.label} <span className="mono text-muted">{c.posts.length}</span></Link></li>)}
          </ul>
        </nav>
      )}
    </div>
  );
}
