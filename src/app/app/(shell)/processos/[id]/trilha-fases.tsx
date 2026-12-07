"use client";
import { useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Sparkles } from "lucide-react";
import { mudarFaseProcesso, decidirFaseSugerida } from "../../../_actions/processos";
import { FASES, FASE_CURTA, faseLabel } from "../dados";

/**
 * Trilha das 6 fases do processo (stepper), com "Mudar a fase" e o aviso da IA
 * ("A IA sugere: X", com Aplicar / Manter o meu) quando a fase sugerida difere da atual.
 */
export function TrilhaFases({ id, fase, sugerida, podeEditar }: { id: string; fase: string | null; sugerida: string | null; podeEditar: boolean }) {
  const router = useRouter();
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const atual = FASES.findIndex(([k]) => k === fase);
  const run = (fn: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    setErro(null);
    start(async () => { const r = await fn(); if (!r.ok) setErro(r.error); else router.refresh(); });
  };
  const mostrarSugestao = !!sugerida && sugerida !== fase && !!faseLabel(sugerida);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-overline text-ink-2">Fase do processo</h2>
        {podeEditar && (
          <label className="flex items-center gap-2 text-small text-ink-2">
            <span>Mudar a fase</span>
            <select className="input h-9 w-auto py-1 text-sm" value={fase ?? ""} disabled={pending}
              onChange={(e) => { const v = e.target.value; if (v) run(() => mudarFaseProcesso(id, v)); }}>
              {atual < 0 && <option value="">Escolha</option>}
              {FASES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
        )}
      </div>
      {/* Abaixo de lg a trilha rola na horizontal (cada passo tem largura mínima); de lg em diante, 6 colunas sem cortar o nome. */}
      <div className="-mx-1 overflow-x-auto px-1 pb-1 lg:mx-0 lg:overflow-visible lg:px-0 lg:pb-0">
        <ol className="flex gap-1.5 lg:grid lg:grid-cols-6" aria-label="Fases do processo">
          {FASES.map(([k, l], i) => {
            const feito = atual >= 0 && i < atual, agora = i === atual;
            return (
              <li key={k} aria-current={agora ? "step" : undefined} title={l} className="min-w-[7.5rem] flex-1 lg:min-w-0">
                <span aria-hidden className={`block h-1.5 rounded-full ${agora ? "bg-brand" : feito ? "bg-brand/50" : "bg-sunken"}`} />
                <span className={`mt-1.5 block text-caption ${agora ? "font-semibold text-ink" : feito ? "text-ink-2" : "text-muted"}`}>
                  {FASE_CURTA[k] ?? l}{agora && <span className="sr-only"> (fase atual)</span>}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
      {mostrarSugestao && (
        <div className="flex flex-wrap items-center gap-2 rounded-[12px] border border-brand-100 bg-brand-50 px-3.5 py-2.5 text-small text-ink">
          <Sparkles size={14} className="text-brand-700" aria-hidden />
          <span>A IA sugere: <strong>{faseLabel(sugerida)}</strong>{fase ? <> (hoje: {faseLabel(fase)})</> : null}</span>
          {podeEditar && (
            <span className="ml-auto flex gap-2">
              <button type="button" className="btn-ghost px-3 py-1 text-sm" disabled={pending} onClick={() => run(() => decidirFaseSugerida(id, false))}>Manter o meu</button>
              <button type="button" className="btn-primary px-3 py-1 text-sm" disabled={pending} onClick={() => run(() => decidirFaseSugerida(id, true))}>Aplicar</button>
            </span>
          )}
        </div>
      )}
      {erro && <p role="alert" className="text-small text-danger">{erro}</p>}
    </div>
  );
}
