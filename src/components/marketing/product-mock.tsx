"use client";
import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { DEMO } from "./demo-data";
import { ScreenFrame } from "./app-screens";
import { SITE } from "@/lib/site";

/**
 * Tela de publicação com prazo, interativa (dados fictícios). Nada é salvo.
 * Movimento no vocabulário do painel do cadastro: os blocos entram em escada, o botão "Confirmar prazo" pulsa
 * de leve para convidar ao clique, a memória de cálculo cai linha a linha e a confirmação bate um carimbo.
 */
export function ProductMock() {
  const [showConta, setShowConta] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  return (
    <ScreenFrame
      path={`Publicações › ${DEMO.tribunal} · ${DEMO.orgao}`}
      active="Publicações"
      label={`Exemplo de publicação lida pelo ${SITE.name}, com dados fictícios`}
    >
      <div className="space-y-4 p-5">
        <div className="sx-entra flex flex-wrap items-center gap-2">
          <span className="mono rounded-sm bg-sunken px-1.5 py-0.5 text-caption font-semibold text-ink-2">{DEMO.tribunal}</span>
          <span className="text-caption text-muted">Disponibilizada em <span className="mono">{DEMO.disponibilizacao}</span></span>
          <span className="badge border-brand/30 bg-brand-50 text-brand-700">Resumida pela IA</span>
        </div>
        <div className="sx-entra" style={{ animationDelay: "120ms" }}>
          <p className="text-heading text-ink">{DEMO.titulo}</p>
          <p className="mt-1 text-data text-muted">{DEMO.processo} · {DEMO.orgao}</p>
        </div>

        <div className={`sx-entra relative rounded-lg p-4 transition-colors duration-300 ${confirmed ? "border-2 border-brand bg-brand-50" : "dashed-pending bg-warn-50"}`} style={{ animationDelay: "240ms" }}>
          {/* Carimbo na mesma linha do overline (não sobreposto): em telas estreitas os dois não se cruzam. */}
          <div className="flex items-start justify-between gap-2">
            <p className={`text-overline ${confirmed ? "text-brand-700" : "text-warn"}`}>{confirmed ? "Prazo confirmado" : "Prazo sugerido · a confirmar"}</p>
            {confirmed && (
              <span aria-hidden className="sx-carimbo inline-flex shrink-0 items-center gap-1 rounded-md border-2 border-brand px-2 py-0.5 text-caption font-bold tracking-wide text-brand-700 uppercase">
                <Check className="size-3.5" /> Confirmado
              </span>
            )}
          </div>
          <p className="mt-1 text-title tabular-nums text-ink">{DEMO.fatal}</p>
          <p className="mt-0.5 text-small text-ink-2">Meta interna <span className="mono">{DEMO.meta.slice(0, 5)}</span> · lembretes na meta, na véspera e no dia</p>
          {/* Sempre no DOM (oculto quando fechado) para o aria-controls apontar para um elemento existente */}
          <dl id="mock-conta" hidden={!showConta} className="mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 border-t border-ink/10 pt-3 text-small">
            {DEMO.conta.map((c, i) => (
              <div key={c.k} className="contents">
                <dt className="sx-cai text-ink-2" style={{ animationDelay: `${i * 70}ms` }}>{c.k}</dt>
                <dd className={`sx-cai text-data text-right text-ink ${"strong" in c && c.strong ? "font-bold" : ""}`} style={{ animationDelay: `${i * 70}ms` }}>{c.v}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="sx-entra rounded-lg bg-sunken p-4" style={{ animationDelay: "360ms" }}>
          <p className="eyebrow mb-1.5">Resumo da IA</p>
          <p className="text-body text-ink-2">{DEMO.resumo}</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setConfirmed((c) => !c)} aria-pressed={confirmed} className={`btn-primary py-2 text-[0.8125rem] ${confirmed ? "" : "sx-convite"}`} style={confirmed ? undefined : { animationDelay: "2.2s" }}>
            {confirmed ? <><Check className="size-4" aria-hidden /> Confirmado</> : "Confirmar prazo"}
          </button>
          <button type="button" onClick={() => setShowConta((s) => !s)} aria-expanded={showConta} aria-controls="mock-conta" className="btn-ghost py-2 text-[0.8125rem]">
            {showConta ? "Esconder a conta" : "Ver como contei"} <ChevronDown className={`size-4 transition ${showConta ? "rotate-180" : ""}`} aria-hidden />
          </button>
        </div>
        <p role="status" className="text-caption text-muted">
          {confirmed ? "No app, o prazo iria para a Agenda e viraria cartão no Board. Aqui é só demonstração." : "Clique nos botões: é uma demonstração, nada é salvo."}
        </p>
      </div>
    </ScreenFrame>
  );
}
