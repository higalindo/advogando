"use client";
import { useEffect, useId, useRef } from "react";
import { createRoot } from "react-dom/client";

/**
 * Pergunta "Descartar o que você preencheu?" num diálogo do próprio app (no lugar do window.confirm).
 * Uso: `if (!(await confirmarDescarte())) return;`
 * Botões: "Continuar editando" (padrão, com o foco; Esc também) e "Descartar".
 * Monta o diálogo num nó próprio do <body> e desmonta ao responder; devolve o foco a quem tinha.
 */
let aberta: Promise<boolean> | null = null;

export function confirmarDescarte(opts?: { titulo?: string; texto?: string }): Promise<boolean> {
  if (typeof document === "undefined") return Promise.resolve(true);
  // Já há uma pergunta aberta (ex.: Esc repetido): devolve a mesma, sem empilhar outro diálogo.
  if (aberta) return aberta;
  aberta = new Promise<boolean>((resolve) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const antes = document.activeElement;
    const responder = (v: boolean) => {
      root.unmount();
      host.remove();
      if (antes instanceof HTMLElement && document.contains(antes)) antes.focus();
      resolve(v);
    };
    root.render(<DescartarDialog titulo={opts?.titulo} texto={opts?.texto} onResposta={responder} />);
  }).finally(() => { aberta = null; });
  return aberta;
}

export function DescartarDialog({ titulo = "Descartar o que você preencheu?", texto = "Se sair agora, o que foi digitado neste formulário se perde.", onResposta }: {
  titulo?: string; texto?: string; onResposta: (descartar: boolean) => void;
}) {
  const id = useId();
  const caixa = useRef<HTMLDivElement>(null);
  const continuar = useRef<HTMLButtonElement>(null);
  const resp = useRef(onResposta);
  resp.current = onResposta;

  useEffect(() => {
    continuar.current?.focus();
    // Captura: o Esc fecha só esta pergunta, não o formulário ou a gaveta que está por baixo.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); resp.current(false); return; }
      if (e.key !== "Tab" || !caixa.current) return;
      const f = caixa.current.querySelectorAll<HTMLElement>("button");
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); e.stopPropagation(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); e.stopPropagation(); first.focus(); }
    };
    // Na janela (captura): roda antes dos atalhos presos no document, que assim não recebem a tecla.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-ink/40 p-4 pt-[18vh]" onClick={() => resp.current(false)}>
      <div ref={caixa} role="alertdialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`}
        className="card w-full max-w-[420px] p-6 shadow-overlay" onClick={(e) => e.stopPropagation()}>
        <h2 id={`${id}-t`} className="text-title-3 text-ink">{titulo}</h2>
        <p id={`${id}-d`} className="mt-1.5 text-body text-ink-2">{texto}</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button ref={continuar} type="button" className="btn-ghost" onClick={() => resp.current(false)}>Continuar editando</button>
          <button type="button" className="btn bg-danger text-on-danger hover:bg-danger/90" onClick={() => resp.current(true)}>Descartar</button>
        </div>
      </div>
    </div>
  );
}
