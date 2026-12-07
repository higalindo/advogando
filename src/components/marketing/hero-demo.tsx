"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Sparkles, FileText, CalendarCheck2, Pause, Play } from "lucide-react";
import { DEMO } from "./demo-data";

/**
 * Cartão animado do hero: percorre sozinho as 4 etapas (publicação → resumo da IA → prazo sugerido → confirmação),
 * no mesmo vocabulário do painel do cadastro (barra de progresso por etapa, marca-texto, cursor, carimbo).
 * A etapa avança quando a barra termina (animationend): com o mouse em cima ou com foco a barra pausa e a etapa
 * espera junto. Tem botão visível de pausar (WCAG 2.2.2); escolher uma etapa também para a animação. Enquanto anda
 * sozinho, o painel não é anunciado (aria-live="off"). Com "reduzir movimento" não avança sozinho.
 * A altura do palco é fixa (min-h): trocar de etapa não empurra o resto da página (sem CLS).
 * Dados fictícios (mesmo exemplo de demo-data.ts).
 */
const ETAPAS = ["Publicação", "IA lê e resume", "Prazo sugerido", "Você confirma"] as const;
const DURACAO = 3400;
const PARTES = "Construtora Horizonte Ltda. x Banco Exemplo S.A.";

export function HeroDemo() {
  const [i, setI] = useState(0);
  const [pausado, setPausado] = useState(false);
  // Parada pelo usuário (botão de pausa ou clique numa etapa). Só então o painel vira região viva.
  const [parado, setParado] = useState(false);
  const [semMovimento, setSemMovimento] = useState(false);
  // A barra só começa depois da hidratação: assim o animationend nunca se perde antes de o React ouvir.
  const [montado, setMontado] = useState(false);
  // Começa como true: o hero está na tela no carregamento; o observador corrige se não estiver.
  const [naTela, setNaTela] = useState(true);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMontado(true);
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setSemMovimento(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    // Fora da tela, a barra fica parada e a etapa espera (como na FlowDemo): sem re-render nem mutações à toa.
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) return () => mq.removeEventListener("change", sync);
    const io = new IntersectionObserver(([e]) => setNaTela(e.isIntersecting));
    io.observe(el);
    return () => { io.disconnect(); mq.removeEventListener("change", sync); };
  }, []);

  const anda = montado && !parado && !semMovimento;
  const duracao = i === ETAPAS.length - 1 ? DURACAO + 1400 : DURACAO;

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
            <Painel
              key="p0"
              icone={<FileText className="size-3.5" aria-hidden />}
              rotulo="Publicação no DJEN"
              extra={
                <span className="ml-auto inline-flex items-center gap-1.5 text-caption font-medium normal-case tracking-normal text-brand-700">
                  <span aria-hidden className="relative size-1.5 rounded-full bg-brand">
                    <span className="sx-radar absolute inset-0 rounded-full border border-brand" />
                  </span>
                  nova
                </span>
              }
            >
              <p className="text-document border-l-2 border-line pl-4 text-ink-2">
                {DEMO.textoAntes}<mark className="hl-prazo sx-marca" style={{ animationDelay: "550ms" }}>{DEMO.trecho}</mark>{DEMO.textoCurto}
              </p>
            </Painel>
          )}
          {i === 1 && (
            <Painel key="p1" icone={<Sparkles className="sx-pop size-3.5" aria-hidden />} rotulo="Resumo da IA">
              <p className="sx-entra font-display text-[1.1875rem] leading-[1.625rem] font-semibold text-ink" style={{ animationDelay: "150ms" }}>{DEMO.resumoCurto}</p>
              <p className="sx-entra mt-2 text-small text-muted" style={{ animationDelay: "450ms" }}>
                <span className="sx-cursor">Providência: {DEMO.providenciaCurta}</span>
              </p>
            </Painel>
          )}
          {i === 2 && (
            <Painel key="p2" destaque="pendente" rotulo="Prazo sugerido">
              <p className="sx-pop origin-left font-display text-[2.5rem] leading-none font-semibold tabular-nums text-ink" style={{ animationDelay: "120ms" }}>{DEMO.fatal}</p>
              <p className="sx-entra mt-2 text-small text-ink-2" style={{ animationDelay: "380ms" }}>Réplica: 15 dias úteis a partir de 01/12, pulando a suspensão de fim de ano (CPC, art. 220).</p>
            </Painel>
          )}
          {i === 3 && (
            <Painel key="p3" destaque="ok" icone={<Check className="size-3.5" aria-hidden />} rotulo="Prazo confirmado">
              <p className="flex items-center gap-3 font-display text-[2.5rem] leading-none font-semibold tabular-nums text-ink">
                {DEMO.fatal}
                <span aria-hidden className="sx-carimbo inline-grid size-9 place-items-center rounded-full border-2 border-brand text-brand-700" style={{ animationDelay: "260ms" }}><Check className="size-4" strokeWidth={2.5} /></span>
              </p>
              <p className="sx-entra mt-2 flex items-center gap-1.5 text-small text-ink-2" style={{ animationDelay: "520ms" }}>
                <CalendarCheck2 className="size-4 text-brand-700" aria-hidden /> Na Agenda e no Board · meta interna {DEMO.meta.slice(0, 5)}
              </p>
            </Painel>
          )}
        </div>

        <div className="mt-6 grid grid-cols-4 gap-2" role="group" aria-label="Etapas do exemplo">
          {ETAPAS.map((e, n) => {
            const atual = n === i;
            const correndo = atual && anda;
            return (
              <button
                key={e}
                type="button"
                aria-current={atual ? "step" : undefined}
                onClick={() => { setI(n); setParado(true); }}
                className="group text-left focus-visible:outline-none"
              >
                <span className="block h-[3px] overflow-hidden rounded-full bg-line">
                  <span
                    key={atual ? `ativo-${i}` : "x"}
                    className={`block h-full origin-left rounded-full bg-ink ${correndo ? `sx-barra ${pausado || !naTela ? "sx-pausa" : ""}` : n < i || (atual && montado) ? "" : "scale-x-0"}`}
                    style={correndo ? { animationDuration: `${duracao}ms` } : undefined}
                    onAnimationEnd={correndo ? (ev) => { if (ev.animationName === "sx-barra") setI((x) => (x + 1) % ETAPAS.length); } : undefined}
                  />
                </span>
                <span className={`mt-2 block text-[0.75rem] leading-tight font-medium transition-colors group-hover:text-ink group-focus-visible:underline ${atual ? "text-ink" : "text-muted"}`}>{e}</span>
              </button>
            );
          })}
        </div>
      </div>
      <figcaption className="mt-3 flex min-h-5 items-center justify-between gap-3 text-caption text-muted">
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

function Painel({ rotulo, icone, extra, destaque, children }: { rotulo: string; icone?: React.ReactNode; extra?: React.ReactNode; destaque?: "pendente" | "ok"; children: React.ReactNode }) {
  const caixa =
    destaque === "pendente" ? "rounded-[10px] border border-dashed border-warn/70 bg-warn-50 p-4" :
    destaque === "ok" ? "rounded-[10px] border border-brand-100 bg-brand-50 p-4" : "";
  const cor = destaque === "pendente" ? "text-warn-700" : "text-brand-700";
  return (
    <div className={`sx-entra ${caixa}`}>
      <p className={`mb-2 flex items-center gap-1.5 text-overline ${cor}`}>{icone}{rotulo}{extra}</p>
      {children}
    </div>
  );
}
