"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Sparkles } from "lucide-react";
import type { SugestaoIA, CampoIA } from "../../_actions/processos";
import { ORIGEM_LABEL, type Origem } from "./dados";

const CAMPO_LABEL: Record<CampoIA, string> = {
  classe: "Classe",
  area: "Área",
  fase: "Fase",
  orgao: "Vara ou órgão",
  valor_causa: "Valor da causa",
  parte: "Parte",
};

/** Selo de origem do dado (DJEN, IA). Dado digitado à mão não leva selo. */
export function OrigemTag({ o }: { o?: Origem | string | null }) {
  if (o !== "djen" && o !== "ia") return null;
  return (
    <span className={`badge rounded-md px-1.5 py-0 text-caption font-normal ${o === "ia" ? "border-tag-sky-line bg-tag-sky text-tag-sky-ink" : "border-tag-teal-line bg-tag-teal text-tag-teal-ink"}`}
      title={o === "ia" ? "Sugerido pela IA a partir de uma publicação" : "Veio do DJEN"}>
      {ORIGEM_LABEL[o]}
    </span>
  );
}

type R = { ok: true } | { ok: false; error: string };

/**
 * Lista de sugestões da IA, cada uma com o trecho citado e a data da publicação.
 * Usar / Ignorar por item e "Usar todas". Nada é aplicado sem clique.
 */
export function SugestoesIA({ sugestoes, onUsar, onIgnorar, vazio }: {
  sugestoes: SugestaoIA[];
  onUsar: (lista: SugestaoIA[]) => Promise<R>;
  onIgnorar: (s: SugestaoIA) => void;
  vazio: string;
}) {
  const [pending, start] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  // "Usar todas" só leva as conferidas no texto; as deduções (área, fase) pedem clique uma a uma.
  const conferidas = sugestoes.filter((s) => s.literal);
  const usar = (lista: SugestaoIA[]) => {
    setErro(null);
    start(async () => { const r = await onUsar(lista); if (!r.ok) setErro(r.error); });
  };
  return (
    <section className="card-raised px-4 py-4" aria-label="Sugestões da IA">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles size={16} aria-hidden className="text-info" />
        <h3 className="text-title-3 text-[1.0625rem] leading-6 text-ink">Sugestões da IA</h3>
        <span className="text-small text-muted">Cada uma cita o trecho da publicação. Confira antes de usar.</span>
        {conferidas.length > 1 && (
          <button type="button" className="btn-ghost ml-auto text-sm" disabled={pending} onClick={() => usar(conferidas)}
            title="Usa as sugestões cujo valor está escrito no trecho citado">
            {pending ? "Aplicando…" : `Usar as conferidas (${conferidas.length})`}
          </button>
        )}
      </div>
      {sugestoes.length ? (
        <ul className="mt-2 space-y-2" aria-live="polite">
          {sugestoes.map((s, i) => (
            <li key={`${s.campo}-${s.valor}-${i}`} className="rounded-[14px] border border-line bg-canvas/60 p-3.5 text-ui font-normal">
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p>
                    <span className="text-muted">{CAMPO_LABEL[s.campo]}:</span> <strong>{s.rotulo}</strong>
                    <span className={`badge ml-2 px-1.5 py-0 align-middle text-caption font-normal ${s.literal ? "border-brand-100 bg-brand-50 text-brand-700" : "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon"}`}
                      title={s.literal ? "O valor está escrito no trecho abaixo" : "A IA deduziu a partir do trecho abaixo; confira"}>
                      {s.literal ? "Escrito no trecho" : "Dedução da IA"}
                    </span>
                  </p>
                  <blockquote className="mt-1.5 border-l-2 border-brand-100 pl-3 font-serif text-[0.9375rem] leading-6 italic text-ink-2">
                    &ldquo;{s.trecho}&rdquo;
                    <span className="mt-0.5 block text-muted">
                      Origem: {s.data ? `publicação do DJEN de ${s.data.split("-").reverse().join("/")}` : "publicação do DJEN"}
                      {s.publicacaoId && <> · <Link href={`/app/publicacoes/${s.publicacaoId}`} className="btn-link">ver</Link></>}
                    </span>
                  </blockquote>
                </div>
                <div className="flex gap-2">
                  <button type="button" className="btn-primary text-sm" disabled={pending} onClick={() => usar([s])}
                    aria-label={`Usar ${CAMPO_LABEL[s.campo]}: ${s.rotulo}`}>Usar</button>
                  <button type="button" className="btn-ghost text-sm" disabled={pending} onClick={() => onIgnorar(s)}
                    aria-label={`Ignorar ${CAMPO_LABEL[s.campo]}: ${s.rotulo}`}>Ignorar</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-sm text-muted">{vazio}</p>}
      {erro && <p role="alert" className="mt-2 text-sm text-danger">{erro}</p>}
    </section>
  );
}
