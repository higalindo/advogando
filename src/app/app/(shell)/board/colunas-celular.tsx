"use client";
/**
 * Celular: fileira de atalhos das colunas do quadro, com a contagem de cada uma.
 * Tocar leva o carrossel até a coluna; o quadro continua o mesmo (arrastar de lado e os botões de mover seguem valendo).
 * A fileira quebra de linha em vez de rolar de lado, para nenhuma coluna ficar escondida.
 */
import { useEffect, useState } from "react";

export function ColunasCelular({ colunas }: { colunas: { id: string; label: string; count: number }[] }) {

  const [atual, setAtual] = useState<string | null>(colunas[0]?.id ?? null);
  const ids = colunas.map((c) => c.id).join("|");

  // acompanha a rolagem do carrossel: a coluna mais perto da borda esquerda fica marcada
  useEffect(() => {
    const lista = ids ? ids.split("|") : [];
    const primeira = lista.length ? document.getElementById(lista[0]) : null;
    const faixa = primeira?.parentElement;
    if (!faixa) return;
    let quadro = 0;
    const medir = () => {
      quadro = 0;
      const borda = faixa.getBoundingClientRect().left;
      let melhor: string | null = null, menor = Infinity;
      for (const id of lista) {
        const el = document.getElementById(id);
        if (!el) continue;
        const dist = Math.abs(el.getBoundingClientRect().left - borda);
        if (dist < menor) { menor = dist; melhor = id; }
      }
      // no fim da rolagem a última coluna não chega à borda: vale a última
      if (faixa.scrollLeft > 0 && faixa.scrollLeft + faixa.clientWidth >= faixa.scrollWidth - 2) melhor = lista[lista.length - 1];
      if (melhor) setAtual(melhor);
    };
    const aoRolar = () => { if (!quadro) quadro = requestAnimationFrame(medir); };
    medir();
    faixa.addEventListener("scroll", aoRolar, { passive: true });
    return () => { faixa.removeEventListener("scroll", aoRolar); if (quadro) cancelAnimationFrame(quadro); };
  }, [ids]);

  if (colunas.length < 2) return null;

  const ir = (id: string) => {
    const el = document.getElementById(id);
    const faixa = el?.parentElement;
    if (!el || !faixa) return;
    const calmo = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // rola só o carrossel, de lado (scrollIntoView também rolaria a página quando a coluna é mais alta que a tela)
    const alvo = faixa.scrollLeft + el.getBoundingClientRect().left - faixa.getBoundingClientRect().left;
    faixa.scrollTo({ left: Math.max(0, alvo), behavior: calmo ? "auto" : "smooth" });
    setAtual(id);
  };

  return (
    <nav aria-label="Ir para a coluna" className="mb-3 flex flex-wrap gap-1.5 sm:hidden">
      {colunas.map((c) => {
        const on = c.id === atual;
        return (
          <button key={c.id} type="button" onClick={() => ir(c.id)} aria-current={on ? "true" : undefined}
            className={`inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-full border px-3 text-small transition-quick ${on ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2"}`}>
            <span className="truncate">{c.label}</span>
            <span className={`shrink-0 font-mono text-caption tabular-nums ${on ? "text-sheet/80" : "text-muted"}`}>{c.count}<span className="sr-only"> {c.count === 1 ? "item" : "itens"}</span></span>
          </button>
        );
      })}
    </nav>
  );
}
