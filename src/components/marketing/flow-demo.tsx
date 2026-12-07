"use client";
import { useEffect, useRef, useState } from "react";
import { FileText, Sparkles, CalendarCheck2, ArrowRight, Pause, Play, RotateCcw } from "lucide-react";
import { DEMO } from "./demo-data";

const TABS = [
  { id: "publicacao", label: "1. A publicação chega", icon: FileText },
  { id: "resumo", label: "2. A IA resume", icon: Sparkles },
  { id: "prazo", label: "3. O prazo vem com a conta", icon: CalendarCheck2 },
] as const;

/** Tempo de leitura de cada etapa quando a demonstração anda sozinha. */
const DURACAO = 7000;

/** Nota lateral de cada etapa: título curto em negrito + uma frase. */
function Nota({ t, children, atraso }: { t: string; children: React.ReactNode; atraso: number }) {
  return (
    <div className="sx-entra rv-espera" style={{ animationDelay: `${atraso}ms` }}>
      <p className="text-ui font-semibold text-ink">{t}</p>
      <p className="mt-1 text-small text-ink-2">{children}</p>
    </div>
  );
}

/**
 * Demonstração do fluxo publicação → resumo → prazo, com abas acessíveis (setas do teclado).
 * Como o painel do cadastro: quando aparece na tela, as etapas avançam sozinhas, com uma barra de progresso
 * em cada aba (uma passada só, termina no prazo). Pausa com o mouse em cima ou com foco; tem botão de pausar
 * e de ver de novo (WCAG 2.2.2). Quem clica numa aba assume o controle e a demonstração para.
 * Com "reduzir movimento" não anda sozinha. Os painéis ficam empilhados (altura do maior) e o rodapé tem altura fixa (sem CLS).
 */
export function FlowDemo() {
  const [active, setActive] = useState(0);
  const [auto, setAuto] = useState(true);
  const [pausado, setPausado] = useState(false);
  const [parado, setParado] = useState(false);
  const [naTela, setNaTela] = useState(false);
  const [semMov, setSemMov] = useState(false);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const caixa = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setSemMov(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    const el = caixa.current;
    if (!el || !("IntersectionObserver" in window)) return () => mq.removeEventListener("change", sync);
    const io = new IntersectionObserver(([e]) => setNaTela(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => { io.disconnect(); mq.removeEventListener("change", sync); };
  }, []);

  const ultima = TABS.length - 1;
  const anda = auto && !semMov && !parado && active <= ultima;
  // Fora da tela, a barra fica parada (e a etapa espera), como com o mouse em cima.
  const congelado = pausado || !naTela;

  function assume(n: number) {
    setAuto(false);
    setActive(n);
  }

  function avanca() {
    if (active >= ultima) setAuto(false);
    else setActive((a) => a + 1);
  }

  function onKey(e: React.KeyboardEvent, i: number) {
    let n = i;
    if (e.key === "ArrowRight") n = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") n = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = TABS.length - 1;
    else return;
    e.preventDefault();
    assume(n);
    refs.current[n]?.focus();
  }

  const aside = "space-y-5 lg:border-l lg:border-line lg:pl-6";
  const estado: "andando" | "pausado" | "fim" | "livre" =
    semMov ? "livre" : anda ? "andando" : parado && auto ? "pausado" : "fim";

  return (
    <div
      ref={caixa}
      onMouseEnter={() => setPausado(true)}
      onMouseLeave={() => setPausado(false)}
      onFocus={() => setPausado(true)}
      onBlur={(e) => { if (!caixa.current?.contains(e.relatedTarget as Node)) setPausado(false); }}
      className="overflow-hidden rounded-[20px] border border-line bg-sheet shadow-landing"
    >
      <div role="tablist" aria-label="Etapas da demonstração" className="grid border-b border-line bg-canvas sm:grid-cols-3">
        {TABS.map((t, i) => {
          const Icon = t.icon;
          const on = active === i;
          const correndo = on && anda;
          return (
            <button
              key={t.id}
              ref={(el) => { refs.current[i] = el; }}
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={on}
              aria-controls={`painel-${t.id}`}
              tabIndex={on ? 0 : -1}
              onClick={() => assume(i)}
              onKeyDown={(e) => onKey(e, i)}
              className={`relative flex items-center gap-2.5 border-b-2 px-5 py-4 text-left text-ui transition-colors duration-300 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand ${on ? "border-brand bg-sheet text-ink" : "border-transparent text-ink-2 hover:bg-sunken"}`}
            >
              <Icon className={`size-4 shrink-0 transition-colors duration-300 ${on ? "text-brand-700" : ""}`} aria-hidden /> {t.label}
              {/* Progresso da etapa (só enquanto anda sozinho) */}
              {correndo && (
                <span aria-hidden className="absolute inset-x-0 -bottom-0.5 h-0.5 overflow-hidden bg-brand-100">
                  <span
                    key={`barra-${active}`}
                    className={`sx-barra block h-full bg-brand ${congelado ? "sx-pausa" : ""}`}
                    style={{ animationDuration: `${DURACAO}ms` }}
                    onAnimationEnd={(ev) => { if (ev.animationName === "sx-barra") avanca(); }}
                  />
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Os painéis ficam empilhados na mesma célula: a caixa tem sempre a altura do maior e a troca automática
          de aba não empurra o resto da página (sem CLS). Os inativos ficam invisíveis e inertes. */}
      <div className="grid">
      {TABS.map((t, i) => (
        <div
          key={t.id}
          role="tabpanel"
          id={`painel-${t.id}`}
          aria-labelledby={`tab-${t.id}`}
          inert={active !== i}
          aria-hidden={active !== i}
          tabIndex={0}
          className={`[grid-area:1/1] p-6 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand sm:p-8 ${active !== i ? "invisible" : ""}`}
        >
          {/* A key muda ao ativar: o conteúdo remonta e as animações sx-* recomeçam a cada troca de aba. */}
          <div key={active === i ? `on-${active}` : "off"}>
          {t.id === "publicacao" && (
            <div className="grid gap-8 lg:grid-cols-[1fr_280px]">
              <div className="sx-entra rv-espera">
                <p className="text-data text-muted">{DEMO.tribunal} · {DEMO.processo} · {DEMO.orgao}</p>
                <p className="text-caption text-muted">Disponibilizada no DJEN em <span className="mono">{DEMO.disponibilizacao}</span></p>
                <p className="eyebrow mt-5">Texto integral</p>
                <blockquote className="text-document mt-2 rounded-[10px] border-l-2 border-line-strong/40 bg-canvas py-4 pl-5 pr-4 text-ink-2">
                  {DEMO.textoAntes}<mark className="hl-prazo sx-marca rv-espera" style={{ animationDelay: "700ms" }}>{DEMO.trecho}</mark>{DEMO.textoDepois}
                </blockquote>
              </div>
              <div className={aside}>
                <Nota t="Sem abrir o diário." atraso={250}>A publicação chega sozinha pela sua OAB, sem ninguém abrir o diário.</Nota>
                <Nota t="O trecho que importa fica marcado." atraso={400}>Prazos, ordens, datas e valores aparecem destacados no texto integral.</Nota>
                <button type="button" onClick={() => { assume(1); refs.current[1]?.focus(); }} className="btn-link group inline-flex items-center gap-1">Ver o resumo <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden /></button>
              </div>
            </div>
          )}
          {t.id === "resumo" && (
            <div className="grid gap-8 lg:grid-cols-[1fr_280px]">
              <div className="space-y-4">
                <div className="sx-entra">
                  <p className="text-title text-ink">{DEMO.titulo}</p>
                  <p className="mt-1 text-data text-muted">{DEMO.processo} · {DEMO.orgao}</p>
                </div>
                <div className="sx-entra rounded-lg bg-sunken p-5" style={{ animationDelay: "180ms" }}>
                  <p className="eyebrow mb-1.5 flex items-center gap-1.5"><Sparkles className="sx-pop size-3.5 text-brand-700" style={{ animationDelay: "300ms" }} aria-hidden />Resumo</p>
                  <p className="text-body text-ink-2">{DEMO.resumo}</p>
                  <p className="eyebrow mb-1.5 mt-5">Providência sugerida</p>
                  <p className="text-body text-ink-2"><span className="sx-cursor">{DEMO.providencia}</span></p>
                </div>
              </div>
              <div className={aside}>
                <Nota t="Linguagem direta." atraso={250}>Um título que diz o que aconteceu e um resumo curto, com o texto original logo abaixo para conferir.</Nota>
                <Nota t="A IA não escolhe a data." atraso={400}>Ela só indica quantos dias o ato concede. A contagem é feita por regras fixas.</Nota>
                <button type="button" onClick={() => { assume(2); refs.current[2]?.focus(); }} className="btn-link group inline-flex items-center gap-1">Ver o prazo <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden /></button>
              </div>
            </div>
          )}
          {t.id === "prazo" && (
            <div className="grid gap-8 lg:grid-cols-[1fr_280px]">
              <div className="sx-entra dashed-pending rounded-lg bg-warn-50 p-5">
                <p className="text-overline text-warn">Prazo sugerido · a confirmar</p>
                <p className="sx-pop mt-1 origin-left text-display tabular-nums text-ink" style={{ animationDelay: "150ms" }}>{DEMO.fatal}</p>
                <p className="mt-1 text-small text-ink-2">Meta interna <span className="mono">{DEMO.meta}</span> (2 dias úteis antes; você pode mudar)</p>
                <table className="mt-4 w-full text-small">
                  <caption className="sr-only">Memória de cálculo do prazo</caption>
                  <tbody>
                    {DEMO.conta.map((c, ci) => (
                      <tr key={c.k} className="sx-cai border-t border-ink/10" style={{ animationDelay: `${300 + ci * 110}ms` }}>
                        <th scope="row" className="py-2 pr-4 text-left font-normal text-ink-2">{c.k}</th>
                        <td className={`text-data py-2 text-right text-ink ${"strong" in c && c.strong ? "font-bold" : ""}`}>{c.v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={aside}>
                <Nota t="Cada dia à mostra." atraso={250}>Publicação, dia 1, o que ficou fora da conta e por quê, até a data fatal.</Nota>
                <Nota t="Você confirma." atraso={400}>Até alguém do escritório conferir, o prazo fica tracejado. Confirmado, vai para a Agenda, vira cartão no Board e passa a gerar lembretes.</Nota>
              </div>
            </div>
          )}
          </div>
        </div>
      ))}
      </div>

      {/* Rodapé de altura fixa: etapa atual e controle da animação */}
      <div className="flex min-h-11 items-center justify-between gap-3 border-t border-line bg-canvas px-5 py-2.5 text-caption text-muted sm:px-8">
        <span aria-hidden>Etapa <span className="mono text-ink-2">{active + 1}</span> de {TABS.length}</span>
        {estado !== "livre" && (
          <button
            type="button"
            onClick={() => {
              if (estado === "andando") setParado(true);
              else if (estado === "pausado") setParado(false);
              else { setActive(0); setParado(false); setAuto(true); }
            }}
            className="inline-flex items-center gap-1.5 rounded-sm text-ink-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            {estado === "andando" ? <Pause className="size-3.5" aria-hidden /> : estado === "pausado" ? <Play className="size-3.5" aria-hidden /> : <RotateCcw className="size-3.5" aria-hidden />}
            {estado === "andando" ? "Pausar" : estado === "pausado" ? "Retomar" : "Ver de novo"}<span className="sr-only"> a demonstração automática</span>
          </button>
        )}
      </div>
    </div>
  );
}
