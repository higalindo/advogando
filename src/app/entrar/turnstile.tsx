"use client";
import { useEffect, useRef } from "react";

/**
 * Captcha Cloudflare Turnstile (opcional). Só aparece quando NEXT_PUBLIC_TURNSTILE_SITE_KEY existe.
 * O token vai como `captchaToken` para o Supabase Auth, que confere com a chave secreta cadastrada
 * no painel (Authentication > Attack Protection). Cada token vale para um único pedido.
 */
export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id?: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window { turnstile?: TurnstileApi }
}

let loader: Promise<void> | null = null;
function loadTurnstile(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!loader) {
    loader = new Promise<void>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { loader = null; reject(new Error("turnstile")); };
      document.head.appendChild(s);
    });
  }
  return loader;
}

export function Turnstile({ onToken, resetKey, onError }: { onToken: (token: string | null) => void; resetKey: number; onError?: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const cb = useRef({ onToken, onError });
  cb.current = { onToken, onError };

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let alive = true;
    loadTurnstile().then(() => {
      if (!alive || !box.current || !window.turnstile) return;
      widget.current = window.turnstile.render(box.current, {
        sitekey: TURNSTILE_SITE_KEY,
        language: "pt-br",
        callback: (t: string) => cb.current.onToken(t),
        "expired-callback": () => cb.current.onToken(null),
        "error-callback": () => { cb.current.onToken(null); cb.current.onError?.(); },
      });
    }).catch(() => { cb.current.onToken(null); cb.current.onError?.(); });
    return () => {
      alive = false;
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, []);

  useEffect(() => {
    if (!resetKey || !widget.current || !window.turnstile) return;
    window.turnstile.reset(widget.current);
    cb.current.onToken(null);
  }, [resetKey]);

  if (!TURNSTILE_SITE_KEY) return null;
  return <div ref={box} className="mt-4 flex min-h-[65px] justify-center" aria-label="Verificação anti-robô" />;
}
