"use client";
import Script from "next/script";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

declare global {
  interface Window { dataLayer: unknown[]; gtag?: (...a: unknown[]) => void; fbq?: (...a: unknown[]) => void; __advAdsConversion?: string }
}

const KEY = "adv-consent";

/** Dispara evento nos dois pixels (quando houver consentimento). */
export function track(event: "Lead" | "CompleteRegistration" | "InitiateCheckout" | "StartTrial" | "Purchase" | "Contact", params: Record<string, unknown> = {}) {
  try {
    const eventId = crypto.randomUUID();
    window.fbq?.("track", event, params, { eventID: eventId });
    const gaName: Record<string, string> = { Lead: "generate_lead", CompleteRegistration: "sign_up", InitiateCheckout: "begin_checkout", StartTrial: "start_trial", Purchase: "purchase", Contact: "contact" };
    window.gtag?.("event", gaName[event], params);
    // Conversão do Google Ads (configurada no admin) no cadastro concluído
    if (event === "CompleteRegistration" && window.__advAdsConversion) window.gtag?.("event", "conversion", { send_to: window.__advAdsConversion });
  } catch { /* sem rastreamento */ }
}

/**
 * Google Tag (GA4/Ads) + Meta Pixel com Consent Mode v2 e banner LGPD.
 * Os IDs vêm do painel admin (site_settings.tracking). Nada carrega antes do consentimento.
 */
/**
 * Renderizado só no layout do site público (src/app/(marketing)/layout.tsx). Páginas dinâmicas sob a CSP
 * do middleware podem passar `nonce` (lido de headers().get("x-nonce")); nas estáticas fica sem nonce.
 */
export function Tracking({ metaPixelId, googleTagId, adsConversion, nonce }: { metaPixelId?: string; googleTagId?: string; adsConversion?: string; nonce?: string }) {
  const [consent, setConsent] = useState<"granted" | "denied" | null>(null);
  const path = usePathname();

  useEffect(() => {
    try { setConsent((localStorage.getItem(KEY) as "granted" | "denied" | null) ?? null); } catch { setConsent("denied"); }
    if (adsConversion && /^AW-\d+\/[\w-]+$/.test(adsConversion)) window.__advAdsConversion = adsConversion;
  }, [adsConversion]);

  // Painel admin e app logado nunca carregam pixel (defesa extra; o layout já não o renderiza lá)
  if (path?.startsWith("/admin") || path?.startsWith("/app")) return null;

  const decide = (v: "granted" | "denied") => {
    try { localStorage.setItem(KEY, v); } catch { /* ok */ }
    setConsent(v);
    window.gtag?.("consent", "update", { ad_storage: v, analytics_storage: v, ad_user_data: v, ad_personalization: v });
  };

  const hasAny = !!(metaPixelId || googleTagId);
  const validGtag = googleTagId && /^(G|AW|GT)-[A-Z0-9]+$/.test(googleTagId) ? googleTagId : null;
  const validPixel = metaPixelId && /^\d{6,20}$/.test(metaPixelId) ? metaPixelId : null;

  return (
    <>
      {validGtag && (
        <>
          <Script id="gtag-consent" strategy="afterInteractive" nonce={nonce}>{`
            window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)};window.gtag=gtag;
            gtag('consent','default',{ad_storage:'denied',analytics_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',wait_for_update:500});
            gtag('js',new Date());gtag('config','${validGtag}');
          `}</Script>
          {consent === "granted" && <Script src={`https://www.googletagmanager.com/gtag/js?id=${validGtag}`} strategy="afterInteractive" nonce={nonce} />}
        </>
      )}
      {validPixel && consent === "granted" && (
        <Script id="meta-pixel" strategy="afterInteractive" nonce={nonce}>{`
          !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};
          if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
          t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
          fbq('init','${validPixel}');fbq('track','PageView');
        `}</Script>
      )}
      {hasAny && consent === null && (
        <div role="dialog" aria-label="Preferências de cookies" className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-xl rounded-2xl border border-line bg-sheet p-4 shadow-overlay sm:inset-x-auto sm:right-4">
          <p className="text-sm text-ink-2">
            Usamos cookies para medir anúncios e melhorar o site. Você escolhe.{" "}
            <a href="/privacidade" className="font-semibold underline">Política de privacidade</a>
          </p>
          <div className="mt-3 flex gap-2">
            <button className="btn-ghost" onClick={() => decide("denied")}>Recusar</button>
            <button className="btn-primary" onClick={() => decide("granted")}>Aceitar</button>
          </div>
        </div>
      )}
    </>
  );
}
