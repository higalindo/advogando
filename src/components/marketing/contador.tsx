"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Número que conta de 0 até o valor quando aparece na tela (uma vez só).
 * O HTML do servidor já traz o valor final (SEO, sem JS). Fica inline (funciona dentro de .numero-brilho), com
 * algarismos tabulares. Se já estiver na tela quando o JS carregar, ou com "reduzir movimento", não anima.
 */
export function Contador({ valor, duracao = 1100, className = "" }: { valor: number; duracao?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [n, setN] = useState(valor);

  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight && r.bottom > 0) return;
    setN(0);
    let raf = 0;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const t0 = performance.now();
      const passo = (t: number) => {
        const p = Math.min(1, (t - t0) / duracao);
        setN(Math.round(valor * (1 - Math.pow(1 - p, 3))));
        if (p < 1) raf = requestAnimationFrame(passo);
      };
      raf = requestAnimationFrame(passo);
    }, { rootMargin: "0px 0px -10% 0px" });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); setN(valor); };
  }, [valor, duracao]);

  return (
    // O número que anima é só visual; leitor de tela ouve sempre o valor final (nunca "0" nem valores intermediários).
    <span ref={ref} className={`tabular-nums ${className}`}><span aria-hidden>{n}</span><span className="sr-only">{valor}</span></span>
  );
}
