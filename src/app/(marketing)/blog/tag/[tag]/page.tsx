import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TAG_MIN_POSTS, getTags } from "@/lib/blog";
import { JsonLd } from "@/components/json-ld";
import { Breadcrumb, SectionHeader } from "@/components/marketing/section";
import { PostList } from "@/components/marketing/post-list";
import { abs } from "@/lib/site";
import { SITE_ID, breadcrumbLd, pageMeta } from "@/lib/seo";

export function generateStaticParams() { return getTags().map((t) => ({ tag: t.slug })); }
export const dynamicParams = false;

const find = (slug: string) => getTags().find((t) => t.slug === slug) ?? null;

export async function generateMetadata({ params }: { params: Promise<{ tag: string }> }): Promise<Metadata> {
  const t = find((await params).tag);
  if (!t) return {};
  const n = t.posts.length;
  return pageMeta({
    title: `${t.label}: artigos e guias`,
    description: `${n} ${n === 1 ? "artigo" : "artigos"} sobre ${t.label.toLowerCase()} para advogados, com regras, exemplos com datas e fontes oficiais.`,
    path: `/blog/tag/${t.slug}`,
    // Tag com poucos artigos é página fina: fica fora do índice (mas os links seguem valendo)
    noindex: n < TAG_MIN_POSTS,
  });
}

export default async function TagPage({ params }: { params: Promise<{ tag: string }> }) {
  const t = find((await params).tag);
  if (!t) notFound();
  const path = `/blog/tag/${t.slug}`;
  return (
    <div className="mx-auto max-w-5xl px-4 pt-12 sm:pt-16">
      <JsonLd data={[
        {
          "@context": "https://schema.org", "@type": "CollectionPage", "@id": `${abs(path)}#pagina`, name: `Artigos sobre ${t.label}`, url: abs(path), inLanguage: "pt-BR", isPartOf: { "@id": SITE_ID },
          mainEntity: { "@type": "ItemList", numberOfItems: t.posts.length, itemListElement: t.posts.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: abs(`/blog/${p.slug}`), name: p.title })) },
        },
        breadcrumbLd([{ name: "Blog", path: "/blog" }, { name: t.label, path }]),
      ]} />
      <Breadcrumb items={[{ href: "/", label: "Início" }, { href: "/blog", label: "Blog" }, { label: t.label }]} />
      <SectionHeader as="h1" eyebrow="Assunto" title={`Artigos sobre ${t.label}`} lead={<>Guias do blog marcados com este assunto. Veja também <Link href="/blog" className="font-semibold text-brand-700 underline underline-offset-4">todos os artigos</Link>.</>} className="mt-10" />
      <PostList posts={t.posts} />
    </div>
  );
}
