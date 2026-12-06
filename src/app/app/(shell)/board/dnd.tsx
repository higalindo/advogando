"use client";
/**
 * Arrastar e soltar no Board, sem dependência nova (HTML5 drag and drop + useOptimistic).
 * Os botões de mover continuam em cada cartão: teclado, leitor de tela e celular não dependem do arraste.
 * As mesmas regras do servidor valem aqui (conferência, reabrir só sócio); o servidor confere de novo.
 */
import { createContext, useContext, useEffect, useOptimistic, useState, useTransition, type DragEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { moveTaskV2, moveDeadlineEtapa, setProcessEtapa } from "../../_actions/board";
import type { EtapaPrazo, EtapaProcesso, TaskCol } from "./board-config";

type Tipo = "t" | "d" | "p";
type Arrasto = { id: string; from: string; title: string; bloqueios: Record<string, string>; semVoltar: boolean };
type Movendo = { id: string; to: string; title: string } | null;
type Ctx = {
  arrasto: Arrasto | null;
  movendo: Movendo;
  comecar: (a: Arrasto) => void;
  terminar: () => void;
  soltar: (to: string) => void;
};

const DndCtx = createContext<Ctx | null>(null);
const MIME = "application/x-advogando-card";

/** Envolve o quadro de uma aba. `tipo` decide qual ação move o cartão. */
export function DndBoard({ tipo, children }: { tipo: Tipo; children: ReactNode }) {
  const [arrasto, setArrasto] = useState<Arrasto | null>(null);
  const [movendo, setMovendo] = useOptimistic<Movendo>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");
  const [, start] = useTransition();

  const marcarCorpo = (on: boolean) => {
    if (typeof document === "undefined") return;
    if (on) document.body.dataset.boardArrastando = "1";
    else delete document.body.dataset.boardArrastando;
  };

  const ctx: Ctx = {
    arrasto,
    movendo,
    comecar: (a) => { setErro(null); setArrasto(a); marcarCorpo(true); },
    terminar: () => { setArrasto(null); marcarCorpo(false); },
    soltar: (to) => {
      const a = arrasto;
      setArrasto(null);
      marcarCorpo(false);
      if (!a || a.from === to) return;
      const motivo = a.bloqueios[to] ?? (a.semVoltar ? "Sua função não permite reabrir um prazo cumprido." : null);
      if (motivo) { setErro(motivo); return; }
      setErro(null);
      start(async () => {
        setMovendo({ id: a.id, to, title: a.title });
        const r = tipo === "t" ? await moveTaskV2(a.id, to as TaskCol)
          : tipo === "d" ? await moveDeadlineEtapa(a.id, to as EtapaPrazo)
          : await setProcessEtapa(a.id, to as EtapaProcesso);
        if (r.ok) setAviso(`“${a.title}” movido.`);
        else setErro(r.error);
      });
    },
  };

  return (
    <DndCtx.Provider value={ctx}>
      {erro && (
        <div role="alert" className="mb-3 flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-50 px-3 py-2 text-sm">
          <span className="flex-1">{erro}</span>
          <button type="button" className="text-muted hover:text-ink" aria-label="Fechar aviso" onClick={() => setErro(null)}><X size={14} /></button>
        </div>
      )}
      <p className="sr-only" aria-live="polite">{aviso}</p>
      {children}
    </DndCtx.Provider>
  );
}

/**
 * Props para tornar um cartão arrastável. Fora de um DndBoard (ou com `desligado`) devolve nada.
 * `bloqueios[coluna]` explica por que o cartão não pode ir para lá; `semVoltar` impede tirar de "Cumprido".
 */
export function useArrastavel(o: { id: string; from: string; title: string; bloqueios?: Partial<Record<string, string>>; semVoltar?: boolean; desligado?: boolean }) {
  const ctx = useContext(DndCtx);
  if (!ctx || o.desligado) return { props: {}, movendo: false };
  const bloqueios: Record<string, string> = {};
  for (const [k, v] of Object.entries(o.bloqueios ?? {})) if (v) bloqueios[k] = v;
  return {
    movendo: ctx.movendo?.id === o.id,
    props: {
      draggable: true,
      onDragStart: (e: DragEvent<HTMLElement>) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData(MIME, o.id);
        e.dataTransfer.setData("text/plain", o.title);
        // Mudar o DOM dentro do dragstart cancela o arraste em alguns navegadores (Chrome): marca as colunas logo depois.
        const a = { id: o.id, from: o.from, title: o.title, bloqueios, semVoltar: !!o.semVoltar };
        setTimeout(() => ctx.comecar(a), 0);
      },
      // também adiado, para nunca rodar antes do comecar acima (arraste muito curto)
      onDragEnd: () => { setTimeout(() => ctx.terminar(), 0); },
    },
  };
}

/** Área de soltar de uma coluna. Mostra onde o cartão vai cair e um marcador enquanto o servidor confirma. */
export function DropZone({ colKey, desligada = false, children }: { colKey: string; desligada?: boolean; children: ReactNode }) {
  const ctx = useContext(DndCtx);
  const [sobre, setSobre] = useState(false);
  const arrastando = !!ctx?.arrasto;
  // arraste cancelado (Esc, fora da janela) nem sempre dispara dragleave: limpa o destaque
  useEffect(() => { if (!arrastando) setSobre(false); }, [arrastando]);
  if (!ctx) return <>{children}</>;
  const a = ctx.arrasto;
  const ativa = !!a && !desligada && a.from !== colKey;
  const bloqueada = ativa && (!!a!.bloqueios[colKey] || a!.semVoltar);
  const chegando = ctx.movendo && ctx.movendo.to === colKey ? ctx.movendo : null;

  return (
    <div
      onDragOver={(e) => {
        if (!ativa || !e.dataTransfer.types.includes(MIME)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = bloqueada ? "none" : "move";
        if (!sobre) setSobre(true);
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSobre(false); }}
      onDrop={(e) => {
        setSobre(false);
        if (!ativa) return;
        e.preventDefault();
        ctx.soltar(colKey);
      }}
      className={`min-h-16 rounded-xl transition-colors ${ativa ? "outline-dashed outline-2 outline-line" : ""} ${sobre && ativa ? (bloqueada ? "bg-danger-50 outline-danger/50" : "bg-brand-50 outline-brand/50") : ""}`}
    >
      {/* coluna proibida: o navegador não deixa soltar, então o porquê aparece já durante o arraste */}
      {sobre && bloqueada && (
        <p className="mb-2 rounded-[14px] border border-danger/30 bg-danger-50 p-3 text-small" role="status">
          {a!.bloqueios[colKey] ?? "Sua função não permite reabrir um prazo cumprido."}
        </p>
      )}
      {chegando && (
        <p className="mb-2 rounded-[14px] border border-dashed border-line bg-sheet p-3 text-small text-muted" role="status">
          Movendo “{chegando.title}”…
        </p>
      )}
      {children}
    </div>
  );
}
