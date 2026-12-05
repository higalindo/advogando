"use client";
import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { DEMO } from "./demo-data";
import { SITE } from "@/lib/site";

/** Mock interativo da tela de publicação com prazo (dados fictícios). Nada é salvo. */
export function ProductMock() {
  const [showConta, setShowConta] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  return (
    <div className="relative">
      <div aria-hidden className="absolute inset-x-0 -inset-y-6 -z-10 rounded-[32px] sm:-inset-6 bg-gradient-to-br from-brand/20 via-info/10 to-transparent blur-2xl" />
      <figure className="card overflow-hidden shadow-2xl shadow-ink/10" aria-label={`Exemplo de publicação lida pelo ${SITE.name}, com dados fictícios`}>
        <div className="flex items-center gap-1.5 border-b border-line bg-sunken px-4 py-2.5">
          <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-danger/60" /><span aria-hidden className="h-2.5 w-2.5 rounded-full bg-warn/60" /><span aria-hidden className="h-2.5 w-2.5 rounded-full bg-brand/60" />
          <span className="ml-3 text-xs text-muted">Publicações · exemplo com dados fictícios</span>
        </div>
        <div className="space-y-4 p-5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="mono rounded bg-sunken px-1.5 py-0.5 font-semibold">{DEMO.tribunal}</span>
            <span className="text-muted">Disponibilizada em {DEMO.disponibilizacao}</span>
            <span className="badge border-brand/30 bg-brand-50 text-brand-700">Resumida pela IA</span>
          </div>
          <p className="font-display text-2xl leading-tight">{DEMO.titulo}</p>
          <p className="mono text-xs text-muted">{DEMO.processo} · {DEMO.orgao}</p>

          <div className={`rounded-xl p-4 ${confirmed ? "border-2 border-brand bg-brand-50" : "dashed-pending bg-warn-50"}`}>
            <p className={`eyebrow ${confirmed ? "text-brand-700" : "text-[#8a5300]"}`}>{confirmed ? "Prazo confirmado" : "Prazo sugerido · a confirmar"}</p>
            <p className="mt-1 font-display text-3xl">{DEMO.fatal}</p>
            <p className="text-xs text-ink-2">Meta interna {DEMO.meta.slice(0, 5)} · lembretes na meta, na véspera e no dia</p>
            {/* Sempre no DOM (oculto quando fechado) para o aria-controls apontar para um elemento existente */}
            <dl id="mock-conta" hidden={!showConta} className="mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-ink/10 pt-3 text-xs">
              {DEMO.conta.map((c) => (
                <div key={c.k} className="contents">
                  <dt className="text-muted">{c.k}</dt>
                  <dd className={`mono text-right ${"strong" in c && c.strong ? "font-bold" : ""}`}>{c.v}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="rounded-xl bg-sunken p-4 text-sm">
            <p className="eyebrow mb-1">Resumo da IA</p>
            <p className="text-ink-2">{DEMO.resumo}</p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setConfirmed((c) => !c)} aria-pressed={confirmed} className="btn-primary py-2 text-xs">
              {confirmed ? <><Check className="h-3.5 w-3.5" aria-hidden /> Confirmado</> : "Confirmar prazo"}
            </button>
            <button type="button" onClick={() => setShowConta((s) => !s)} aria-expanded={showConta} aria-controls="mock-conta" className="btn-ghost py-2 text-xs">
              {showConta ? "Esconder a conta" : "Ver como contei"} <ChevronDown className={`h-3.5 w-3.5 transition ${showConta ? "rotate-180" : ""}`} aria-hidden />
            </button>
          </div>
          <p role="status" className="text-[11px] text-muted">
            {confirmed ? "No app, o prazo iria para a Agenda e viraria cartão no Board. Aqui é só demonstração." : "Clique nos botões: é uma demonstração, nada é salvo."}
          </p>
        </div>
      </figure>
    </div>
  );
}
