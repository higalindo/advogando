"use client";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useRouter } from "@/lib/nav-painel";
import { X } from "lucide-react";
import { isFormDirty, focusFirstField } from "@/components/app/action";

/** Botão de ação destrutiva (não há btn-danger no design system). */
export const BTN_PERIGO = "btn bg-danger text-on-danger hover:opacity-90";

/**
 * Diálogo de confirmação próprio (no lugar do window.confirm): título, texto e dois botões.
 * Esc ou clique fora = cancelar.
 */
export function Confirmacao({ aberto, titulo, children, confirmar, cancelar = "Cancelar", perigo = false, onConfirmar, onCancelar }: {
  aberto: boolean; titulo: string; children?: ReactNode; confirmar: string; cancelar?: string; perigo?: boolean;
  onConfirmar: () => void; onCancelar: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const tid = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (aberto && !d.open) d.showModal();
    if (!aberto && d.open) d.close();
  }, [aberto]);
  return (
    <dialog ref={ref} aria-labelledby={tid} onCancel={(e) => { e.preventDefault(); onCancelar(); }}
      onClick={(e) => { if (e.target === ref.current) onCancelar(); }}
      className="card m-auto w-[calc(100%-2rem)] max-w-[420px] p-0 text-left text-ink shadow-overlay backdrop:bg-scrim">
      {aberto && (
        <div className="p-6">
          <h2 id={tid} className="text-title-3 text-ink">{titulo}</h2>
          {children && <div className="mt-2 text-small text-ink-2">{children}</div>}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={onCancelar} autoFocus>{cancelar}</button>
            <button type="button" className={perigo ? BTN_PERIGO : "btn-primary"} onClick={onConfirmar}>{confirmar}</button>
          </div>
        </div>
      )}
    </dialog>
  );
}

/** Hook: `perguntar()` abre a confirmação e resolve true/false. Renderize `dialogo` em algum lugar do componente. */
export function useConfirmacao() {
  const [estado, setEstado] = useState<{ titulo: string; texto?: ReactNode; confirmar: string; cancelar?: string; perigo?: boolean } | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);
  const perguntar = useCallback((o: { titulo: string; texto?: ReactNode; confirmar: string; cancelar?: string; perigo?: boolean }) => {
    setEstado(o);
    return new Promise<boolean>((res) => { resolver.current = res; });
  }, []);
  const fim = (v: boolean) => { resolver.current?.(v); resolver.current = null; setEstado(null); };
  const dialogo = (
    <Confirmacao aberto={!!estado} titulo={estado?.titulo ?? ""} confirmar={estado?.confirmar ?? "Confirmar"} cancelar={estado?.cancelar}
      perigo={estado?.perigo} onConfirmar={() => fim(true)} onCancelar={() => fim(false)}>
      {estado?.texto}
    </Confirmacao>
  );
  return { perguntar, dialogo };
}

/**
 * Modal (dialog nativo: foco preso, Esc fecha). Ao fechar com algo preenchido, pergunta
 * "Descartar o que você preencheu?" (Continuar editando / Descartar) e, se descartar, limpa os formulários.
 */
export function Modal({ aberto, titulo, sub, onFechar, children, largo = false }: {
  aberto: boolean; titulo: string; sub?: ReactNode; onFechar: () => void; children: ReactNode; largo?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const corpo = useRef<HTMLDivElement>(null);
  const tid = useId();
  const { perguntar, dialogo } = useConfirmacao();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (aberto && !d.open) { d.showModal(); requestAnimationFrame(() => focusFirstField(corpo.current)); }
    if (!aberto && d.open) d.close();
  }, [aberto]);

  const tentarFechar = async () => {
    if (isFormDirty(corpo.current)) {
      const ok = await perguntar({ titulo: "Descartar o que você preencheu?", texto: "O que foi digitado neste formulário se perde.", confirmar: "Descartar", cancelar: "Continuar editando", perigo: true });
      if (!ok) return;
      corpo.current?.querySelectorAll("form").forEach((f) => f.reset());
    }
    onFechar();
  };

  return (
    <dialog ref={ref} aria-labelledby={tid} onCancel={(e) => { e.preventDefault(); void tentarFechar(); }}
      onMouseDown={(e) => { if (e.target === ref.current) void tentarFechar(); }}
      className={`card m-auto max-h-[92dvh] w-[calc(100%-2rem)] overflow-y-auto p-0 text-left text-ink shadow-overlay backdrop:bg-scrim ${largo ? "max-w-[760px]" : "max-w-[520px]"}`}>
      <div className="sticky top-0 z-10 flex items-start gap-3 border-b border-line bg-sheet px-6 py-4">
        <div className="min-w-0">
          <h2 id={tid} className="text-title-2 text-ink">{titulo}</h2>
          {sub && <p className="mt-0.5 text-small text-ink-2">{sub}</p>}
        </div>
        <button type="button" className="-my-2 -mr-2 ml-auto grid size-11 shrink-0 place-items-center rounded-md text-muted hover:bg-sunken hover:text-ink sm:-my-1 sm:-mr-1.5 sm:size-9" aria-label="Fechar" onClick={() => void tentarFechar()}><X size={18} /></button>
      </div>
      <div ref={corpo} className="px-6 py-5">{aberto && children}</div>
      {dialogo}
    </dialog>
  );
}

/**
 * Modal aberto pela URL (ex.: ?novo=1, ?varios=1). Fechar tira os parâmetros da URL sem recarregar a lista.
 * `params`: nomes que abrem o modal (o primeiro presente vale); todos saem ao fechar, junto com `limpar`.
 */
export function ModalUrl({ params, limpar = [], titulo, sub, largo, children }: {
  params: string[]; limpar?: string[]; titulo: string; sub?: ReactNode; largo?: boolean; children: ReactNode;
}) {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const aberto = params.some((p) => sp.has(p));
  const fechar = () => {
    const u = new URLSearchParams(sp.toString());
    for (const p of [...params, ...limpar]) u.delete(p);
    const s = u.toString();
    router.replace(`${pathname}${s ? `?${s}` : ""}`, { scroll: false });
  };
  return <Modal aberto={aberto} titulo={titulo} sub={sub} largo={largo} onFechar={fechar}>{children}</Modal>;
}
