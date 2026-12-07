"use client";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

/**
 * Janela modal da caixa de publicações: vai para o body (o detalhe é um @container), prende o Tab,
 * fecha com Esc ou clicando fora e devolve o foco a quem abriu.
 */
export function Modal({ titulo, sub, onClose, children, largura = "max-w-md", alerta = false }: {
  titulo: string; sub?: ReactNode; onClose: () => void; children: ReactNode; largura?: string;
  /** role="alertdialog" (confirmações) */
  alerta?: boolean;
}) {
  const uid = useId();
  const painel = useRef<HTMLDivElement>(null);
  const fechar = useRef(onClose);
  fechar.current = onClose;

  useEffect(() => {
    const antes = document.activeElement;
    const alvo = painel.current?.querySelector<HTMLElement>("[data-autofocus]")
      ?? painel.current?.querySelector<HTMLElement>("input:not([type=hidden]):not([disabled]), textarea, select, button:not([data-fechar])");
    alvo?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); fechar.current(); return; }
      if (e.key !== "Tab" || !painel.current) return;
      const f = [...painel.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')]
        .filter((el) => el.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (antes instanceof HTMLElement && document.contains(antes)) antes.focus();
    };
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-scrim p-4 pt-[8vh] backdrop-blur-[1px]" onClick={onClose}>
      <div ref={painel} role={alerta ? "alertdialog" : "dialog"} aria-modal="true" aria-labelledby={`${uid}-t`} aria-describedby={sub ? `${uid}-s` : undefined}
        className={`card mb-8 w-full ${largura} rounded-[20px] p-6 shadow-overlay`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={`${uid}-t`} className="text-title-3 text-ink">{titulo}</h2>
            {sub && <p id={`${uid}-s`} className="mt-1 text-small text-ink-2">{sub}</p>}
          </div>
          <button type="button" data-fechar className="btn-ghost size-11 shrink-0 p-0 sm:size-9" aria-label="Fechar" onClick={onClose}><X size={16} aria-hidden /></button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
