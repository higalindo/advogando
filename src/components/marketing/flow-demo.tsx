"use client";
import { useRef, useState } from "react";
import { FileText, Sparkles, CalendarCheck2, ArrowRight } from "lucide-react";
import { DEMO } from "./demo-data";

const TABS = [
  { id: "publicacao", label: "1. A publicação chega", icon: FileText },
  { id: "resumo", label: "2. A IA resume", icon: Sparkles },
  { id: "prazo", label: "3. O prazo vem com a conta", icon: CalendarCheck2 },
] as const;

/** Nota lateral de cada etapa: título curto em negrito + uma frase. */
function Nota({ t, children }: { t: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-ui font-semibold text-ink">{t}</p>
      <p className="mt-1 text-small text-ink-2">{children}</p>
    </div>
  );
}

/** Demonstração do fluxo publicação → resumo → prazo, com abas acessíveis (setas do teclado). */
export function FlowDemo() {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKey(e: React.KeyboardEvent, i: number) {
    let n = i;
    if (e.key === "ArrowRight") n = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") n = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = TABS.length - 1;
    else return;
    e.preventDefault();
    setActive(n);
    refs.current[n]?.focus();
  }

  const aside = "space-y-5 lg:border-l lg:border-line lg:pl-6";

  return (
    <div className="overflow-hidden rounded-[20px] border border-line bg-sheet shadow-landing">
      <div role="tablist" aria-label="Etapas da demonstração" className="grid border-b border-line bg-canvas sm:grid-cols-3">
        {TABS.map((t, i) => {
          const Icon = t.icon;
          const on = active === i;
          return (
            <button
              key={t.id}
              ref={(el) => { refs.current[i] = el; }}
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={on}
              aria-controls={`painel-${t.id}`}
              tabIndex={on ? 0 : -1}
              onClick={() => setActive(i)}
              onKeyDown={(e) => onKey(e, i)}
              className={`flex items-center gap-2.5 border-b-2 px-5 py-4 text-left text-ui transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand ${on ? "border-brand bg-sheet text-ink" : "border-transparent text-ink-2 hover:bg-sunken"}`}
            >
              <Icon className={`size-4 shrink-0 ${on ? "text-brand-700" : ""}`} aria-hidden /> {t.label}
            </button>
          );
        })}
      </div>

      {TABS.map((t, i) => (
        <div key={t.id} role="tabpanel" id={`painel-${t.id}`} aria-labelledby={`tab-${t.id}`} hidden={active !== i} tabIndex={0} className="p-6 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand sm:p-8">
          {t.id === "publicacao" && (
            <div className="grid gap-8 lg:grid-cols-[1fr_280px]">
              <div>
                <p className="text-data text-muted">{DEMO.tribunal} · {DEMO.processo} · {DEMO.orgao}</p>
                <p className="text-caption text-muted">Disponibilizada no DJEN em <span className="mono">{DEMO.disponibilizacao}</span></p>
                <p className="eyebrow mt-5">Texto integral</p>
                <blockquote className="text-document mt-2 rounded-[10px] border-l-2 border-line-strong/40 bg-canvas py-4 pl-5 pr-4 text-ink-2">
                  {DEMO.textoAntes}<mark className="hl-prazo">{DEMO.trecho}</mark>{DEMO.textoDepois}
                </blockquote>
              </div>
              <div className={aside}>
                <Nota t="Sem abrir o diário.">A publicação chega sozinha, consultada pela sua OAB de hora em hora nos dias úteis.</Nota>
                <Nota t="O trecho que importa fica marcado.">Prazos, ordens, datas e valores aparecem destacados no texto integral.</Nota>
                <button type="button" onClick={() => { setActive(1); refs.current[1]?.focus(); }} className="btn-link inline-flex items-center gap-1">Ver o resumo <ArrowRight className="size-4" aria-hidden /></button>
              </div>
            </div>
          )}
          {t.id === "resumo" && (
            <div className="grid gap-8 lg:grid-cols-[1fr_280px]">
              <div className="space-y-4">
                <div>
                  <p className="text-title text-ink">{DEMO.titulo}</p>
                  <p className="mt-1 text-data text-muted">{DEMO.processo} · {DEMO.orgao}</p>
                </div>
                <div className="rounded-lg bg-sunken p-5">
                  <p className="eyebrow mb-1.5">Resumo</p>
                  <p className="text-body text-ink-2">{DEMO.resumo}</p>
                  <p className="eyebrow mb-1.5 mt-5">Providência sugerida</p>
                  <p className="text-body text-ink-2">{DEMO.providencia}</p>
                </div>
              </div>
              <div className={aside}>
                <Nota t="Linguagem direta.">Um título que diz o que aconteceu e um resumo curto, com o texto original logo abaixo para conferir.</Nota>
                <Nota t="A IA não escolhe a data.">Ela só indica quantos dias o ato concede. A contagem é feita por regras fixas.</Nota>
                <button type="button" onClick={() => { setActive(2); refs.current[2]?.focus(); }} className="btn-link inline-flex items-center gap-1">Ver o prazo <ArrowRight className="size-4" aria-hidden /></button>
              </div>
            </div>
          )}
          {t.id === "prazo" && (
            <div className="grid gap-8 lg:grid-cols-[1fr_280px]">
              <div className="dashed-pending rounded-lg bg-warn-50 p-5">
                <p className="text-overline text-warn">Prazo sugerido · a confirmar</p>
                <p className="mt-1 text-display tabular-nums text-ink">{DEMO.fatal}</p>
                <p className="mt-1 text-small text-ink-2">Meta interna <span className="mono">{DEMO.meta}</span> (2 dias úteis antes; você pode mudar)</p>
                <table className="mt-4 w-full text-small">
                  <caption className="sr-only">Memória de cálculo do prazo</caption>
                  <tbody>
                    {DEMO.conta.map((c) => (
                      <tr key={c.k} className="border-t border-ink/10">
                        <th scope="row" className="py-2 pr-4 text-left font-normal text-ink-2">{c.k}</th>
                        <td className={`text-data py-2 text-right text-ink ${"strong" in c && c.strong ? "font-bold" : ""}`}>{c.v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={aside}>
                <Nota t="Cada dia à mostra.">Publicação, dia 1, o que ficou fora da conta e por quê, até a data fatal.</Nota>
                <Nota t="Você confirma.">Até alguém do escritório conferir, o prazo fica tracejado. Confirmado, vai para a Agenda, vira cartão no Board e passa a gerar lembretes.</Nota>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
