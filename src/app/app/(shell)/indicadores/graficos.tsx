import type { ReactNode } from "react";
import Link from "@/components/link";
import { FAIXAS_IDADE, FAIXAS_PRAZO, percentual, type ContagemFaixas, type FaixaPrazo, type Indicadores } from "@/lib/indicadores";

/**
 * Gráficos simples dos indicadores, feitos com CSS e SVG (sem biblioteca).
 * Cor nunca é a única pista: cada barra tem rótulo com o número, e há tabela equivalente na página
 * (ou uma tabela só para leitores de tela).
 */

/** Cor de cada faixa de prazo (tokens do tema). */
export const COR_FAIXA: Record<FaixaPrazo, string> = {
  folga: "bg-brand",
  limite: "bg-warn",
  atrasado: "bg-danger/50",
  vencido: "bg-danger",
  nao_confirmado: "bg-danger/75",
  em_aberto: "bg-line",
  sem_data: "bg-muted/40",
};

/**
 * Cartão de número grande. Com `href`, o cartão inteiro vira atalho: o link fica no título e a área clicável
 * se estende ao cartão (::after), sem aninhar o número dentro do <a>. `rotuloHref` diz para onde leva.
 */
export function Kpi({ titulo, valor, detalhe, tom = "normal", icone, className = "", href, rotuloHref }: {
  titulo: string; valor: ReactNode; detalhe?: ReactNode; tom?: "normal" | "alerta" | "bom"; icone?: ReactNode; className?: string;
  href?: string; rotuloHref?: string;
}) {
  const cor = tom === "alerta" ? "text-danger" : tom === "bom" ? "text-brand-700" : "text-ink";
  const faixa = tom === "alerta" ? "bg-danger" : tom === "bom" ? "bg-brand" : "bg-line-strong/40";
  const fundoIcone = tom === "alerta" ? "bg-danger-50 text-danger" : tom === "bom" ? "bg-brand-50 text-brand-700" : "bg-sunken text-ink-2";
  const atalho = href
    ? "transition-quick hover:border-line-strong/60 has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-brand"
    : "";
  return (
    <div className={`card relative min-w-0 overflow-hidden p-3.5 sm:p-4 ${atalho} ${className}`}>
      <span aria-hidden className={`absolute inset-x-0 top-0 h-1 ${faixa}`} />
      <dt className="flex items-start justify-between gap-2 text-[0.6875rem] font-semibold uppercase leading-4 tracking-wide text-muted sm:text-overline">
        {href ? (
          <Link href={href} title={rotuloHref} className="min-w-0 outline-none after:absolute after:inset-0 after:content-['']">
            {titulo}{rotuloHref ? <span className="sr-only">: {rotuloHref}</span> : null}
          </Link>
        ) : <span className="min-w-0">{titulo}</span>}
        {icone ? <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-lg ${fundoIcone}`}>{icone}</span> : null}
      </dt>
      <dd className={`mt-1.5 text-[1.375rem] font-semibold leading-7 tabular-nums sm:text-title-2 ${cor}`}>{valor}</dd>
      {detalhe ? <dd className="mt-1 text-caption text-ink-2 sm:text-small">{detalhe}</dd> : null}
    </div>
  );
}

/** Barra empilhada com as faixas de cumprimento dos prazos + legenda com os números. */
export function BarraPrazos({ faixas, rotulo }: { faixas: ContagemFaixas; rotulo: string }) {
  const presentes = FAIXAS_PRAZO.filter((f) => faixas[f.key] > 0);
  const total = presentes.reduce((s, f) => s + faixas[f.key], 0);
  if (!total) return <p className="text-small text-muted">Nenhum prazo com data fatal neste período.</p>;
  return (
    <figure className="space-y-3">
      <figcaption className="sr-only">{rotulo}</figcaption>
      <div className="app-cresce flex h-4 w-full overflow-hidden rounded-full bg-sunken" aria-hidden>
        {presentes.map((f) => (
          <span key={f.key} className={`${COR_FAIXA[f.key]} h-full`} style={{ width: `${(faixas[f.key] / total) * 100}%` }} />
        ))}
      </div>
      <ul className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-small sm:grid-cols-2">
        {presentes.map((f) => (
          <li key={f.key} className="flex items-center gap-2">
            <span aria-hidden className={`inline-block size-2.5 shrink-0 rounded-sm ${COR_FAIXA[f.key]}`} />
            <span className="min-w-0 flex-1 text-ink-2">{f.label}</span>
            <span className="font-mono tabular-nums text-ink">{faixas[f.key]}</span>
            <span className="w-10 text-right font-mono text-caption tabular-nums text-muted">{percentual(faixas[f.key], total)}%</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** Caixa para ler por idade: barras horizontais com o número ao lado. */
export function BarrasIdade({ caixa }: { caixa: Indicadores["caixa"] }) {
  const max = Math.max(1, ...FAIXAS_IDADE.map((f) => caixa[f.key]));
  return (
    <ul className="space-y-2" aria-label="Publicações para ler, por idade">
      {FAIXAS_IDADE.map((f) => {
        const n = caixa[f.key];
        const velha = f.key === "mais7" || f.key === "de4a7";
        return (
          <li key={f.key} className="grid grid-cols-[6.5rem_minmax(0,1fr)_2.5rem] items-center gap-2 text-small">
            <span className="text-ink-2">{f.label}</span>
            <span className="h-3 overflow-hidden rounded-full bg-sunken" aria-hidden>
              <span className={`app-cresce block h-full rounded-full ${velha && n ? (f.key === "mais7" ? "bg-danger" : "bg-warn") : "bg-brand"}`} style={{ width: `${(n / max) * 100}%` }} />
            </span>
            <span className={`text-right font-mono tabular-nums ${f.key === "mais7" && n ? "font-semibold text-danger" : "text-ink"}`}>{n}</span>
          </li>
        );
      })}
    </ul>
  );
}

const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Chegadas e triagens por dia (SVG). Tabela equivalente para leitores de tela. */
export function SerieDiaria({ serie }: { serie: Indicadores["serie"] }) {
  if (!serie.length) return null;
  const max = Math.max(1, ...serie.flatMap((s) => [s.chegaram, s.triadas]));
  const H = 96, passo = serie.length > 45 ? 8 : serie.length > 14 ? 14 : 36;
  const bw = Math.max(2, Math.floor(passo / 2) - 1);
  const W = serie.length * passo;
  const marcas = serie.length > 45 ? 15 : serie.length > 14 ? 5 : 1;
  const chegaram = serie.reduce((s, x) => s + x.chegaram, 0), triadas = serie.reduce((s, x) => s + x.triadas, 0);
  return (
    <figure className="space-y-2">
      <figcaption className="flex flex-wrap items-center gap-3 text-caption text-muted">
        <span className="inline-flex items-center gap-1"><span aria-hidden className="inline-block size-2 rounded-sm bg-ink-2" />Chegaram ({chegaram})</span>
        <span className="inline-flex items-center gap-1"><span aria-hidden className="inline-block size-2 rounded-sm bg-brand" />Triadas ({triadas})</span>
      </figcaption>
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H + 16}`} className="h-auto max-h-44 w-full" style={{ minWidth: `${Math.max(288, W)}px` }} aria-hidden="true">
          <line x1={0} x2={W} y1={H + 0.5} y2={H + 0.5} className="stroke-line" strokeWidth={1} />
          {serie.map((s, i) => {
            const x = i * passo;
            const hc = Math.round((s.chegaram / max) * H), ht = Math.round((s.triadas / max) * H);
            return (
              <g key={s.dia}>
                {s.chegaram > 0 && <rect x={x} y={H - hc} width={bw} height={hc} rx={1} className="fill-ink-2" opacity={0.55} />}
                {s.triadas > 0 && <rect x={x + bw + 1} y={H - ht} width={bw} height={ht} rx={1} className="fill-brand" />}
                {i % marcas === 0 && <text x={x + bw} y={H + 12} textAnchor="middle" fontSize={9} className="fill-muted">{dm(s.dia)}</text>}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="sr-only"><table>
        <caption>Publicações que chegaram e que foram triadas por dia</caption>
        <thead><tr><th scope="col">Dia</th><th scope="col">Chegaram</th><th scope="col">Triadas</th></tr></thead>
        <tbody>{serie.map((s) => <tr key={s.dia}><th scope="row">{dm(s.dia)}</th><td>{s.chegaram}</td><td>{s.triadas}</td></tr>)}</tbody>
      </table></div>
    </figure>
  );
}

/** Tabela com rolagem horizontal acessível no celular (região focável com nome). */
export function TabelaRolavel({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div role="region" aria-label={rotulo} tabIndex={0} className="overflow-x-auto rounded-[14px] border border-line bg-sheet focus-visible:outline-2 focus-visible:outline-brand">
      {children}
    </div>
  );
}

/**
 * Prazos em aberto por semana da data fatal: barra empilhada (confirmados + a confirmar) com o número ao lado.
 * A lista já diz tudo em texto; a barra é só reforço visual.
 */
export function BarrasPorSemana({ semanas, confirmados, sugeridos }: {
  semanas: { inicio: string; fim: string; confirmados: number; sugeridos: number }[]; confirmados: number; sugeridos: number;
}) {
  const max = Math.max(1, ...semanas.map((s) => s.confirmados + s.sugeridos));
  const rotulo = (i: number, s: { inicio: string; fim: string }) => (i === 0 ? "Esta semana" : i === 1 ? "Próxima semana" : `${dm(s.inicio)} a ${dm(s.fim)}`);
  return (
    <figure className="space-y-3">
      <figcaption className="sr-only">Prazos em aberto por semana da data fatal</figcaption>
      <ul className="space-y-2">
        {semanas.map((s, i) => {
          const n = s.confirmados + s.sugeridos;
          return (
            <li key={s.inicio} className="grid grid-cols-[7.5rem_minmax(0,1fr)_2.5rem] items-center gap-2 text-small">
              <span className={`text-ink-2 ${i > 1 ? "font-mono tabular-nums" : ""}`}>{rotulo(i, s)}</span>
              <span className="flex h-3 overflow-hidden rounded-full bg-sunken" aria-hidden>
                {s.confirmados > 0 && <span className="app-cresce block h-full bg-brand" style={{ width: `${(s.confirmados / max) * 100}%` }} />}
                {s.sugeridos > 0 && <span className="app-cresce block h-full bg-warn" style={{ width: `${(s.sugeridos / max) * 100}%` }} />}
              </span>
              <span className="text-right font-mono tabular-nums text-ink">
                {n}
                <span className="sr-only">
                  {n === 1 ? " prazo" : " prazos"}{s.sugeridos ? `, ${s.sugeridos} a confirmar` : ""}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-small">
        <li className="flex items-center gap-2">
          <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-sm bg-brand" />
          <span className="text-ink-2">Confirmados</span><span className="font-mono tabular-nums text-ink">{confirmados}</span>
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-sm bg-warn" />
          <span className="text-ink-2">A confirmar</span>
          <span className={`font-mono tabular-nums ${sugeridos ? "font-semibold text-warn-700" : "text-ink"}`}>{sugeridos}</span>
        </li>
      </ul>
    </figure>
  );
}
