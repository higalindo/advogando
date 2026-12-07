"use client";
import Link from "@/components/link";
import { useRouter } from "@/lib/nav-painel";
import type { MouseEvent } from "react";
import { FolderOpen, PanelRight, Sparkles } from "lucide-react";
import { setProcessEtapa } from "../../_actions/board";
import { MoveButtons } from "./move-buttons";
import { CardMenu } from "./card-menu";
import { useArrastavel } from "./dnd";
import type { EtapaProcesso } from "./board-config";

/** Clique que não deve abrir o processo (links, botões, menus, campos). */
const INTERATIVO = "a, button, input, select, textarea, [role='menu'], [role='menuitem']";

/**
 * Cartão de processo por etapa. Título = partes ("Fulano x Beltrano e outros"); embaixo o número, tribunal e área.
 * Clicar no cartão abre a ficha do processo; o resumo rápido no quadro fica no menu "…" (e no aviso de sugestão).
 * A sugestão de etapa é só um aviso: nada muda sem clique.
 */
export function ProcessCard({ id, numero, titulo, tribunal, classe, cliente, area, suspenso, etapa, parado, sugestao, cols, openHref }: {
  id: string; numero: string;
  /** Partes do processo; sem partes cadastradas, o cartão usa o número como título. */
  titulo: string | null;
  tribunal: string | null; classe: string | null; cliente: string | null; area: string | null; suspenso: boolean;
  etapa: EtapaProcesso; parado: number; sugestao: string | null; cols: { key: EtapaProcesso; label: string }[];
  /** Resumo rápido no próprio quadro (gaveta). */
  openHref: string;
}) {
  const router = useRouter();
  const nome = titulo || numero;
  const arr = useArrastavel({ id, from: etapa, title: nome });
  const ficha = `/app/processos/${id}`;
  const abrir = (e: MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest(INTERATIVO) || window.getSelection()?.toString()) return;
    if (e.metaKey || e.ctrlKey) window.open(ficha, "_blank", "noopener");
    else router.push(ficha);
  };
  return (
    <article {...arr.props} onClick={abrir}
      className={`card app-cartao cursor-pointer p-3.5 text-sm hover:shadow-raised ${arr.movendo ? "opacity-40" : ""} ${"draggable" in arr.props ? "active:cursor-grabbing" : ""}`}
      aria-label={`Processo ${nome}`}>
      <Link href={ficha} className="line-clamp-2 font-semibold leading-snug text-ink hover:underline" title={nome}>{nome}</Link>
      {titulo && <p className="mt-1 truncate text-data text-ink-2" title={numero}>{numero}</p>}
      <div className="mt-1.5 flex flex-wrap items-center gap-1 text-xs">
        {tribunal && <span className="badge border-line bg-sunken font-mono tracking-normal text-ink-2">{tribunal}</span>}
        {area && <span className="badge border-tag-stone-line bg-tag-stone text-tag-stone-ink">{area}</span>}
        {suspenso && <span className="badge border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon">Suspenso</span>}
      </div>
      {(cliente || classe) && <p className="mt-1 truncate text-xs text-muted" title={[cliente, classe].filter(Boolean).join(" · ")}>{[cliente, classe].filter(Boolean).join(" · ")}</p>}
      {parado >= 90 && etapa !== "encerrado" && <p className="mt-1 text-xs text-muted">nesta etapa há {parado}d</p>}
      {sugestao && (
        <Link href={openHref} scroll={false} className="mt-2 flex items-center gap-1 rounded-lg border border-info/20 bg-info-50 px-2 py-1 text-xs text-ink hover:underline">
          <Sparkles size={12} aria-hidden /> Sugestão: {sugestao}
        </Link>
      )}
      <div className="mt-1 flex items-end gap-1">
        <div className="min-w-0 flex-1"><MoveButtons idBase={`p-${id}`} cols={cols} current={etapa} mover={(k) => setProcessEtapa(id, k)} /></div>
        <div className="shrink-0 pb-0.5">
          <CardMenu titulo={`processo ${nome}`} cols={cols} current={etapa} mover={(k) => setProcessEtapa(id, k)}
            itens={[
              { tipo: "link", label: "Abrir o processo", href: ficha, icon: <FolderOpen size={14} aria-hidden /> },
              { tipo: "link", label: "Resumo aqui no quadro", href: openHref, scroll: false, icon: <PanelRight size={14} aria-hidden /> },
            ]} />
        </div>
      </div>
    </article>
  );
}
