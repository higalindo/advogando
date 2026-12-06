"use client";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Smartphone, X } from "lucide-react";

/**
 * "Instalar no celular": diálogo com o QR do endereço do app e o passo a passo de Android e iPhone.
 * O QR vem pronto do servidor (hoje/qr.tsx, o mesmo do "Leve com você"), sem código extra no navegador.
 */
export function InstalarCelular({ qr, url }: { qr: ReactNode; url: string }) {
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
            <div className="mt-3 flex flex-col items-center gap-2 sm:flex-row sm:items-start sm:gap-4">
              <div className="shrink-0">{qr}</div>
              <div className="text-sm text-ink-2">
                <p>Aponte a câmera do celular para o código. Ele abre o Advogando no navegador do telefone.</p>
                <p className="mono mt-2 break-all text-small text-muted">{url}</p>
              </div>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <section aria-label="Android">
                <h3 className="text-overline text-ink-2">Android (Chrome)</h3>
                <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-ink-2">
                  <li>Abra o endereço no Chrome e entre na sua conta.</li>
                  <li>Toque nos três pontos, no canto de cima.</li>
                  <li>Toque em “Instalar app” ou “Adicionar à tela inicial”.</li>
                </ol>
              </section>
              <section aria-label="iPhone">
                <h3 className="text-overline text-ink-2">iPhone (Safari)</h3>
                <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-ink-2">
                  <li>Abra o endereço no Safari e entre na sua conta.</li>
                  <li>Toque em Compartilhar (o quadrado com a seta).</li>
                  <li>Toque em “Adicionar à Tela de Início”.</li>
                  <li>Abra o app pelo ícone novo antes de ativar os avisos.</li>
                </ol>
              </section>
            </div>
            <div className="-mx-6 -mb-6 mt-5 flex flex-wrap justify-end gap-2 rounded-b-[14px] border-t border-line bg-sunken/50 px-6 py-4">
              <Link href="/app/notificacoes?aba=preferencias" className="btn-ghost" onClick={() => setAberto(false)}>Ativar avisos</Link>
              <button type="button" className="btn-primary" onClick={() => setAberto(false)}>Pronto</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
