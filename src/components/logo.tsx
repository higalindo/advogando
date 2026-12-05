import Link from "next/link";
import { SITE } from "@/lib/site";

/**
 * Logo do Advogando: selo "A" + nome em Source Serif 600.
 * O selo é sólido em `bg-brand` com `text-on-brand` (5.0:1 no claro, 6.7:1 no escuro — o texto troca de cor
 * no modo escuro), então passa AA nos dois temas e em `.force-light`.
 * Tamanhos: `md` (site, cadastro, login) e `sm` (barra lateral e menu móvel do app); acrescente outros em TAM quando houver uso. `light` = nome em branco sobre fundo navy.
 */
const TAM = {
  sm: { selo: "size-7 rounded-md text-[0.9375rem]", nome: "text-[1.1875rem]", gap: "gap-2" },
  md: { selo: "size-8 rounded-lg text-[1.0625rem]", nome: "text-[1.375rem]", gap: "gap-2.5" },
} as const;

export function Logo({ href = "/", light = false, size = "md", className = "" }: {
  href?: string;
  light?: boolean;
  size?: keyof typeof TAM;
  className?: string;
}) {
  const t = TAM[size];
  return (
    <Link href={href} className={`inline-flex items-center rounded-md ${t.gap} ${className}`} aria-label={`${SITE.name}, início`}>
      <span aria-hidden className={`grid shrink-0 place-items-center bg-brand font-display leading-none font-semibold text-on-brand ${t.selo}`}>A</span>
      <span aria-hidden className={`font-display leading-none font-semibold tracking-[-0.015em] ${t.nome} ${light ? "text-white" : "text-ink"}`}>
        {SITE.name.toLowerCase()}
      </span>
    </Link>
  );
}
