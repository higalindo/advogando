"use client";
import { useEffect, useRef, useState } from "react";
import { Check, CalendarDays, KanbanSquare, Timer } from "lucide-react";
import { DEMO } from "./demo-data";

/**
 * Exemplos pequenos e animados da seção de recursos (dados fictícios, nada é salvo):
 * - PrazoContagem: os 15 dias úteis do exemplo sendo contados, pulando fim de semana e a suspensão do art. 220.
 * - AgendaSemana: semana com prazos confirmados (moldura cheia) e sugeridos (tracejados).
 * - QuadroMini: um cartão de prazo andando entre as colunas do Board.
 * Animam só quando aparecem na tela; com "reduzir movimento" mostram o estado final.
 */

function useNaTela<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) { setOn(true); return; }
    const io = new IntersectionObserver(([e]) => setOn(e.isIntersecting), { threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, on] as const;
}

function useSemMovimento() {
  const [v, setV] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setV(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return v;
}

/** Moldura comum dos exemplos: folha com cantos de 14px, cabeçalho em overline e ícone de traço fino. */
function Moldura({ icone, rotulo, children, label }: { icone: React.ReactNode; rotulo: string; label: string; children: React.ReactNode }) {
  return (
    <figure aria-label={label} className="rounded-[14px] border border-line bg-sheet p-4 shadow-sheet sm:p-5">
      <p className="flex items-center gap-2 text-overline text-muted">{icone}{rotulo}</p>
      <div className="mt-4">{children}</div>
    </figure>
  );
}

/* ---------- Contagem do prazo ---------- */

type Dia = { d: string; tipo: "util" | "fds" | "susp" | "fatal" };
// Mesmo exemplo de demo-data.ts: dia 1 = ter 01/12; dias 1–14 até 18/12; suspensão 20/12–20/01; dia 15 = 21/01.
const DIAS: Dia[] = [
  { d: "01", tipo: "util" }, { d: "02", tipo: "util" }, { d: "03", tipo: "util" }, { d: "04", tipo: "util" },
  { d: "05", tipo: "fds" }, { d: "06", tipo: "fds" },
  { d: "07", tipo: "util" }, { d: "08", tipo: "util" }, { d: "09", tipo: "util" }, { d: "10", tipo: "util" }, { d: "11", tipo: "util" },
  { d: "12", tipo: "fds" }, { d: "13", tipo: "fds" },
  { d: "14", tipo: "util" }, { d: "15", tipo: "util" }, { d: "16", tipo: "util" }, { d: "17", tipo: "util" }, { d: "18", tipo: "util" },
  { d: "19", tipo: "fds" },
  { d: "20/12 a 20/01", tipo: "susp" },
  { d: "21/01", tipo: "fatal" },
];
const PASSO = 260;

export function PrazoContagem() {
  const [ref, naTela] = useNaTela<HTMLDivElement>();
  const semMov = useSemMovimento();
  const [n, setN] = useState(0);
  const total = DIAS.length;
  const fim = semMov ? total : n;

  useEffect(() => {
    if (semMov || !naTela) return;
    const t = setTimeout(() => setN((x) => (x >= total + 6 ? 0 : x + 1)), n >= total ? 900 : PASSO);
    return () => clearTimeout(t);
  }, [n, naTela, semMov, total]);

  let contados = 0;
  for (let i = 0; i < Math.min(fim, total); i++) if (DIAS[i].tipo === "util" || DIAS[i].tipo === "fatal") contados++;
  const pronto = fim >= total;

  return (
    <Moldura icone={<Timer className="size-3.5" aria-hidden />} rotulo="Contagem do prazo" label="Exemplo animado da contagem de um prazo de 15 dias úteis, com dados fictícios">
      <div ref={ref}>
        <div className="flex items-baseline justify-between gap-3">
          <p className="font-display text-[2.5rem] leading-none font-semibold text-ink tabular-nums" aria-hidden>
            {String(contados).padStart(2, "0")}<span className="text-[1.25rem] text-muted"> / 15</span>
          </p>
          <p className="text-right text-caption text-muted">dias úteis<br />a partir de 01/12</p>
        </div>
        <ol className="mt-5 flex flex-wrap gap-1.5" aria-label="Dias de dezembro e janeiro">
          {DIAS.map((x, i) => {
            const vis = i < fim;
            const base = "grid h-8 place-items-center rounded-md border text-caption font-mono tabular-nums transition-quick";
            if (x.tipo === "susp") {
              return (
                <li key={x.d} className={`${base} px-2.5 ${vis ? "border-line bg-[repeating-linear-gradient(135deg,var(--color-sunken)_0_5px,var(--color-sheet)_5px_10px)] text-ink-2" : "border-dashed border-line text-transparent"}`}>
                  <span className="sr-only">Suspensão do art. 220, não conta: </span>{x.d}
                </li>
              );
            }
            if (x.tipo === "fatal") {
              return (
                <li key={x.d} className={`${base} px-2.5 font-semibold ${vis ? "border-brand bg-brand text-on-brand stamp-in" : "border-dashed border-line text-transparent"}`}>
                  <span className="sr-only">Dia 15, data fatal: </span>{x.d}
                </li>
              );
            }
            return (
              <li key={x.d} className={`${base} w-8 ${x.tipo === "fds" ? (vis ? "border-transparent text-muted line-through" : "border-transparent text-muted/40") : vis ? "border-brand-100 bg-brand-50 text-brand-700" : "border-line text-muted/60"}`}>
                {x.tipo === "fds" && <span className="sr-only">Fim de semana, não conta: </span>}{x.d}
              </li>
            );
          })}
        </ol>
        <p className="mt-4 flex min-h-5 items-center gap-1.5 text-small text-ink-2">
          {pronto
            ? <><Check className="size-4 text-brand-700" aria-hidden /> Data fatal <span className="mono font-semibold text-ink">{DEMO.fatal}</span> · meta interna <span className="mono">{DEMO.meta.slice(0, 5)}</span></>
            : <span className="text-muted">Fins de semana e recesso ficam fora da conta.</span>}
        </p>
      </div>
    </Moldura>
  );
}

/* ---------- Agenda da semana ---------- */

const SEMANA: { dia: string; n: string; itens: { h?: string; t: string; tipo: "prazo" | "sugerido" | "audiencia" | "tarefa" }[] }[] = [
  { dia: "seg", n: "11", itens: [{ h: "09:30", t: "Reunião · cliente novo", tipo: "tarefa" }] },
  { dia: "ter", n: "12", itens: [{ t: "Réplica · TJSP", tipo: "sugerido" }] },
  { dia: "qua", n: "13", itens: [{ t: "Contestação · TJMG", tipo: "prazo" }, { h: "16:00", t: "Ligar para o perito", tipo: "tarefa" }] },
  { dia: "qui", n: "14", itens: [{ h: "14:00", t: "Audiência · TRT2", tipo: "audiencia" }] },
  { dia: "sex", n: "15", itens: [{ t: "Embargos · TRF4", tipo: "prazo" }] },
];
const TIPO = {
  prazo: "border-tag-rose-line bg-tag-rose text-tag-rose-ink",
  sugerido: "border-dashed border-warn/70 bg-sheet text-warn-700",
  audiencia: "border-tag-sky-line bg-tag-sky text-tag-sky-ink",
  tarefa: "border-tag-stone-line bg-tag-stone text-tag-stone-ink",
} as const;

export function AgendaSemana() {
  const [ref, naTela] = useNaTela<HTMLDivElement>();
  return (
    <Moldura icone={<CalendarDays className="size-3.5" aria-hidden />} rotulo="Agenda · semana" label="Exemplo de semana na Agenda, com prazos confirmados e sugeridos fictícios">
      <div ref={ref} className="grid grid-cols-5 gap-1.5">
        {SEMANA.map((d, di) => (
          <div key={d.dia} className="min-w-0">
            <p className="flex items-baseline gap-1 border-b border-line pb-1.5 text-caption uppercase text-muted">
              {d.dia} <span className={`font-display text-[1rem] normal-case ${d.n === "13" ? "text-brand-700" : "text-ink"}`}>{d.n}</span>
            </p>
            <ul className="mt-2 space-y-1.5">
              {d.itens.map((it, ii) => (
                <li
                  key={it.t}
                  className={`rounded-md border px-1.5 py-1 text-[0.6875rem] leading-tight ${TIPO[it.tipo]} ${naTela ? "animate-assenta" : "opacity-0"}`}
                  style={naTela ? { animationDelay: `${(di * 2 + ii) * 90}ms` } : undefined}
                >
                  {it.h && <span className="block font-mono tabular-nums opacity-80">{it.h}</span>}
                  <span className="block truncate font-medium">{it.tipo === "sugerido" ? "A confirmar · " : ""}{it.t}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted">
        <span className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-4 rounded-sm border border-tag-rose-line bg-tag-rose" />Prazo confirmado</span>
        <span className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-4 rounded-sm border border-dashed border-warn/70" />Prazo a confirmar</span>
      </p>
    </Moldura>
  );
}

/* ---------- Board ---------- */

const COLUNAS = ["A fazer", "Fazendo", "Em revisão", "Feito"] as const;
const FIXOS: Record<string, { t: string; p: string; resp: string }[]> = {
  "A fazer": [{ t: "Memoriais", p: "fatal 22/12", resp: "RS" }],
  "Fazendo": [{ t: "Réplica", p: "fatal 18/12", resp: "JP" }],
  "Em revisão": [],
  "Feito": [{ t: "Recurso inominado", p: "protocolado", resp: "AL" }],
};

export function QuadroMini() {
  const [ref, naTela] = useNaTela<HTMLDivElement>();
  const semMov = useSemMovimento();
  const [col, setCol] = useState(0);
  const atual = semMov ? 2 : col;

  useEffect(() => {
    if (semMov || !naTela) return;
    const t = setTimeout(() => setCol((c) => (c + 1) % COLUNAS.length), col === COLUNAS.length - 1 ? 2200 : 1500);
    return () => clearTimeout(t);
  }, [col, naTela, semMov]);

  return (
    <Moldura icone={<KanbanSquare className="size-3.5" aria-hidden />} rotulo="Board · prazos" label="Exemplo animado de um prazo andando pelas colunas do Board, com dados fictícios">
      <div ref={ref} className="grid grid-cols-4 gap-1.5">
        {COLUNAS.map((c, ci) => (
          <div key={c} className="min-w-0 rounded-[10px] bg-sunken p-1.5">
            <p className="truncate px-1 pb-1.5 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-muted">{c}</p>
            <ul className="space-y-1.5">
              {ci === atual && (
                <li key={`m-${atual}`} className={`rounded-md border border-brand-100 bg-sheet p-1.5 shadow-raised ${semMov ? "" : "animate-assenta"}`}>
                  <p className="truncate text-[0.75rem] leading-tight font-semibold text-ink">Contestação</p>
                  <p className="mt-0.5 flex items-center justify-between gap-1 text-[0.625rem] text-ink-2">
                    <span className="font-mono tabular-nums">{ci === 3 ? "feito" : "fatal 21/01"}</span>
                    <span aria-hidden className="grid size-4 place-items-center rounded-full bg-ink text-[0.5rem] font-semibold text-sheet">MC</span>
                  </p>
                </li>
              )}
              {FIXOS[c].map((k) => (
                <li key={k.t} className="rounded-md border border-line bg-sheet p-1.5">
                  <p className="truncate text-[0.75rem] leading-tight font-medium text-ink-2">{k.t}</p>
                  <p className="mt-0.5 flex items-center justify-between gap-1 text-[0.625rem] text-muted">
                    <span className="truncate font-mono tabular-nums">{k.p}</span>
                    <span aria-hidden className="grid size-4 shrink-0 place-items-center rounded-full bg-sunken text-[0.5rem] font-semibold text-ink-2">{k.resp}</span>
                  </p>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-4 text-caption text-muted">
        <span className="sr-only">Cartão Contestação na coluna </span><span className="font-medium text-ink-2">{COLUNAS[atual]}</span> · cada mudança fica registrada com quem fez.
      </p>
    </Moldura>
  );
}
