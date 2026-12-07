"use client";
/**
 * Peças do cliente da visão rápida (src/components/app/quick-view.tsx):
 *  - QuickTaskButton: "Criar tarefa" a partir do item aberto (publicação, prazo ou compromisso).
 *  - QuickViewKeys: atalhos da gaveta, fora de campos de texto:
 *      c = confirmar prazo · l = lida, sem providência · t = criar tarefa
 *    Cada atalho só "clica" no botão marcado com data-qv-key, então segue a mesma permissão e a mesma confirmação.
 */
import Link from "@/components/link";
import { createPortal } from "react-dom";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { ListPlus, X } from "lucide-react";
import { isTypingTarget } from "@/lib/use-hotkeys";
import { criarTarefaDaPublicacao } from "@/app/app/_actions/publicacoes";
import { createTaskV2 } from "@/app/app/_actions/board";

export type QvMembro = { id: string; nome: string };

/** Abre a tarefa a partir do botão; o atalho "t" clica neste botão. */
export function QuickTaskButton({ origem, tituloSugerido, membros, eu, processId, descricao }: {
  /** "pub:<id>" usa a ação da publicação; os demais criam tarefa comum ligada ao processo */
  origem: string;
  tituloSugerido: string;
  membros: QvMembro[];
  eu: string;
  processId?: string | null;
  descricao?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [feito, setFeito] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!feito) return;
    const t = setTimeout(() => setFeito(false), 5000);
    return () => clearTimeout(t);
  }, [feito]);
  return (
    <span className="inline-flex flex-col" data-qv-key="t">
      <button ref={botao} type="button" className="btn-ghost" onClick={() => setAberto(true)} title="Criar tarefa (t)">
        <ListPlus size={15} aria-hidden />Criar tarefa
      </button>
      {feito && <span role="status" className="mt-1 text-small text-brand-700">Tarefa criada no Board.</span>}
      {aberto && createPortal(
        <TarefaRapida origem={origem} tituloSugerido={tituloSugerido} membros={membros} eu={eu} processId={processId} descricao={descricao}
          onClose={(ok) => { setAberto(false); if (ok) setFeito(true); botao.current?.focus(); }} />,
        document.body,
      )}
    </span>
  );
}

function TarefaRapida({ origem, tituloSugerido, membros, eu, processId, descricao, onClose }: {
  origem: string; tituloSugerido: string; membros: QvMembro[]; eu: string; processId?: string | null; descricao?: string;
  onClose: (ok: boolean) => void;
}) {
  const [titulo, setTitulo] = useState(tituloSugerido.slice(0, 200));
  const [data, setData] = useState("");
  const [quem, setQuem] = useState(eu);
  const [err, setErr] = useState<{ text: string; field?: string } | null>(null);
  const [pending, start] = useTransition();
  const uid = useId();
  const primeiro = useRef<HTMLInputElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const fechar = useRef(onClose);
  fechar.current = onClose;

  useEffect(() => {
    primeiro.current?.focus();
    // Captura: o Esc fecha só este diálogo, não a gaveta que está por baixo.
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); fechar.current(false); return; }
      // j/k e setas aqui dentro não passam de item na gaveta de baixo (o padrão do campo continua valendo)
      if (["j", "k", "J", "K", "ArrowDown", "ArrowUp"].includes(e.key)) { e.stopPropagation(); return; }
      if (e.key !== "Tab" || !caixa.current) return;
      const f = caixa.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled])");
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); e.stopPropagation(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); e.stopPropagation(); first.focus(); }
    };
    document.addEventListener("keydown", esc, true);
    return () => document.removeEventListener("keydown", esc, true);
  }, []);

  const enviar = async () => {
    const [tipo, id] = origem.split(":");
    if (tipo === "pub" && id) return criarTarefaDaPublicacao(id, { title: titulo, due_date: data || null, assigned_to: quem || null });
    const fd = new FormData();
    fd.set("title", titulo);
    if (data) fd.set("due_date", data);
    if (quem) fd.set("assigned_to", quem);
    if (processId) fd.set("process_id", processId);
    if (descricao) fd.set("description", descricao.slice(0, 4000));
    return createTaskV2(fd);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-scrim p-4 pt-[12vh]" onClick={() => onClose(false)}>
      <div ref={caixa} role="dialog" aria-modal="true" aria-labelledby={`${uid}-t`} className="card w-full max-w-[480px] p-6 shadow-overlay" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 id={`${uid}-t`} className="text-heading text-ink">Criar tarefa</h2>
          <button type="button" className="btn-ghost size-11 shrink-0 p-0 sm:size-9" aria-label="Fechar" onClick={() => onClose(false)}><X size={16} /></button>
        </div>
        <form className="mt-3 space-y-3" onSubmit={(e) => {
          e.preventDefault();
          setErr(null);
          start(async () => {
            try {
              const r = await enviar();
              if (!r.ok) { setErr({ text: r.error, field: r.field }); return; }
              onClose(true);
            } catch {
              setErr({ text: "Não foi possível criar a tarefa. Confira a conexão e tente de novo." });
            }
          });
        }}>
          <div>
            <label className="label" htmlFor={`${uid}-titulo`}>O que fazer</label>
            <input ref={primeiro} id={`${uid}-titulo`} className="input" value={titulo} maxLength={200} required
              aria-invalid={err?.field === "title" || undefined} aria-describedby={err?.field === "title" ? `${uid}-err` : undefined}
              onChange={(e) => setTitulo(e.target.value)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor={`${uid}-data`}>Para quando</label>
              <input id={`${uid}-data`} type="date" className="input" value={data} onChange={(e) => setData(e.target.value)}
                aria-invalid={err?.field === "due_date" || undefined} />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-quem`}>Responsável</label>
              <select id={`${uid}-quem`} className="input" value={quem} onChange={(e) => setQuem(e.target.value)}>
                {membros.map((m) => <option key={m.id} value={m.id}>{m.id === eu ? `${m.nome} (você)` : m.nome}</option>)}
                {!membros.some((m) => m.id === eu) && <option value={eu}>Você</option>}
              </select>
            </div>
          </div>
          {err && <p id={`${uid}-err`} role="alert" className="text-small text-danger">{err.text}</p>}
          <div className="flex items-center justify-end gap-2">
            <Link href="/app/board?tab=tarefas" className="btn-link mr-auto text-small">Abrir o Board</Link>
            <button type="button" className="btn-ghost" onClick={() => onClose(false)}>Cancelar</button>
            <button className="btn-primary" disabled={pending}>{pending ? "Criando…" : "Criar tarefa"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * Atalhos de uma letra da gaveta. Não age com outro diálogo por cima nem na 2ª tecla de "g + letra".
 * `enabled = false` (preferência "Atalhos de uma letra" desligada): nenhuma tecla age.
 */
export function QuickViewKeys({ enabled = true }: { enabled?: boolean }) {
  useEffect(() => {
    if (!enabled) return;
    let ultimaG = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const agora = Date.now();
      if (k === "g") { ultimaG = agora; return; }
      if (agora - ultimaG <= 1000) { ultimaG = 0; return; } // "g c" vai para Clientes, não confirma
      if (k !== "c" && k !== "l" && k !== "t") return;
      // Só com a gaveta no topo (o diálogo de tarefa ou um confirm() aberto por cima não conta)
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      const topo = dialogs[dialogs.length - 1];
      if (!topo || topo.getAttribute("aria-labelledby") !== "qv-title") return;
      const btn = topo.querySelector<HTMLElement>(`[data-qv-key="${k}"] button:not([disabled]), a[data-qv-key="${k}"]`);
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      btn.focus();
      btn.click();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [enabled]);
  return null;
}
