"use client";
import { useEffect, useId, useRef } from "react";
import { createRoot } from "react-dom/client";
import { montarOpcoes, type OpcoesConfirmar } from "@/lib/confirmar-opcoes";

/**
 * Pergunta de confirmação com o visual do app (no lugar do window.confirm do navegador), no desktop e no celular
 * (no celular abre como folha no rodapé, com botões grandes).
 * Uso: `if (!(await confirmar("Excluir o fluxo X? As tarefas continuam no Board."))) return;`
 * Com texto simples, a 1ª frase (até o "?") vira o título e o resto vira a explicação; o botão principal usa o verbo
 * do início ("Excluir", "Gerar"…), e ações destrutivas ficam em vermelho. Tudo pode ser passado explicitamente.
 * Monta num nó próprio do <body> e desmonta ao responder; devolve o foco a quem tinha. Esc e clique fora = Cancelar.
 */
export type { OpcoesConfirmar };

let aberta: Promise<boolean> | null = null;

export function confirmar(entrada: string | OpcoesConfirmar): Promise<boolean> {
  if (typeof document === "undefined") return Promise.resolve(false);
  // Já há uma pergunta aberta (clique duplo): devolve a mesma, sem empilhar outro diálogo.
  if (aberta) return aberta;
  const opcoes = montarOpcoes(entrada);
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
    root.render(<ConfirmarDialog {...opcoes} onResposta={responder} />);
  }).finally(() => { aberta = null; });
  return aberta;
}

/** Aviso com o visual do app (no lugar do window.alert). */
export async function avisar(entrada: string | Omit<OpcoesConfirmar, "soAviso">): Promise<void> {
  const o = typeof entrada === "string" ? { titulo: entrada } : entrada;
  await confirmar({ ok: "Entendi", ...o, soAviso: true, perigo: false });
}

function ConfirmarDialog({ titulo, texto, ok = "Continuar", cancelar = "Cancelar", perigo, soAviso, onResposta }: OpcoesConfirmar & {
  onResposta: (sim: boolean) => void;
}) {
  const id = useId();
  const caixa = useRef<HTMLDivElement>(null);
  const principal = useRef<HTMLButtonElement>(null);
  const voltar = useRef<HTMLButtonElement>(null);
  const resp = useRef(onResposta);
  resp.current = onResposta;

  useEffect(() => {
    // Foco: em ação destrutiva começa no "Cancelar" (Enter não apaga sem querer); nas demais, no botão principal.
    (perigo && voltar.current ? voltar.current : principal.current)?.focus();
    const travaRolagem = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Captura: o Esc fecha só esta pergunta, não a gaveta ou o formulário que está por baixo.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); resp.current(false); return; }
      if (e.key !== "Tab" || !caixa.current) return;
      const f = caixa.current.querySelectorAll<HTMLElement>("button");
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); e.stopPropagation(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); e.stopPropagation(); first.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); document.body.style.overflow = travaRolagem; };
  }, [perigo]);

  const corPrincipal = perigo ? "btn bg-danger text-on-danger hover:bg-danger/90" : "btn-primary";
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-scrim sm:items-start sm:p-4 sm:pt-[18vh]" onClick={() => resp.current(false)}>
      <div ref={caixa} role="alertdialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={texto ? `${id}-d` : undefined}
        className="app-pop card w-full rounded-b-none p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-overlay sm:max-w-[440px] sm:rounded-b-[inherit] sm:p-6"
        onClick={(e) => e.stopPropagation()}>
        <h2 id={`${id}-t`} className="text-title-3 text-ink">{titulo}</h2>
        {texto && <p id={`${id}-d`} className="mt-1.5 whitespace-pre-line text-body text-ink-2">{texto}</p>}
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
          {!soAviso && (
            <button ref={voltar} type="button" className="btn-ghost w-full justify-center sm:w-auto" onClick={() => resp.current(false)}>{cancelar}</button>
          )}
          <button ref={principal} type="button" className={`${corPrincipal} w-full justify-center sm:w-auto`} onClick={() => resp.current(true)}>{ok}</button>
        </div>
      </div>
    </div>
  );
}
