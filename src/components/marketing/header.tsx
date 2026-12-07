"use client";
import { noApp } from "@/lib/dominio";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/logo";

// `soLargo`: o item só aparece a partir de 1280px (xl). Entre 1024 e 1279px os sete itens não cabem ao lado de
// "Entrar" e "Testar 7 dias grátis"; a demonstração continua no hero da página inicial e no rodapé.
const NAV: { href: string; label: string; soLargo?: boolean }[] = [
  { href: "/publicacoes-djen", label: "Publicações" },
  { href: "/sistema-para-advogados", label: "Escritório" },
  { href: "/demonstracao", label: "Demonstração", soLargo: true },
  { href: "/planos", label: "Planos" },
  { href: "/perguntas-frequentes", label: "Perguntas" },
  { href: "/calculadora-de-prazo-processual", label: "Calculadora" },
  { href: "/blog", label: "Blog" },
];

/** Topo do site. No celular não há menu: só "Entrar" e "Testar grátis" no canto direito. */
export function MarketingHeader() {
  const path = usePathname();
  const isCurrent = (href: string) => path === href || path?.startsWith(`${href}/`);
  // Depois de rolar um pouco, o cabeçalho ganha uma sombra suave (passa a "flutuar" sobre a página).
  const [rolou, setRolou] = useState(false);
  useEffect(() => {
    let raf = 0;
    const ver = () => { raf = 0; setRolou(window.scrollY > 8); };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(ver); };
    ver();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); };
  }, []);

  return (
    <header className={`sticky top-0 z-40 border-b bg-canvas/85 backdrop-blur-md transition-[box-shadow,border-color] duration-300 supports-[backdrop-filter]:bg-canvas/75 ${rolou ? "border-line shadow-[0_10px_30px_-18px_rgb(0_0_0/0.25)]" : "border-line/70"}`}>
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:gap-3">
        <Logo />
        <nav aria-label="Principal" className="hidden items-center gap-0.5 lg:flex">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={isCurrent(n.href) ? "page" : undefined}
              className={`${n.soLargo ? "hidden xl:inline-block " : ""}rounded-md px-3 py-2 text-ui underline-offset-[6px] decoration-1 transition-[color,text-decoration-color] duration-200 hover:text-ink hover:underline hover:decoration-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${isCurrent(n.href) ? "text-ink underline decoration-brand" : "text-ink-2"}`}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <Link href={noApp("/entrar")} className="inline-flex rounded-md px-2 py-2 text-ui text-ink-2 underline-offset-[6px] transition-quick hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:px-3">Entrar</Link>
          <Link href={noApp("/comecar")} className="btn-primary px-3 sm:px-4">
            <span className="sm:hidden">Testar grátis</span>
            <span className="hidden sm:inline">Testar 7 dias grátis</span>
          </Link>
        </div>
      </div>
    </header>
  );
}
