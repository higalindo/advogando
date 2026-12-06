"use client";
import { useEffect, useId, useRef, useState } from "react";
import { InstalarPainel } from "@/components/app/instalar-painel";
import { Smartphone, X } from "lucide-react";

/**
 * "Instalar no celular": diálogo com o QR do endereço do app e o passo a passo de Android e iPhone
 * (o mesmo painel da gaveta de Primeiros passos e da aba Avisos, components/app/instalar-painel.tsx).
 */
export function InstalarCelular() {
  const [aberto, setAberto] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const titulo = useId();

  useEffect(() => {
    if (!aberto) return;
    caixa.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); setAberto(false); return; }
      if (e.key !== "Tab" || !caixa.current) return;
      const f = caixa.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])");
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); botao.current?.focus(); };
  }, [aberto]);

  return (
    <>
      <button ref={botao} type="button" className="btn-primary mt-3" aria-haspopup="dialog" onClick={() => setAberto(true)}>
        <Smartphone size={15} aria-hidden />Instalar no celular
      </button>
      {aberto && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/35 p-4 pt-[8vh] backdrop-blur-[2px]" onClick={() => setAberto(false)}>
          <div ref={caixa} role="dialog" aria-modal="true" aria-labelledby={titulo} className="w-full max-w-lg rounded-[14px] border border-line bg-sheet p-6 shadow-overlay" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id={titulo} className="text-title-3 text-ink">Instalar no celular</h2>
                <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">Ícone na tela e aviso de prazo no bolso.</p>
              </div>
              <button type="button" className="-mr-2 -mt-1 grid size-10 shrink-0 place-items-center rounded-lg text-muted transition-quick hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-brand" aria-label="Fechar" onClick={() => setAberto(false)}><X size={18} strokeWidth={1.5} aria-hidden /></button>
            </div>
            <div className="mt-4"><InstalarPainel onDone={() => setAberto(false)} /></div>
            <div className="-mx-6 -mb-6 mt-5 flex flex-wrap justify-end gap-2 rounded-b-[14px] border-t border-line bg-sunken/50 px-6 py-4">
              <button type="button" className="btn-primary" onClick={() => setAberto(false)}>Pronto</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
