"use client";
import { useState, useTransition } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";

type R = { ok: true } | { ok: false; error: string };

/**
 * Mover um cartão para a coluna anterior ou seguinte com botões (teclado, leitor de tela e celular).
 * `bloqueios[coluna]` desliga o botão daquela coluna e mostra o porquê.
 */
export function MoveButtons<K extends string>({ idBase, cols, current, mover, bloqueios = {}, semVoltar = false }: {
  idBase: string; cols: { key: K; label: string }[]; current: K; mover: (k: K) => Promise<R>;
  bloqueios?: Partial<Record<K, string>>; semVoltar?: boolean;
}) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const i = cols.findIndex((c) => c.key === current);
  const prev = !semVoltar && i > 0 ? cols[i - 1] : null;
  const next = i === -1 ? cols[0] ?? null : i < cols.length - 1 ? cols[i + 1] : null;
  const motivo = next ? bloqueios[next.key] : undefined;

  const go = (k: K) => {
    setErr(null);
    start(async () => {
      const r = await mover(k);
      if (!r.ok) setErr(r.error);
    });
  };

  if (!prev && !next) return null;
  return (
    <div className="mt-2">
      <div className="flex gap-1">
        {prev && (
          <button type="button" className="btn-ghost min-h-10 min-w-10 px-2 py-1 text-small sm:min-h-0 sm:min-w-0" disabled={pending} onClick={() => go(prev.key)}
            aria-label={`Voltar para ${prev.label}`} title={`Voltar para ${prev.label}`}>
            <ArrowLeft size={14} aria-hidden />
          </button>
        )}
        {next && (
          <button type="button" className="btn-ghost min-h-10 flex-1 px-2 py-1 text-small sm:min-h-0" disabled={pending || !!motivo} onClick={() => go(next.key)}
            aria-describedby={motivo ? `${idBase}-motivo` : undefined}>
            {pending ? "Movendo…" : <>{next.label} <ArrowRight size={14} aria-hidden /></>}
          </button>
        )}
      </div>
      {motivo && <p id={`${idBase}-motivo`} className="mt-1 text-small text-muted">{motivo}</p>}
      {err && <p role="alert" className="mt-1 text-small text-danger">{err}</p>}
    </div>
  );
}
