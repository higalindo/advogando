import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { safeNext } from "@/app/entrar/safe-next";

const PROTECTED = ["/app", "/admin"];
const IS_PROD = process.env.NODE_ENV === "production";
/**
 * CSP com nonce (sem 'unsafe-inline' em script-src) nas rotas deste middleware, só em produção.
 * Padrão: aplicada (bloqueia). O reteste de 05/12/2026 não achou nenhuma violação em /app, /admin, /entrar e /comecar.
 * Válvulas de escape: CSP_NONCE_ENFORCE=0 volta a Report-Only (só avisa no console); CSP_NONCE=0 desliga o nonce.
 * Todo <script> inline novo nessas rotas precisa do nonce (header "x-nonce").
 */
const ENFORCE_NONCE = process.env.CSP_NONCE_ENFORCE !== "0";

const supabaseHost = process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).host : "*.supabase.co";

/** Política completa (manter em sincronia com next.config.ts, que vale para as páginas públicas estáticas). */
function buildCsp(nonce: string) {
  return [
    "default-src 'self'",
    // 'strict-dynamic': scripts carregados por um script com nonce (ex.: GTM, Turnstile) também podem rodar.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://www.googletagmanager.com https://connect.facebook.net https://checkout.pagar.me https://api.pagar.me https://www.googleadservices.com https://googleads.g.doubleclick.net https://challenges.cloudflare.com`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://www.facebook.com https://www.google-analytics.com https://*.googleusercontent.com https://*.pagar.me https://www.googleadservices.com https://googleads.g.doubleclick.net https://*.doubleclick.net https://www.google.com https://www.google.com.br",
    "font-src 'self' data:",
    `connect-src 'self' https://${supabaseHost} wss://${supabaseHost} https://api.pagar.me https://www.google-analytics.com https://*.google-analytics.com https://www.googletagmanager.com https://connect.facebook.net https://www.googleadservices.com https://googleads.g.doubleclick.net https://*.doubleclick.net https://www.google.com https://challenges.cloudflare.com`,
    "frame-src https://www.googletagmanager.com https://td.doubleclick.net https://*.doubleclick.net https://challenges.cloudflare.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self' https://accounts.google.com",
    "object-src 'none'",
    "worker-src 'self'",
    "manifest-src 'self'",
    // Ignorada (com aviso no console) em política Report-Only; a CSP do next.config.ts já a aplica.
    ...(ENFORCE_NONCE ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export async function middleware(request: NextRequest) {
  const nonce = IS_PROD && process.env.CSP_NONCE !== "0" ? btoa(crypto.randomUUID()) : null;
  const csp = nonce ? buildCsp(nonce) : null;
  // O Next lê o nonce do header de requisição "content-security-policy" e o aplica nos próprios scripts.
  const reqHeaders = () => {
    const h = new Headers(request.headers);
    if (nonce && csp) { h.set("x-nonce", nonce); h.set("content-security-policy", csp); }
    return h;
  };

  let response = NextResponse.next({ request: { headers: reqHeaders() } });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request: { headers: reqHeaders() } });
          list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  // getUser() valida o JWT no servidor do Supabase (não confia só no cookie)
  const { data: { user } } = await supabase.auth.getUser();
  const { pathname, search, searchParams } = request.nextUrl;

  /** Redireciona levando os cookies de sessão renovados. */
  const redirectTo = (url: URL) => {
    const r = NextResponse.redirect(url);
    response.cookies.getAll().forEach((c) => r.cookies.set(c));
    return r;
  };

  if (!user && PROTECTED.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    const url = request.nextUrl.clone();
    url.pathname = "/entrar";
    url.search = "";
    url.searchParams.set("next", pathname + search); // preserva a query (ex.: ?tab=...)
    return redirectTo(url);
  }

  // Já logado: /entrar e /comecar levam direto ao app (exceto o aviso de acesso bloqueado, para não criar laço).
  if (user && (pathname === "/entrar" || pathname === "/comecar") && !searchParams.has("bloqueado")) {
    // ?next= só vale se for caminho interno (safeNext); senão, /app/hoje.
    const dest = safeNext(searchParams.get("next"), request.nextUrl.origin);
    return redirectTo(new URL(dest, request.nextUrl.origin));
  }

  if (csp) response.headers.set(ENFORCE_NONCE ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only", csp);
  return response;
}

export const config = {
  matcher: ["/app/:path*", "/admin/:path*", "/entrar", "/comecar", "/auth/:path*", "/convite/:path*"],
};
