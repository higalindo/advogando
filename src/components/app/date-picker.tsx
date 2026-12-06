"use client";
import { useEffect, useId, useMemo, useRef, useState, type InputHTMLAttributes } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { escoposFeriados } from "@/lib/cnj";

/** Um dia sem expediente forense (tabela holidays): dia ISO, nome e escopo (NACIONAL, TJSP, JF...). */
export type FeriadoDia = { day: string; name: string | null; scope: string | null };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const WD = ["D", "S", "T", "Q", "Q", "S", "S"];
const WD_LONGO = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

const pad = (n: number) => String(n).padStart(2, "0");
const isoDe = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const hojeISO = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const somaDias = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Recesso forense (CPC art. 220): 20/12 a 20/1, prazos suspensos. */
const recesso = (iso: string) => { const m = Number(iso.slice(5, 7)), d = Number(iso.slice(8, 10)); return (m === 12 && d >= 20) || (m === 1 && d <= 20); };

/**
 * Filtra os feriados para um tribunal (nacionais + do tribunal + JF quando federal).
 * Sem tribunal: devolve todos os recebidos (nacionais e dos tribunais do escritório), com o escopo no nome.
 */
export function feriadosPara(lista: FeriadoDia[], tribunal?: string | null): FeriadoDia[] {
  if (!tribunal) return lista;
  const escopos = new Set(escoposFeriados(tribunal));
  return lista.filter((f) => f.scope && escopos.has(f.scope.toUpperCase()));
}

/**
 * Campo de data com calendário do mês (domingo primeiro). Feriados e suspensões aparecem com um ponto vermelho
 * e uma legenda embaixo; o recesso forense ganha um sombreado. O campo nativo continua lá (teclado e celular).
 * Esc fecha o calendário; setas andam pelos dias, PageUp/PageDown trocam de mês, Enter escolhe.
 */
export function DatePicker({ id, name, value, onChange, label, feriados = [], mostrarRecesso = true, inputProps }: {
  id: string;
  name?: string;
  value: string;
  onChange: (iso: string) => void;
  /** Nome do campo, para o botão ("Abrir calendário de Data"). */
  label: string;
  feriados?: FeriadoDia[];
  mostrarRecesso?: boolean;
  inputProps?: Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "name" | "value" | "onChange" | "type">;
}) {
  const [aberto, setAberto] = useState(false);
  const base = ISO.test(value) ? value : hojeISO();
  const [mes, setMes] = useState(() => ({ y: Number(base.slice(0, 4)), m: Number(base.slice(5, 7)) - 1 }));
  const [foco, setFoco] = useState(base);
  const painel = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const uid = useId();
  const tituloId = `${uid}-titulo`;

  const porDia = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const f of feriados) {
      const d = String(f.day).slice(0, 10);
      const sc = (f.scope ?? "").toUpperCase();
      const nome = `${f.name ?? "Feriado"}${sc && sc !== "NACIONAL" ? ` (${sc})` : ""}`;
      const atual = m.get(d) ?? [];
      if (!atual.includes(nome)) m.set(d, [...atual, nome]);
    }
    return m;
  }, [feriados]);

  // Abrir: posiciona no mês do valor (ou de hoje) e põe o foco no dia.
  const abrir = () => {
    const b = ISO.test(value) ? value : hojeISO();
    setMes({ y: Number(b.slice(0, 4)), m: Number(b.slice(5, 7)) - 1 });
    setFoco(b);
    setAberto(true);
  };
  useEffect(() => {
    if (!aberto) return;
    painel.current?.querySelector<HTMLButtonElement>(`[data-dia="${foco}"]`)?.focus({ preventScroll: true });
  }, [aberto, foco, mes]);
  // Clique fora fecha.
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: PointerEvent) => { if (caixa.current && !caixa.current.contains(e.target as Node)) setAberto(false); };
    document.addEventListener("pointerdown", fora);
    return () => document.removeEventListener("pointerdown", fora);
  }, [aberto]);

  const primeiro = new Date(Date.UTC(mes.y, mes.m, 1));
  const diasNoMes = new Date(Date.UTC(mes.y, mes.m + 1, 0)).getUTCDate();
  const vazios = primeiro.getUTCDay();
  const celulas: (string | null)[] = [...Array.from({ length: vazios }, () => null), ...Array.from({ length: diasNoMes }, (_, i) => isoDe(mes.y, mes.m, i + 1))];
  while (celulas.length % 7) celulas.push(null);
  const hoje = hojeISO();
  const prefixo = `${mes.y}-${pad(mes.m + 1)}`;
  const legenda = [...porDia.entries()].filter(([d]) => d.startsWith(prefixo)).sort(([a], [b]) => a.localeCompare(b));
  const temRecesso = mostrarRecesso && (mes.m === 11 || mes.m === 0);

  const irMes = (delta: number) => {
    const d = new Date(Date.UTC(mes.y, mes.m + delta, 1));
    setMes({ y: d.getUTCFullYear(), m: d.getUTCMonth() });
    const dia = Math.min(Number(foco.slice(8, 10)), new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate());
    setFoco(isoDe(d.getUTCFullYear(), d.getUTCMonth(), dia));
  };
  const moverFoco = (n: number) => {
    const novo = somaDias(foco, n);
    setFoco(novo);
    const y = Number(novo.slice(0, 4)), m = Number(novo.slice(5, 7)) - 1;
    if (y !== mes.y || m !== mes.m) setMes({ y, m });
  };
  const escolher = (iso: string) => { onChange(iso); setAberto(false); botao.current?.focus(); };

  return (
    <div ref={caixa} className="relative">
      <div className="flex gap-1">
        <input id={id} name={name} type="date" className="input" value={value} onChange={(e) => onChange(e.target.value)} {...inputProps} />
        <button ref={botao} type="button" className="btn-ghost shrink-0 px-2.5" aria-label={`Abrir calendário de ${label}`} aria-haspopup="dialog" aria-expanded={aberto}
          onClick={() => (aberto ? setAberto(false) : abrir())}>
          <CalendarDays size={16} aria-hidden />
        </button>
      </div>
      {value && porDia.has(value) && <p className="mt-1 text-caption font-medium text-danger">{porDia.get(value)!.join(" · ")}: sem expediente.</p>}
      {aberto && (
        <div ref={painel} role="dialog" aria-modal="false" aria-labelledby={tituloId}
          className="absolute left-0 z-40 mt-1 w-[18.5rem] rounded-xl border border-line bg-sheet p-3 shadow-overlay"
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setAberto(false); botao.current?.focus(); }
          }}>
          <div className="mb-2 flex items-center gap-1">
            <button type="button" className="btn-ghost px-2 py-1" aria-label="Mês anterior" onClick={() => irMes(-1)}><ChevronLeft size={15} aria-hidden /></button>
            <p id={tituloId} aria-live="polite" className="flex-1 text-center text-ui text-ink first-letter:uppercase">{MESES[mes.m]} de {mes.y}</p>
            <button type="button" className="btn-ghost px-2 py-1" aria-label="Próximo mês" onClick={() => irMes(1)}><ChevronRight size={15} aria-hidden /></button>
          </div>
          <div role="grid" aria-labelledby={tituloId} className="text-center"
            onKeyDown={(e) => {
              const passos: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
              if (e.key in passos) { e.preventDefault(); moverFoco(passos[e.key]); }
              else if (e.key === "PageUp") { e.preventDefault(); irMes(-1); }
              else if (e.key === "PageDown") { e.preventDefault(); irMes(1); }
              else if (e.key === "Home") { e.preventDefault(); moverFoco(-new Date(`${foco}T12:00:00Z`).getUTCDay()); }
              else if (e.key === "End") { e.preventDefault(); moverFoco(6 - new Date(`${foco}T12:00:00Z`).getUTCDay()); }
            }}>
            <div role="row" className="grid grid-cols-7 text-caption text-muted">
              {WD.map((w, i) => <span key={i} role="columnheader" aria-label={WD_LONGO[i]} className="py-1">{w}</span>)}
            </div>
            {Array.from({ length: celulas.length / 7 }, (_, r) => (
              <div key={r} role="row" className="grid grid-cols-7">
                {celulas.slice(r * 7, r * 7 + 7).map((d, i) => {
                  if (!d) return <span key={i} role="gridcell" />;
                  const fer = porDia.get(d);
                  const rec = mostrarRecesso && recesso(d);
                  const sel = d === value;
                  const dow = i;
                  return (
                    <span key={d} role="gridcell" aria-selected={sel}>
                      <button type="button" data-dia={d} tabIndex={d === foco ? 0 : -1}
                        aria-label={`${Number(d.slice(8))} de ${MESES[mes.m]}, ${WD_LONGO[dow]}${fer ? `. ${fer.join(", ")}` : ""}${rec ? ". Recesso forense" : ""}${d === hoje ? " (hoje)" : ""}`}
                        aria-current={d === hoje ? "date" : undefined}
                        onClick={() => escolher(d)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); escolher(d); } }}
                        className={`relative mx-auto my-0.5 grid size-9 place-items-center rounded-full font-mono text-small tabular-nums transition-quick focus-visible:outline-2 focus-visible:outline-brand
                          ${sel ? "bg-brand font-semibold text-on-brand" : d === hoje ? "ring-1 ring-brand text-ink" : dow === 0 || dow === 6 ? "text-muted hover:bg-sunken" : "text-ink hover:bg-sunken"}
                          ${rec && !sel ? "bg-warn-50/70" : ""}`}>
                        {Number(d.slice(8))}
                        {fer && <span aria-hidden className={`absolute bottom-1 size-1.5 rounded-full ${sel ? "bg-on-brand" : "bg-danger"}`} />}
                      </button>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
          {(legenda.length > 0 || temRecesso) && (
            <ul className="mt-2 space-y-0.5 border-t border-line pt-2 text-left text-caption text-ink-2">
              {legenda.map(([d, nomes]) => (
                <li key={d} className="flex items-start gap-1.5">
                  <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-danger" />
                  <span><span className="tabular-nums">{Number(d.slice(8))} de {MESES[mes.m]}</span>: {nomes.join(" · ")}</span>
                </li>
              ))}
              {temRecesso && (
                <li className="flex items-start gap-1.5">
                  <span aria-hidden className="mt-1 size-2.5 shrink-0 rounded-sm bg-warn-50 ring-1 ring-warn/40" />
                  <span>20/12 a 20/1: recesso forense, prazos suspensos.</span>
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
