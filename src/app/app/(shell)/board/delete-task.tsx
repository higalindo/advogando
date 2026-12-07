"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Trash2 } from "lucide-react";
import { deleteTask } from "../../_actions/board";

/**
 * Excluir tarefa, com confirmação no próprio lugar (não dá para desfazer).
 * `depoisHref`: para onde ir depois de excluir (ex.: fechar a gaveta). Esc cancela.
 */
export function DeleteTaskButton({ id, title, depoisHref, compacto = false }: { id: string; title: string; depoisHref?: string; compacto?: boolean }) {
  const router = useRouter();
  const [confirmando, setConfirmando] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const cancelarRef = useRef<HTMLButtonElement>(null);
  const abrirRef = useRef<HTMLButtonElement>(null);
  const avisoId = useId();

  useEffect(() => { if (confirmando) cancelarRef.current?.focus(); }, [confirmando]);

  const cancelar = () => { setConfirmando(false); setErr(null); setTimeout(() => abrirRef.current?.focus(), 0); };
  const excluir = () => start(async () => {
    setErr(null);
    try {
      // com a gaveta aberta, o servidor não recarrega a página (o link ainda aponta para a tarefa excluída):
      // primeiro fecha a gaveta, depois atualiza o quadro
      const r = await deleteTask(id, { semRecarregar: !!depoisHref });
      if (!r.ok) { setErr(r.error); return; }
      if (depoisHref) { router.replace(depoisHref, { scroll: false }); router.refresh(); }
    } catch {
      setErr("Não foi possível excluir. Confira a conexão e tente de novo.");
    }
  });

  const pequeno = compacto ? "px-3 py-1 text-xs" : "";
  if (!confirmando) {
    return (
      <button ref={abrirRef} type="button" className={`btn-ghost text-danger ${pequeno}`} onClick={() => setConfirmando(true)}>
        <Trash2 size={compacto ? 12 : 14} aria-hidden /> Excluir
      </button>
    );
  }
  return (
    <div role="group" aria-labelledby={avisoId} className={`rounded-xl border border-danger/40 bg-danger-50 p-3 text-sm ${compacto ? "w-full" : ""}`}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelar(); } }}>
      <p id={avisoId}>Excluir “{title}” de vez? A tarefa, o checklist e os dados dela somem e não dá para desfazer. Para só tirar do quadro, prefira arquivar.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="btn bg-danger px-3 py-1.5 text-xs text-on-danger hover:opacity-90" disabled={pending} aria-busy={pending || undefined} onClick={excluir}>
          {pending ? "Excluindo…" : "Excluir de vez"}
        </button>
        <button ref={cancelarRef} type="button" className="btn-ghost px-3 py-1.5 text-small" disabled={pending} onClick={cancelar}>Cancelar</button>
      </div>
      {err && <p role="alert" className="mt-2 text-small text-danger">{err}</p>}
    </div>
  );
}
