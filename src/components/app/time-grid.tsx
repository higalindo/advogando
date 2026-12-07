import Link from "@/components/link";
import type { ReactNode } from "react";
import { GridDnd } from "@/app/app/(shell)/agenda/grid-dnd";

/**
 * Grade horária da Agenda (Dia e Semana) — item 97. Componente de servidor; o único JS no navegador
 * é o de arrastar para remarcar compromisso (GridDnd), que nunca move prazo.
 * - Faixa "Dia inteiro" no topo (prazos, metas, compromissos sem hora, feriados).
 * - Grade das `startHour` às `endHour`; cada hora vazia é um link para criar compromisso naquele horário.
 * - Itens que se sobrepõem dividem a largura da coluna.
 * - Sem nenhum item com hora, a grade fica recolhida (abre com um clique).
 */

export type GridItem = {
  id: string;
  /** timestamptz de início (ISO) */
  start: string;
  /** timestamptz de término (ISO); sem término, ocupa 1 hora */
  end?: string | null;
  allDay: boolean;
  href: string;
  /** classes de cor/borda do cartão */
  className: string;
  /** texto para leitores de tela e dica ao passar o mouse */
  tip: string;
  content: ReactNode;
  /** id do compromisso que pode ser remarcado arrastando (nunca prazo) */
  moveId?: string | null;
};

export type GridDay = {
  iso: string;
  /** "seg 7" */
  label: string;
  /** "segunda-feira, 7 de dezembro" (aria) */
  longLabel: string;
  weekend: boolean;
  today: boolean;
  /** nome do feriado ou "Recesso forense" */
  holiday?: string | null;
  /** link do número do dia (abre a visão Dia) */
  dayHref?: string;
};

const HOUR_PX = 48;
const minutesBR = (ts: string) => {
  const parts = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Sao_Paulo" }).formatToParts(new Date(ts));
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0), m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
};
const dayBR = (ts: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(ts));

type Placed = { item: GridItem; top: number; height: number; lane: number; lanes: number };

function place(items: GridItem[], startHour: number, endHour: number): Placed[] {
  const min0 = startHour * 60, max = endHour * 60;
  const rows = items.map((item) => {
    const s = Math.min(Math.max(minutesBR(item.start), min0), max - 30);
    let e = item.end && dayBR(item.end) === dayBR(item.start) ? minutesBR(item.end) : minutesBR(item.start) + 60;
    e = Math.min(Math.max(e, s + 30), max);
    return { item, s, e };
  }).sort((a, b) => a.s - b.s || b.e - a.e);
  // agrupa itens que se tocam; cada grupo divide a largura em faixas
  const out: Placed[] = [];
  let group: { item: GridItem; s: number; e: number; lane: number }[] = [];
  let groupEnd = -1;
  const flush = () => {
    const lanes = Math.max(1, ...group.map((g) => g.lane + 1));
    for (const g of group) out.push({ item: g.item, top: ((g.s - min0) / 60) * HOUR_PX, height: Math.max(24, ((g.e - g.s) / 60) * HOUR_PX - 2), lane: g.lane, lanes });
    group = []; groupEnd = -1;
  };
  for (const r of rows) {
    if (group.length && r.s >= groupEnd) flush();
    const laneEnds: number[] = [];
    for (const g of group) laneEnds[g.lane] = Math.max(laneEnds[g.lane] ?? -1, g.e);
    let lane = laneEnds.findIndex((end) => end <= r.s);
    if (lane < 0) lane = laneEnds.length;
    group.push({ ...r, lane });
    groupEnd = Math.max(groupEnd, r.e);
  }
  if (group.length) flush();
  return out;
}

export function TimeGrid({ days, items, slotHref, startHour = 7, endHour = 20, extraAllDay }: {
  days: GridDay[];
  items: GridItem[];
  /** link para criar um compromisso no dia/hora (ex.: /app/agenda?novo=reuniao&data=...&hora=09:00) */
  slotHref?: (iso: string, hour: number) => string;
  startHour?: number;
  endHour?: number;
  /** conteúdo extra da faixa "Dia inteiro" por dia (ex.: metas internas, tarefas) */
  extraAllDay?: Record<string, ReactNode>;
}) {
  const byDay = new Map<string, { allDay: GridItem[]; timed: GridItem[] }>();
  for (const d of days) byDay.set(d.iso, { allDay: [], timed: [] });
  for (const it of items) {
    const k = dayBR(it.start);
    const b = byDay.get(k);
    if (!b) continue;
    (it.allDay ? b.allDay : b.timed).push(it);
  }
  const hasTimed = [...byDay.values()].some((b) => b.timed.length > 0);
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const cols = { gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` };
  const minW = days.length > 1 ? "min-w-[720px]" : "";
  const bg = (d: GridDay) => (d.holiday ? "bg-warn-50/60" : d.weekend ? "bg-sunken/60" : "");

  const body = (
    <div className={`grid ${minW}`} style={cols}>
      <div aria-hidden className="sticky left-0 z-20 border-r border-line bg-sheet">
        {hours.map((h) => (
          <div key={h} style={{ height: HOUR_PX }} className="relative pr-1.5 text-right font-mono text-[11px] tabular-nums text-muted">
            <span className="relative -top-2">{String(h).padStart(2, "0")}h</span>
          </div>
        ))}
      </div>
      {days.map((d) => {
        const placed = place(byDay.get(d.iso)?.timed ?? [], startHour, endHour);
        return (
          <section key={d.iso} aria-label={`${d.longLabel}, horários`} className={`relative border-r border-line last:border-r-0 ${bg(d)}`} style={{ height: hours.length * HOUR_PX }}>
            {hours.map((h) => (
              <div key={h} style={{ top: (h - startHour) * HOUR_PX, height: HOUR_PX }} className="absolute inset-x-0 border-t border-line/70"
                data-slot-date={d.iso} data-slot-hour={h}>
                {slotHref && (
                  <Link href={slotHref(d.iso, h)} tabIndex={-1}
                    className="group/slot absolute inset-0 flex items-start justify-end p-1 text-[11px] text-transparent outline-none hover:bg-brand-50/60 hover:text-brand-700 focus-visible:bg-brand-50 focus-visible:text-brand-700 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
                    aria-label={`Novo compromisso em ${d.longLabel} às ${h}h`}>
                    + {String(h).padStart(2, "0")}h
                  </Link>
                )}
              </div>
            ))}
            {placed.map((p) => (
              <Link key={p.item.id} href={p.item.href} scroll={false} title={p.item.tip} aria-label={p.item.tip} data-grid-item=""
                draggable={!!p.item.moveId} data-move-id={p.item.moveId ?? undefined} data-move-title={p.item.moveId ? p.item.tip : undefined}
                className={`absolute z-10 overflow-hidden rounded-md border px-1.5 py-0.5 text-xs leading-tight shadow-sheet ${p.item.moveId ? "cursor-grab active:cursor-grabbing" : ""} ${p.item.className}`}
                style={{ top: p.top + 1, height: p.height, left: `calc(${(p.lane / p.lanes) * 100}% + 2px)`, width: `calc(${100 / p.lanes}% - 4px)` }}>
                {p.item.content}
              </Link>
            ))}
          </section>
        );
      })}
    </div>
  );

  return (
    <GridDnd className="card relative overflow-x-auto">
      {/* Cabeçalho dos dias */}
      <div className={`grid border-b border-line bg-sunken ${minW}`} style={cols}>
        {/* Coluna das horas fixa à esquerda: na semana em tela estreita a grade rola de lado sem perder as horas. */}
        <div className="sticky left-0 z-20 border-r border-line bg-sunken" />
        {days.map((d) => (
          <div key={d.iso} className={`border-r border-line px-1.5 py-2 text-center text-xs tabular-nums last:border-r-0 ${d.weekend ? "text-muted" : "text-ink"}`}>
            {d.dayHref ? (
              <Link href={d.dayHref} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${d.today ? "bg-brand text-on-brand" : "hover:bg-sheet"}`} aria-label={`${d.longLabel}${d.today ? " (hoje)" : ""}`} aria-current={d.today ? "date" : undefined}>
                {d.label}
              </Link>
            ) : (
              <span className={`inline-flex rounded-full px-2 py-0.5 font-semibold ${d.today ? "bg-brand text-on-brand" : ""}`} aria-current={d.today ? "date" : undefined}>{d.label}</span>
            )}
            {d.holiday && <span className="mt-0.5 block truncate text-[11px] font-medium text-warn-700" title={d.holiday}>{d.holiday}</span>}
          </div>
        ))}
      </div>

      {/* Dia inteiro */}
      <div className={`grid border-b border-line ${minW}`} style={cols}>
        <div className="sticky left-0 z-20 flex items-start justify-end border-r border-line bg-sheet px-1.5 py-1.5 text-right text-[11px] font-semibold leading-tight text-muted">Dia inteiro</div>
        {days.map((d) => {
          const list = byDay.get(d.iso)?.allDay ?? [];
          return (
            <section key={d.iso} aria-label={`${d.longLabel}, dia inteiro`} data-slot-date={d.iso} className={`min-h-10 space-y-0.5 border-r border-line p-1 last:border-r-0 ${bg(d)}`}>
              {list.map((it) => (
                <Link key={it.id} href={it.href} scroll={false} title={it.tip} aria-label={it.tip} data-grid-item=""
                  draggable={!!it.moveId} data-move-id={it.moveId ?? undefined} data-move-title={it.moveId ? it.tip : undefined}
                  className={`block rounded-md border px-1.5 py-1 text-xs ${it.moveId ? "cursor-grab active:cursor-grabbing" : ""} ${it.className}`}>{it.content}</Link>
              ))}
              {extraAllDay?.[d.iso]}
            </section>
          );
        })}
      </div>

      {hasTimed ? body : (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-small text-muted hover:bg-sunken">
            <span>Nenhum horário marcado{days.length > 1 ? " nesta semana" : " neste dia"} · <span className="text-brand-700 underline-offset-2 group-hover:underline"><span className="group-open:hidden">Mostrar a grade</span><span className="hidden group-open:inline">Recolher a grade</span></span> <span className="text-caption">({startHour}h às {endHour}h; clique numa hora para marcar)</span></span>
            <span aria-hidden className="transition group-open:rotate-45">+</span>
          </summary>
          {body}
        </details>
      )}
    </GridDnd>
  );
}
