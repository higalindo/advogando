import type { NextConfig } from "next";

const supabaseHost = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).host
  : "*.supabase.co";

// CSP: libera somente o necessário (Supabase, Stripe, Google Tag, Meta Pixel, Cloudflare Turnstile).
// Vale para todas as rotas. As páginas públicas são estáticas (sem nonce possível), por isso o
// 'unsafe-inline' fica aqui. Nas rotas do middleware (app, admin, entrar, comecar, auth, convite)
// src/middleware.ts acrescenta uma CSP com nonce e 'strict-dynamic' (manter as listas em sincronia).
// Captcha ALTCHA (/entrar, /comecar): o desafio vem de /api/altcha/desafio ('self') e o worker da prova de trabalho é
// um arquivo do próprio site (src/components/altcha-worker.ts), então "worker-src 'self'" basta: NÃO liberar blob:.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""} https://www.googletagmanager.com https://connect.facebook.net https://js.stripe.com https://*.js.stripe.com https://www.googleadservices.com https://googleads.g.doubleclick.net https://challenges.cloudflare.com`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://www.facebook.com https://www.google-analytics.com https://*.googleusercontent.com https://*.stripe.com https://www.googleadservices.com https://googleads.g.doubleclick.net https://*.doubleclick.net https://www.google.com https://www.google.com.br",
  "font-src 'self' data:",
  `connect-src 'self' https://${supabaseHost} wss://${supabaseHost} https://api.stripe.com https://merchant-ui-api.stripe.com https://errors.stripe.com https://q.stripe.com https://r.stripe.com https://m.stripe.network https://www.google-analytics.com https://*.google-analytics.com https://www.googletagmanager.com https://connect.facebook.net https://www.googleadservices.com https://googleads.g.doubleclick.net https://*.doubleclick.net https://www.google.com https://challenges.cloudflare.com`,
  "frame-src https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com https://m.stripe.network https://www.googletagmanager.com https://td.doubleclick.net https://*.doubleclick.net https://challenges.cloudflare.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self' https://accounts.google.com",
  "object-src 'none'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(self)" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }, { key: "Service-Worker-Allowed", value: "/" }] },
      // SEO: áreas privadas fora do índice mesmo se um link externo apontar para elas
      ...["/app", "/app/:path*", "/admin", "/admin/:path*", "/api/:path*", "/auth/:path*", "/convite", "/convite/:path*", "/entrar"].map((source) => ({
        source, headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      })),
    ];
  },
  // SEO: endereços curtos e variações comuns apontam (301/308) para a URL canônica
  async redirects() {
    return [
      { source: "/faq", destination: "/perguntas-frequentes", permanent: true },
      { source: "/precos", destination: "/planos", permanent: true },
      // "/calculadora" → calculadora de prazo: só no domínio do site, em src/lib/dominio.ts (no painel é a calculadora judicial).
      { source: "/blog/rss", destination: "/blog/feed.xml", permanent: true },
      { source: "/rss.xml", destination: "/blog/feed.xml", permanent: true },
      { source: "/feed.xml", destination: "/blog/feed.xml", permanent: true },
    ];
  },
};

export default nextConfig;
