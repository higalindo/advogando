import Link from "next/link";
import type { ReactNode } from "react";
import { CalendarDays, Gavel, Hourglass, MapPin, MessagesSquare, Microscope, Users, type LucideIcon } from "lucide-react";
import { fromISO, toISO, diasUteisAte } from "@/lib/prazos";
import { escoposFeriados } from "@/lib/cnj";

export function PageHeader({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end gap-3">
      <div>
        <h1 className="font-display text-4xl">{title}</h1>
        {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
      </div>
      <div className="ml-auto flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

/** Estado vazio. `action` (opcional) mostra a ação principal logo abaixo do texto. */
export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="card border-dashed px-6 py-10 text-center text-sm text-muted">
      {children}
      {action ? <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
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
      {Array.from({ length: lines }, (_, i) => <div key={i} className="h-3 rounded bg-sunken" style={{ width: `${90 - i * 12}%` }} />)}
    </div>
  );
}

export function Tabs({ tabs, current, base }: { tabs: [string, string][]; current: string; base: string }) {
  return (
    <nav className="relative mb-5 flex gap-1 overflow-x-auto border-b border-line" aria-label="Abas">
      {tabs.map(([key, label]) => (
        <Link key={key} href={`${base}${base.includes("?") ? "&" : "?"}tab=${key}`} aria-current={current === key ? "page" : undefined}
          className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold ${current === key ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"}`}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

const URG: Record<string, string> = { alta: "border-danger/30 bg-danger-50 text-danger", media: "border-warn/40 bg-warn-50 text-ink", baixa: "border-line bg-sunken text-muted" };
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
  const cls = d < 0 ? "text-danger font-bold" : d <= 2 ? "text-danger" : d <= 5 ? "text-ink font-semibold" : "text-ink-2";
  const txt = d < 0 ? `venceu há ${-d}d` : d === 0 ? "vence hoje" : d === 1 ? "vence amanhã" : `em ${d} dias`;
  return <span className={cls}>{dm(iso)} · {txt}</span>;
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
  const faltam = n > 0 ? `faltam ${plural(n, "dia útil", "dias úteis")}` : `vence ${dm(f)}`;
  const m = meta?.slice(0, 10);
  if (m && m < f) {
    if (m < hoje) return { texto: `Meta interna vencida · ${faltam}`, tom: "warn" };
    if (m === hoje) return { texto: `Meta interna hoje · ${faltam}`, tom: "warn" };
  }
  if (n <= 2) return { texto: n === 1 ? "Falta 1 dia útil" : n === 2 ? "Faltam 2 dias úteis" : `Vence ${dm(f)}`, tom: "danger" };
  return { texto: `Em dia · ${faltam}`, tom: "ok" };
}

const TOM: Record<Situacao["tom"], string> = { danger: "text-danger font-semibold", warn: "text-warn font-semibold", ok: "text-brand", muted: "text-muted" };

export function SituacaoPrazo({ fim, hoje, feriados, meta, className = "" }: { fim?: string | null; hoje: string; feriados: Set<string>; meta?: string | null; className?: string }) {
  const s = situacaoPrazo(fim, hoje, feriados, meta);
  return <span className={`${TOM[s.tom]} ${className}`}>{s.texto}</span>;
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
  return <Icon size={size} aria-label={t.label} role="img" className={`inline-block shrink-0 ${className}`} />;
}
