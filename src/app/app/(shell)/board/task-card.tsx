"use client";
import Link from "@/components/link";
import { useState, useTransition } from "react";
import { Archive, FolderOpen, ListChecks, PanelRight, Repeat, Workflow } from "lucide-react";
import { moveTaskV2, archiveTask } from "../../_actions/board";
import { MoveButtons } from "./move-buttons";
import { CardMenu } from "./card-menu";
import { DeleteTaskButton } from "./delete-task";
import { useArrastavel } from "./dnd";
import { LABEL_CLASS, type LabelColor, type TaskCol } from "./board-config";

export type Responsavel = { curto: string; nome: string } | null;
export type LabelChip = { id: string; name: string; color: LabelColor };

/** Cartão de tarefa. O título abre a gaveta de detalhe; mover por botões (acessível por teclado e no celular). */
export function TaskCard({ id, col, title, priority, due, hoje, processo, cliente, processoHref = null, clienteHref = null, responsavel, apoios, tipo, labels, checklist, parado, recorrente, cols, openHref, podeMexer = true, fluxo = null }: {
  id: string; col: TaskCol; title: string; priority: string; due: string | null; hoje: string; processo: string | null; cliente: string | null;
  responsavel: Responsavel; apoios: NonNullable<Responsavel>[]; tipo: string | null; labels: LabelChip[]; checklist: { feitos: number; total: number };
  parado: number; recorrente: boolean; cols: { key: TaskCol; label: string }[]; openHref: string;
  /** false: sem mover nem arquivar (função sem "tarefa.editar", ou tarefa de outra pessoa sem "tarefa.outros"). */
  podeMexer?: boolean;
  /** Ficha do processo e do cliente (o do cliente só chega para quem pode ver clientes). */
  processoHref?: string | null; clienteHref?: string | null;
  /** Tarefa criada por um fluxo de trabalho: prazo de origem (Escritório › Fluxos de trabalho). */
  fluxo?: { rotulo: string; titulo: string; href: string } | null;
}) {
  const late = !!due && due < hoje && col !== "feito";
  const venceHoje = due === hoje && col !== "feito";
  const arr = useArrastavel({ id, from: col, title, desligado: !podeMexer });
  // link dentro do cartão arrastável: draggable={false} deixa o arraste com o cartão; no celular o alvo tem 40px de altura
  const ligacao = "inline-flex min-w-0 items-center hover:text-ink hover:underline max-sm:min-h-10";
  return (
    <article {...arr.props} className={`card app-cartao p-3.5 text-sm hover:shadow-raised ${priority === "alta" ? "border-l-4 border-l-danger" : ""} ${arr.movendo ? "opacity-40" : ""} ${"draggable" in arr.props ? "cursor-grab active:cursor-grabbing" : ""}`} aria-label={title}>
      <Link href={openHref} scroll={false} className={`block font-semibold leading-snug text-ink hover:underline max-sm:flex max-sm:min-h-10 max-sm:items-center ${col === "feito" ? "text-muted line-through" : ""}`}>
        {title}
      </Link>
      {(tipo || processo || cliente) && (
        <p className="mt-0.5 flex min-w-0 items-center gap-x-1.5 overflow-hidden text-xs text-muted" title={[tipo, processo, cliente].filter(Boolean).join(" · ")}>
          {tipo && <span className="min-w-0 truncate">{tipo}</span>}
          {tipo && (processo || cliente) && <span aria-hidden>·</span>}
          {/* o número do processo não encolhe: o corte cai no tipo e no cliente */}
          {processo && (processoHref
            ? <Link href={processoHref} draggable={false} className="inline-flex shrink-0 items-center whitespace-nowrap hover:text-ink hover:underline max-sm:min-h-10">{processo}<span className="sr-only"> (abrir o processo)</span></Link>
            : <span className="shrink-0 whitespace-nowrap">{processo}</span>)}
          {processo && cliente && <span aria-hidden>·</span>}
          {cliente && (clienteHref
            ? <Link href={clienteHref} draggable={false} className={ligacao}><span className="truncate">{cliente}</span><span className="sr-only"> (abrir o cliente)</span></Link>
            : <span className="min-w-0 truncate">{cliente}</span>)}
        </p>
      )}
      {fluxo && (
        <Link href={fluxo.href} scroll={false} title={fluxo.titulo} className="mt-1 flex items-center gap-1 truncate text-xs text-brand-700 hover:underline">
          <Workflow size={12} className="shrink-0" aria-hidden /><span className="sr-only">Do fluxo, prazo: </span><span className="truncate">{fluxo.rotulo}</span>
        </Link>
      )}
      {labels.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-1" aria-label="Etiquetas">
          {labels.map((l) => <li key={l.id} className={`badge ${LABEL_CLASS[l.color]}`}>{l.name}</li>)}
        </ul>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        {due && (
          <span className={`rounded-md border px-1.5 py-0.5 font-mono tabular-nums slashed-zero ${late ? "border-deadline-critical-line bg-deadline-critical-bg font-semibold text-danger-700" : venceHoje ? "border-deadline-soon-line bg-deadline-soon-bg font-semibold text-deadline-soon" : "border-deadline-ok-line bg-deadline-ok-bg text-deadline-ok"}`}>
            {due.split("-").reverse().slice(0, 2).join("/")}{late ? " · atrasada" : venceHoje ? " · hoje" : ""}
          </span>
        )}
        {checklist.total > 0 && (
          <span className={checklist.feitos === checklist.total ? "text-brand-700" : "text-ink-2"} title="Checklist">
            <ListChecks size={12} className="mr-0.5 inline" aria-hidden />{checklist.feitos}/{checklist.total}
            <span className="sr-only"> passos feitos</span>
          </span>
        )}
        {recorrente && <span className="text-muted" title="Repete"><Repeat size={12} aria-label="Repete" role="img" /></span>}
        {parado >= 3 && col !== "feito" && <span className="text-muted">parada há {parado}d</span>}
        <span className={`ml-auto ${responsavel ? "text-ink-2" : "text-muted"}`}
          title={[responsavel ? `Responsável: ${responsavel.nome}` : null, apoios.length ? `Apoio: ${apoios.map((a) => a.nome).join(", ")}` : null].filter(Boolean).join(" · ") || undefined}>
          {responsavel ? responsavel.curto : "sem responsável"}{apoios.length === 1 ? ` + ${apoios[0].curto}` : apoios.length > 1 ? ` + ${apoios.length} no apoio` : ""}
        </span>
      </div>
      <div className="mt-1 flex items-end gap-1">
        <div className="min-w-0 flex-1">{podeMexer && <MoveButtons idBase={`t-${id}`} cols={cols} current={col} mover={(k) => moveTaskV2(id, k)} />}</div>
        <div className="shrink-0 pb-0.5">
          <CardMenu titulo={`tarefa ${title}`} rotuloMover="Mover para coluna…" cols={cols} current={col} mover={podeMexer ? (k) => moveTaskV2(id, k) : undefined}
            itens={[
              { tipo: "link", label: "Abrir a tarefa", href: openHref, scroll: false, icon: <PanelRight size={14} aria-hidden /> },
              ...(processoHref ? [{ tipo: "link" as const, label: "Abrir o processo", href: processoHref, icon: <FolderOpen size={14} aria-hidden /> }] : []),
              ...(podeMexer ? [{ tipo: "acao" as const, label: "Arquivar", onSelect: () => archiveTask(id, true), icon: <Archive size={14} aria-hidden />, confirmar: "Arquivar esta tarefa? Ela sai do quadro e pode ser restaurada em Arquivadas." }] : []),
            ]} />
        </div>
      </div>
    </article>
  );
}

/** Linha de tarefa arquivada, com Restaurar (e Excluir, para quem tem a permissão). */
export function ArchivedTask({ id, title, quando, openHref, podeExcluir = false, podeRestaurar = true }: { id: string; title: string; quando: string; openHref: string; podeExcluir?: boolean; podeRestaurar?: boolean }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <li className="card flex min-h-11 flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
      <Link href={openHref} scroll={false} className="min-w-0 flex-1 truncate font-semibold hover:underline" title={title}>{title}</Link>
      <span className="text-xs text-muted">arquivada em {quando}</span>
      {podeRestaurar && (
        <button type="button" className="btn-ghost px-3 py-1 text-small" disabled={pending}
          onClick={() => start(async () => { setErr(null); const r = await archiveTask(id, false); if (!r.ok) setErr(r.error); })}>
          {pending ? "Restaurando…" : "Restaurar"}
        </button>
      )}
      {podeExcluir && <DeleteTaskButton id={id} title={title} compacto />}
      {err && <span role="alert" className="w-full text-small text-danger">{err}</span>}
    </li>
  );
}
