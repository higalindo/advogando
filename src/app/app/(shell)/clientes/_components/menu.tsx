"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export type ItemMenu = { key: string; label: ReactNode; onSelect: () => void; danger?: boolean; icon?: ReactNode };

/**
 * Menu suspenso acessível (botão + role="menu"): setas, Home/End, Esc e clique fora fecham; o foco volta ao botão.
 */
export function MenuSuspenso({ trigger, label, items, className = "btn-ghost", align = "right" }: {
  trigger: ReactNode; label: string; items: ItemMenu[]; className?: string; align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus());
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const fechar = () => { setOpen(false); btn.current?.focus(); };
  const onKey = (e: React.KeyboardEvent) => {
    const els = [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") { e.preventDefault(); fechar(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); els[(i + 1) % els.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
    else if (e.key === "Home") { e.preventDefault(); els[0]?.focus(); }
    else if (e.key === "End") { e.preventDefault(); els[els.length - 1]?.focus(); }
    else if (e.key === "Tab") setOpen(false);
  };

  return (
    <div ref={box} className="relative inline-block" onKeyDown={open ? onKey : undefined}>
      <button ref={btn} type="button" className={className} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        aria-label={label} onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); } }}>
        {trigger}
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label={label}
          className={`card absolute z-40 mt-2 min-w-56 p-1.5 shadow-raised ${align === "right" ? "right-0" : "left-0"}`}>
          {items.map((it) => (
            <button key={it.key} type="button" role="menuitem" tabIndex={-1}
              className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-ui hover:bg-sunken focus:bg-sunken focus:outline-none ${it.danger ? "text-danger" : "text-ink"}`}
              onClick={() => { setOpen(false); it.onSelect(); }}>
              {it.icon}{it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
