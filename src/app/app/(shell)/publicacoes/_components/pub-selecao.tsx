"use client";
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "@/lib/nav-painel";
import { CheckSquare, X } from "lucide-react";
import { marcarPublicacoesEmLote, type PubStatus } from "@/app/app/_actions/publicacoes";
import { mostrarToast } from "./toast";
import { MotivoCampo } from "./descartar-dialog";

/**
 * Seleção de várias publicações na caixa (ações em lote). Só aparece para quem tem "pub.triar".
 * "Selecionar" liga as caixas de marcação nos cartões; a barra mostra quantas e as ações.
 */
type Ctx = { modo: boolean; sel: Set<string>; alternar: (id: string) => void };
const SelCtx = createContext<Ctx | null>(null);

export function SelecaoProvider({ ids, podeTriar, children }: { ids: string[]; podeTriar: boolean; children: ReactNode }) {
  const [modo, setModo] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  // Página, aba ou filtro mudou: a seleção fica só com o que ainda está na tela
  const chave = ids.join(",");
  useEffect(() => { setSel((s) => new Set([...s].filter((x) => ids.includes(x)))); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [chave]);
  const valor = useMemo<Ctx>(() => ({
    modo, sel,
    alternar: (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }),
  }), [modo, sel]);
  if (!podeTriar) return <>{children}</>;
  return (
    <SelCtx.Provider value={valor}>
      <SelecaoInterna ids={ids} modo={modo} setModo={setModo} sel={sel} setSel={setSel} />
      {children}
    </SelCtx.Provider>
  );
}

const ACOES: { para: PubStatus; rotulo: string; confirmar?: string; ok: (n: number) => string }[] = [
  { para: "lida", rotulo: "Marcar como lidas", ok: (n) => `${n === 1 ? "1 publicação marcada" : `${n} publicações marcadas`} como lida${n === 1 ? "" : "s"}.` },
  { para: "nova", rotulo: "Marcar como não lidas", ok: (n) => `${n === 1 ? "1 publicação marcada" : `${n} publicações marcadas`} como não lida${n === 1 ? "" : "s"}.` },
  {
    para: "arquivada", rotulo: "Lidas, sem providência",
    confirmar: "Marcar como lidas, sem providência? Os prazos ainda a confirmar dessas publicações saem da Agenda.",
    ok: (n) => `${n === 1 ? "1 publicação ficou" : `${n} publicações ficaram`} sem providência.`,
  },
  {
    para: "descartada", rotulo: "Descartar",
    confirmar: "Descartar as publicações selecionadas? Os prazos ainda a confirmar delas saem da Agenda. Dá para devolver à caixa em Filtros › Mais › Descartadas.",
    ok: (n) => `${n === 1 ? "1 publicação descartada" : `${n} publicações descartadas`}.`,
  },
];

function SelecaoInterna({ ids, modo, setModo, sel, setSel }: {
  ids: string[]; modo: boolean; setModo: (v: boolean) => void; sel: Set<string>; setSel: (s: Set<string>) => void;
}) {
  const [pending, start] = useTransition();
  const [pedindo, setPedindo] = useState<(typeof ACOES)[number] | null>(null);
  const [motivo, setMotivo] = useState("");
  const router = useRouter();
  const uid = useId();
  const todos = ids.length > 0 && ids.every((i) => sel.has(i));
  const algum = sel.size > 0 && !todos;
  const todosRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (todosRef.current) todosRef.current.indeterminate = algum; }, [algum]);

  const rodar = (a: (typeof ACOES)[number]) => {
    setPedindo(null);
    const lista = [...sel];
    const razao = a.para === "descartada" ? motivo.trim() : "";
    setMotivo("");
    start(async () => {
      const r = await marcarPublicacoesEmLote(lista, a.para, razao || null);
      if (!r.ok) { mostrarToast({ texto: r.error, tom: "erro" }); return; }
      const extra = r.prazosDescartados ? ` ${r.prazosDescartados === 1 ? "1 prazo a confirmar saiu" : `${r.prazosDescartados} prazos a confirmar saíram`} da Agenda.` : "";
      // Descartadas que a função não pode reabrir (pub.decidir) ficam como estão
      const mantidas = r.descartadasMantidas;
      const travadas = mantidas ? ` ${mantidas === 1 ? "1 descartada continua descartada" : `${mantidas} descartadas continuam descartadas`} (reabrir é com um(a) sócio(a)).` : "";
      const iguais = lista.length - r.alteradas - mantidas;
      mostrarToast({ texto: r.alteradas ? `${a.ok(r.alteradas)}${iguais ? ` ${iguais} já estava${iguais === 1 ? "" : "m"} assim.` : ""}${travadas}${extra}` : `Nada mudou: as selecionadas já estavam assim.${travadas}` });
      setSel(new Set());
      router.refresh();
    });
  };

  if (!modo) {
    return (
      <div className="flex justify-end">
        <button type="button" className="btn-link text-small" onClick={() => setModo(true)} disabled={!ids.length}>
          <CheckSquare size={13} aria-hidden className="mr-1 inline" />Selecionar várias
        </button>
      </div>
    );
  }

  return (
    <div className="sticky top-16 z-20 xl:top-0 rounded-[14px] border border-line bg-sheet p-2 shadow-raised" role="region" aria-label="Ações em lote">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex cursor-pointer items-center gap-2 px-1 text-ui" htmlFor={`${uid}-todos`}>
          <input ref={todosRef} id={`${uid}-todos`} type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={todos}
            onChange={() => setSel(todos ? new Set() : new Set(ids))} />
          Todas desta página
        </label>
        <span className="text-caption tabular-nums text-muted" role="status" aria-live="polite">{sel.size === 0 ? "Nenhuma selecionada" : sel.size === 1 ? "1 selecionada" : `${sel.size} selecionadas`}</span>
        <button type="button" className="btn-ghost ml-auto px-2 py-1" aria-label="Sair da seleção" title="Sair da seleção"
          onClick={() => { setSel(new Set()); setModo(false); setPedindo(null); }}><X size={15} aria-hidden /></button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5" aria-busy={pending || undefined}>
        {ACOES.map((a) => (
          <button key={a.para} type="button" disabled={!sel.size || pending}
            className={`btn-ghost px-2.5 py-1 text-small ${a.para === "descartada" ? "text-danger" : ""}`}
            onClick={() => (a.confirmar ? setPedindo(a) : rodar(a))}>{a.rotulo}</button>
        ))}
      </div>
      {pedindo && (
        <div role="alertdialog" aria-labelledby={`${uid}-conf`} className="mt-2 rounded-lg border border-warn/40 bg-warn-50 p-3 text-small text-ink"
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setPedindo(null); } }}>
          <p id={`${uid}-conf`}>{pedindo.confirmar} ({sel.size === 1 ? "1 publicação" : `${sel.size} publicações`})</p>
          {pedindo.para === "descartada" && <div className="mt-2"><MotivoCampo valor={motivo} onChange={setMotivo} idBase={`${uid}-lote`} /></div>}
          <div className="mt-2 flex gap-2">
            <button type="button" className={pedindo.para === "descartada" ? "btn bg-danger px-3 py-1.5 text-on-danger hover:opacity-90" : "btn-primary px-3 py-1.5"} autoFocus onClick={() => rodar(pedindo)}>
              {pedindo.rotulo}
            </button>
            <button type="button" className="btn-ghost" onClick={() => setPedindo(null)}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Caixa de marcação do cartão (só no modo de seleção). */
export function SelecaoCheckbox({ id, titulo }: { id: string; titulo: string }) {
  const c = useContext(SelCtx);
  if (!c?.modo) return null;
  return (
    <label className="flex shrink-0 cursor-pointer items-start pl-3 pt-4">
      <span className="sr-only">Selecionar: {titulo}</span>
      <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={c.sel.has(id)} onChange={() => c.alternar(id)} />
    </label>
  );
}
