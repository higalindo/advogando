/**
 * Regras de domínio (funções puras, testadas em tests/dominio.test.ts).
 * Site público em NEXT_PUBLIC_SITE_URL (ex.: https://advogando.io) e painel em NEXT_PUBLIC_APP_URL
 * (ex.: https://app.advogando.io). Sem NEXT_PUBLIC_APP_URL, nada muda (um domínio só).
 */

/** Rotas do painel e do login. Ficam no host do app (é lá que os cookies da sessão vivem). */
export const ROTAS_APP = ["/app", "/admin", "/entrar", "/comecar", "/auth", "/convite"] as const;

/**
 * Telas do painel. O endereço público não leva o prefixo "/app" (app.advogando.io/hoje); por dentro as
 * rotas continuam em src/app/app/ e o middleware reescreve /hoje → /app/hoje. Um teste confere esta lista
 * com as pastas de src/app/app.
 */
export const SECOES_PAINEL = [
  "hoje", "agenda", "publicacoes", "processos", "clientes", "board", "indicadores", "calculadora",
  "financeiro", "escritorio", "notificacoes", "conta", "ajuda", "onboarding",
] as const;

const primeiroTrecho = (pathname: string) => pathname.split("/")[1] ?? "";
const ehSecao = (trecho: string) => (SECOES_PAINEL as readonly string[]).includes(trecho);

/** Endereço público → rota interna: "/hoje" → "/app/hoje". O que não é tela do painel volta igual. */
export function caminhoInterno(pathname: string): string {
  return ehSecao(primeiroTrecho(pathname)) ? "/app" + pathname : pathname;
}

/** Rota interna → endereço público: "/app/hoje?x=1" → "/hoje?x=1". "/app" puro e o resto voltam iguais. */
export function caminhoPublico(href: string): string {
  if (!href.startsWith("/app/")) return href;
  const resto = href.slice(4);
  return ehSecao(primeiroTrecho(resto.split(/[?#]/)[0])) ? resto : href;
}

export const ehRotaDoApp = (pathname: string) =>
  ROTAS_APP.some((p) => pathname === p || pathname.startsWith(p + "/")) || ehSecao(primeiroTrecho(pathname));

/**
 * Caminhos que o host do app também serve, além das rotas do painel: API (webhooks não seguem
 * redirecionamento), arquivos do Next e os ícones/imagem gerados sem extensão (app/icon.tsx,
 * app/apple-icon.tsx, app/opengraph-image.tsx), referenciados no <head> das páginas do painel.
 */
const ROTAS_TECNICAS = ["/api", "/_next", "/icon", "/apple-icon", "/opengraph-image"] as const;

/** Arquivo com extensão (sw.js, offline.html, manifest.webmanifest, robots.txt, icon-192.png...). */
const ehArquivo = (pathname: string) => /\.[a-zA-Z0-9]+$/.test(pathname);

/** O host do app serve este caminho? Os demais (páginas do site) vão para o host do site. */
export const ficaNoHostDoApp = (pathname: string) =>
  pathname === "/" ||
  ehRotaDoApp(pathname) ||
  ROTAS_TECNICAS.some((p) => pathname === p || pathname.startsWith(p + "/")) ||
  ehArquivo(pathname);

export type DominioEnv = { appUrl?: string | null; siteUrl?: string | null };

const hostDe = (url?: string | null) => {
  if (!url) return null;
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
};

/** Hosts em que nada é redirecionado: desenvolvimento local e previews da Vercel. */
const hostLivre = (host: string) => {
  const nome = host.replace(/:\d+$/, "");
  return nome === "localhost" || nome === "127.0.0.1" || nome === "[::1]" || nome.endsWith(".localhost") || nome.endsWith(".vercel.app");
};

/**
 * Decide se a requisição precisa trocar de host. Retorna a URL de destino (redirecionamento 308) ou null.
 *  - www.<site> → <site> (ou direto para o app, se o caminho for do painel);
 *  - no host do site, rotas do painel/login → mesmo caminho e query no host do app;
 *  - no host do app, "/" → /app (o login existente decide se vai para /entrar);
 *  - no host do app, caminhos que não são do painel (nem API, arquivos do Next ou arquivos com extensão)
 *    → mesmo caminho e query no host do site.
 */
export function decidirHost(host: string | null | undefined, pathname: string, search: string, env: DominioEnv): string | null {
  const appHost = hostDe(env.appUrl);
  if (!appHost || !host) return null;
  const h = host.trim().toLowerCase();
  if (!h || hostLivre(h)) return null;

  const appOrigin = new URL(env.appUrl!).origin;
  // Site: o informado em NEXT_PUBLIC_SITE_URL; sem ele, o app sem o prefixo "app.".
  let siteHost = hostDe(env.siteUrl) ?? (appHost.startsWith("app.") ? appHost.slice(4) : null);
  if (siteHost?.startsWith("www.")) siteHost = siteHost.slice(4);
  const siteOrigin = env.siteUrl && hostDe(env.siteUrl) === siteHost ? new URL(env.siteUrl).origin : siteHost ? `https://${siteHost}` : null;
  const q = search && search !== "?" ? (search.startsWith("?") ? search : `?${search}`) : "";

  const umSoHost = siteHost === appHost;

  // Atalho antigo do site: advogando.io/calculadora é a calculadora de prazo pública (no painel, /calculadora é a judicial).
  if (!umSoHost && siteHost && siteOrigin && (h === siteHost || h === `www.${siteHost}`) && pathname === "/calculadora") {
    return `${siteOrigin}/calculadora-de-prazo-processual${q}`;
  }
  if (siteHost && h === `www.${siteHost}`) {
    if (!umSoHost && ehRotaDoApp(pathname)) return `${appOrigin}${pathname}${q}`;
    return `${siteOrigin}${pathname}${q}`;
  }
  if (umSoHost) return null;
  if (siteHost && h === siteHost && ehRotaDoApp(pathname)) return `${appOrigin}${pathname}${q}`;
  if (h === appHost && pathname === "/") return `${appOrigin}/app${q}`;
  // No app, páginas do site (ex.: /planos, /blog/x, /termos) vão para o site: evita conteúdo duplicado.
  if (h === appHost && siteOrigin && !ficaNoHostDoApp(pathname)) return `${siteOrigin}${pathname}${q}`;
  return null;
}

/**
 * Link do site público para uma rota do painel/login (/entrar, /comecar...). Com o painel em outro host,
 * um <Link> relativo faz o Next pré-carregar a rota, o middleware redireciona para o outro domínio e o
 * navegador bloqueia (CSP), enchendo o console de erros e atrasando o clique. URL absoluta navega direto.
 */
export function noApp(caminho: string): string {
  // Em desenvolvimento o link fica no próprio localhost (o middleware não troca de host ali).
  if (process.env.NODE_ENV !== "production") return caminho;
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\//.test(base) ? base + caminho : caminho;
}
