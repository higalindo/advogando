import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/server";
import { SITE } from "@/lib/site";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

const firstIp = (v: string | null) => (v ?? "").split(",")[0].trim();

/**
 * IP do cliente. Na Vercel vale o IP informado pela própria plataforma (x-vercel-forwarded-for, depois
 * x-real-ip), que o cliente não consegue forjar. O primeiro item de x-forwarded-for só é usado fora da
 * Vercel (dev local ou outro proxy), pois ali o cliente pode mandar um valor inventado.
 */
export async function clientIp() {
  const h = await headers();
  if (process.env.VERCEL) {
    return firstIp(h.get("x-vercel-forwarded-for")) || firstIp(h.get("x-real-ip")) || "0.0.0.0";
  }
  return firstIp(h.get("x-forwarded-for")) || firstIp(h.get("x-real-ip")) || "0.0.0.0";
}

/**
 * Nomes de limite que bloqueiam quando o banco do rate limit falha (fluxos caros ou abusáveis:
 * envio de arquivos, entrada/cadastro/nova senha, criação de escritório/teste, chat com IA).
 */
const FAIL_CLOSED_PREFIXES = ["fin-upload:", "auth-", "onboarding", "chat"];
const isSensitive = (name: string) => FAIL_CLOSED_PREFIXES.some((p) => name.startsWith(p));

/** Rate limit no Postgres (função atômica), por IP. true = liberado. */
export async function rateLimit(name: string, max: number, windowSeconds: number, opts: { failClosed?: boolean } = {}) {
  return rateLimitKey(name, await clientIp(), max, windowSeconds, opts);
}

/**
 * Rate limit por uma chave qualquer (id do usuário, e-mail, IP). A chave vai em hash para o banco.
 * `failClosed`: se o banco falhar, bloqueia. Padrão: bloqueia para os nomes sensíveis
 * (FAIL_CLOSED_PREFIXES) e libera para os demais (não derruba o site se o rate limit falhar).
 */
export async function rateLimitKey(name: string, key: string, max: number, windowSeconds: number, opts: { failClosed?: boolean } = {}) {
  const failClosed = opts.failClosed ?? isSensitive(name);
  try {
    const { data, error } = await createAdminClient().rpc("hit_rate_limit", {
      p_bucket: `${name}:${sha256(key).slice(0, 24)}`, p_max: max, p_window_seconds: windowSeconds,
    });
    if (error) return !failClosed;
    return data === true;
  } catch {
    return !failClosed;
  }
}

/**
 * Usuário bloqueado pelo admin? Para rotas que usam auth.getUser() direto (sem requireUser).
 * Se a leitura falhar, trata como bloqueado (fail-closed).
 */
export async function isUserBlocked(userId: string): Promise<boolean> {
  const { data, error } = await createAdminClient().from("profiles").select("is_blocked").eq("id", userId).maybeSingle();
  if (error) return true;
  return !!data?.is_blocked;
}

/**
 * E-mail canônico para as regras anti-abuso do teste grátis: minúsculo e sem "+etiqueta";
 * no Gmail também sem pontos (fulano.silva@gmail.com = fulanosilva@gmail.com).
 */
export function canonicalEmail(email: string): string {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at < 1) return e;
  let local = e.slice(0, at).split("+")[0];
  let domain = e.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") local = local.replace(/\./g, "");
  return `${local || e.slice(0, at)}@${domain}`;
}

/** Valida "Authorization: Bearer CRON_SECRET" (Vercel Cron envia assim). */
export function isCronAuthorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  const got = req.headers.get("authorization") ?? "";
  if (!secret) return false;
  const a = Buffer.from(`Bearer ${secret}`), b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}

type HeaderGetter = { get(name: string): string | null };

/**
 * Regra pura da checagem de origem (testável sem o Next). Para métodos que alteram estado:
 *  1. Com Origin: o host precisa ser o do site (ou localhost fora de produção).
 *  2. Sem Origin: vale Sec-Fetch-Site "same-origin" ou "none" (digitado/favorito); outro valor recusa.
 *  3. Sem os dois (navegador antigo): vale o Referer da mesma origem; sem Referer, recusa.
 * GET/HEAD/OPTIONS não alteram estado e passam.
 */
export function origemConfere(h: HeaderGetter, opts: { method?: string; site?: string; production?: boolean; hosts?: (string | null | undefined)[] } = {}) {
  const method = (opts.method ?? "POST").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;
  const hostOk = (url: string) => {
    try {
      const host = new URL(url).host;
      if (opts.site && host === new URL(opts.site).host) return true;
      // O próprio host da requisição (domínio da Vercel, domínio de preview, domínio próprio): Origin igual ao host é mesma origem.
      if (opts.hosts?.some((x) => !!x && x.toLowerCase() === host.toLowerCase())) return true;
      return !opts.production && /^localhost(:\d+)?$/.test(host);
    } catch {
      return false;
    }
  };
  const origin = h.get("origin");
  if (origin) return hostOk(origin);
  const fetchSite = h.get("sec-fetch-site");
  if (fetchSite) return fetchSite === "same-origin" || fetchSite === "none";
  const referer = h.get("referer");
  return !!referer && hostOk(referer);
}

/** Host de uma URL ("https://app.advogando.io" → "app.advogando.io"); null se vazia ou inválida. */
export function hostDaUrl(url?: string | null) {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/**
 * Checagem de origem para POSTs vindos do navegador (defesa extra contra CSRF).
 * Só para rotas chamadas pelo próprio site: crons e webhooks NÃO usam (não mandam Origin).
 */
export async function sameOrigin(method = "POST") {
  const h = await headers();
  return origemConfere(h, {
    method,
    hosts: [
      h.get("x-forwarded-host")?.split(",")[0]?.trim(),
      h.get("host"),
      process.env.VERCEL_URL,
      process.env.VERCEL_BRANCH_URL,
      process.env.VERCEL_PROJECT_PRODUCTION_URL,
      // Painel em domínio próprio (ex.: app.advogando.io): fetch e server actions saem de lá.
      hostDaUrl(process.env.NEXT_PUBLIC_APP_URL),
    ],
    // Mesmo endereço usado no resto do site (NEXT_PUBLIC_SITE_URL, com o domínio oficial como padrão).
    site: SITE.url,
    production: process.env.NODE_ENV === "production",
  });
}
