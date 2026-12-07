import Link from "@/components/link";
import type { ReactNode } from "react";
import { DataCurta, diasAte } from "@/components/app/bits";

/**
 * Peças visuais das telas de Processos, Clientes e Financeiro (só apresentação, sem dados nem regras).
 * Seguem o design system: pílulas/segmentos compactos, selo de prazo nas cores crítico/próximo/ok, etiquetas pastel.
 */

/* ---------- Selo de prazo (crítico / próximo / ok) ---------- */

export type TomPrazo = "critical" | "soon" | "ok";

/** Vencido ou até 2 dias: crítico · até 5 dias: próximo · depois: ok. */
export const tomPrazo = (dias: number): TomPrazo => (dias <= 2 ? "critical" : dias <= 5 ? "soon" : "ok");

const TOM_PRAZO: Record<TomPrazo, string> = {
  critical: "border-deadline-critical-line bg-deadline-critical-bg text-deadline-critical",
  soon: "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon",
  ok: "border-deadline-ok-line bg-deadline-ok-bg text-deadline-ok",
};

/** Classes do selo de prazo para um tom (quando o texto vem de outro lugar). */
export const seloPrazoCls = (tom: TomPrazo) => `inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-caption whitespace-nowrap ${TOM_PRAZO[tom]}`;

/**
 * "12/03 · em 4 dias" num selo colorido pelo tempo que falta. O texto diz a situação (a cor nunca é o único sinal).
 */
export function SeloPrazo({ iso, hoje, className = "" }: { iso?: string | null; hoje: string; className?: string }) {
  if (!iso) return <span className="text-muted">sem data</span>;
  const d = diasAte(iso, hoje);
  const txt = d < 0 ? `venceu há ${-d}d` : d === 0 ? "vence hoje" : d === 1 ? "vence amanhã" : `em ${d} dias`;
  return (
    <span className={`${seloPrazoCls(tomPrazo(d))} tabular-nums ${d < 0 ? "font-semibold" : ""} ${className}`}>
      <DataCurta iso={iso} /><span aria-hidden>·</span>{txt}
    </span>
  );
}

/* ---------- Etiquetas pastel ---------- */

export type CorEtiqueta = "rose" | "amber" | "lime" | "teal" | "sky" | "indigo" | "violet" | "stone";

const ETIQUETA: Record<CorEtiqueta, string> = {
  rose: "border-tag-rose-line bg-tag-rose text-tag-rose-ink",
  amber: "border-tag-amber-line bg-tag-amber text-tag-amber-ink",
  lime: "border-tag-lime-line bg-tag-lime text-tag-lime-ink",
  teal: "border-tag-teal-line bg-tag-teal text-tag-teal-ink",
  sky: "border-tag-sky-line bg-tag-sky text-tag-sky-ink",
  indigo: "border-tag-indigo-line bg-tag-indigo text-tag-indigo-ink",
  violet: "border-tag-violet-line bg-tag-violet text-tag-violet-ink",
  stone: "border-tag-stone-line bg-tag-stone text-tag-stone-ink",
};

export function Etiqueta({ cor = "stone", children, className = "" }: { cor?: CorEtiqueta; children: ReactNode; className?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-caption whitespace-nowrap ${ETIQUETA[cor]} ${className}`}>{children}</span>;
}

/** Cor fixa por área do direito (mesma área, mesma cor em todas as telas). */
const COR_AREA: Record<string, CorEtiqueta> = {
  civel: "sky", trabalhista: "amber", previdenciario: "teal", familia: "rose", criminal: "violet",
  tributario: "indigo", consumidor: "lime", empresarial: "indigo", administrativo: "stone", imobiliario: "lime", bancario: "amber",
};
export const corDaArea = (area?: string | null): CorEtiqueta => (area ? COR_AREA[area] ?? "stone" : "stone");

/* ---------- Segmentos (abas/filtros em pílula) ---------- */

/** Trilho dos segmentos: fundo rebaixado, cantos em pílula. */
export const segTrilho = "inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full border border-line bg-sunken p-1";

/** Um segmento: o atual vira uma folha (fundo sheet, borda e sombra sutis). */
export const segItem = (atual: boolean) =>
  `inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
    atual ? "bg-sheet text-ink shadow-sheet ring-1 ring-line" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"
  }`;

/** Contador mono dentro do segmento. `alerta` usa o tom crítico. */
export function SegContagem({ n, alerta = false, rotulo }: { n: number; alerta?: boolean; rotulo: string }) {
  return (
    <span aria-label={rotulo}
      className={`rounded-full px-1.5 font-mono text-[0.6875rem] leading-4 font-medium tabular-nums ${alerta ? "bg-deadline-critical-bg text-deadline-critical" : "bg-canvas text-muted"}`}>
      {n}
    </span>
  );
}

/** Link de segmento pronto (aria-current quando atual). */
export function SegLink({ href, atual, children }: { href: string; atual: boolean; children: ReactNode }) {
  return <Link href={href} aria-current={atual ? "page" : undefined} className={segItem(atual)}>{children}</Link>;
}

/* ---------- Bloco de definição (rótulo em overline, valor abaixo) ---------- */

export function Campo({ rotulo, children, className = "" }: { rotulo: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <dt className="text-overline text-muted">{rotulo}</dt>
      <dd className="mt-1 text-body text-ink">{children}</dd>
    </div>
  );
}
