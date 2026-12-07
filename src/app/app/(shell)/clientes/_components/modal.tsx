"use client";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { focusFirstField, isFormDirty } from "@/components/app/action";

/**
 * Pergunta do próprio app antes de descartar um formulário preenchido (no lugar do confirm do navegador).
 * "Continuar editando" vem com o foco; Esc também continua editando.
 */
export function ConfirmarDescarte({ open, onContinuar, onDescartar }: { open: boolean; onContinuar: () => void; onDescartar: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const continuar = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { d.showModal(); requestAnimationFrame(() => continuar.current?.focus()); }
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} role="alertdialog" aria-labelledby={titleId} aria-describedby={`${titleId}-d`}
      onCancel={(e) => { e.preventDefault(); onContinuar(); }}
      className="card m-auto w-[calc(100%-2rem)] max-w-[420px] p-6 text-left text-ink shadow-overlay backdrop:bg-scrim">
      {open && (
        <>
          <h2 id={titleId} className="text-title-3 text-ink">Descartar o que você preencheu?</h2>
          <p id={`${titleId}-d`} className="mt-1.5 text-body text-ink-2">O que foi digitado aqui ainda não foi salvo e se perde ao fechar.</p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button ref={continuar} type="button" className="btn-primary" onClick={onContinuar}>Continuar editando</button>
            <button type="button" className="btn-ghost border-danger/60 text-danger hover:bg-danger-50" onClick={onDescartar}>Descartar</button>
          </div>
        </>
      )}
    </dialog>
  );
}

export type ModalApi = {
  /** Fecha perguntando antes se houver algo preenchido (Cancelar, X, Esc). */
  fechar: () => void;
  /** Fecha sem perguntar (depois de salvar). */
  fecharJa: () => void;
};

/**
 * Janela modal centralizada (dialog nativo: foco preso, foco volta ao botão que abriu).
 * Esc, X, clique fora ou `fechar()` com formulário preenchido abrem a confirmação de descarte; vazio, fecha na hora.
 */
export function Modal({ open, onClose, title, sub, children, wide = false }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  sub?: ReactNode;
  children: (api: ModalApi) => ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [perguntar, setPerguntar] = useState(false);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // Foco no campo marcado com data-autofocus (ex.: Nome) ou no primeiro campo.
      requestAnimationFrame(() => {
        const alvo = body.current?.querySelector<HTMLElement>("[data-autofocus]");
        if (alvo) alvo.focus({ preventScroll: true }); else focusFirstField(body.current);
      });
    }
    if (!open && d.open) { d.close(); setPerguntar(false); }
  }, [open]);

  const fecharJa = useCallback(() => { setPerguntar(false); onClose(); }, [onClose]);
  const fechar = useCallback(() => {
    if (isFormDirty(body.current)) setPerguntar(true);
    else fecharJa();
  }, [fecharJa]);

  return (
    <dialog ref={ref} aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); if (!perguntar) fechar(); }}
      onClick={(e) => { if (e.target === ref.current) fechar(); }}
      className={`card m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto p-0 text-left text-ink shadow-overlay backdrop:bg-scrim ${wide ? "max-w-[720px]" : "max-w-[560px]"}`}>
      {open && (
        <div className="p-6 max-sm:p-5">
          <div className="mb-4 flex items-start gap-3">
            <div className="min-w-0">
              <h2 id={titleId} className="text-title-3 text-ink">{title}</h2>
              {sub ? <p className="mt-1 text-small text-ink-2">{sub}</p> : null}
            </div>
            <button type="button" className="-my-2 -mr-2 ml-auto grid size-11 shrink-0 place-items-center rounded-md text-muted hover:bg-sunken hover:text-ink sm:-my-1 sm:-mr-1.5 sm:size-9" aria-label="Fechar" onClick={fechar}><X size={18} aria-hidden /></button>
          </div>
          <div ref={body}>{children({ fechar, fecharJa })}</div>
        </div>
      )}
      <ConfirmarDescarte open={perguntar} onContinuar={() => setPerguntar(false)}
        onDescartar={() => { body.current?.querySelectorAll("form").forEach((f) => f.reset()); fecharJa(); }} />
    </dialog>
  );
}
