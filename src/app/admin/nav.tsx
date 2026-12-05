"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Navegação do admin com a seção atual marcada (aria-current + sublinhado). */
export function AdminNav({ items }: { items: [string, string][] }) {
  const path = usePathname() ?? "";
  return (
    <nav className="relative mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4" aria-label="Admin">
      {items.map(([h, l]) => {
        const ativo = h === "/admin" ? path === "/admin" : path === h || path.startsWith(`${h}/`);
        return (
          <Link key={h} href={h} aria-current={ativo ? "page" : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-ui transition-colors focus-visible:outline-sheet ${ativo ? "border-brand-400 text-sheet" : "border-transparent text-sheet/75 hover:text-sheet"}`}>
            {l}
          </Link>
        );
      })}
    </nav>
  );
}
