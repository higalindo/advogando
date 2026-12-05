import type { LucideIcon } from "lucide-react";
import Link from "next/link";

/**
 * Cabeçalho padrão das seções do site: overline + título serifado + linha de apoio curta.
 * Mantém a mesma hierarquia em todas as páginas públicas (docs/design-system.md §4).
 */
export function SectionHeader({
  id, eyebrow, title, lead, center = false, as: H = "h2", className = "",
}: {
  id?: string; eyebrow?: string; title: React.ReactNode; lead?: React.ReactNode;
  center?: boolean; as?: "h1" | "h2"; className?: string;
}) {
  return (
    <div className={`${center ? "mx-auto text-center" : ""} max-w-2xl ${className}`}>
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <H id={id} className={`${eyebrow ? "mt-3" : ""} ${H === "h1" ? "text-display" : "text-title"} text-ink`}>{title}</H>
      {lead && <p className="mt-4 text-base leading-7 text-ink-2">{lead}</p>}
    </div>
  );
}

/** Ícone de linha (lucide, traço 1.75) num quadrado suave da marca. Sempre decorativo. */
export function IconTile({ icon: Icon, tone = "brand" }: { icon: LucideIcon; tone?: "brand" | "ink" }) {
  return (
    <span aria-hidden className={`grid size-9 shrink-0 place-items-center rounded-lg ${tone === "brand" ? "bg-brand-50 text-brand-700" : "bg-sunken text-ink"}`}>
      <Icon className="size-[18px]" />
    </span>
  );
}

/** Trilha de navegação ("Início › Página"). */
export function Breadcrumb({ items }: { items: { href?: string; label: string }[] }) {
  return (
    <nav aria-label="Trilha" className="text-small text-muted">
      <ol className="flex flex-wrap items-center gap-1.5">
        {items.map((it, i) => (
          <li key={it.label} className="flex items-center gap-1.5">
            {i > 0 && <span aria-hidden>›</span>}
            {it.href ? (
              <Link href={it.href} className="rounded-sm hover:text-ink hover:underline underline-offset-4">{it.label}</Link>
            ) : (
              <span aria-current="page" className="text-ink-2">{it.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Faixa de chamada final (mesma em todas as páginas): título, uma linha e um único botão principal. */
export function CtaBand({ id, title, lead, note }: { id?: string; title: string; lead?: string; note?: string }) {
  return (
    <div className="card flex flex-col items-start gap-5 p-8 sm:p-10 md:flex-row md:items-center md:justify-between">
      <div className="max-w-xl">
        <h2 id={id} className="text-title text-ink">{title}</h2>
        {lead && <p className="mt-3 text-base leading-7 text-ink-2">{lead}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-start gap-2 md:items-end">
        <Link href="/comecar" className="btn-primary px-5 py-3 text-[0.9375rem]">Testar 7 dias grátis</Link>
        {note && <p className="text-caption text-muted">{note}</p>}
      </div>
    </div>
  );
}
