"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";

/**
 * Botão que abre um <dialog> modal (foco preso, Esc fecha, foco volta ao botão).
 * `children` recebe `close` para fechar depois de salvar.
 */
export function FinDialog({ trigger, title, children, triggerClass = "btn-ghost px-2.5 py-1.5 text-xs", wide = false, triggerLabel }: {
  trigger: ReactNode;
  title: string;
  children: (close: () => void) => ReactNode;
  triggerClass?: string;
  wide?: boolean;
  /** aria-label do botão quando `trigger` é só ícone. */
  triggerLabel?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const close = () => setOpen(false);
  return (
    <>
      <button type="button" className={triggerClass} aria-haspopup="dialog" aria-label={triggerLabel} onClick={() => setOpen(true)}>{trigger}</button>
      <dialog ref={ref} aria-labelledby={titleId} onClose={() => setOpen(false)}
        onClick={(e) => { if (e.target === ref.current) close(); }}
        className={`card m-auto w-[calc(100%-2rem)] p-0 text-left text-ink shadow-[var(--shadow-pop)] backdrop:bg-ink/40 ${wide ? "max-w-2xl" : "max-w-md"}`}>
        {open && (
          <div className="p-6">
            <div className="mb-4 flex items-start gap-3">
              <h2 id={titleId} className="text-heading text-ink">{title}</h2>
              <button type="button" className="-mr-1 ml-auto rounded-md p-1 text-muted hover:bg-sunken hover:text-ink" aria-label="Fechar" onClick={close}><X size={18} /></button>
            </div>
            {children(close)}
          </div>
        )}
      </dialog>
    </>
  );
}
