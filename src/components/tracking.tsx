"use client";
import Script from "next/script";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePainelPath } from "@/lib/nav-painel";

declare global {
  interface Window { dataLayer: unknown[]; gtag?: (...a: unknown[]) => void; fbq?: (...a: unknown[]) => void; __advAdsConversion?: string }
}

const KEY = "adv-consent";

/** Evento (e atributo data-cookie-banner no <body>) que avisa quando o banner de cookies aparece ou some. */
export const COOKIE_BANNER_EVENT = "adv-cookie-banner";

/** Evento que apaga a escolha de cookies e reabre o aviso. */
const COOKIE_PREFS_EVENT = "adv-cookie-prefs";

/** Botão "Preferências de cookies": reabre o aviso para o visitante mudar a escolha a qualquer momento. */
export function PreferenciasCookies({ className, children = "Preferências de cookies" }: { className?: string; children?: ReactNode }) {
  return (
    <button type="button" className={className} onClick={() => window.dispatchEvent(new Event(COOKIE_PREFS_EVENT))}>
      {children}
    </button>
  );
}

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
 * Renderizado no layout do site público (src/app/(marketing)/layout.tsx), em /comecar e em /app/onboarding. Páginas dinâmicas sob a CSP
 * do middleware podem passar `nonce` (lido de headers().get("x-nonce")); nas estáticas fica sem nonce.
 */
export function Tracking({ metaPixelId, googleTagId, adsConversion, nonce }: { metaPixelId?: string; googleTagId?: string; adsConversion?: string; nonce?: string }) {
  const [consent, setConsent] = useState<"granted" | "denied" | null>(null);
  const path = usePainelPath();

  useEffect(() => {
    try { setConsent((localStorage.getItem(KEY) as "granted" | "denied" | null) ?? null); } catch { setConsent("denied"); }
    if (adsConversion && /^AW-\d+\/[\w-]+$/.test(adsConversion)) window.__advAdsConversion = adsConversion;
  }, [adsConversion]);

  // Link "Preferências de cookies" (rodapé e política): apaga a escolha e reabre o aviso (art. 8º, §5º, da LGPD).
  useEffect(() => {
    const reabrir = () => {
      try { localStorage.removeItem(KEY); } catch { /* ok */ }
      setConsent(null);
    };
    window.addEventListener(COOKIE_PREFS_EVENT, reabrir);
    return () => window.removeEventListener(COOKIE_PREFS_EVENT, reabrir);
  }, []);

  // Visitante que já decidiu em outra visita: reaplica a escolha no Consent Mode (o padrão é "denied").
  // O script inline também lê o localStorage; isto cobre o caso de o gtag já existir quando o efeito roda.
  useEffect(() => {
    if (consent) window.gtag?.("consent", "update", { ad_storage: consent, analytics_storage: consent, ad_user_data: consent, ad_personalization: consent });
  }, [consent]);

  // Meta Pixel: o PageView do init só vale para a primeira página; navegações no cliente disparam um novo.
  const ultimoPath = useRef<string | null>(null);
  useEffect(() => {
    if (consent !== "granted") return;
    if (ultimoPath.current === null) { ultimoPath.current = path; return; }
    if (ultimoPath.current !== path) { ultimoPath.current = path; window.fbq?.("track", "PageView"); }
  }, [path, consent]);

  // Exceção: o primeiro acesso (/app/onboarding) fecha o funil de cadastro (CompleteRegistration).
  const fora = !!(path?.startsWith("/admin") || (path?.startsWith("/app") && path !== "/app/onboarding"));
  const bannerVisivel = !fora && !!(metaPixelId || googleTagId) && consent === null;
  // Avisa o chat quando o banner aparece/some, sem que ele precise observar o DOM inteiro.
  useEffect(() => {
    try {
      if (bannerVisivel) document.body.setAttribute("data-cookie-banner", "1");
      else document.body.removeAttribute("data-cookie-banner");
      window.dispatchEvent(new CustomEvent(COOKIE_BANNER_EVENT, { detail: bannerVisivel }));
    } catch { /* ok */ }
  }, [bannerVisivel]);

  // Painel admin e app logado nunca carregam pixel (defesa extra; o layout já não o renderiza lá), fora o primeiro acesso
  if (fora) return null;

  const decide = (v: "granted" | "denied") => {
    try { localStorage.setItem(KEY, v); } catch { /* ok */ }
    setConsent(v);
    window.gtag?.("consent", "update", { ad_storage: v, analytics_storage: v, ad_user_data: v, ad_personalization: v });
    // Quem revoga depois de ter aceitado: o pixel já carregado para de usar cookies.
    window.fbq?.("consent", v === "granted" ? "grant" : "revoke");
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
            var c='denied';try{if(localStorage.getItem('${KEY}')==='granted')c='granted'}catch(e){}
            gtag('consent','default',{ad_storage:c,analytics_storage:c,ad_user_data:c,ad_personalization:c,wait_for_update:500});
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
