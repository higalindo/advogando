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
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/40 p-4 pt-[8vh]" onClick={() => setAberto(false)}>
          <div ref={caixa} role="dialog" aria-modal="true" aria-labelledby={titulo} className="card w-full max-w-lg p-5 shadow-[var(--shadow-pop)]" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 id={titulo} className="text-heading text-ink">Instalar no celular</h2>
              <button type="button" className="btn-ghost px-2 py-1" aria-label="Fechar" onClick={() => setAberto(false)}><X size={16} /></button>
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
                <h3 className="font-semibold">Android (Chrome)</h3>
                <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-ink-2">
                  <li>Abra o endereço no Chrome e entre na sua conta.</li>
                  <li>Toque nos três pontos, no canto de cima.</li>
                  <li>Toque em “Instalar app” ou “Adicionar à tela inicial”.</li>
                </ol>
              </section>
              <section aria-label="iPhone">
                <h3 className="font-semibold">iPhone (Safari)</h3>
                <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-ink-2">
                  <li>Abra o endereço no Safari e entre na sua conta.</li>
                  <li>Toque em Compartilhar (o quadrado com a seta).</li>
                  <li>Toque em “Adicionar à Tela de Início”.</li>
                  <li>Abra o app pelo ícone novo antes de ativar os avisos.</li>
                </ol>
              </section>
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Link href="/app/notificacoes?aba=preferencias" className="btn-ghost" onClick={() => setAberto(false)}>Ativar avisos</Link>
              <button type="button" className="btn-primary" onClick={() => setAberto(false)}>Pronto</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
