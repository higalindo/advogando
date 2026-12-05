import { Children, type ReactNode } from "react";
import { Inbox } from "lucide-react";

/** Indicador do painel: rótulo curto, número grande tabular e uma linha de contexto opcional. */
export const Stat = ({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) => (
  <div className="card flex flex-col p-5">
    <p className="text-small font-medium text-muted">{label}</p>
    <p className="mt-2 text-[1.75rem] leading-none font-semibold tracking-tight tabular-nums text-ink">{value}</p>
    {sub && <p className="mt-2 text-caption text-muted">{sub}</p>}
  </div>
);

/** Título da página (serifa) com descrição opcional logo abaixo. */
export const H1 = ({ children, desc }: { children: ReactNode; desc?: ReactNode }) => (
  <header className="mb-6">
    <h1 className="text-title text-ink">{children}</h1>
    {desc && <p className="mt-1.5 max-w-3xl text-body text-ink-2">{desc}</p>}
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
                <Inbox className="mx-auto size-6 text-muted" aria-hidden />
                <p className="mt-2 text-small text-muted">{empty}</p>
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
