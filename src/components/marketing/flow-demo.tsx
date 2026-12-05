"use client";
import { useRef, useState } from "react";
import { FileText, Sparkles, CalendarCheck2, ArrowRight } from "lucide-react";
import { DEMO } from "./demo-data";

const TABS = [
  { id: "publicacao", label: "1. A publicação chega", icon: FileText },
  { id: "resumo", label: "2. A IA resume", icon: Sparkles },
  { id: "prazo", label: "3. O prazo vem com a conta", icon: CalendarCheck2 },
] as const;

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

  return (
    <div className="card overflow-hidden">
      <div role="tablist" aria-label="Etapas da demonstração" className="grid border-b border-line sm:grid-cols-3">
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
              className={`flex items-center gap-2 border-b-2 px-5 py-4 text-left text-sm font-semibold transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand ${on ? "border-brand bg-brand-50 text-ink" : "border-transparent text-ink-2 hover:bg-sunken"}`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden /> {t.label}
            </button>
          );
        })}
      </div>

      {TABS.map((t, i) => (
        <div key={t.id} role="tabpanel" id={`painel-${t.id}`} aria-labelledby={`tab-${t.id}`} hidden={active !== i} tabIndex={0} className="p-6 outline-none sm:p-8">
          {t.id === "publicacao" && (
            <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
              <div>
                <p className="mono text-xs text-muted">{DEMO.tribunal} · {DEMO.processo} · {DEMO.orgao} · disponibilizada em {DEMO.disponibilizacao}</p>
                <blockquote className="mt-3 rounded-xl border border-line bg-sunken p-5 font-serif text-lg leading-8 text-ink-2">
                  {DEMO.textoAntes}<mark className="hl-prazo">{DEMO.trecho}</mark>{DEMO.textoDepois}
                </blockquote>
              </div>
              <div className="space-y-3 text-sm text-ink-2">
                <p><strong className="text-ink">Sem abrir o diário.</strong> A publicação chega sozinha, consultada pela sua OAB de hora em hora nos dias úteis.</p>
                <p><strong className="text-ink">O trecho que importa fica marcado.</strong> Prazos, ordens, datas e valores aparecem destacados no texto integral.</p>
                <button type="button" onClick={() => { setActive(1); refs.current[1]?.focus(); }} className="btn-link inline-flex items-center gap-1">Ver o resumo <ArrowRight className="h-4 w-4" aria-hidden /></button>
              </div>
            </div>
          )}
          {t.id === "resumo" && (
            <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
              <div className="space-y-4">
                <p className="font-display text-3xl leading-tight">{DEMO.titulo}</p>
                <div className="rounded-xl bg-sunken p-5">
                  <p className="eyebrow mb-1">Resumo</p>
                  <p className="leading-7 text-ink-2">{DEMO.resumo}</p>
                  <p className="eyebrow mb-1 mt-4">Providência sugerida</p>
                  <p className="leading-7 text-ink-2">{DEMO.providencia}</p>
                </div>
              </div>
              <div className="space-y-3 text-sm text-ink-2">
                <p><strong className="text-ink">Linguagem direta.</strong> Um título que diz o que aconteceu e um resumo curto, com o texto original logo abaixo para conferir.</p>
                <p><strong className="text-ink">A IA não escolhe a data.</strong> Ela só indica quantos dias o ato concede. A contagem é feita por regras fixas.</p>
                <button type="button" onClick={() => { setActive(2); refs.current[2]?.focus(); }} className="btn-link inline-flex items-center gap-1">Ver o prazo <ArrowRight className="h-4 w-4" aria-hidden /></button>
              </div>
            </div>
          )}
          {t.id === "prazo" && (
            <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
              <div className="dashed-pending rounded-xl bg-warn-50 p-5">
                <p className="eyebrow text-[#8a5300]">Prazo sugerido · a confirmar</p>
                <p className="mt-1 font-display text-4xl">{DEMO.fatal}</p>
                <p className="text-sm text-ink-2">Meta interna {DEMO.meta} (2 dias úteis antes; você pode mudar)</p>
                <table className="mt-4 w-full text-sm">
                  <caption className="sr-only">Memória de cálculo do prazo</caption>
                  <tbody>
                    {DEMO.conta.map((c) => (
                      <tr key={c.k} className="border-t border-ink/10">
                        <th scope="row" className="py-1.5 pr-4 text-left font-normal text-muted">{c.k}</th>
                        <td className={`mono py-1.5 text-right ${"strong" in c && c.strong ? "font-bold" : ""}`}>{c.v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="space-y-3 text-sm text-ink-2">
                <p><strong className="text-ink">Cada dia à mostra.</strong> Publicação, dia 1, o que ficou fora da conta e por quê, até a data fatal.</p>
                <p><strong className="text-ink">Você confirma.</strong> Até alguém do escritório conferir, o prazo fica tracejado. Confirmado, vai para a Agenda, vira cartão no Board e passa a gerar lembretes.</p>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
