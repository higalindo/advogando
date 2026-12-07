"use client";
/**
 * Menu "…" dos cartões do Board: "Mover para etapa…" (todas as colunas, menos a atual) e ações do cartão.
 * Padrão ARIA menu: setas navegam, Home/End, Enter/Espaço escolhem, Esc fecha e devolve o foco ao botão.
 * Abre num portal com posição fixa: o quadro rola na horizontal e cortaria um menu comum.
 */
import Link from "@/components/link";
import { useEffect, useLayoutEffect, useRef, useState, useTransition, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import { confirmar } from "@/components/app/confirmar";

type R = { ok: true } | { ok: false; error: string };
export type ItemMenu =
  | { tipo: "link"; label: string; href: string; icon?: ReactNode; scroll?: boolean }
  | { tipo: "acao"; label: string; onSelect: () => Promise<R> | void; icon?: ReactNode; perigo?: boolean; confirmar?: string };

export function CardMenu<K extends string>({ titulo, cols = [], current, mover, bloqueios = {}, semVoltar = false, itens = [], rotuloMover = "Mover para etapa…" }: {
  /** Nome do cartão, para o rótulo acessível ("Ações de …"). */
  titulo: string;
  cols?: { key: K; label: string }[]; current?: K; mover?: (k: K) => Promise<R>;
  bloqueios?: Partial<Record<K, string>>; semVoltar?: boolean; itens?: ItemMenu[]; rotuloMover?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const destinos = mover ? cols.filter((c) => c.key !== current) : [];

  const fechar = (foco = true) => { setAberto(false); if (foco) btn.current?.focus(); };

  useLayoutEffect(() => {
    if (!aberto || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const w = 240, h = menu.current?.offsetHeight ?? 280;
    const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
    const abaixo = r.bottom + 4 + h <= window.innerHeight - 8;
    setPos({ top: abaixo ? r.bottom + 4 : Math.max(8, r.top - h - 4), left });
  }, [aberto]);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { const t = e.target as Node; if (!menu.current?.contains(t) && !btn.current?.contains(t)) fechar(false); };
    const rolou = () => fechar(false);
    document.addEventListener("mousedown", fora);
    window.addEventListener("resize", rolou);
    window.addEventListener("scroll", rolou, true);
    requestAnimationFrame(() => menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus());
    return () => {
      document.removeEventListener("mousedown", fora);
      window.removeEventListener("resize", rolou);
      window.removeEventListener("scroll", rolou, true);
    };
  }, [aberto]);

  const onKey = (e: KeyboardEvent) => {
    const itensEl = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const i = itensEl.indexOf(document.activeElement as HTMLElement);
    const ir = (n: number) => { e.preventDefault(); itensEl[(n + itensEl.length) % itensEl.length]?.focus(); };
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); fechar(); }
    else if (e.key === "ArrowDown") ir(i + 1);
    else if (e.key === "ArrowUp") ir(i - 1);
    else if (e.key === "Home") ir(0);
    else if (e.key === "End") ir(itensEl.length - 1);
    else if (e.key === "Tab") fechar(false);
  };

  const executar = async (fn: () => Promise<R> | void, pergunta?: string) => {
    if (pergunta && !(await confirmar(pergunta))) return;
    setErr(null);
    fechar();
    start(async () => {
      const r = await fn();
      if (r && !r.ok) setErr(r.error);
    });
  };

  const item = "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-ink outline-none hover:bg-sunken focus-visible:bg-sunken aria-disabled:cursor-not-allowed aria-disabled:text-muted aria-disabled:hover:bg-transparent";

  return (
    <>
      <button ref={btn} type="button" className="grid size-10 place-items-center rounded-md text-muted hover:bg-sunken hover:text-ink disabled:opacity-50 sm:size-7"
        aria-label={`Ações de ${titulo}`} aria-haspopup="menu" aria-expanded={aberto} disabled={pending}
        onClick={(e) => { e.stopPropagation(); setAberto((o) => !o); }}>
        <MoreHorizontal size={16} aria-hidden />
      </button>
      {err && <p role="alert" className="mt-1 w-full text-small text-danger">{err}</p>}
      {aberto && createPortal(
        <div ref={menu} role="menu" aria-label={`Ações de ${titulo}`} onKeyDown={onKey} onClick={(e) => e.stopPropagation()}
          style={{ position: "fixed", top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: 240 }}
          className="z-[60] max-h-[70vh] overflow-y-auto rounded-[12px] border border-line bg-sheet p-1.5 shadow-overlay">
          {destinos.length > 0 && (
            <div role="group" aria-label={rotuloMover}>
              <p className="px-2.5 pb-1 pt-1.5 text-overline text-muted" aria-hidden>{rotuloMover}</p>
              {destinos.map((c) => {
                const motivo = bloqueios[c.key] ?? (semVoltar ? "Sua função não permite reabrir um item concluído." : undefined);
                return (
                  <button key={c.key} type="button" role="menuitem" tabIndex={-1} className={item}
                    aria-disabled={motivo ? true : undefined} title={motivo}
                    onClick={() => { if (!motivo && mover) executar(() => mover(c.key)); }}>
                    {c.label}
                    {motivo && <span className="sr-only">. {motivo}</span>}
                  </button>
                );
              })}
            </div>
          )}
          {destinos.length > 0 && itens.length > 0 && <div role="separator" className="my-1 border-t border-line" />}
          {itens.map((it) => it.tipo === "link" ? (
            <Link key={it.label} href={it.href} scroll={it.scroll ?? true} role="menuitem" tabIndex={-1} className={item} onClick={() => setAberto(false)}>
              {it.icon}{it.label}
            </Link>
          ) : (
            <button key={it.label} type="button" role="menuitem" tabIndex={-1} className={`${item} ${it.perigo ? "text-danger" : ""}`}
              onClick={() => executar(it.onSelect, it.confirmar)}>
              {it.icon}{it.label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
