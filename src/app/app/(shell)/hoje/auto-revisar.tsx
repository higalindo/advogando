"use client";
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import Link from "@/components/link";
import { useRouter } from "@/lib/nav-painel";
import { Check, Sparkles, X } from "lucide-react";
import { manterPrazoAuto, manterPrazosAutoEmLote, descartarPrazoAuto, descartarPrazosAutoEmLote } from "@/app/app/_actions/prazo-auto";
import { MOTIVOS_DESCARTE_AUTO, type MotivoDescarteAuto } from "@/lib/prazos-modo";
import { Carimbo } from "@/components/app/bits";

/**
 * "Agendados automaticamente" (Hoje): prazos que a leitura automática já pôs na Agenda, com lembretes,
 * esperando alguém Manter (revisado_em) ou Descartar (com motivo). Seleção e lote no mesmo visual de confirmar-lote.tsx.
 */

export type ItemAuto = {
  id: string; titulo: string; tribunal: string | null; publicada: string | null; fim: string;
  numero: string | null; href: string;
};

/** Teto do lote (o mesmo das ações). */
const MAX_LOTE = 30;

export function AutoRevisar({ itens, podeManter, podeDescartar }: { itens: ItemAuto[]; podeManter: boolean; podeDescartar: boolean }) {
  const router = useRouter();
  const [sel, setSel] = useState<Set<string>>(new Set());
  // carimbo: "Revisado" só depois de Manter; "Descartado" depois de Descartar
  const [msg, setMsg] = useState<{ ok: boolean; text: string; carimbo?: "Revisado" | "Descartado" } | null>(null);
  const [descartar, setDescartar] = useState<string[] | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const mapa = useMemo(() => new Map(itens.map((i) => [i.id, i])), [itens]);
  // Itens que saíram da lista (revisados por outra pessoa) saem da seleção
  useEffect(() => { setSel((s) => new Set([...s].filter((id) => mapa.has(id)))); }, [mapa]);

  const podeAgir = podeManter || podeDescartar;
  const lote = podeAgir && itens.length >= 2;
  const selecionados = [...sel].filter((id) => mapa.has(id));
  const todos = selecionados.length > 0 && selecionados.length === Math.min(itens.length, MAX_LOTE);
  const toggle = (id: string, on: boolean) => setSel((s) => {
    const n = new Set(s);
    if (on && n.size < MAX_LOTE) n.add(id); else if (!on) n.delete(id);
    return n;
  });

  const manter = (ids: string[]) => {
    setMsg(null);
    setOcupado(ids.length === 1 ? ids[0] : "lote");
    start(async () => {
      try {
        if (ids.length === 1) {
          const r = await manterPrazoAuto(ids[0]);
          setMsg(r.ok ? { ok: true, text: "Prazo mantido na Agenda.", carimbo: "Revisado" } : { ok: false, text: r.error });
        } else {
          const r = await manterPrazosAutoEmLote(ids);
          if (!r.ok) setMsg({ ok: false, text: r.error });
          else setMsg({ ok: !r.falhas, carimbo: r.feitos ? "Revisado" : undefined, text: `${r.feitos === 1 ? "1 prazo mantido" : `${r.feitos} prazos mantidos`}${r.falhas ? `; ${r.falhas} não ${r.falhas === 1 ? "pôde" : "puderam"} ser mantido${r.falhas === 1 ? "" : "s"}` : ""}.` });
        }
        setSel(new Set());
        router.refresh();
      } catch {
        setMsg({ ok: false, text: "Não foi possível salvar agora. Confira a conexão e tente de novo." });
      } finally {
        setOcupado(null);
      }
    });
  };

  const concluirDescarte = (text: string, ok: boolean, algum: boolean) => {
    setMsg({ ok, text, carimbo: algum ? "Descartado" : undefined });
    setDescartar(null);
    setSel(new Set());
    router.refresh();
  };

  return (
    <div>
      {lote && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-[14px] border border-line bg-sheet px-4 py-2.5 text-small shadow-sheet">
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={todos} onChange={(e) => setSel(e.target.checked ? new Set(itens.slice(0, MAX_LOTE).map((i) => i.id)) : new Set())} />
            Selecionar todos
          </label>
          <span className="text-muted" aria-live="polite">{selecionados.length ? `${selecionados.length} selecionado${selecionados.length === 1 ? "" : "s"}` : "Selecione para manter ou descartar vários."}</span>
          <span className="ml-auto flex flex-wrap gap-2">
            {podeManter && (
              <button type="button" className="btn-brand" disabled={!selecionados.length || pending} onClick={() => manter(selecionados)}>
                <Check size={15} aria-hidden />{ocupado === "lote" ? "Mantendo…" : `Manter${selecionados.length ? ` (${selecionados.length})` : ""}`}
              </button>
            )}
            {podeDescartar && (
              <button type="button" className="btn-ghost" disabled={!selecionados.length || pending} aria-haspopup="dialog" onClick={() => setDescartar(selecionados)}>
                Descartar{selecionados.length ? ` (${selecionados.length})` : ""}
              </button>
            )}
          </span>
        </div>
      )}
      {msg && !descartar && (
        <p role={msg.ok ? "status" : "alert"} className={`mb-3 flex flex-wrap items-center gap-2 text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>
          {msg.carimbo && <Carimbo>{msg.carimbo}</Carimbo>}{msg.text}
        </p>
      )}

      <ul className="app-escada card divide-y divide-line overflow-hidden">
        {itens.map((i) => (
          <li key={i.id} className="px-5 py-4 text-small">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-caption text-muted">
              {lote && (
                <label className="inline-flex items-center gap-1.5 text-small text-ink-2">
                  <input type="checkbox" checked={sel.has(i.id)} disabled={!sel.has(i.id) && sel.size >= MAX_LOTE}
                    onChange={(e) => toggle(i.id, e.target.checked)} aria-label={`Selecionar "${i.titulo}"`} />
                  Selecionar
                </label>
              )}
              <span className="text-data text-ink-2">{i.tribunal ?? "—"}</span>
              {i.publicada && <span>· disponibilizada em {i.publicada}</span>}
              <span className="badge ml-auto border-info/30 bg-info-50 text-info"><Sparkles size={12} aria-hidden />Automático</span>
            </div>
            <Link href={i.href} scroll={false} className="mt-2 block text-ui font-semibold text-ink underline-offset-2 hover:underline">{i.titulo}</Link>
            <p className="mt-0.5 text-data text-muted">
              fatal <span className="font-mono font-semibold tabular-nums text-ink">{i.fim}</span> · {i.numero ?? "Processo não cadastrado"}
            </p>
            {podeAgir ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {podeManter && (
                  <button type="button" className="btn-brand" disabled={pending} onClick={() => manter([i.id])}>
                    {ocupado === i.id ? "Mantendo…" : "Manter"}
                  </button>
                )}
                {podeDescartar && <button type="button" className="btn-ghost" disabled={pending} aria-haspopup="dialog" onClick={() => setDescartar([i.id])}>Descartar</button>}
                <Link href={i.href} scroll={false} className="btn-link self-center text-small">Conferir a contagem</Link>
              </div>
            ) : (
              <p className="mt-2 text-small text-muted">Quem tem a permissão &quot;Confirmar prazo&quot; pode manter; quem tem &quot;Dispensar prazo ou registrar que não foi cumprido&quot; pode descartar.</p>
            )}
          </li>
        ))}
      </ul>

      {descartar && (
        <DescartarAuto ids={descartar} titulo={descartar.length === 1 ? mapa.get(descartar[0])?.titulo ?? "Prazo" : null}
          onCancelar={() => setDescartar(null)} onFeito={concluirDescarte} />
      )}
    </div>
  );
}

function DescartarAuto({ ids, titulo, onCancelar, onFeito }: {
  ids: string[]; titulo: string | null; onCancelar: () => void; onFeito: (text: string, ok: boolean, algum: boolean) => void;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const [motivo, setMotivo] = useState<MotivoDescarteAuto | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const confirmar = () => {
    if (!motivo) return;
    setErro(null);
    start(async () => {
      try {
        if (ids.length === 1) {
          const r = await descartarPrazoAuto(ids[0], motivo);
          if (!r.ok) { setErro(r.error); return; }
          onFeito("Prazo descartado. Saiu da Agenda e dos lembretes.", true, true);
        } else {
          const r = await descartarPrazosAutoEmLote(ids, motivo);
          if (!r.ok) { setErro(r.error); return; }
          onFeito(`${r.feitos === 1 ? "1 prazo descartado" : `${r.feitos} prazos descartados`}${r.falhas ? `; ${r.falhas} não ${r.falhas === 1 ? "pôde" : "puderam"} ser descartado${r.falhas === 1 ? "" : "s"}` : ""}.`, !r.falhas, r.feitos > 0);
        }
      } catch {
        setErro("Não foi possível descartar agora. Confira a conexão e tente de novo.");
      }
    });
  };

  return (
    <dialog ref={ref} aria-labelledby={`${id}-t`} onClose={onCancelar} onClick={(e) => { if (e.target === ref.current && !pending) onCancelar(); }}
      className="card m-auto w-[calc(100%-2rem)] max-w-[480px] p-0 text-left shadow-overlay backdrop:bg-scrim">
      <div className="p-5">
        <div className="mb-2 flex items-start gap-3">
          <h2 id={`${id}-t`} className="text-heading text-ink">{titulo ? "Descartar este prazo?" : `Descartar ${ids.length} prazos?`}</h2>
          <button type="button" className="-my-2 -mr-2 ml-auto grid size-11 shrink-0 place-items-center rounded-md text-muted hover:bg-sunken hover:text-ink sm:-my-1 sm:-mr-1.5 sm:size-9" aria-label="Fechar" onClick={onCancelar}><X size={18} /></button>
        </div>
        {titulo && <p className="text-small font-semibold text-ink">{titulo}</p>}
        <p className="mt-1 text-body text-ink-2">O prazo sai da Agenda e dos lembretes. Escolha o motivo:</p>
        <fieldset className="mt-3 space-y-2">
          <legend className="sr-only">Motivo do descarte</legend>
          {(Object.keys(MOTIVOS_DESCARTE_AUTO) as MotivoDescarteAuto[]).map((m) => (
            <label key={m} className="flex items-center gap-2 text-small text-ink">
              <input type="radio" name={`${id}-motivo`} value={m} checked={motivo === m} onChange={() => setMotivo(m)} />
              {MOTIVOS_DESCARTE_AUTO[m]}
            </label>
          ))}
        </fieldset>
        {erro && <p role="alert" className="mt-3 text-sm text-danger">{erro}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className="btn bg-danger text-on-danger hover:bg-danger/90" disabled={pending || !motivo} onClick={confirmar}>
            {pending ? "Descartando…" : "Descartar"}
          </button>
          <button type="button" className="btn-link" onClick={onCancelar}>Cancelar</button>
        </div>
      </div>
    </dialog>
  );
}
