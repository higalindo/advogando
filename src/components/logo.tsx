import Link from "@/components/link";
import { Plus_Jakarta_Sans } from "next/font/google";
import { SITE } from "@/lib/site";

/** Fonte só do nome da marca (carregada uma vez, só com o peso usado). */
const marca = Plus_Jakarta_Sans({ subsets: ["latin"], weight: ["700"], display: "swap" });

/**
 * Logo do Advogando: símbolo "prazo cumprido" (um A cujo travessão é um visto verde) + nome em Plus Jakarta Sans 700.
 * O quadrado usa a cor da tinta do tema (grafite no claro, cinza-claro no escuro) e o A usa a cor da folha,
 * então o símbolo se inverte sozinho no modo escuro. `light` = versão sobre o painel grafite (nome branco).
 * Tamanhos: `md` (site, cadastro, login) e `sm` (barra lateral e menu móvel do app).
 */
const TAM = {
  sm: { simbolo: "size-7", nome: "text-[1.1875rem]", gap: "gap-2" },
  md: { simbolo: "size-8", nome: "text-[1.375rem]", gap: "gap-2.5" },
} as const;

export function LogoSimbolo({ className = "", light = false }: { className?: string; light?: boolean }) {
  const fundo = light ? "#ffffff" : "var(--color-ink)";
  const letra = light ? "#1c1e21" : "var(--color-sheet)";
  return (
    <svg viewBox="0 0 64 64" aria-hidden className={`shrink-0 ${className}`}>
      <rect width="64" height="64" rx="15" fill={fundo} />
      <path d="M18 52 L32 12 L39 32" stroke={letra} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M22 38 L30 46 L50 24" stroke="#3a9e86" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  );
}

export function Logo({ href = "/", light = false, size = "md", className = "" }: {
  href?: string;
  light?: boolean;
  size?: keyof typeof TAM;
  className?: string;
}) {
  const t = TAM[size];
  return (
    <Link href={href} className={`inline-flex items-center rounded-md ${t.gap} ${className}`} aria-label={`${SITE.name}, início`}>
      <LogoSimbolo className={t.simbolo} light={light} />
      <span aria-hidden className={`${marca.className} leading-none font-bold tracking-[-0.035em] ${t.nome} ${light ? "text-white" : "text-ink"}`}>
        {SITE.name.toLowerCase()}
      </span>
    </Link>
  );
}
