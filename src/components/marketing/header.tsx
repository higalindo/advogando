"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { Logo } from "@/components/logo";

const NAV = [
  { href: "/publicacoes-djen", label: "Publicações" },
  { href: "/controle-de-prazos", label: "Prazos" },
  { href: "/seguranca", label: "Segurança" },
  { href: "/planos", label: "Planos" },
  { href: "/calculadora-de-prazo-processual", label: "Calculadora" },
  { href: "/blog", label: "Blog" },
];

/** No celular, o menu mostra só o que NÃO está na página inicial (publicações, prazos, segurança, planos,
 *  perguntas e blog já são seções dela — o logo leva até lá). */
const NAV_CELULAR = NAV.filter((n) => n.href === "/calculadora-de-prazo-processual");

export function MarketingHeader() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);

  // Fecha o menu ao trocar de página e com Esc
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btnRef.current?.focus(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const isCurrent = (href: string) => path === href || path?.startsWith(`${href}/`);

  return (
    <header className="sticky top-0 z-40 border-b border-line/70 bg-canvas/85 backdrop-blur-md supports-[backdrop-filter]:bg-canvas/75">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4">
        <Logo />
        <nav aria-label="Principal" className="hidden items-center gap-0.5 lg:flex">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={isCurrent(n.href) ? "page" : undefined}
              className={`rounded-md px-3 py-2 text-ui underline-offset-[6px] decoration-1 transition-quick hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${isCurrent(n.href) ? "text-ink underline decoration-brand" : "text-ink-2"}`}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <Link href="/entrar" className="hidden rounded-md px-3 py-2 text-ui text-ink-2 underline-offset-[6px] transition-quick hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:inline-flex">Entrar</Link>
          <Link href="/comecar" className="btn-primary px-3 sm:px-4">
            <span className="sm:hidden">Testar grátis</span>
            <span className="hidden sm:inline">Testar 7 dias grátis</span>
          </Link>
          <button
            ref={btnRef}
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls="menu-celular"
            aria-label={open ? "Fechar menu" : "Abrir menu"}
            className="grid size-10 place-items-center rounded-lg border border-line-strong/50 bg-sheet text-ink hover:bg-sunken lg:hidden"
          >
            {open ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
          </button>
        </div>
      </div>
      <nav
        id="menu-celular"
        aria-label="Menu"
        hidden={!open}
        className="border-t border-line bg-canvas px-4 pb-5 pt-2 lg:hidden"
      >
        <ul className="mx-auto max-w-6xl divide-y divide-line">
          {NAV_CELULAR.map((n) => (
            <li key={n.href}>
              <Link href={n.href} aria-current={isCurrent(n.href) ? "page" : undefined} className={`block py-3 text-base ${isCurrent(n.href) ? "font-semibold text-ink" : "text-ink-2"}`}>
                {n.label}
              </Link>
            </li>
          ))}
        </ul>
        <div className="mx-auto mt-3 grid max-w-6xl gap-2 sm:grid-cols-2">
          <Link href="/entrar" className="btn-ghost py-3">Entrar na minha conta</Link>
          <Link href="/comecar" className="btn-primary py-3">Testar 7 dias grátis</Link>
        </div>
      </nav>
    </header>
  );
}
