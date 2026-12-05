import type { Metadata } from "next";
import { SITE, abs } from "@/lib/site";

/**
 * Imagem de compartilhamento gerada por src/app/opengraph-image.tsx. Declarada explicitamente
 * porque uma página que define o próprio openGraph pode deixar de herdar a imagem do layout raiz.
 */
export const OG_IMAGE = {
  url: abs("/opengraph-image"),
  width: 1200,
  height: 630,
  alt: `${SITE.name}: publicações do DJEN resumidas e prazos contados`,
};

/**
 * Metadados completos de uma página pública: title, description, canonical,
 * Open Graph e Twitter. Evita herdar og:url/og:title da home pelo layout raiz.
 */
export function pageMeta({
  title, description, path, type = "website", noindex = false,
}: { title: string; description: string; path: string; type?: "website" | "article"; noindex?: boolean }): Metadata {
  const fullTitle = `${title} | ${SITE.name}`;
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { type, locale: SITE.locale, siteName: SITE.name, url: abs(path), title: fullTitle, description, images: [OG_IMAGE] },
    twitter: { card: "summary_large_image", title: fullTitle, description, images: [OG_IMAGE.url] },
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
  };
}

/** Data da última revisão do conteúdo fixo do site (usada no sitemap). Atualize ao mudar as páginas. */
export const SITE_UPDATED = "2026-12-05";
