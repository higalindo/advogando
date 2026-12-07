"use client";
import Link from "@/components/link";
import { useId, useState, useTransition } from "react";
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

const dm = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().slice(0, 2).join("/") : "");

/** Chip da publicação de onde veio a sugestão (link quando a publicação já está no sistema). */
function ChipPublicacao({ s }: { s: SugestaoIA }) {
  const rotulo = `Publicação${s.data ? ` ${dm(s.data)}` : ""}`;
  const cls = "badge rounded-md border-line bg-canvas px-1.5 py-0 align-middle font-mono text-[0.6875rem] font-normal text-ink-2";
  if (!s.publicacaoId) return <span className={cls} title="Publicação do DJEN citada">{rotulo}</span>;
  return (
    <Link href={`/app/publicacoes/${s.publicacaoId}`} className={`${cls} hover:text-brand-700`} title="Abrir a publicação de onde veio">
      {rotulo}
    </Link>
  );
}

/**
 * Lista de sugestões da IA: valor na ficha → sugerido, trecho citado e a publicação de origem.
 * "Aplicar" / "Manter o meu" por item e "Aplicar as conferidas". Nada é aplicado sem clique.
 * `embutido`: sem moldura e sem título próprios (o card que envolve já tem o título "Sugestões").
 */
export function SugestoesIA({ sugestoes, onUsar, onIgnorar, vazio, embutido = false }: {
  sugestoes: SugestaoIA[];
  onUsar: (lista: SugestaoIA[]) => Promise<R>;
  onIgnorar: (s: SugestaoIA) => void;
  vazio: string;
  embutido?: boolean;
}) {
  const [pending, start] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const tituloId = useId();
  // "Aplicar as conferidas" só leva as escritas no trecho; as deduções (área, fase) pedem clique uma a uma.
  const conferidas = sugestoes.filter((s) => s.literal);
  const usar = (lista: SugestaoIA[]) => {
    setErro(null);
    start(async () => { const r = await onUsar(lista); if (!r.ok) setErro(r.error); });
  };
  const botaoConferidas = conferidas.length > 1 && (
    <button type="button" className="btn-ghost ml-auto text-sm" disabled={pending} onClick={() => usar(conferidas)}
      title="Aplica as sugestões cujo valor está escrito no trecho citado">
      {pending ? "Aplicando…" : `Aplicar as conferidas (${conferidas.length})`}
    </button>
  );

  const corpo = (
    <>
      {sugestoes.length ? (
        <ul className="mt-2 space-y-2" aria-live="polite">
          {sugestoes.map((s, i) => {
            const nome = `${CAMPO_LABEL[s.campo]}: ${s.rotulo}`;
            return (
              <li key={`${s.campo}-${s.valor}-${i}`} className="grid gap-2 rounded-[14px] border border-line bg-canvas/60 p-3.5 text-ui font-normal lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-x-4">
                <div className="min-w-0 lg:col-start-1 lg:row-start-1">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-medium text-ink">{CAMPO_LABEL[s.campo]}</span>
                    <span className={`badge px-1.5 py-0 text-caption font-normal ${s.literal ? "border-brand-100 bg-brand-50 text-brand-700" : "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon"}`}
                      title={s.literal ? "O valor está escrito no trecho citado" : "A IA deduziu a partir do trecho citado; confira"}>
                      {s.literal ? "Escrito no trecho" : "Dedução da IA"}
                    </span>
                    <ChipPublicacao s={s} />
                  </p>
                  <p className="mt-1 text-ink-2">
                    {s.campo === "parte" ? (
                      <>Parte nova: <strong className="font-semibold text-ink">{s.rotulo}</strong></>
                    ) : s.atual === undefined ? (
                      <>Sugerido: <strong className="font-semibold text-ink">{s.rotulo}</strong></>
                    ) : (
                      <>
                        Na ficha: {s.atual ? <span className="text-ink">{s.atual}</span> : <span className="text-muted">não informado</span>}
                        <span aria-hidden className="mx-1.5 text-muted">→</span><span className="sr-only">; </span>
                        Sugerido: <strong className="font-semibold text-ink">{s.rotulo}</strong>
                      </>
                    )}
                  </p>
                </div>
                <blockquote className="max-w-[72ch] border-l-2 border-brand-100 pl-3 font-serif text-[0.9375rem] leading-6 italic text-ink-2 lg:col-span-2 lg:row-start-2">
                  &ldquo;{s.trecho}&rdquo;
                </blockquote>
                <div className="flex flex-wrap gap-2 lg:col-start-2 lg:row-start-1 lg:justify-end lg:self-start">
                  <button type="button" className="btn-primary text-sm" disabled={pending} onClick={() => usar([s])}
                    aria-label={`Aplicar ${nome}`}>Aplicar</button>
                  <button type="button" className="btn-ghost text-sm" disabled={pending} onClick={() => onIgnorar(s)}
                    aria-label={`Manter o meu e dispensar ${nome}`}>Manter o meu</button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : <p className="mt-2 text-sm text-muted">{vazio}</p>}
      {erro && <p role="alert" className="mt-2 text-sm text-danger">{erro}</p>}
    </>
  );

  if (embutido) {
    return (
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-small text-muted">Cada uma cita o trecho da publicação. Confira antes de aplicar.</span>
          {botaoConferidas}
        </div>
        {corpo}
      </div>
    );
  }

  return (
    <section className="card-raised px-4 py-4" aria-labelledby={tituloId}>
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles size={16} aria-hidden className="text-info" />
        <h3 id={tituloId} className="text-title-3 text-[1.0625rem] leading-6 text-ink">Sugestões</h3>
        <span className="text-small text-muted">Cada uma cita o trecho da publicação. Confira antes de aplicar.</span>
        {botaoConferidas}
      </div>
      {corpo}
    </section>
  );
}
