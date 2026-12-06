"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Navegação do admin com a seção atual marcada (aria-current + sublinhado). */
export function AdminNav({ items }: { items: [string, string][] }) {
  const path = usePathname() ?? "";
  return (
    <nav className="relative mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 pb-3 [scrollbar-width:none]" aria-label="Admin">
      {items.map(([h, l]) => {
        const ativo = h === "/admin" ? path === "/admin" : path === h || path.startsWith(`${h}/`);
        return (
          <Link key={h} href={h} aria-current={ativo ? "page" : undefined}
            className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${ativo ? "border-line bg-sheet text-ink shadow-sheet" : "border-transparent text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>
            {l}
          </Link>
        );
      })}
    </nav>
  );
}
