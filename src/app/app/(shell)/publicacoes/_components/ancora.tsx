"use client";
import type { ReactNode } from "react";

/**
 * Link-âncora que abre o <details> de destino (ex.: "Ver como contei" → "Como contamos") e rola até ele.
 * Sem JavaScript, o href # ainda leva até a seção.
 */
export function AbrirAncora({ alvo, children, className = "btn-link text-small" }: { alvo: string; children: ReactNode; className?: string }) {
  return (
    <a href={`#${alvo}`} className={className} onClick={(e) => {
      const el = document.getElementById(alvo);
      if (!el) return;
      e.preventDefault();
      if (el instanceof HTMLDetailsElement) el.open = true;
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.querySelector<HTMLElement>("summary")?.focus({ preventScroll: true });
    }}>{children}</a>
  );
}
