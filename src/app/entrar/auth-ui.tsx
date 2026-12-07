"use client";
import { APP_URL } from "@/lib/site";
import { urlDeRetorno, type ViaRetorno } from "@/lib/cadastro";

/** Partes comuns de /entrar e /comecar (só no navegador). */

const TIMEOUT_MS = 25_000;

/** Corta pedidos que ficam pendurados (rede ruim) para o botão não ficar preso. */
export function comPrazo<T>(p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timeout")), TIMEOUT_MS))]);
}

/**
 * Limite do app (por e-mail e IP) pela rota /auth/limite. As telas não usam mais: as server actions
 * (auth-actions.ts e ../comecar/actions.ts) aplicam os mesmos limites. Fica para eventuais chamadas antigas.
 */
export async function liberarPedido(action: "password" | "signup" | "reset" | "resend", email: string): Promise<string | null> {
  try {
    const r = await fetch("/auth/limite", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, email }) });
    if (r.ok) return null;
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    return j.error ?? "Não foi possível continuar. Tente de novo.";
  } catch {
    return "Sem conexão. Confira sua internet e tente de novo.";
  }
}

/** URL de retorno (Google e links de e-mail) no host do app. Links de e-mail passam via="email". */
export const retornoPara = (next: string, fallback?: string, via?: ViaRetorno) =>
  urlDeRetorno(window.location.origin, process.env.NEXT_PUBLIC_APP_URL ? APP_URL : null, next, fallback, via);

/** Cookie simples deste navegador (marcador do "Esqueci a senha", lido no /auth/callback). */
export function gravarCookie(nome: string, valor: string, segundos: number) {
  const seguro = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${nome}=${encodeURIComponent(valor)}; path=/; max-age=${segundos}; samesite=lax${seguro}`;
}

export function GoogleIcon() {
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
  );
}

/** Separador "ou" entre o Google e o e-mail. */
export function Ou() {
  return <p aria-hidden className="flex items-center gap-3 text-caption text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">ou</p>;
}
