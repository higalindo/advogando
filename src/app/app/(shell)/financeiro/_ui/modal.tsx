"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { Carimbo } from "@/components/app/bits";
import { focusFirstField, isFormDirty } from "@/components/app/action";

export type ModalApi = {
  /** Fecha depois de salvar (sem pedir confirmação) e mostra a mensagem ao lado do botão. */
  done: (msg?: string) => void;
  /** Fecha como o ✕: se houver algo preenchido, pergunta antes. */
  cancel: () => void;
};

/**
 * Formulário de criação em modal (<dialog>): Esc, ✕, Cancelar ou clique fora fecham.
 * Se algo foi preenchido, aparece a confirmação do próprio app (Continuar editando / Descartar),
 * em vez do confirm do navegador. Abre sozinho com `defaultOpen` (ex.: ?novo=1).
 * O conteúdo só existe com o modal aberto: fechar descarta o que foi digitado.
 */
export function FinModal({ label, title, intro, children, triggerClass = "btn-primary", defaultOpen = false, wide = true, icon = true }: {
  label: string;
  title: string;
  intro?: ReactNode;
  children: (api: ModalApi) => ReactNode;
  triggerClass?: string;
  defaultOpen?: boolean;
  wide?: boolean;
  icon?: boolean;
}) {
  const dlg = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const continuar = useRef<HTMLButtonElement>(null);
  const tocado = useRef(false);
  const [open, setOpen] = useState(defaultOpen);
  const [confirmando, setConfirmando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const titleId = useId(), confirmId = useId();

  useEffect(() => {
    const d = dlg.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      requestAnimationFrame(() => focusFirstField(body.current));
    }
    if (!open && d.open) d.close();
  }, [open]);

  useEffect(() => { if (confirmando) continuar.current?.focus(); }, [confirmando]);

  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 6000);
    return () => clearTimeout(t);
  }, [aviso]);

  // Sair da página com o modal preenchido: o navegador pergunta.
  useEffect(() => {
    if (!open) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (tocado.current || isFormDirty(body.current)) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [open]);

  const fecharDeVez = () => {
    tocado.current = false;
    setConfirmando(false);
    setOpen(false);
    requestAnimationFrame(() => botao.current?.focus());
  };
  const pedirFechar = () => {
    if (confirmando) { setConfirmando(false); return; }
    if (tocado.current || isFormDirty(body.current)) setConfirmando(true);
    else fecharDeVez();
  };
  const api: ModalApi = {
    done: (msg) => { fecharDeVez(); if (msg) setAviso(msg); },
    cancel: pedirFechar,
  };

  return (
    <>
      <span className="inline-flex flex-wrap items-center gap-2">
        <button ref={botao} type="button" className={triggerClass} aria-haspopup="dialog" onClick={() => { setAviso(null); setOpen(true); }}>
          {icon && <Plus size={16} aria-hidden className="shrink-0" />}{label}
        </button>
        {aviso && <span role="status"><Carimbo>{aviso}</Carimbo></span>}
      </span>
      <dialog ref={dlg} aria-labelledby={titleId} aria-modal="true"
        onCancel={(e) => { e.preventDefault(); pedirFechar(); }}
        onClick={(e) => { if (e.target === dlg.current) pedirFechar(); }}
        className={`card m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-visible p-0 text-left text-ink shadow-overlay backdrop:bg-scrim ${wide ? "max-w-[720px]" : "max-w-[480px]"}`}>
        {open && (
          <div className="relative">
            <div className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-6">
              <div className="mb-4 flex items-start gap-3">
                <div className="min-w-0">
                  <h2 id={titleId} className="text-title-3 text-ink">{title}</h2>
                  {intro && <p className="mt-1 text-small text-ink-2">{intro}</p>}
                </div>
                <button type="button" className="-my-2 -mr-2 ml-auto grid size-11 shrink-0 place-items-center rounded-md text-muted hover:bg-sunken hover:text-ink sm:-my-1 sm:-mr-1.5 sm:size-9" aria-label="Fechar" onClick={pedirFechar}><X size={18} aria-hidden /></button>
              </div>
              <div ref={body} inert={confirmando || undefined}
                onInput={() => { tocado.current = true; }}
                onMouseDownCapture={(e) => { if ((e.target as HTMLElement).closest("[role=option]")) tocado.current = true; }}
                onResetCapture={() => { tocado.current = false; }}>
                {children(api)}
              </div>
            </div>
            {confirmando && (
              <div className="absolute inset-0 z-40 grid place-items-center rounded-[14px] bg-scrim p-4">
                <div role="alertdialog" aria-modal="true" aria-labelledby={confirmId} className="card w-full max-w-sm p-5 shadow-overlay"
                  onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setConfirmando(false); } }}>
                  <p id={confirmId} className="text-heading text-ink">Descartar o que foi preenchido?</p>
                  <p className="mt-1 text-small text-ink-2">O que você digitou neste formulário não foi salvo.</p>
                  <div className="mt-4 flex flex-wrap justify-end gap-2">
                    <button ref={continuar} type="button" className="btn-ghost" onClick={() => setConfirmando(false)}>Continuar editando</button>
                    <button type="button" className="btn-primary" onClick={fecharDeVez}>Descartar</button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </dialog>
    </>
  );
}
