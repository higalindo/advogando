import { MarketingHeader } from "@/components/marketing/header";
import { MarketingFooter } from "@/components/marketing/footer";
import { ChatWidget } from "@/components/marketing/chat-widget";
import { JsonLd } from "@/components/json-ld";
import { SITE, abs } from "@/lib/site";
import { Tracking } from "@/components/tracking";
import { cache } from "react";
import type { Metadata } from "next";
import { createClient as createSb } from "@supabase/supabase-js";

type TrackingCfg = { meta_pixel_id?: string; google_tag_id?: string; google_ads_conversion?: string; gsc_verification?: string };

/** IDs de rastreamento do painel admin (site_settings.tracking). Só o site público os recebe. */
const getTracking = cache(async (): Promise<TrackingCfg | null> => {
  try {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
    const sb = createSb(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    const { data } = await sb.from("site_settings").select("value").eq("key", "tracking").maybeSingle();
    return (data?.value ?? null) as TrackingCfg | null;
  } catch {
    return null;
  }
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTracking();
  return t?.gsc_verification ? { verification: { google: t.gsc_verification } } : {};
}

// Sem headers(): o site público segue estático (revalida a cada 5 min). Sem nonce aqui:
// as páginas estáticas usam a CSP do next.config.ts.
export const revalidate = 300;

export default async function MarketingLayout({ children }: { children: React.ReactNode }) {
  const tracking = await getTracking();
  return (
    // force-light: o site público fica sempre claro, mesmo com o app no tema escuro
    <div className="force-light min-h-dvh">
      <JsonLd
        data={[
          {
            "@context": "https://schema.org", "@type": "Organization", "@id": abs("/#organizacao"),
            name: SITE.legal.razaoSocial || SITE.name, alternateName: SITE.name, url: SITE.url, logo: abs("/icon-512.png"),
            email: SITE.email, description: SITE.description,
            ...(SITE.legal.cnpj ? { taxID: SITE.legal.cnpj } : {}),
            contactPoint: { "@type": "ContactPoint", contactType: "customer support", email: SITE.email, availableLanguage: "pt-BR", areaServed: "BR" },
          },
          {
            "@context": "https://schema.org", "@type": "WebSite", "@id": abs("/#site"), name: SITE.name, url: SITE.url, inLanguage: "pt-BR",
            publisher: { "@id": abs("/#organizacao") },
          },
        ]}
      />
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[70] focus:rounded-lg focus:bg-sheet focus:px-4 focus:py-2 focus:font-semibold focus:shadow-lg focus:outline-2 focus:outline-brand">Pular para o conteúdo</a>
      <MarketingHeader />
      <main id="conteudo" tabIndex={-1} className="outline-none">{children}</main>
      <MarketingFooter />
      <ChatWidget />
      <Tracking metaPixelId={tracking?.meta_pixel_id} googleTagId={tracking?.google_tag_id} adsConversion={tracking?.google_ads_conversion} />
    </div>
  );
}
