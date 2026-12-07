"use client";
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "@/lib/nav-painel";
import { CheckCheck, X } from "lucide-react";
import { confirmarPrazosEmLote } from "@/app/app/_actions/hoje-lote";
import { Carimbo } from "@/components/app/bits";

/**
 * Confirmação em lote dos prazos "a confirmar" do Hoje.
 * LoteProvider guarda a seleção; SelecionarPrazo é a caixa em cada cartão; LoteBarra abre a conferência,
 * onde cada prazo precisa de "Conferi" marcado antes de confirmar.
 */

export type ItemLote = { id: string; titulo: string; fim: string; numero: string | null; semProcesso: boolean };

type Ctx = { itens: Map<string, ItemLote>; sel: Set<string>; toggle: (id: string, on: boolean) => void; limpar: () => void; setTodos: (on: boolean) => void };
const LoteCtx = createContext<Ctx | null>(null);

export function LoteProvider({ itens, children }: { itens: ItemLote[]; children: ReactNode }) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const mapa = useMemo(() => new Map(itens.map((i) => [i.id, i])), [itens]);
  // Itens que saíram da lista (confirmados ou alterados por outra pessoa) saem da seleção
  useEffect(() => { setSel((s) => new Set([...s].filter((id) => mapa.has(id)))); }, [mapa]);
  const value: Ctx = {
    itens: mapa, sel,
    toggle: (id, on) => setSel((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; }),
    limpar: () => setSel(new Set()),
    setTodos: (on) => setSel(on ? new Set(mapa.keys()) : new Set()),
  };
  return <LoteCtx.Provider value={value}>{children}</LoteCtx.Provider>;
}

export function SelecionarPrazo({ id, titulo }: { id: string; titulo: string }) {
  const c = useContext(LoteCtx);
  // Mesmo limite da LoteBarra: com menos de 2 itens não há barra, então a caixa não teria efeito.
  if (!c || c.itens.size < 2 || !c.itens.has(id)) return null;
  return (
    <label className="inline-flex items-center gap-1.5 text-small text-ink-2">
      <input type="checkbox" checked={c.sel.has(id)} onChange={(e) => c.toggle(id, e.target.checked)} aria-label={`Selecionar "${titulo}" para confirmar em lote`} />
      Selecionar
    </label>
  );
}

export function LoteBarra() {
  const c = useContext(LoteCtx);
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [conferi, setConferi] = useState<Set<string>>(new Set());
  const [res, setRes] = useState<{ ok: boolean; text: string; falhas?: { titulo: string; error: string }[] } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  if (!c || c.itens.size < 2) return null;
  const selecionados = [...c.sel].map((id) => c.itens.get(id)).filter((i): i is ItemLote => !!i);
  const todos = selecionados.length === c.itens.size;
  const tudoConferido = selecionados.length > 0 && selecionados.every((i) => conferi.has(i.id));

  const abrir = () => { setConferi(new Set()); setRes(null); setOpen(true); };
  const fechar = () => setOpen(false);
  const confirmar = () => start(async () => {
    const r = await confirmarPrazosEmLote(selecionados.map((i) => ({ id: i.id, conferi: conferi.has(i.id) })));
    if (!r.ok) { setRes({ ok: false, text: r.error }); return; }
    const falhas = r.falhas.map((f) => ({ titulo: c.itens.get(f.id)?.titulo ?? "Prazo", error: f.error }));
    const n = r.confirmados.length;
    setRes({ ok: !falhas.length, text: n ? `${n === 1 ? "1 prazo confirmado" : `${n} prazos confirmados`}. Já estão na Agenda e no Board.` : "Nenhum prazo foi confirmado.", falhas });
    for (const id of r.confirmados) c.toggle(id, false);
    if (!falhas.length) fechar();
    router.refresh();
  });

  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-[14px] border border-line bg-sheet px-4 py-2.5 text-small shadow-sheet">
      <label className="inline-flex items-center gap-1.5">
        <input type="checkbox" checked={todos} onChange={(e) => c.setTodos(e.target.checked)} />
        Selecionar todos
      </label>
      <span className="text-muted" aria-live="polite">{selecionados.length ? `${selecionados.length} selecionado${selecionados.length === 1 ? "" : "s"}` : "Selecione os prazos que já conferiu."}</span>
      <button type="button" className="btn-brand ml-auto" disabled={!selecionados.length} aria-haspopup="dialog" onClick={abrir}>
        <CheckCheck size={15} aria-hidden />Confirmar selecionados{selecionados.length ? ` (${selecionados.length})` : ""}
      </button>
      {res && !open && <p role="status" className={`flex w-full flex-wrap items-center gap-2 text-sm ${res.ok ? "text-brand-700" : "text-danger"}`}>{res.ok && <Carimbo>Confirmado</Carimbo>}{res.text}</p>}

      <dialog ref={ref} aria-labelledby={titleId} onClose={fechar} onClick={(e) => { if (e.target === ref.current) fechar(); }}
        className="card m-auto w-[calc(100%-2rem)] max-w-[640px] p-0 text-left shadow-overlay backdrop:bg-scrim">
        {open && (
          <div className="p-5">
            <div className="mb-3 flex items-start gap-3">
              <h2 id={titleId} className="text-heading text-ink">Confirmar {selecionados.length === 1 ? "1 prazo" : `${selecionados.length} prazos`}</h2>
              <button type="button" className="-my-2 -mr-2 ml-auto grid size-11 shrink-0 place-items-center rounded-md text-muted hover:bg-sunken hover:text-ink sm:-my-1 sm:-mr-1.5 sm:size-9" aria-label="Fechar" onClick={fechar}><X size={18} /></button>
            </div>
            <p className="mt-1 text-body text-ink-2">Marque &quot;Conferi&quot; em cada um depois de checar a data e a contagem. Confirmados, vão para a Agenda e o Board.</p>
            <ul className="mt-3 max-h-[50dvh] divide-y divide-line overflow-y-auto rounded-lg border border-line">
              {selecionados.map((i) => (
                <li key={i.id} className="flex items-start gap-3 p-3 text-small">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{i.titulo}</p>
                    <p className="mt-0.5 text-data text-muted">{i.numero ?? "sem número"} · vence {i.fim}{i.semProcesso ? " · o processo será cadastrado" : ""}</p>
                  </div>
                  <label className="inline-flex shrink-0 items-center gap-1.5">
                    <input type="checkbox" checked={conferi.has(i.id)} aria-label={`Conferi "${i.titulo}"`}
                      onChange={(e) => setConferi((s) => { const n = new Set(s); if (e.target.checked) n.add(i.id); else n.delete(i.id); return n; })} />
                    Conferi
                  </label>
                </li>
              ))}
            </ul>
            {res && (
              <div role={res.ok ? "status" : "alert"} className={`mt-3 text-sm ${res.ok ? "text-brand-700" : "text-danger"}`}>
                <p>{res.text}</p>
                {res.falhas && res.falhas.length > 0 && (
                  <ul className="mt-1 list-disc pl-5">
                    {res.falhas.map((f, k) => <li key={k}><strong>{f.titulo}:</strong> {f.error}</li>)}
                  </ul>
                )}
              </div>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" className="btn-brand" disabled={pending || !tudoConferido} onClick={confirmar}>
                {pending ? "Confirmando…" : `Confirmar ${selecionados.length === 1 ? "o prazo" : `os ${selecionados.length}`}`}
              </button>
              <button type="button" className="btn-link" onClick={fechar}>Cancelar</button>
              {!tudoConferido && selecionados.length > 0 && <span className="text-caption text-muted">Falta marcar {selecionados.length - selecionados.filter((i) => conferi.has(i.id)).length} &quot;Conferi&quot;.</span>}
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
