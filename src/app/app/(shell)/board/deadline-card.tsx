"use client";
import Link from "@/components/link";
import { useState, useTransition } from "react";
import { CheckCircle2, FileText, FolderOpen, PanelRight } from "lucide-react";
import { moveDeadlineEtapa, conferirPrazo } from "../../_actions/board";
import { MoveButtons } from "./move-buttons";
import { CardMenu, type ItemMenu } from "./card-menu";
import { ConfirmarPrazoButton } from "./confirmar-prazo";
import { useArrastavel } from "./dnd";
import type { EtapaPrazo } from "./board-config";
import type { Responsavel } from "./task-card";

const TOM = { danger: "text-danger font-semibold", warn: "text-warn font-semibold", ok: "text-brand-700", muted: "text-muted" } as const;

/**
 * Cartão de prazo. Mostra meta interna e data fatal, a situação em dias úteis e quem conferiu.
 * Sugeridos ("A confirmar") não se movem: levam à publicação para conferir a contagem e confirmar.
 */
export function DeadlineCard(p: {
  id: string; title: string; processo: string | null;
  /** Cliente do processo (também entra na busca). */
  cliente?: string | null;
  fatal: string | null; meta: string | null;
  situacao: { texto: string; tom: keyof typeof TOM }; etapa: EtapaPrazo; sugerido: boolean;
  responsavel: Responsavel; conferidoPor: string | null; conferidoTribunal: boolean; parado: number;
  cols: { key: EtapaPrazo; label: string }[]; bloqueios: Partial<Record<EtapaPrazo, string>>; semVoltar: boolean;
  podeConferirAgora: boolean; openHref: string; publicacaoHref: string | null;
  /** Ficha do processo: o número vira link e entra no menu "…". */
  processoHref?: string | null;
  /** "A confirmar": confirmar ali mesmo (quem tem prazo.confirmar). null = só o link para conferir. */
  confirmar?: "confirmar" | "cadastrar" | null;
  /** Agendado automaticamente e ainda não revisado: selo discreto que leva ao Hoje (Manter ou Descartar). Não é provisório. */
  autoRevisar?: boolean;
}) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const dm = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().slice(0, 2).join("/") : "—");
  const mostraMeta = !!p.meta && !!p.fatal && p.meta < p.fatal && p.etapa !== "concluido";
  // sugeridos não se arrastam: precisam ser conferidos e confirmados na publicação
  const itensMenu: ItemMenu[] = [
    { tipo: "link", label: "Abrir o prazo", href: p.openHref, scroll: false, icon: <PanelRight size={14} aria-hidden /> },
    ...(p.publicacaoHref ? [{ tipo: "link" as const, label: p.publicacaoHref.startsWith("/app/publicacoes") ? "Abrir a publicação" : "Abrir na Agenda", href: p.publicacaoHref, icon: <FileText size={14} aria-hidden /> }] : []),
    ...(p.processoHref ? [{ tipo: "link" as const, label: "Abrir o processo", href: p.processoHref, icon: <FolderOpen size={14} aria-hidden /> }] : []),
  ];
  const arr = useArrastavel({ id: p.id, from: p.etapa, title: p.title, bloqueios: p.bloqueios, semVoltar: p.semVoltar, desligado: p.sugerido });

  return (
    <article {...arr.props} className={`card app-cartao p-3.5 text-sm hover:shadow-raised ${p.sugerido ? "dashed-pending" : ""} ${arr.movendo ? "opacity-40" : ""} ${"draggable" in arr.props ? "cursor-grab active:cursor-grabbing" : ""}`} aria-label={p.title}>
      <Link href={p.openHref} scroll={false} className={`block font-semibold leading-snug text-ink hover:underline max-sm:flex max-sm:min-h-10 max-sm:items-center ${p.etapa === "concluido" ? "text-muted line-through" : ""}`}>
        {p.title}
      </Link>
      {p.processo && p.processoHref ? (
        // draggable={false}: o arraste continua sendo do cartão, não do link
        <p className="mt-1 flex min-w-0 text-data text-muted" title={p.processo}>
          <Link href={p.processoHref} draggable={false} className="inline-flex min-w-0 items-center hover:text-ink hover:underline max-sm:min-h-10">
            <span className="truncate">{p.processo}</span><span className="sr-only"> (abrir o processo)</span>
          </Link>
        </p>
      ) : (
        <p className="mt-1 truncate text-data text-muted" title={p.processo ?? undefined}>{p.processo ?? "sem processo"}</p>
      )}
      {p.cliente && <p className="mt-0.5 truncate text-xs text-ink-2" title={p.cliente}>{p.cliente}</p>}
      <p className="mt-2 flex flex-wrap items-center gap-1.5 text-caption">
        <span className={`rounded-md border px-1.5 py-0.5 font-mono tabular-nums slashed-zero ${p.etapa === "concluido" ? "border-line bg-sunken text-muted" : p.situacao.tom === "danger" ? "border-deadline-critical-line bg-deadline-critical-bg text-danger-700" : p.situacao.tom === "warn" ? "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon" : "border-deadline-ok-line bg-deadline-ok-bg text-deadline-ok"}`}>Fatal {dm(p.fatal)}</span>
        {mostraMeta && <span className="font-mono tabular-nums text-ink-2">meta {dm(p.meta)}</span>}
        {p.autoRevisar && (
          <Link href="/app/hoje#h-auto" className="badge border-line bg-sunken text-ink-2 hover:bg-sheet hover:text-ink"
            title="Agendado automaticamente pela leitura da publicação. Revise na tela Hoje: mantenha ou descarte.">
            Automático · revisar
          </Link>
        )}
      </p>
      {p.etapa !== "concluido" && <p className={`mt-1 text-caption ${TOM[p.situacao.tom]}`}>{p.situacao.texto}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line pt-2 text-caption">
        {p.conferidoPor && <span className="text-brand-700"><CheckCircle2 size={12} className="mr-0.5 inline" aria-hidden />conferido por {p.conferidoPor}</span>}
        {p.conferidoTribunal && <span className="text-brand-700">✓ no tribunal</span>}
        {p.parado >= 3 && p.etapa !== "concluido" && !p.sugerido && <span className="text-muted">parado há {p.parado}d</span>}
        <span className={`ml-auto ${p.responsavel ? "text-ink-2" : "text-muted"}`} title={p.responsavel ? `Responsável: ${p.responsavel.nome}` : undefined}>
          {p.responsavel ? p.responsavel.curto : "sem responsável"}
        </span>
        {p.sugerido && <CardMenu titulo={`prazo ${p.title}`} itens={itensMenu} />}
      </div>
      {p.sugerido ? (
        p.confirmar ? (
          <div className="mt-2 flex flex-wrap items-start gap-1">
            <ConfirmarPrazoButton id={p.id} fatal={p.fatal} modo={p.confirmar} className="btn-primary px-2 py-1 text-small">
              {p.confirmar === "cadastrar" ? "Cadastrar e confirmar" : "Confirmar"}
            </ConfirmarPrazoButton>
            {p.publicacaoHref && <Link href={p.publicacaoHref} className="btn-ghost px-2 py-1 text-small">Conferir antes</Link>}
          </div>
        ) : (
          p.publicacaoHref && <Link href={p.publicacaoHref} className="btn-ghost mt-2 w-full px-2 py-1 text-small">Conferir e confirmar</Link>
        )
      ) : (
        <>
          {p.podeConferirAgora && (
            <div className="mt-2 flex gap-1">
              <button type="button" className="btn-primary flex-1 px-2 py-1 text-small" disabled={pending}
                onClick={() => start(async () => { setErr(null); const r = await conferirPrazo(p.id, true); if (!r.ok) setErr(r.error); })}>
                {pending ? "Registrando…" : "Conferi, está certo"}
              </button>
              <Link href={p.openHref} scroll={false} className="btn-ghost px-2 py-1 text-small">Devolver</Link>
            </div>
          )}
          {err && <p role="alert" className="mt-1 text-small text-danger">{err}</p>}
          <div className="mt-1 flex items-end gap-1">
            <div className="min-w-0 flex-1">
              <MoveButtons idBase={`d-${p.id}`} cols={p.cols} current={p.etapa} mover={(k) => moveDeadlineEtapa(p.id, k)} bloqueios={p.bloqueios} semVoltar={p.semVoltar} />
            </div>
            <div className="shrink-0 pb-0.5">
              <CardMenu titulo={`prazo ${p.title}`} cols={p.cols} current={p.etapa} mover={(k) => moveDeadlineEtapa(p.id, k)}
                bloqueios={p.bloqueios} semVoltar={p.semVoltar} itens={itensMenu} />
            </div>
          </div>
        </>
      )}
    </article>
  );
}
