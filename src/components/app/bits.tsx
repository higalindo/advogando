import Link from "@/components/link";
import type { ReactNode } from "react";
import { CalendarDays, Gavel, Hourglass, MapPin, MessagesSquare, Microscope, Users, type LucideIcon } from "lucide-react";
import { fromISO, toISO, diasUteisAte } from "@/lib/prazos";
import { escoposFeriados } from "@/lib/cnj";
import { cruzaRecesso } from "@/app/app/(shell)/hoje/tempo";

/**
 * Cabeçalho de tela: overline opcional (ex.: a data), título em Fraunces 30/36 e UMA linha de status abaixo.
 * `children` vira a área de ações à direita.
 */
export function PageHeader({ title, sub, overline, children }: { title: ReactNode; sub?: ReactNode; overline?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end gap-x-4 gap-y-3">
      <div className="min-w-0">
        {overline ? <p className="eyebrow mb-2">{overline}</p> : null}
        <h1 className="text-title-1 text-ink max-sm:text-[1.625rem] max-sm:leading-8">{title}</h1>
        {sub ? <p className="mt-2 max-w-[65ch] text-body text-ink-2">{sub}</p> : null}
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/**
 * Cabeçalho de seção: overline + "· contagem" em mono, frase de voz (serifa itálica verde) dizendo o que fazer,
 * e uma ação curta à direita (ex.: "ver todos"). `id` vai no h2 para o aria-labelledby da seção.
 */
export function SectionHeader({ id, title, count, voice, action, className = "" }: {
  id?: string; title: ReactNode; count?: ReactNode; voice?: ReactNode; action?: ReactNode; className?: string;
}) {
  const temContagem = count !== undefined && count !== null && count !== "" && count !== 0;
  return (
    <div className={`mb-3 ${className}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={id} className="scroll-mt-24 text-overline text-ink-2">
          {title}
          {temContagem ? <span className="font-mono font-medium tracking-normal text-muted"> · <span className="tabular-nums">{count}</span></span> : null}
        </h2>
        {action ? <div className="shrink-0 text-small">{action}</div> : null}
      </div>
      {voice ? <p className="mt-1 font-voice text-[1.0625rem] leading-6">{voice}</p> : null}
    </div>
  );
}

/**
 * Estado vazio. `ilustracao` (opcional) recebe um desenho de traço de "@/components/illustrations"
 * (ex.: `<CaixaEntrada size={120} />`); `title` vira o título curto em serifa; `icon` (opcional) é um ícone lucide,
 * usado só quando não há ilustração; `action` mostra a ação principal logo abaixo.
 */
export function Empty({ children, action, title, icon: Icon, ilustracao }: {
  children?: ReactNode; action?: ReactNode; title?: ReactNode; icon?: LucideIcon; ilustracao?: ReactNode;
}) {
  return (
    <div className="card px-6 py-10 text-center text-body text-muted">
      {ilustracao ? (
        <div className="mx-auto mb-4 flex justify-center text-ink-2 [&_svg]:h-auto [&_svg]:max-w-full" aria-hidden>{ilustracao}</div>
      ) : Icon ? (
        <span className="mx-auto mb-3 grid size-11 place-items-center rounded-full bg-sunken text-muted" aria-hidden>
          <Icon size={22} strokeWidth={1.5} />
        </span>
      ) : null}
      {title ? <p className="text-title-3 text-ink">{title}</p> : null}
      {children ? <div className={title ? "mx-auto mt-1.5 max-w-[52ch]" : "mx-auto max-w-[56ch]"}>{children}</div> : null}
      {action ? <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

/**
 * "Carimbo": selo que bate ao confirmar algo (prazo confirmado, salvo). Ponha dentro de um role="status".
 * A animação some com prefers-reduced-motion (regra global do CSS).
 */
export function Carimbo({ children, tom = "brand", className = "" }: { children: ReactNode; tom?: "brand" | "success"; className?: string }) {
  const cor = tom === "success" ? "border-success/50 bg-success-50 text-success-700" : "border-brand/40 bg-brand-50 text-brand-700";
  return (
    <span className={`stamp-in inline-flex origin-center items-center gap-1.5 rounded-md border-[1.5px] border-dashed px-2 py-0.5 text-caption font-semibold uppercase tracking-[0.08em] ${cor} ${className}`}>
      <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m3.5 8.5 3 3 6-7" /></svg>
      {children}
    </span>
  );
}

/** Tempo relativo curto em português: "agora", "há 5 min", "há 3 h", "ontem", "há 4 dias", "12/03". */
export function relTime(ts: string | null | undefined, now: number = Date.now()): string {
  if (!ts) return "";
  const t = new Date(ts).getTime();
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "agora";
  const m = Math.round(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  if (d === 1) return "ontem";
  if (d < 7) return `há ${d} dias`;
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", ...(d > 300 ? { year: "numeric" as const } : {}) }).format(new Date(t));
}

/** Carga acessível: texto para leitor de tela + blocos cinza. */
export function Skeleton({ lines = 3, className = "" }: { lines?: number; className?: string }) {
  return (
    <div className={`animate-pulse space-y-2 ${className}`} aria-hidden>
      {Array.from({ length: lines }, (_, i) => <div key={i} className="h-3 rounded-sm bg-sunken" style={{ width: `${90 - i * 12}%` }} />)}
    </div>
  );
}

export function Tabs({ tabs, current, base }: { tabs: [string, string][]; current: string; base: string }) {
  return (
    <nav className="relative mb-5 flex gap-1 overflow-x-auto border-b border-line" data-abas="linha" aria-label="Abas">
      {tabs.map(([key, label]) => (
        <Link key={key} href={`${base}${base.includes("?") ? "&" : "?"}tab=${key}`} aria-current={current === key ? "page" : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-ui ${current === key ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink"}`}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

/* Badges de urgência: texto de status sobre o fundo -50 (AA no claro e no escuro); cor nunca é o único sinal (há o rótulo). */
const URG: Record<string, string> = { alta: "border-danger/30 bg-danger-50 text-danger", media: "border-warn/40 bg-warn-50 text-warn", baixa: "border-line bg-sunken text-ink-2" };
export function Urgencia({ v }: { v?: string | null }) {
  if (!v) return null;
  return <span className={`badge ${URG[v] ?? URG.baixa}`}>{v === "alta" ? "Urgente" : v === "media" ? "Atenção" : "Rotina"}</span>;
}

/** dd/mm */
export const dm = (iso?: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().slice(0, 2).join("/") : "—");
/** dd/mm/aaaa */
export const dmy = (iso?: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—");

/** Dias corridos entre hoje (BRT) e a data. */
export function diasAte(iso: string, hoje: string) {
  return Math.round((fromISO(iso).getTime() - fromISO(hoje).getTime()) / 86_400_000);
}

export function VenceEm({ iso, hoje }: { iso?: string | null; hoje: string }) {
  if (!iso) return <span className="text-muted">sem data</span>;
  const d = diasAte(iso, hoje);
  const cls = d < 0 ? "text-danger font-semibold" : d <= 2 ? "text-danger font-medium" : d <= 5 ? "text-warn font-medium" : "text-ink-2";
  const txt = d < 0 ? `venceu há ${-d}d` : d === 0 ? "vence hoje" : d === 1 ? "vence amanhã" : `em ${d} dias`;
  return <span className={`tabular-nums ${cls}`}><DataCurta iso={iso} /> · {txt}</span>;
}

/**
 * Data dd/mm em mono tabular (mesmo desenho de `text-data`), mas em `em` para acompanhar o tamanho do texto em volta
 * (badge de 12px, linha de 14px...). Usa <time> para leitores de tela e números alinhados.
 */
export function DataCurta({ iso, ano = false, className = "" }: { iso: string; ano?: boolean; className?: string }) {
  return <time dateTime={iso.slice(0, 10)} className={`font-mono text-[0.92em] tabular-nums slashed-zero tracking-[-0.01em] ${className}`}>{ano ? dmy(iso) : dm(iso)}</time>;
}

/* ---------- Prazos: dias úteis, situação, partes ---------- */

/** Soma `n` dias corridos a uma data YYYY-MM-DD. */
export const addDiasISO = (iso: string, n: number) => toISO(new Date(fromISO(iso).getTime() + n * 86_400_000));

/** Data (YYYY-MM-DD) de um timestamp no fuso de Brasília. */
export const diaBR = (ts: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(ts));

/** Feriados que valem para o tribunal (mesma regra de holidaysFor), a partir das linhas de `holidays`. */
export function feriadosDoTribunal(rows: { day: string; scope: string | null }[], tribunal?: string | null): Set<string> {
  const scopes = new Set(escoposFeriados(tribunal));
  return new Set(rows.filter((h) => h.scope && scopes.has(h.scope.toUpperCase())).map((h) => String(h.day).slice(0, 10)));
}

/** Todos os escopos de feriado necessários para uma lista de tribunais (para um único `.in("scope", ...)`). */
export function escoposDe(tribunais: (string | null | undefined)[]): string[] {
  return [...new Set(tribunais.flatMap((t) => escoposFeriados(t)))];
}

/** Dia útil forense: não é sábado, domingo nem feriado do conjunto (o recesso não entra aqui). */
export function isDiaUtil(iso: string, feriados: Set<string>) {
  const dow = fromISO(iso).getUTCDay();
  return dow !== 0 && dow !== 6 && !feriados.has(iso);
}

/** "1 prazo" / "3 prazos". */
export const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export type Situacao = { texto: string; tom: "danger" | "warn" | "ok" | "muted" };

/**
 * Situação do prazo em dias úteis a partir de hoje (BRT), considerando a meta interna.
 * Fim de semana, feriados do conjunto e o recesso (20/12 a 20/01) não contam, como no motor.
 */
export function situacaoPrazo(fim: string | null | undefined, hoje: string, feriados: Set<string>, meta?: string | null): Situacao {
  if (!fim) return { texto: "Sem data", tom: "muted" };
  const f = fim.slice(0, 10);
  if (f < hoje) {
    const n = -diasUteisAte(hoje, f, feriados);
    return { texto: n > 0 ? `Vencido há ${plural(n, "dia útil", "dias úteis")}` : `Vencido em ${dm(f)}`, tom: "danger" };
  }
  if (f === hoje) return { texto: "Vence hoje", tom: "danger" };
  const n = diasUteisAte(hoje, f, feriados);
  const faltam = n === 1 ? "falta 1 dia útil" : n > 0 ? `faltam ${plural(n, "dia útil", "dias úteis")}` : `vence ${dm(f)}`;
  const m = meta?.slice(0, 10);
  if (m && m < f) {
    if (m < hoje) return { texto: `Meta interna vencida · ${faltam}`, tom: "warn" };
    if (m === hoje) return { texto: `Meta interna hoje · ${faltam}`, tom: "warn" };
  }
  if (n <= 2) return { texto: n === 1 ? "Falta 1 dia útil" : n === 2 ? "Faltam 2 dias úteis" : `Vence ${dm(f)}`, tom: "danger" };
  return { texto: `Em dia · ${faltam}`, tom: "ok" };
}

const TOM: Record<Situacao["tom"], string> = { danger: "text-danger font-semibold", warn: "text-warn font-semibold", ok: "text-brand-700", muted: "text-muted" };

export function SituacaoPrazo({ fim, hoje, feriados, meta, className = "" }: { fim?: string | null; hoje: string; feriados: Set<string>; meta?: string | null; className?: string }) {
  const s = situacaoPrazo(fim, hoje, feriados, meta);
  return <span className={`tabular-nums slashed-zero ${TOM[s.tom]} ${className}`}>{s.texto}</span>;
}

export { cruzaRecesso };

/**
 * Nota "Vence em dd/mm/aaaa, depois do recesso" quando a contagem atravessou o recesso forense (20/12 a 20/01).
 * `inicio`: início da contagem (ou a disponibilização). Sem cruzar o recesso, não mostra nada.
 */
export function NotaRecesso({ inicio, fim, className = "" }: { inicio?: string | null; fim?: string | null; className?: string }) {
  if (!fim || !cruzaRecesso(inicio, fim)) return null;
  return <span className={`text-caption text-ink-2 ${className}`} title="A contagem fica suspensa de 20/12 a 20/01 (CPC, art. 220).">Vence em {dmy(fim)}, depois do recesso</span>;
}

/** "Autor x Réu" a partir dos destinatários do DJEN (polo A/P); se não houver, usa as partes lidas pela IA. */
export function partesResumo(destinatarios?: unknown, aiPartes?: unknown): string | null {
  const ds = Array.isArray(destinatarios) ? (destinatarios as { nome?: string; polo?: string }[]).filter((d) => d?.nome) : [];
  const nome = (d?: { nome?: string }) => d?.nome?.trim() ?? "";
  const ativo = ds.find((d) => (d.polo ?? "").toUpperCase().startsWith("A"));
  const passivo = ds.find((d) => (d.polo ?? "").toUpperCase().startsWith("P"));
  if (ativo && passivo) return `${nome(ativo)} x ${nome(passivo)}`;
  const ps = Array.isArray(aiPartes) ? (aiPartes as unknown[]).filter((p): p is string => typeof p === "string" && !!p.trim()) : [];
  if (ps.length >= 2) return `${ps[0]} x ${ps[1]}`;
  if (ds.length) return ds.slice(0, 2).map(nome).join(", ");
  return ps[0] ?? null;
}

/* ---------- Agenda: ícone e rótulo por tipo ---------- */

export const TIPO_EVENTO: Record<string, { label: string; icon: LucideIcon }> = {
  prazo: { label: "Prazo", icon: Hourglass },
  audiencia: { label: "Audiência", icon: Gavel },
  reuniao: { label: "Reunião", icon: Users },
  pericia: { label: "Perícia", icon: Microscope },
  atendimento: { label: "Atendimento", icon: MessagesSquare },
  diligencia: { label: "Diligência", icon: MapPin },
  outro: { label: "Compromisso", icon: CalendarDays },
};

export function IconeEvento({ kind, size = 12, className = "" }: { kind: string; size?: number; className?: string }) {
  const t = TIPO_EVENTO[kind] ?? TIPO_EVENTO.outro;
  const Icon = t.icon;
  return <Icon size={size} aria-label={t.label} role="img" className={`inline-block shrink-0 align-[-0.125em] ${className}`} />;
}
