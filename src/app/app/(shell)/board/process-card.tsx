"use client";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { setProcessEtapa } from "../../_actions/board";
import { MoveButtons } from "./move-buttons";
import { useArrastavel } from "./dnd";
import type { EtapaProcesso } from "./board-config";

/** Cartão de processo por etapa. A sugestão de etapa é só um aviso: nada muda sem clique. */
export function ProcessCard({ id, numero, tribunal, classe, cliente, area, suspenso, etapa, parado, sugestao, cols, openHref }: {
  id: string; numero: string; tribunal: string | null; classe: string | null; cliente: string | null; area: string | null; suspenso: boolean;
  etapa: EtapaProcesso; parado: number; sugestao: string | null; cols: { key: EtapaProcesso; label: string }[]; openHref: string;
}) {
  const arr = useArrastavel({ id, from: etapa, title: numero });
  return (
    <article {...arr.props} className={`card p-3 text-sm ${arr.movendo ? "opacity-40" : ""} ${"draggable" in arr.props ? "cursor-grab active:cursor-grabbing" : ""}`} aria-label={`Processo ${numero}`}>
      <Link href={openHref} scroll={false} className="mono block font-semibold text-ink hover:underline">{numero}</Link>
      <p className="truncate text-xs text-muted">{[tribunal, classe].filter(Boolean).join(" · ") || "—"}</p>
      {cliente && <p className="mt-1 truncate text-xs">{cliente}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-1 text-xs">
        {area && <span className="badge border-line bg-sunken text-ink-2">{area}</span>}
        {suspenso && <span className="badge border-warn/40 bg-warn-50 text-ink">Suspenso</span>}
        {parado >= 90 && etapa !== "encerrado" && <span className="text-muted">nesta etapa há {parado}d</span>}
      </div>
      {sugestao && (
        <Link href={openHref} scroll={false} className="mt-2 flex items-center gap-1 rounded-lg bg-info-50 px-2 py-1 text-xs text-ink hover:underline">
          <Sparkles size={12} aria-hidden /> Sugestão: {sugestao}
        </Link>
      )}
      <MoveButtons idBase={`p-${id}`} cols={cols} current={etapa} mover={(k) => setProcessEtapa(id, k)} />
    </article>
  );
}
