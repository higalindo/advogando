"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Crosshair, Highlighter, TextSearch } from "lucide-react";
import { highlightDetalhado, HL_CATEGORIAS, HL_ROTULO } from "@/lib/highlight";

const EVT = "advogando:ver-trecho";

/** Pede ao texto integral para realçar e rolar até um trecho ("Ver no texto"). */
export function verNoTexto(trecho: string) {
  window.dispatchEvent(new CustomEvent<string>(EVT, { detail: trecho }));
}

/** Botão "Ver no texto" (item 95). */
export function VerNoTexto({ trecho, rotulo = "Ver no texto" }: { trecho: string; rotulo?: string }) {
  return (
    <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-info underline-offset-4 hover:underline"
      onClick={() => verNoTexto(trecho)}>
      <TextSearch size={13} aria-hidden />{rotulo}
    </button>
  );
}

/**
 * Texto integral (item 123): liga/desliga destaques, legenda com contagem por categoria,
 * "Ir para o prazo" e o trecho citado realçado quando alguém clica em "Ver no texto".
 */
export function TextoIntegral({ texto, tituloId }: { texto: string; tituloId: string }) {
  const [destaques, setDestaques] = useState(true);
  const [foco, setFoco] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const [pulo, setPulo] = useState(0);

  const r = useMemo(() => highlightDetalhado(texto, { destaques, foco }), [texto, destaques, foco]);

  useEffect(() => {
    const on = (e: Event) => {
      const t = (e as CustomEvent<string>).detail;
      if (typeof t !== "string" || !t.trim()) return;
      setFoco(t);
      seq.current++;
      setPulo(seq.current);
    };
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);

  // Depois de realçar, rola até o trecho e leva o foco para ele (leitores de tela leem o trecho)
  useEffect(() => {
    if (!pulo) return;
    const el = document.getElementById("pub-foco");
    if (el) {
      setAviso(null);
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      (el as HTMLElement).focus({ preventScroll: true });
    } else {
      setAviso("Não achamos esse trecho no texto. Confira a leitura manualmente.");
    }
  }, [pulo]);

  const irParaPrazo = () => {
    const el = caixa.current?.querySelector<HTMLElement>('mark[data-hl="prazo"]');
    if (!el) return;
    el.setAttribute("tabindex", "-1");
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
  };

  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-caption">
        <button type="button" className="btn-ghost px-2.5 py-1 text-small" aria-pressed={destaques} onClick={() => setDestaques((d) => !d)}>
          <Highlighter size={14} aria-hidden />{destaques ? "Destaques ligados" : "Destaques desligados"}
        </button>
        <button type="button" className="btn-ghost px-2.5 py-1 text-small" onClick={irParaPrazo} disabled={!destaques || r.contagem.prazo === 0}>
          <Crosshair size={14} aria-hidden />Ir para o prazo
        </button>
        <ul className="flex flex-wrap gap-1.5" aria-label="Legenda dos destaques">
          {HL_CATEGORIAS.map((c) => (
            <li key={c}><mark className={`hl-${c}`}>{HL_ROTULO[c]} <span className="mono tabular-nums">{r.contagem[c]}</span></mark></li>
          ))}
        </ul>
        {foco && (
          <button type="button" className="btn-link text-small" onClick={() => { setFoco(null); setAviso(null); }}>Tirar realce do trecho</button>
        )}
      </div>
      {aviso && <p role="status" className="mt-2 rounded-lg border border-warn/30 bg-warn-50 px-3 py-2 text-small text-ink">{aviso}</p>}
      {/* relative: os rótulos sr-only dos destaques (position: absolute) ficam presos à caixa; sem isso escapavam da
          rolagem interna e esticavam a página pelo comprimento do texto (sobrava tela vazia no fim, no celular). */}
      <div ref={caixa} tabIndex={0} aria-labelledby={tituloId} role="region"
        className="text-document relative mt-4 max-h-[65vh] overflow-y-auto rounded-lg border-t border-line pt-4 pr-2 text-ink outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-sheet [&_p]:mb-3.5 [&_p:last-child]:mb-0"
        dangerouslySetInnerHTML={{ __html: r.html || "<p>Sem texto disponível.</p>" }} />
    </>
  );
}
