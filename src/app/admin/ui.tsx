import { Children, type ReactNode } from "react";

export const Stat = ({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) => (
  <div className="card p-4"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-2xl font-bold">{value}</p>{sub && <p className="text-xs text-muted">{sub}</p>}</div>
);

export const H1 = ({ children }: { children: ReactNode }) => <h1 className="mb-5 font-display text-3xl">{children}</h1>;

export function Table({ head, children, empty = "Nada por aqui ainda." }: { head: string[]; children: ReactNode; empty?: string }) {
  const vazio = Children.toArray(children).length === 0;
  return (
    <div className="card relative overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-line text-left text-xs text-muted"><tr>{head.map((h) => <th key={h} scope="col" className="whitespace-nowrap p-3">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-line">
          {vazio ? <tr><td colSpan={head.length} className="p-6 text-center text-sm text-muted">{empty}</td></tr> : children}
        </tbody>
      </table>
    </div>
  );
}

export const usd = (n: number) => `US$ ${Number(n).toFixed(2)}`;
export const dt = (s?: string | null) => (s ? new Date(s).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "—");
export const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };
