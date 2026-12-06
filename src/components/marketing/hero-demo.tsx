"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Sparkles, FileText, CalendarCheck2, Pause, Play } from "lucide-react";
import { DEMO } from "./demo-data";

/**
 * Cartão animado do hero: percorre sozinho as 4 etapas (publicação → resumo da IA → prazo sugerido → confirmação).
 * Pausa com o mouse em cima ou com foco, e tem botão visível de pausar (WCAG 2.2.2). As etapas também são botões;
 * escolher uma etapa também pausa a animação. Enquanto anda sozinho, o painel não é anunciado (aria-live="off"), para o leitor
 * de tela não ficar repetindo a demo. Com "reduzir movimento" não avança sozinho.
 * Dados fictícios (mesmo exemplo de demo-data.ts).
 */
const ETAPAS = ["Publicação", "IA lê e resume", "Prazo sugerido", "Você confirma"] as const;
const DURACAO = 3200;
const PARTES = "Construtora Horizonte Ltda. x Banco Exemplo S.A.";

export function HeroDemo() {
  const [i, setI] = useState(0);
  const [pausado, setPausado] = useState(false);
  // Parada pelo usuário (botão de pausa ou clique numa etapa). Só então o painel vira região viva.
  const [parado, setParado] = useState(false);
  const [semMovimento, setSemMovimento] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setSemMovimento(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (pausado || parado || semMovimento) return;
    const t = setTimeout(() => setI((n) => (n + 1) % ETAPAS.length), i === ETAPAS.length - 1 ? DURACAO + 1200 : DURACAO);
    return () => clearTimeout(t);
  }, [i, pausado, parado, semMovimento]);

  const anda = !pausado && !parado && !semMovimento;

  return (
    <figure className="relative min-w-0">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 -inset-y-10 -z-10 lg:-inset-x-4 lg:-inset-y-10 rounded-[3rem] bg-[radial-gradient(ellipse_at_70%_30%,color-mix(in_srgb,var(--color-brand)_10%,transparent),transparent_70%)]" />
      <div
        ref={ref}
        onMouseEnter={() => setPausado(true)}
        onMouseLeave={() => setPausado(false)}
        onFocus={() => setPausado(true)}
        onBlur={(e) => { if (!ref.current?.contains(e.relatedTarget as Node)) setPausado(false); }}
        className="rounded-[20px] border border-line bg-sheet p-6 shadow-landing sm:p-8"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="mono rounded-sm border border-tag-sky-line bg-tag-sky px-1.5 py-0.5 text-caption font-semibold text-tag-sky-ink">{DEMO.tribunal}</span>
          <span className="text-caption text-muted">Processo <span className="mono text-ink-2">{DEMO.processo}</span></span>
        </div>
        <p className="mt-3 font-display text-[1.1875rem] leading-[1.625rem] font-semibold text-ink">{PARTES}</p>

        <div className="relative mt-5 min-h-[9.5rem]" aria-live={parado || semMovimento ? "polite" : "off"}>
          {i === 0 && (
            <Painel key="p0" icone={<FileText className="size-3.5" aria-hidden />} rotulo="Publicação no DJEN">
              <p className="text-document border-l-2 border-line pl-4 text-ink-2">
                {DEMO.textoAntes}<mark className="hl-prazo">{DEMO.trecho}</mark>{DEMO.textoCurto}
              </p>
            </Painel>
          )}
          {i === 1 && (
            <Painel key="p1" icone={<Sparkles className="size-3.5" aria-hidden />} rotulo="Resumo da IA">
              <p className="font-display text-[1.1875rem] leading-[1.625rem] font-semibold text-ink">{DEMO.resumoCurto}</p>
              <p className="mt-2 text-small text-muted">Providência: {DEMO.providenciaCurta}</p>
            </Painel>
          )}
          {i === 2 && (
            <Painel key="p2" destaque="pendente" rotulo="Prazo sugerido">
              <p className="font-display text-[2.5rem] leading-none font-semibold tabular-nums text-ink">{DEMO.fatal}</p>
              <p className="mt-2 text-small text-ink-2">Réplica: 15 dias úteis a partir de 01/12, pulando a suspensão de fim de ano (CPC, art. 220).</p>
            </Painel>
          )}
          {i === 3 && (
            <Painel key="p3" destaque="ok" icone={<Check className="size-3.5" aria-hidden />} rotulo="Prazo confirmado">
              <p className="flex items-center gap-3 font-display text-[2.5rem] leading-none font-semibold tabular-nums text-ink">{DEMO.fatal}<span aria-hidden className="stamp-in inline-grid size-9 place-items-center rounded-full border-2 border-brand text-brand-700"><Check className="size-4" strokeWidth={2.5} /></span></p>
              <p className="mt-2 flex items-center gap-1.5 text-small text-ink-2">
                <CalendarCheck2 className="size-4 text-brand-700" aria-hidden /> Na Agenda e no Board · meta interna {DEMO.meta.slice(0, 5)}
              </p>
            </Painel>
          )}
        </div>

        <div className="mt-6 grid grid-cols-4 gap-2" role="group" aria-label="Etapas do exemplo">
          {ETAPAS.map((e, n) => (
            <button
              key={e}
              type="button"
              aria-current={n === i ? "step" : undefined}
              onClick={() => { setI(n); setParado(true); }}
              className="group text-left focus-visible:outline-none"
            >
              <span className="block h-[2px] overflow-hidden rounded-full bg-line">
                <span
                  key={n === i ? `ativo-${i}` : "x"}
                  className={`block h-full rounded-full bg-ink ${n < i ? "w-full" : n === i ? (anda ? "hero-demo-barra" : "w-full") : "w-0"}`}
                  style={n === i && anda ? { animationDuration: `${i === ETAPAS.length - 1 ? DURACAO + 1200 : DURACAO}ms` } : undefined}
                />
              </span>
              <span className={`mt-2 block text-[0.75rem] leading-tight font-medium transition-colors group-focus-visible:underline ${n === i ? "text-ink" : "text-muted"}`}>{e}</span>
            </button>
          ))}
        </div>
      </div>
      <figcaption className="mt-3 flex items-center justify-between gap-3 text-caption text-muted">
        {semMovimento ? <span /> : (
          <button
            type="button"
            onClick={() => setParado((p) => !p)}
            aria-pressed={parado}
            className="inline-flex items-center gap-1.5 rounded-sm text-ink-2 underline decoration-line-strong/40 underline-offset-4 hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            {parado ? <Play className="size-3.5" aria-hidden /> : <Pause className="size-3.5" aria-hidden />}
            {parado ? "Retomar animação" : "Pausar animação"}
          </button>
        )}
        <span>Exemplo com dados fictícios.</span>
      </figcaption>
    </figure>
  );
}

function Painel({ rotulo, icone, destaque, children }: { rotulo: string; icone?: React.ReactNode; destaque?: "pendente" | "ok"; children: React.ReactNode }) {
  const caixa =
    destaque === "pendente" ? "rounded-[10px] border border-dashed border-warn/70 bg-warn-50 p-4" :
    destaque === "ok" ? "rounded-[10px] border border-brand-100 bg-brand-50 p-4" : "";
  const cor = destaque === "pendente" ? "text-warn-700" : destaque === "ok" ? "text-brand-700" : "text-brand-700";
  return (
    <div className={`hero-demo-entra ${caixa}`}>
      <p className={`mb-2 flex items-center gap-1.5 text-overline ${cor}`}>{icone}{rotulo}</p>
      {children}
    </div>
  );
}
