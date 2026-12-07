"use client";
import { confirmarDescarte } from "@/components/app/descartar";
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { useRouter } from "@/lib/nav-painel";
import { X } from "lucide-react";

const FOCAVEIS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Gaveta lateral do Board. O estado fica na URL (?card=, ?config=, ?etapas=), então
 * dá para compartilhar o link e o botão Voltar do navegador fecha.
 * Esc fecha (pergunta antes se houver um formulário com alterações não salvas: [data-dirty="true"]).
 */
export function CardDrawer({ title, eyebrow, closeHref, children }: { title: string; eyebrow?: string; closeHref: string; children: ReactNode }) {
  const router = useRouter();
  const panel = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    if (!panel.current?.querySelector('[data-dirty="true"]')) { router.replace(closeHref, { scroll: false }); return; }
    void confirmarDescarte({ titulo: "Descartar o que foi alterado e fechar?" }).then((sim) => { if (sim) router.replace(closeHref, { scroll: false }); });
  }, [router, closeHref]);

  useEffect(() => {
    const el = panel.current;
    const antes = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const alvo = el?.querySelector<HTMLElement>("[data-autofocus]") ?? el;
    alvo?.focus();
    const onKey = (e: KeyboardEvent) => {
      // Esc já tratado por uma lista, calendário ou popover aberto dentro da gaveta (preventDefault): fecha só ele
      if (e.key === "Escape") { if (e.defaultPrevented) return; e.preventDefault(); close(); return; }
      if (e.key !== "Tab" || !el) return;
      const itens = Array.from(el.querySelectorAll<HTMLElement>(FOCAVEIS)).filter((x) => x.offsetParent !== null);
      if (!itens.length) return;
      const first = itens[0], last = itens[itens.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      if (antes?.isConnected) antes.focus();
    };
  }, [close]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-scrim" onClick={close}>
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="gaveta-titulo"
        className="app-gaveta-dir flex h-full w-full max-w-xl flex-col border-l border-line bg-sheet shadow-overlay outline-none"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3 border-b border-line px-6 py-5">
          <div className="min-w-0 flex-1">
            {eyebrow && <p className="eyebrow">{eyebrow}</p>}
            <h2 id="gaveta-titulo" className="mt-0.5 break-words text-title-2 text-ink">{title}</h2>
          </div>
          <button type="button" className="btn-ghost size-11 shrink-0 p-0 sm:size-9" aria-label="Fechar" onClick={close}><X size={16} aria-hidden /></button>
        </div>
        <div className="relative min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>
  );
}
