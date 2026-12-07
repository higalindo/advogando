import "server-only";
import { headers } from "next/headers";
import { after } from "next/server";
import { alertarAdmins } from "@/lib/alerta-plataforma";
import { z } from "zod";
import { APP_URL } from "@/lib/site";
import { sameOrigin } from "@/lib/security";
import { conferirAltcha } from "@/lib/altcha";
import { MENSAGEM_ALTCHA, ALTCHA_PAYLOAD_MAX } from "@/lib/altcha-regras";
import { conferirLimiteAuth, type AcaoAuth } from "@/lib/auth-limite";
import { urlDeRetorno, type ViaRetorno } from "@/lib/cadastro";

/**
 * Partes comuns das server actions de /entrar (auth-actions.ts) e /comecar (../comecar/actions.ts):
 * origem do pedido, URL de retorno dos links de e-mail e a "porta" (origem + captcha ALTCHA + limites).
 * O Supabase Auth é chamado com o cliente de servidor (createClient de src/lib/supabase/server.ts), que grava a
 * sessão e o code_verifier (PKCE) nos cookies da resposta.
 */

export const campoAltcha = z.string().max(ALTCHA_PAYLOAD_MAX).nullish();
/** Token opcional do Cloudflare Turnstile (camada extra, só quando o captcha também está ligado no Supabase). */
export const campoTurnstile = z.string().max(4096).nullish();
/** Destino depois do link de e-mail (caminho interno; o safeNext dentro de urlDeRetorno descarta o resto). */
export const campoNext = z.string().max(2048).nullish();

/** Origem da página que fez o pedido (as server actions mandam Origin; sameOrigin já conferiu). */
async function origemDoPedido(): Promise<string> {
  const h = await headers();
  const origin = h.get("origin");
  if (origin) {
    try { return new URL(origin).origin; } catch { /* segue */ }
  }
  const host = h.get("x-forwarded-host")?.split(",")[0]?.trim() || h.get("host");
  const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  return host ? `${proto}://${host}` : APP_URL;
}

/** Mesma regra do retornoPara do navegador (auth-ui.tsx): host do app em produção; a própria origem em dev/preview. */
export async function retornoServidor(next: string | null | undefined, fallback?: string, via?: ViaRetorno) {
  return urlDeRetorno(await origemDoPedido(), process.env.NEXT_PUBLIC_APP_URL ? APP_URL : null, next, fallback, via);
}

/**
 * Porta de entrada de todo pedido de autenticação com e-mail: origem, captcha ALTCHA e limites por e-mail e IP.
 * O captcha vem ANTES dos limites: pedido sem prova de trabalho não gasta a cota do e-mail de ninguém.
 * Devolve a mensagem para a tela, ou null quando pode seguir.
 */
export async function porta(acao: AcaoAuth, email: string, altcha: string | null | undefined): Promise<string | null> {
  if (!(await sameOrigin())) return "Origem inválida. Recarregue a página.";
  const a = await conferirAltcha(altcha);
  if (!a.ok) return MENSAGEM_ALTCHA;
  return conferirLimiteAuth(acao, email);
}

/**
 * As chamadas ao Supabase Auth saem do servidor da Vercel: para o GoTrue, todo mundo tem o mesmo IP de saída, e o
 * limite por IP do painel (Auth › Rate Limits) vira um balde único para a plataforma inteira. Os limites por pessoa
 * e por IP de verdade são os do app (auth-limite.ts). Quando o Supabase responder 429 / over_*, avisa os admins
 * (no máximo 1 aviso a cada 6 h, pela deduplicação do alertarAdmins), para o bloqueio coletivo não passar
 * despercebido. Roda depois da resposta (after), sem atrasar a tela. Não registra e-mail nem senha.
 */
export function avisarLimiteSupabase(acao: AcaoAuth, erro: { status?: number; code?: string } | null | undefined) {
  if (!erro) return;
  const code = String(erro.code ?? "");
  if (erro.status !== 429 && !code.startsWith("over_")) return;
  try {
    after(() => alertarAdmins(
      "auth:429",
      "Supabase Auth recusando por limite (429)",
      `Ação: ${acao}. Código: ${code || erro.status}.\nComo as chamadas saem do servidor, o limite por IP do Supabase vale para todos juntos. `
        + "Confira e suba os limites em Supabase › Auth › Rate Limits (sign-in/sign-up, verify e envio de e-mail).",
    ));
  } catch { /* fora de requisição: ignora */ }
}
