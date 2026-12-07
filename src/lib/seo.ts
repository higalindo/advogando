import type { Metadata } from "next";
import { SITE, abs, appUrl } from "@/lib/site";
import { PLANS, PLAN_FEATURES } from "@/lib/plans";

/**
 * Imagem de compartilhamento gerada por src/app/opengraph-image.tsx. Declarada explicitamente
 * porque uma página que define o próprio openGraph pode deixar de herdar a imagem do layout raiz.
 */
export const OG_IMAGE = {
  url: abs("/opengraph-image?v=2"), // v= muda quando a arte muda: WhatsApp e redes guardam a imagem antiga em cache
  width: 1200,
  height: 630,
  alt: `${SITE.name}: publicações do DJEN resumidas e prazos contados`,
};

/** Sufixo que o template do layout raiz acrescenta ao <title> (" | Advogando"). */
export const TITLE_SUFFIX = ` | ${SITE.name}`;

type OgImage = { url: string; width: number; height: number; alt: string };

/**
 * Metadados completos de uma página pública: title, description, canonical absoluto,
 * hreflang pt-BR, Open Graph e Twitter. Evita herdar og:url/og:title da home pelo layout raiz.
 * Regra: title + " | Advogando" ≤ 60 caracteres; description ≤ 155.
 */
export function pageMeta({
  title, description, path, type = "website", noindex = false, image = OG_IMAGE, keywords,
  publishedTime, modifiedTime, authors, section, tags,
}: {
  title: string; description: string; path: string; type?: "website" | "article"; noindex?: boolean;
  image?: OgImage; keywords?: string[];
  publishedTime?: string; modifiedTime?: string; authors?: string[]; section?: string; tags?: string[];
}): Metadata {
  const fullTitle = `${title}${TITLE_SUFFIX}`;
  const url = abs(path);
  const article = type === "article"
    ? { publishedTime, modifiedTime, authors, section, tags }
    : {};
  return {
    title,
    description,
    ...(keywords?.length ? { keywords } : {}),
    alternates: { canonical: url, languages: { "pt-BR": url, "x-default": url } },
    openGraph: { type, locale: SITE.locale, siteName: SITE.name, url, title: fullTitle, description, images: [image], ...article },
    twitter: { card: "summary_large_image", title: fullTitle, description, images: [{ url: image.url, alt: image.alt }] },
    robots: noindex
      ? { index: false, follow: true }
      : { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 } },
  };
}

/** Data da última revisão do conteúdo fixo do site (usada no sitemap). Atualize ao mudar as páginas. */
export const SITE_UPDATED = "2026-12-05";

/* ---------------- Planos (sem nomes fixos: a cobrança pode renomear os planos) ---------------- */

type Plan = (typeof PLANS)[keyof typeof PLANS];

/** Planos em ordem de preço (do mais barato ao mais caro). */
export const plansByPrice = (): Plan[] =>
  (Object.values(PLANS) as Plan[]).slice().sort((a, b) => a.priceCents - b.priceCents);

/** Plano de entrada, para frases como "a partir de R$ X/mês". */
export const cheapestPlan = (): Plan => plansByPrice()[0];

/* ---------------- JSON-LD (schema.org) ---------------- */

export const ORG_ID = abs("/#organizacao");
export const SITE_ID = abs("/#site");
export const SOFTWARE_ID = abs("/#software");

export function organizationLd() {
  return {
    "@context": "https://schema.org", "@type": "Organization", "@id": ORG_ID,
    name: SITE.name, ...(SITE.legal.razaoSocial ? { legalName: SITE.legal.razaoSocial } : {}), url: SITE.url,
    logo: { "@type": "ImageObject", url: abs("/icon-512.png"), width: 512, height: 512 },
    image: OG_IMAGE.url, email: SITE.email, description: SITE.description,
    ...(SITE.legal.cnpj ? { taxID: SITE.legal.cnpj } : {}),
    areaServed: { "@type": "Country", name: "Brasil" },
    contactPoint: { "@type": "ContactPoint", contactType: "customer support", email: SITE.email, availableLanguage: "pt-BR", areaServed: "BR" },
  };
}

/** WebSite sem SearchAction: o site não tem busca interna. */
export function websiteLd() {
  return {
    "@context": "https://schema.org", "@type": "WebSite", "@id": SITE_ID, name: SITE.name, url: SITE.url,
    description: SITE.description, inLanguage: "pt-BR", publisher: { "@id": ORG_ID },
  };
}

/** SoftwareApplication com uma oferta por plano (lidos de src/lib/plans.ts). */
export function softwareApplicationLd() {
  const plans = plansByPrice();
  const price = (c: number) => (c / 100).toFixed(2);
  return {
    "@context": "https://schema.org", "@type": "SoftwareApplication", "@id": SOFTWARE_ID, name: SITE.name, url: SITE.url,
    applicationCategory: "BusinessApplication", applicationSubCategory: "Software jurídico", operatingSystem: "Web, Android, iOS",
    inLanguage: "pt-BR", description: SITE.description, featureList: PLAN_FEATURES, image: OG_IMAGE.url,
    publisher: { "@id": ORG_ID }, provider: { "@id": ORG_ID },
    offers: {
      "@type": "AggregateOffer", priceCurrency: "BRL", lowPrice: price(plans[0].priceCents), highPrice: price(plans[plans.length - 1].priceCents), offerCount: plans.length,
      offers: plans.map((p) => ({
        "@type": "Offer", name: `Plano ${p.name}`, price: price(p.priceCents), priceCurrency: "BRL", url: appUrl(`/comecar?plano=${p.code}`),
        availability: "https://schema.org/InStock", category: "subscription", seller: { "@id": ORG_ID },
        priceSpecification: { "@type": "UnitPriceSpecification", price: price(p.priceCents), priceCurrency: "BRL", billingDuration: "P1M", unitText: "mês" },
      })),
    },
  };
}

/** Trilha de navegação. O primeiro item ("Início") é incluído automaticamente. */
export function breadcrumbLd(items: { name: string; path: string }[]) {
  const all = [{ name: "Início", path: "/" }, ...items];
  return {
    "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: all.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: abs(it.path) })),
  };
}

export function faqLd(items: { q: string; a: string }[]) {
  return {
    "@context": "https://schema.org", "@type": "FAQPage",
    mainEntity: items.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };
}

/** WebPage básica de páginas internas, ligada ao WebSite. */
export function webPageLd({ name, description, path, type = "WebPage" }: { name: string; description: string; path: string; type?: string }) {
  return {
    "@context": "https://schema.org", "@type": type, "@id": `${abs(path)}#pagina`, name, description, url: abs(path),
    inLanguage: "pt-BR", isPartOf: { "@id": SITE_ID }, publisher: { "@id": ORG_ID },
  };
}
