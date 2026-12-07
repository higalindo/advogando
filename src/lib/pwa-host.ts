/**
 * Instalação do app (PWA) só no host do painel (funções puras, testadas em tests/pwa-host.test.ts).
 * O site público (advogando.io) não oferece instalação: o app vive em app.advogando.io, onde ficam a
 * sessão e o escopo do service worker. Sem NEXT_PUBLIC_APP_URL (um domínio só), localhost e previews
 * da Vercel continuam com PWA como antes.
 * Sem "server-only": usado no middleware, no PwaRegister (cliente) e nos testes.
 */

/** Arquivos da instalação: o manifesto gerado por src/app/manifest.ts e o service worker (public/sw.js). */
export const ARQUIVOS_PWA = ["/manifest.webmanifest", "/sw.js"] as const;

export const ehArquivoPwa = (pathname: string) => (ARQUIVOS_PWA as readonly string[]).includes(pathname);

const hostDe = (url?: string | null) => {
  if (!url) return null;
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
};

/** Hosts de desenvolvimento e previews: PWA liberado (mesma regra de dominio.ts). */
const hostLivre = (host: string) => {
  const nome = host.replace(/:\d+$/, "");
  return nome === "localhost" || nome === "127.0.0.1" || nome === "[::1]" || nome.endsWith(".localhost") || nome.endsWith(".vercel.app");
};

/** Este host oferece a instalação do app (manifesto + service worker)? */
export function pwaNoHost(host: string | null | undefined, appUrl: string | null | undefined): boolean {
  const appHost = hostDe(appUrl);
  if (!appHost) return true; // um domínio só: nada muda
  const h = (host ?? "").trim().toLowerCase();
  if (!h || hostLivre(h)) return true;
  return h === appHost;
}

/** O middleware deve responder 404 para este caminho neste host? (manifesto/sw.js no host do site) */
export function bloquearArquivoPwa(host: string | null | undefined, pathname: string, appUrl: string | null | undefined): boolean {
  return ehArquivoPwa(pathname) && !pwaNoHost(host, appUrl);
}
