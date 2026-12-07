"use client";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { brl } from "@/components/app/financeiro/money";

/**
 * Número de destaque que conta até o valor na primeira exibição (versão do app do Contador do site,
 * src/components/marketing/contador.tsx — mesma ideia, regras de ferramenta de trabalho):
 *
 * - Rápido: 320 ms com desaceleração (o número "assenta"), uma vez por montagem.
 * - Nunca pisca: na carga completa da página (hidratação) o HTML do servidor já mostrou o valor final, então não anima;
 *   nas trocas de tela pelo app (montagem no cliente) o zero entra antes da pintura (useLayoutEffect).
 * - Só anima se o número estiver na tela ao montar; fora dela, fica parado no valor final (sem observer, nada a esperar).
 * - Sem CLS: o valor final (invisível) reserva a largura enquanto os intermediários passam por cima.
 * - Leitor de tela ouve sempre o valor final (os intermediários são aria-hidden).
 * - Com "reduzir movimento", não anima.
 *
 * `texto` é o valor final já formatado pelo servidor (evita qualquer diferença de formatação na hidratação);
 * `formato` diz como formatar os intermediários: inteiro ou reais (centavos, como brl()).
 */
const DURACAO = 320;
const nada = () => () => {};

export function NumeroQueConta({ valor, texto, formato = "inteiro", sufixo = "", className = "" }: {
  valor: number; texto?: string; formato?: "inteiro" | "brl"; sufixo?: string; className?: string;
}) {
  const fmt = (n: number) => (formato === "brl" ? brl(Math.round(n)) : String(Math.round(n))) + sufixo;
  const final = texto ?? fmt(valor);
  const ref = useRef<HTMLSpanElement>(null);
  // true só na renderização de hidratação (o React usa o "snapshot do servidor"); a 1ª renderização decide.
  const hidratando = useSyncExternalStore(nada, () => false, () => true);
  const naHidratacao = useRef(hidratando);
  const [atual, setAtual] = useState<string | null>(null);
  // Uma vez por montagem: se o valor mudar depois (ex.: revalidação após uma ação), troca direto, sem recontar do zero.
  const feito = useRef(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || feito.current || naHidratacao.current || !Number.isFinite(valor) || valor === 0) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = el.getBoundingClientRect();
    if (!(r.bottom > 0 && r.top < window.innerHeight)) return;
    feito.current = true;
    let terminou = false;
    setAtual(fmt(0));
    const t0 = performance.now();
    let raf = requestAnimationFrame(function passo(t) {
      const p = Math.min(1, (t - t0) / DURACAO);
      if (p >= 1) { terminou = true; setAtual(null); return; }
      setAtual(fmt(valor * (1 - Math.pow(1 - p, 3))));
      raf = requestAnimationFrame(passo);
    });
    return () => {
      cancelAnimationFrame(raf);
      setAtual(null);
      if (!terminou) feito.current = false; // interrompida (StrictMode, valor novo no meio): pode recomeçar
    };
    // fmt depende só de formato/sufixo (as outras dependências).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valor, formato, sufixo]);

  if (atual == null) return <span ref={ref} className={`tabular-nums ${className}`}>{final}</span>;
  return (
    <span ref={ref} className={className}>
      <span className="app-num" aria-hidden>
        <span className="invisible">{final}</span>
        <span>{atual}</span>
      </span>
      <span className="sr-only">{final}</span>
    </span>
  );
}
