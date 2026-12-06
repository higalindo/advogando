"use client";
import { useEffect, useRef, useState } from "react";
import { SITE } from "@/lib/site";

/**
 * Celular com a tela de bloqueio recebendo avisos do app, um de cada vez, quando a seção aparece na tela.
 * Com "reduzir movimento" os avisos aparecem todos de uma vez. Dados fictícios.
 */
const AVISOS = [
  { quando: "agora", titulo: "Construtora Horizonte x Banco Exemplo", texto: "Contestação em 15 dias úteis · prazo sugerido 21/01" },
  { quando: "07:12", titulo: "Marina Teixeira x Viação Exemplo", texto: "Audiência de instrução marcada para 15/12, às 14h." },
  { quando: "ontem", titulo: "Paulo Andrade x Município Exemplo", texto: "Juntada de documento. Só ciência, sem prazo." },
] as const;

export function PhoneAlerts() {
  const ref = useRef<HTMLDivElement>(null);
  const [visivel, setVisivel] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) { setVisivel(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setVisivel(true); io.disconnect(); } }, { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <figure className="mx-auto w-full max-w-[20rem]">
      <div ref={ref} className="relative">
        <div aria-hidden className="pointer-events-none absolute -inset-16 -z-10 rounded-full bg-[radial-gradient(circle,rgb(14_159_142/0.32),transparent_62%)] blur-3xl" />
        <div className="rounded-[2.75rem] border border-white/15 bg-[#0a101c] p-2.5 shadow-[0_2px_0_0_rgb(255_255_255/0.06)_inset,0_48px_96px_-32px_rgb(0_0_0/0.75)] ring-1 ring-black/40">
          <div className="relative overflow-hidden rounded-[2.2rem] bg-[radial-gradient(120%_70%_at_50%_0%,#16423d_0%,#0f1a2b_55%,#101828_100%)] px-4 pb-6 pt-4" style={{ aspectRatio: "9 / 18.5" }}>
            <div aria-hidden className="mx-auto h-6 w-24 rounded-full bg-black/80" />
            <p className="mt-6 text-center text-[0.8125rem] font-medium text-white/75">segunda-feira, 30 de novembro</p>
            <p className="text-center font-display text-[3.75rem] leading-none font-semibold tracking-tight text-white tabular-nums">08:04</p>

            <ul className="absolute inset-x-3 bottom-5 space-y-2" aria-label="Avisos de exemplo">
              {AVISOS.map((a, n) => (
                <li
                  key={a.titulo}
                  className={`rounded-[14px] border border-white/40 bg-on-primary/95 px-3 py-2.5 text-ink shadow-[0_8px_24px_-8px_rgb(0_0_0/0.45)] backdrop-blur ${visivel ? "phone-alert-entra" : "opacity-0"}`}
                  style={visivel ? { animationDelay: `${n * 650}ms` } : undefined}
                >
                  <div className="flex items-center gap-2">
                    <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-md bg-brand font-display text-[0.6875rem] font-semibold text-on-brand">A</span>
                    <span className="text-[0.6875rem] font-semibold tracking-[0.08em] text-ink-2 uppercase">{SITE.name}</span>
                    <span className="ml-auto text-[0.6875rem] text-muted">{a.quando}</span>
                  </div>
                  <p className="mt-1 text-[0.8125rem] leading-snug font-semibold">{a.titulo}</p>
                  <p className="text-[0.75rem] leading-snug text-ink-2">{a.texto}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
      <figcaption className="mt-4 text-center text-caption text-white/60">Exemplo com dados fictícios.</figcaption>
    </figure>
  );
}
