import { Children, type ReactNode } from "react";
import { CaixaEntrada } from "@/components/illustrations";

/** Indicador do painel: rótulo curto, número grande tabular e uma linha de contexto opcional. */
export const Stat = ({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) => (
  <div className="card flex flex-col p-5">
    <p className="text-overline text-muted">{label}</p>
    <p className="mt-3 font-mono text-[1.75rem] leading-none font-semibold tracking-[-0.02em] tabular-nums slashed-zero text-ink">{value}</p>
    {sub && <p className="mt-2 text-caption text-muted">{sub}</p>}
  </div>
);

/** Título da página (serifa) com descrição opcional logo abaixo. */
export const H1 = ({ children, desc }: { children: ReactNode; desc?: ReactNode }) => (
  <header className="mb-8">
    <p className="eyebrow mb-2">Plataforma</p>
    <h1 className="text-title-1 text-ink max-sm:text-[1.625rem] max-sm:leading-8">{children}</h1>
    {desc && <p className="mt-2 max-w-3xl text-body text-ink-2">{desc}</p>}
  </header>
);

export function Table({ head, children, empty = "Nada por aqui ainda." }: { head: string[]; children: ReactNode; empty?: string }) {
  const vazio = Children.toArray(children).length === 0;
  return (
    <div className="card relative overflow-x-auto">
      <table className="data-table">
        <thead><tr>{head.map((h, i) => <th key={h || i} scope="col" className="whitespace-nowrap">{h || <span className="sr-only">Ações</span>}</th>)}</tr></thead>
        <tbody>
          {vazio ? (
            <tr>
              <td colSpan={head.length} className="py-10 text-center">
                <div className="mx-auto flex justify-center text-ink-2" aria-hidden><CaixaEntrada size={96} /></div>
                <p className="mt-3 text-small text-muted">{empty}</p>
              </td>
            </tr>
          ) : children}
        </tbody>
      </table>
    </div>
  );
}

export const usd = (n: number) => `US$ ${Number(n).toFixed(2)}`;
export const dt = (s?: string | null) => (s ? new Date(s).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "—");
export const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };

/** Aviso de falha ao ler o banco: sem ele, um erro viraria lista vazia ou número zerado. */
export const LoadError = ({ show, children = "Não foi possível carregar todos os dados desta página. Os números e listas abaixo podem estar incompletos. Atualize a página." }: { show: unknown; children?: ReactNode }) =>
  show ? <p role="alert" className="mb-4 rounded-lg border border-warn/25 bg-warn-50 p-3 text-small text-ink">{children}</p> : null;

/** Lê o parâmetro da URL só quando é texto (?q=a&q=b chega como array). */
export const param = (v: unknown) => (typeof v === "string" ? v : "");
