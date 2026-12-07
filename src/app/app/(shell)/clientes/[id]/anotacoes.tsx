"use client";
import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Trash2 } from "lucide-react";
import { relTime } from "@/components/app/bits";
import { confirmar } from "@/components/app/confirmar";
import { addClientNoteV2, deleteClientNoteV2 } from "../../../_actions/clientes";

export type Anotacao = { id: string; body: string; author_name: string | null; created_by: string | null; created_at: string };

const quando = (ts: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(ts));

/** Aba Anotações: uma anotação por registro, com autor e data. Só a equipe vê; não entra na exportação do titular. */
export function Anotacoes({ clientId, notas, podeAnotar, userId, removerOutros, indisponivel = false }: {
  clientId: string; notas: Anotacao[]; podeAnotar: boolean; userId: string;
  /** Pode remover anotação escrita por outra pessoa (anotacao.remover_outros). */
  removerOutros: boolean; indisponivel?: boolean;
}) {
  const router = useRouter();
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [apagando, setApagando] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const uid = useId();

  return (
    <section aria-labelledby={`${uid}-t`} className="space-y-4">
      <h2 id={`${uid}-t`} className="text-overline text-ink-2">Anotações internas{notas.length ? <span className="font-mono font-medium tracking-normal text-muted"> · {notas.length}</span> : null}</h2>
      {indisponivel && <p className="hint">As anotações ficam disponíveis depois da atualização do banco.</p>}
      {podeAnotar && !indisponivel && (
        <form className="card p-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!texto.trim()) return;
            setErro(null);
            start(async () => {
              const r = await addClientNoteV2(clientId, texto).catch(() => ({ ok: false as const, error: "Falha de conexão. Tente de novo." }));
              if (!r.ok) { setErro(r.error); return; }
              setTexto("");
              router.refresh();
              area.current?.focus();
            });
          }}>
          <label htmlFor={`${uid}-n`} className="text-sm font-medium text-ink">Nova anotação</label>
          <textarea id={`${uid}-n`} ref={area} rows={3} maxLength={4000} value={texto} onChange={(e) => setTexto(e.target.value)}
            className="input mt-1 min-h-24" aria-describedby={`${uid}-h`}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
          <p id={`${uid}-h`} className="hint mt-1">Visível só para a equipe do escritório. Não vai para o cliente nem para a exportação dos dados do titular. Ctrl + Enter salva.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button className="btn-primary" disabled={pending || !texto.trim()}>{pending ? "Salvando…" : "Anotar"}</button>
            {erro && <span role="alert" className="text-small text-danger">{erro}</span>}
          </div>
        </form>
      )}
      {erro && !(podeAnotar && !indisponivel) && <p role="alert" className="text-small text-danger">{erro}</p>}
      {notas.length ? (
        <ol className="card divide-y divide-line">
          {notas.map((n) => {
            const pode = (podeAnotar && n.created_by === userId) || removerOutros;
            return (
              <li key={n.id} className="px-5 py-4">
                <div className="flex items-start gap-3">
                  <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-body text-ink">{n.body}</p>
                  {pode && (
                    <button type="button" className="shrink-0 rounded-md p-1.5 text-muted hover:bg-sunken hover:text-danger max-sm:-mr-2 max-sm:-mt-2 max-sm:grid max-sm:size-10 max-sm:place-items-center max-sm:p-0" aria-label="Apagar anotação" disabled={apagando === n.id}
                      onClick={async () => {
                        if (!(await confirmar("Apagar esta anotação?"))) return;
                        setApagando(n.id);
                        start(async () => {
                          const r = await deleteClientNoteV2(n.id).catch(() => ({ ok: false as const, error: "Falha de conexão. Tente de novo." }));
                          setApagando(null);
                          if (!r.ok) setErro(r.error); else router.refresh();
                        });
                      }}>
                      <Trash2 size={15} aria-hidden />
                    </button>
                  )}
                </div>
                <p className="mt-1.5 text-caption text-muted">
                  {n.author_name ?? "Equipe"} · <time dateTime={n.created_at} title={quando(n.created_at)} className="font-mono tabular-nums" suppressHydrationWarning>{relTime(n.created_at)}</time>
                </p>
              </li>
            );
          })}
        </ol>
      ) : !indisponivel ? (
        <p className="rounded-[14px] border border-dashed border-line px-5 py-5 font-voice text-[0.9375rem] leading-6">Nenhuma anotação por enquanto. Registre aqui combinados, recados e o que a equipe precisa lembrar.</p>
      ) : null}
    </section>
  );
}
