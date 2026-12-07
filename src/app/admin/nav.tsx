"use client";
import Link from "@/components/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** Navegação do admin com a seção atual marcada (aria-current + sublinhado). */
export function AdminNav({ items }: { items: [string, string][] }) {
  const path = usePathname() ?? "";
  const ref = useRef<HTMLElement>(null);
  // Traz a aba atual para a vista no celular, rolando só a própria barra (não a página).
  useEffect(() => {
    const nav = ref.current;
    const el = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && el) nav.scrollLeft = el.offsetLeft - (nav.clientWidth - el.offsetWidth) / 2;
  }, [path]);
  return (
    <nav ref={ref} className="relative mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 pb-3 [scrollbar-width:none]" aria-label="Admin">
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
