import { noApp } from "@/lib/dominio";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";

/**
 * Peças de tipografia e ritmo do site público ("papel e tinta", docs/design-system.md §4).
 * - Overline com traço curto antes ("—— PUBLICAÇÕES").
 * - Título em Fraunces; uma segunda linha opcional de "voz" em itálico (cinza-tinta nas seções, verde no hero).
 * - Linha de apoio curta, em Inter, com bastante respiro.
 */

/** Overline com traço curto antes. `tone="dark"` para seções navy. */
export function Overline({ children, tone = "light", className = "" }: { children: React.ReactNode; tone?: "light" | "dark" | "brand"; className?: string }) {
  const cor = tone === "dark" ? "text-panel-accent" : tone === "brand" ? "text-brand-700" : "text-muted";
  return <p className={`overline-rule text-overline ${cor} ${className}`}>{children}</p>;
}

const TITULO = {
  /** Seções da landing: 36 → 56px, entrelinha justa. */
  lg: "font-display text-[2.25rem] leading-[1.06] tracking-[-0.025em] sm:text-[2.875rem] lg:text-[3.5rem]",
  /** Seções de páginas internas: 28 → 36px. */
  md: "font-display text-[1.75rem] leading-[1.12] tracking-[-0.02em] sm:text-[2.25rem]",
  /** h1 de página interna: 36 → 60px. */
  page: "font-display text-[2.25rem] leading-[1.04] tracking-[-0.03em] sm:text-[3rem] lg:text-[3.75rem]",
} as const;

/**
 * Cabeçalho de seção. Mantém a API antiga (eyebrow/title/lead/center/as) e ganha:
 * `voice` (segunda linha em itálico), `size` e `aside` (descrição à direita do título, em telas largas).
 */
export function SectionHeader({
  id, eyebrow, title, voice, lead, center = false, as: H = "h2", size, tone = "light", aside = false, className = "",
}: {
  id?: string; eyebrow?: string; title: React.ReactNode; voice?: React.ReactNode; lead?: React.ReactNode;
  center?: boolean; as?: "h1" | "h2"; size?: keyof typeof TITULO; tone?: "light" | "dark"; aside?: boolean; className?: string;
}) {
  const tamanho = size ?? (H === "h1" ? "page" : "md");
  const tinta = tone === "dark" ? "text-white" : "text-ink";
  const voz = tone === "dark" ? "text-white/55" : "text-ink-2";
  const apoio = tone === "dark" ? "text-white/75" : "text-ink-2";
  const titulo = (
    <div>
      {eyebrow && <Overline tone={tone} className={center ? "justify-center" : ""}>{eyebrow}</Overline>}
      <H id={id} className={`${eyebrow ? "mt-5" : ""} font-semibold text-balance ${TITULO[tamanho]} ${tinta}`}>
        {title}
        {voice && <><br /><em className={`font-serif font-medium italic ${voz}`}>{voice}</em></>}
      </H>
    </div>
  );
  if (aside && lead) {
    return (
      <div className={`grid items-end gap-6 lg:grid-cols-[1.25fr_1fr] lg:gap-16 ${className}`}>
        {titulo}
        <p className={`max-w-md text-[1.0625rem] leading-7 lg:pb-2 ${apoio}`}>{lead}</p>
      </div>
    );
  }
  return (
    <div className={`${center ? "mx-auto text-center" : ""} max-w-3xl ${className}`}>
      {titulo}
      {lead && <p className={`mt-5 max-w-2xl text-[1.0625rem] leading-7 ${center ? "mx-auto" : ""} ${apoio}`}>{lead}</p>}
    </div>
  );
}

/** Cabeçalho das páginas internas: trilha, overline, h1 grande (com voz opcional) e linha de apoio. */
export function PageIntro({
  id, crumbs, eyebrow, title, voice, lead, children, className = "",
}: {
  id?: string; crumbs?: { href?: string; label: string }[]; eyebrow?: string; title: React.ReactNode; voice?: React.ReactNode;
  lead?: React.ReactNode; children?: React.ReactNode; className?: string;
}) {
  return (
    <header className={`pb-4 pt-10 sm:pt-14 ${className}`}>
      {crumbs && <Breadcrumb items={crumbs} />}
      <div className={crumbs ? "mt-10" : ""}>
        <SectionHeader as="h1" id={id} eyebrow={eyebrow} title={title} voice={voice} lead={lead} />
      </div>
      {children}
    </header>
  );
}

/** Ícone de linha (lucide, traço 1.75) num quadrado suave. Sempre decorativo. Dentro de um .cartao-vivo, gira de leve no hover. */
export function IconTile({ icon: Icon, tone = "brand" }: { icon: LucideIcon; tone?: "brand" | "ink" }) {
  return (
    <span aria-hidden className={`icone-vivo grid size-10 shrink-0 place-items-center rounded-[10px] border ${tone === "brand" ? "border-brand-100 bg-brand-50 text-brand-700" : "border-line bg-sunken text-ink"}`}>
      <Icon className="size-[18px]" strokeWidth={1.6} />
    </span>
  );
}

/** Lista numerada "01 · 02 · 03" com divisórias finas (recursos, passos). Os itens entram em escada ao rolar. */
export function NumberedList({ items, className = "" }: { items: { t: string; d: React.ReactNode }[]; className?: string }) {
  return (
    <ol className={`revela-grupo divide-y divide-line border-y border-line ${className}`}>
      {items.map((it, i) => (
        <li key={it.t} className="grid grid-cols-[2.25rem_1fr] gap-x-3 py-5">
          <span aria-hidden className="mono pt-0.5 text-small font-medium text-brand-700">{String(i + 1).padStart(2, "0")}</span>
          <div>
            <h3 className="text-[1.0625rem] leading-6 font-semibold text-ink">{it.t}</h3>
            <p className="mt-1.5 max-w-[56ch] text-small text-ink-2">{it.d}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Legenda padrão sob cada exemplo do site. */
export function Exemplo({ className = "", tone = "light" }: { className?: string; tone?: "light" | "dark" }) {
  return <p className={`text-caption ${tone === "dark" ? "text-white/60" : "text-muted"} ${className}`}>Exemplo com dados fictícios.</p>;
}

/** Trilha de navegação ("Início › Página"). */
export function Breadcrumb({ items }: { items: { href?: string; label: string }[] }) {
  return (
    <nav aria-label="Trilha" className="text-small text-muted">
      <ol className="flex flex-wrap items-center gap-1.5">
        {items.map((it, i) => (
          <li key={it.label} className="flex items-center gap-1.5">
            {i > 0 && <span aria-hidden className="text-line-strong/60">/</span>}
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

/**
 * Faixa de chamada final (mesma em todas as páginas): bloco navy de cantos largos, título serifado
 * centralizado, uma linha e um único botão (claro sobre o navy).
 * Ao aparecer: o bloco sobe, título/linha/botão entram em escada e o botão pulsa de leve (3 vezes).
 */
export function CtaBand({ id, title, lead, note }: { id?: string; title: string; lead?: string; note?: string }) {
  return (
    <div className="revela-tela relative isolate overflow-hidden rounded-[20px] bg-panel px-6 py-16 text-center text-white sm:px-12 sm:py-20">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(40rem_20rem_at_50%_-20%,rgb(14_159_142/0.22),transparent_70%)]" />
      <h2 id={id} className="sx-entra rv-espera mx-auto max-w-2xl font-display text-[2rem] leading-[1.08] font-semibold tracking-[-0.025em] text-balance text-white sm:text-[2.75rem]">{title}</h2>
      {lead && <p className="sx-entra rv-espera mx-auto mt-5 max-w-lg text-[1.0625rem] leading-7 text-white/75" style={{ animationDelay: "120ms" }}>{lead}</p>}
      <div className="sx-entra rv-espera mt-9 flex flex-col items-center gap-3" style={{ animationDelay: "240ms" }}>
        <Link href={noApp("/comecar")} className="sx-convite rv-espera btn bg-on-primary px-6 py-3 text-[0.9375rem] text-ink hover:bg-white focus-visible:outline-white" style={{ animationDelay: "1.1s" }}>Testar 7 dias grátis</Link>
        {note && <p className="text-caption text-white/60">{note}</p>}
      </div>
    </div>
  );
}
