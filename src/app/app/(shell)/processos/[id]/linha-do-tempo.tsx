"use client";
import Link from "next/link";
import { useMemo, useState } from "react";

export type TipoItem = "publicacao" | "andamento" | "prazo" | "evento" | "tarefa" | "registro";

export type ItemLinha = {
  id: string;
  tipo: TipoItem;
  /** ISO (data "AAAA-MM-DD" ou data e hora). Ordena a linha do tempo. */
  quando: string;
  /** Mostra a hora? (só eventos com hora, andamentos e registros) */
  comHora?: boolean;
  titulo: string;
  detalhe?: string | null;
  href?: string | null;
  selos?: { texto: string; tom: "brand" | "danger" | "warn" | "info" | "muted" }[];
  riscado?: boolean;
};

const TIPOS: [TipoItem, string][] = [
  ["publicacao", "Publicações"],
  ["andamento", "Andamentos"],
  ["prazo", "Prazos"],
  ["evento", "Agenda"],
  ["tarefa", "Tarefas"],
  ["registro", "Histórico"],
];
const ROTULO: Record<TipoItem, string> = {
  publicacao: "Publicação", andamento: "Andamento", prazo: "Prazo", evento: "Agenda", tarefa: "Tarefa", registro: "Histórico",
};
const COR: Record<TipoItem, string> = {
  publicacao: "bg-brand", andamento: "bg-info", prazo: "bg-danger", evento: "bg-warn", tarefa: "bg-ink-2", registro: "bg-muted",
};
const TOM: Record<NonNullable<ItemLinha["selos"]>[number]["tom"], string> = {
  brand: "border-brand-100 bg-brand-50 text-brand-700",
  danger: "border-deadline-critical-line bg-deadline-critical-bg text-deadline-critical",
  warn: "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon",
  info: "border-info/30 bg-info-50 text-info",
  muted: "border-line bg-sunken text-muted",
};

const fmt = (iso: string, comHora?: boolean) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso.split("-").reverse().join("/");
  const d = new Date(iso);
  const dia = d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  return comHora ? `${dia} ${d.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}` : dia;
};
/** Chave de ordenação: datas puras contam como meio-dia de Brasília. */
const ordem = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T12:00:00-03:00`) : Date.parse(iso)) || 0;

const PASSO = 40;

/**
 * Linha do tempo única do processo: publicações, andamentos do DataJud, prazos, agenda, tarefas e histórico,
 * do mais recente para o mais antigo, com filtro por tipo.
 */
export function LinhaDoTempo({ itens, avisos = [] }: { itens: ItemLinha[]; avisos?: string[] }) {
  const presentes = useMemo(() => TIPOS.filter(([t]) => itens.some((i) => i.tipo === t)), [itens]);
  const [ativos, setAtivos] = useState<Set<TipoItem>>(() => new Set(TIPOS.map(([t]) => t)));
  const [limite, setLimite] = useState(PASSO);
  const ordenados = useMemo(() => [...itens].sort((a, b) => ordem(b.quando) - ordem(a.quando)), [itens]);
  const visiveis = ordenados.filter((i) => ativos.has(i.tipo));
  const contagem = (t: TipoItem) => itens.filter((i) => i.tipo === t).length;

  const alternar = (t: TipoItem) => {
    setLimite(PASSO);
    setAtivos((a) => {
      const n = new Set(a);
      if (n.has(t)) n.delete(t); else n.add(t);
      return n;
    });
  };

  return (
    <div>
      {presentes.length > 1 && (
        <div className="mb-4 flex flex-wrap items-center gap-1.5" role="group" aria-label="Mostrar na linha do tempo">
          {presentes.map(([t, label]) => {
            const on = ativos.has(t);
            return (
              <button key={t} type="button" aria-pressed={on} onClick={() => alternar(t)}
                className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${on ? "border-line bg-sheet text-ink shadow-sheet" : "border-dashed border-line bg-transparent text-muted hover:bg-sheet/60 hover:text-ink"}`}>
                <span aria-hidden className={`inline-block size-2 rounded-full ${COR[t]} ${on ? "" : "opacity-40"}`} />{label}
                <span className="font-mono text-[0.6875rem] tabular-nums text-muted">{contagem(t)}</span>
              </button>
            );
          })}
          {ativos.size < TIPOS.length && (
            <button type="button" className="btn-link text-sm" onClick={() => { setAtivos(new Set(TIPOS.map(([t]) => t))); setLimite(PASSO); }}>Mostrar tudo</button>
          )}
        </div>
      )}
      {avisos.map((a) => <p key={a} className="mb-2 text-small text-muted">{a}</p>)}
      {visiveis.length ? (
        <ol className="relative space-y-2.5 border-l border-line pl-5">
          {visiveis.slice(0, limite).map((x) => {
            const corpo = (
              <>
                <div className="flex flex-wrap items-center gap-2 text-caption">
                  <span className="text-data text-ink-2">{fmt(x.quando, x.comHora)}</span>
                  <span className="text-overline text-muted">{ROTULO[x.tipo]}</span>
                  {x.selos?.map((s) => <span key={s.texto} className={`badge rounded-md ${TOM[s.tom]}`}>{s.texto}</span>)}
                </div>
                <p className={`mt-1 text-ui font-semibold ${x.riscado ? "text-muted line-through" : "text-ink"}`}>{x.titulo}</p>
                {x.detalhe && <p className="mt-0.5 line-clamp-2 text-small text-ink-2">{x.detalhe}</p>}
              </>
            );
            return (
              <li key={`${x.tipo}-${x.id}`} className="relative">
                <span aria-hidden className={`absolute -left-[26.5px] top-4 size-3 rounded-full border-2 border-canvas ${COR[x.tipo]}`} />
                {x.href
                  ? <Link href={x.href} className="card block px-4 py-3 transition-quick hover:-translate-y-px hover:shadow-raised">{corpo}</Link>
                  : <div className="card px-4 py-3">{corpo}</div>}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="rounded-[14px] border border-dashed border-line px-5 py-6 font-voice text-[0.9375rem]">{itens.length ? "Nada com esses filtros." : "Nada registrado ainda. Publicações, andamentos, prazos, agenda e tarefas deste processo aparecem aqui."}</p>
      )}
      {visiveis.length > limite && (
        <button type="button" className="btn-ghost mt-3" onClick={() => setLimite((l) => l + PASSO)}>
          Mostrar mais ({visiveis.length - limite})
        </button>
      )}
    </div>
  );
}
