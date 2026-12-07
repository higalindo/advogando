import Link from "@/components/link";
import { Lock } from "lucide-react";
import { brl, mesCurto } from "./money";

const ITENS: [string, string, string][] = [
  ["mes", "Visão do mês", "/app/financeiro?tab=mes"],
  ["receber", "A receber", "/app/financeiro?tab=receber"],
  ["contratos", "Contratos", "/app/financeiro/contratos"],
  ["despesas", "Despesas", "/app/financeiro?tab=despesas"],
  ["levantamentos", "Levantamentos", "/app/financeiro?tab=levantamentos"],
  ["pagar", "A pagar", "/app/financeiro?tab=pagar"],
  ["relatorios", "Relatórios", "/app/financeiro/relatorios"],
  ["configuracoes", "Configurações", "/app/financeiro/configuracoes"],
];

/** O que o selo de cada aba conta (lido por leitor de tela e mostrado ao passar o mouse). */
const SELO: Record<string, [string, string]> = {
  receber: ["título vencido", "títulos vencidos"],
  pagar: ["conta vencida", "contas vencidas"],
  levantamentos: ["repasse pendente", "repasses pendentes"],
};
const seloTexto = (key: string, n: number) => { const [um, varios] = SELO[key] ?? ["pendente", "pendentes"]; return `${n} ${n === 1 ? um : varios}`; };

/** Abas do financeiro (as páginas internas também usam). */
export function FinNav({ current, badges = {} }: { current: string; badges?: Record<string, number> }) {
  return (
    <nav className="mb-5 flex flex-wrap gap-1 border-b border-line print:hidden" data-abas="linha" aria-label="Seções do financeiro">
      {ITENS.map(([key, label, href]) => (
        <Link key={key} href={href} aria-current={current === key ? "page" : undefined}
          className={`-mb-px inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-ui ${current === key ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink"}`}>
          {label}
          {!!badges[key] && <span className="badge border-danger/30 bg-danger-50 px-1.5 text-danger tabular" title={seloTexto(key, badges[key])} aria-label={seloTexto(key, badges[key])}>{badges[key]}</span>}
        </Link>
      ))}
    </nav>
  );
}

/** Tela para quem não tem acesso ao financeiro. */
export function SemAcesso() {
  return (
    <div className="card mx-auto max-w-lg px-6 py-10 text-center">
      <Lock className="mx-auto text-muted" size={24} aria-hidden />
      <h1 className="mt-3 text-heading text-ink">Financeiro restrito</h1>
      <p className="mt-2 text-body text-ink-2">Seu acesso ao financeiro está desligado. Se precisar, peça a um(a) sócio(a) para liberar em Financeiro › Configurações.</p>
      <Link href="/app/hoje" className="btn-primary mt-5">Voltar para Hoje</Link>
    </div>
  );
}

/** Mini gráfico de barras (entradas x saídas por mês), com tabela acessível equivalente. */
export function MiniGrafico({ serie, atual }: { serie: { mes: string; entradas: number; saidas: number }[]; atual: string }) {
  const max = Math.max(1, ...serie.flatMap((s) => [s.entradas, s.saidas]));
  const H = 80, W = 28, GAP = 14;
  const width = serie.length * (W * 2 + GAP);
  return (
    <figure className="card p-4">
      <figcaption className="mb-2 flex flex-wrap items-center gap-3 text-caption text-muted">
        <span className="text-ui text-ink">Últimos {serie.length} meses</span>
        <span className="inline-flex items-center gap-1"><span aria-hidden className="inline-block h-2 w-2 rounded-sm bg-brand" />Entradas</span>
        <span className="inline-flex items-center gap-1"><span aria-hidden className="inline-block h-2 w-2 rounded-sm bg-danger/70" />Saídas</span>
      </figcaption>
      <svg viewBox={`0 0 ${width} ${H + 18}`} className="h-28 w-full max-w-md" aria-hidden="true">
        {serie.map((s, i) => {
          const x = i * (W * 2 + GAP);
          const he = Math.round((s.entradas / max) * H), hs = Math.round((s.saidas / max) * H);
          return (
            <g key={s.mes}>
              <rect x={x} y={H - he} width={W} height={Math.max(he, 1)} rx={3} className="fill-brand" opacity={s.mes === atual ? 1 : 0.55} />
              <rect x={x + W} y={H - hs} width={W} height={Math.max(hs, 1)} rx={3} className="fill-danger" opacity={s.mes === atual ? 0.8 : 0.4} />
              <text x={x + W} y={H + 14} textAnchor="middle" className="fill-muted" fontSize={12} fontWeight={s.mes === atual ? 600 : 400}>{mesCurto(s.mes)}</text>
            </g>
          );
        })}
      </svg>
      <div className="sr-only"><table>
        <caption>Entradas e saídas por mês</caption>
        <thead><tr><th>Mês</th><th>Entradas</th><th>Saídas</th></tr></thead>
        <tbody>{serie.map((s) => <tr key={s.mes}><td>{s.mes}</td><td>{brl(s.entradas)}</td><td>{brl(s.saidas)}</td></tr>)}</tbody>
      </table></div>
    </figure>
  );
}
