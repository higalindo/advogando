import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AUTHORS, getAllPosts } from "@/lib/blog";
import { JsonLd } from "@/components/json-ld";
import { Breadcrumb } from "@/components/marketing/section";
import { PostList } from "@/components/marketing/post-list";
import { SITE, abs } from "@/lib/site";
import { ORG_ID, SITE_ID, breadcrumbLd, pageMeta } from "@/lib/seo";

export function generateStaticParams() { return Object.keys(AUTHORS).map((autor) => ({ autor })); }
export const dynamicParams = false;

export async function generateMetadata({ params }: { params: Promise<{ autor: string }> }): Promise<Metadata> {
  const a = AUTHORS[(await params).autor];
  if (!a) return {};
  return pageMeta({ title: `${a.name}: quem escreve o blog`, description: a.short, path: `/blog/autor/${a.slug}`, type: "website" });
}

export default async function AutorPage({ params }: { params: Promise<{ autor: string }> }) {
  const a = AUTHORS[(await params).autor];
  if (!a) notFound();
  const posts = getAllPosts().filter((p) => p.author.slug === a.slug);
  const path = `/blog/autor/${a.slug}`;
  return (
    <div className="mx-auto max-w-5xl px-4 pt-12 sm:pt-16">
      <JsonLd data={[
        {
          "@context": "https://schema.org", "@type": "ProfilePage", "@id": `${abs(path)}#pagina`, url: abs(path), name: a.name, inLanguage: "pt-BR", isPartOf: { "@id": SITE_ID },
          mainEntity: {
            "@type": "Organization", "@id": `${abs(path)}#autor`, name: a.name, url: abs(path), description: a.short,
            parentOrganization: { "@id": ORG_ID }, knowsAbout: ["prazos processuais", "DJEN", "intimações eletrônicas", "Código de Processo Civil", "gestão de escritório de advocacia"],
          },
        },
        breadcrumbLd([{ name: "Blog", path: "/blog" }, { name: a.name, path }]),
      ]} />
      <Breadcrumb items={[{ href: "/", label: "Início" }, { href: "/blog", label: "Blog" }, { label: a.name }]} />
      <div className="mt-10 flex items-start gap-6">
        <span aria-hidden className="grid size-16 shrink-0 place-items-center rounded-full bg-brand font-display text-[1.75rem] font-semibold text-on-brand">{SITE.name.charAt(0).toUpperCase()}</span>
        <div>
          <p className="overline-rule text-overline text-muted">{a.role}</p>
          <h1 className="mt-4 font-display text-[2.25rem] leading-[1.04] font-semibold tracking-[-0.03em] text-ink sm:text-[3rem]">{a.name}</h1>
        </div>
      </div>
      <div className="text-document mt-8 max-w-[720px]! space-y-4 text-ink-2">
        {a.bio.map((b) => <p key={b}>{b}</p>)}
      </div>
      <section aria-labelledby="como-escrevemos" className="mt-12 max-w-3xl rounded-[14px] border border-line bg-sheet p-6 shadow-sheet sm:p-8">
        <h2 id="como-escrevemos" className="text-heading text-ink">Como escrevemos</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-body text-ink-2 marker:text-muted">{a.method.map((m) => <li key={m}>{m}</li>)}</ul>
        <p className="mt-4 text-small text-muted">
          Achou um erro ou uma norma desatualizada? Escreva para <a href={`mailto:${SITE.email}`} className="font-medium text-brand-700 underline underline-offset-4">{SITE.email}</a>. Corrigimos e registramos a data de atualização no artigo.
        </p>
      </section>
      <section aria-labelledby="artigos-autor" className="mt-12">
        <h2 id="artigos-autor" className="text-title text-ink">Artigos <span className="mono text-muted">({posts.length})</span></h2>
        <PostList posts={posts} headingLevel="h3" />
      </section>
      <p className="mt-8 text-small text-ink-2">Conheça também a <Link href="/calculadora-de-prazo-processual" className="font-medium text-brand-700 underline underline-offset-4">calculadora de prazo processual</Link>, que usa as mesmas regras descritas nos artigos.</p>
    </div>
  );
}
