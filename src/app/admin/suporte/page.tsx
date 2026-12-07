import Link from "@/components/link";
import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { planName } from "@/lib/plans";
import { STATUS_LABEL, STATUS_CLS, CATEGORIA_LABEL } from "@/app/app/(shell)/ajuda/suporte/status";
import { H1, Table, Stat, dt } from "../ui";

export const metadata = { title: "Suporte" };

type Row = { id: string; office_id: string; user_id: string; subject: string; category: string; status: string; last_message_at: string; created_at: string };

const FILTROS: [string, string][] = [["aberto", "Aguardando suporte"], ["respondido", "Respondidos"], ["resolvido", "Resolvidos"], ["todos", "Todos"]];

export default async function SuporteAdmin({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  await requirePlatformAdmin();
  const sp = await searchParams;
  const s = FILTROS.some(([k]) => k === sp.s) ? sp.s! : "aberto";
  const sb = createAdminClient();
  let q = sb.from("support_tickets").select("id, office_id, user_id, subject, category, status, last_message_at, created_at");
  if (s !== "todos") q = q.eq("status", s);
  // Aguardando: o mais antigo primeiro (fila). Demais: mais recentes.
  const { data, error } = await q.order("last_message_at", { ascending: s === "aberto" }).limit(200);
  const rows = (data ?? []) as Row[];

  const [abertos, respondidos] = await Promise.all([
    sb.from("support_tickets").select("id", { count: "exact", head: true }).eq("status", "aberto"),
    sb.from("support_tickets").select("id", { count: "exact", head: true }).eq("status", "respondido"),
  ]);
  const officeIds = [...new Set(rows.map((r) => r.office_id))];
  const userIds = [...new Set(rows.map((r) => r.user_id))];
  const [{ data: offs }, { data: profs }] = await Promise.all([
    officeIds.length ? sb.from("offices").select("id, name, plan").in("id", officeIds) : Promise.resolve({ data: [] as { id: string; name: string; plan: string }[] }),
    userIds.length ? sb.from("profiles").select("id, full_name, email").in("id", userIds) : Promise.resolve({ data: [] as { id: string; full_name: string | null; email: string }[] }),
  ]);
  const office = new Map(((offs ?? []) as { id: string; name: string; plan: string }[]).map((o) => [o.id, o]));
  const prof = new Map(((profs ?? []) as { id: string; full_name: string | null; email: string }[]).map((p) => [p.id, p]));
  const agora = Date.now();
  const espera = (ts: string) => {
    const h = Math.floor((agora - new Date(ts).getTime()) / 3_600_000);
    return h < 1 ? "menos de 1 h" : h < 48 ? `${h} h` : `${Math.floor(h / 24)} dias`;
  };

  return (
    <>
      <H1 desc="Chamados abertos pelos escritórios. A fila mostra primeiro quem espera há mais tempo.">Suporte</H1>
      {error && <p className="mb-4 rounded-lg border border-warn/25 bg-warn-50 p-3 text-small text-ink">Tabela de suporte indisponível. Rode a migração 20261206000007_shell.sql.</p>}
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Aguardando suporte" value={abertos.count ?? 0} />
        <Stat label="Respondidos (esperando cliente)" value={respondidos.count ?? 0} />
        <Stat label="Mais antigo na fila" value={s === "aberto" && rows[0] ? espera(rows[0].last_message_at) : "—"} />
      </div>
      <nav className="mb-5 inline-flex max-w-full flex-wrap gap-1 rounded-full border border-line bg-sunken/70 p-1" aria-label="Filtrar chamados">
        {FILTROS.map(([k, l]) => (
          <Link key={k} href={`/admin/suporte?s=${k}`} aria-current={s === k ? "page" : undefined}
            className={`inline-flex items-center rounded-full px-3.5 py-1.5 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${s === k ? "bg-sheet text-ink shadow-sheet ring-1 ring-line" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>{l}</Link>
        ))}
      </nav>
      <Table head={["Última mensagem", "Assunto", "Categoria", "Escritório", "Quem abriu", "Situação"]} empty={s === "aberto" ? "Fila vazia: nenhum chamado aguardando o suporte." : "Nenhum chamado aqui."}>
        {rows.map((r) => {
          const o = office.get(r.office_id);
          const p = prof.get(r.user_id);
          return (
            <tr key={r.id}>
              <td className="whitespace-nowrap p-3"><span className="text-data text-ink-2">{dt(r.last_message_at)}</span>{r.status === "aberto" && <span className="block text-caption text-muted">há {espera(r.last_message_at)}</span>}</td>
              <td className="p-3"><Link href={`/admin/suporte/${r.id}`} className="font-semibold text-ink underline-offset-4 hover:underline">{r.subject}</Link></td>
              <td className="p-3 text-caption">{CATEGORIA_LABEL[r.category] ?? r.category}</td>
              <td className="p-3 text-caption">{o?.name ?? "—"}{o?.plan && <span className="block text-muted">{planName(o.plan)}</span>}</td>
              <td className="p-3 text-caption">{p?.full_name || p?.email || "—"}</td>
              <td className="p-3"><span className={`badge ${STATUS_CLS[r.status] ?? STATUS_CLS.aberto}`}>{STATUS_LABEL[r.status] ?? r.status}</span></td>
            </tr>
          );
        })}
              </Table>
    </>
  );
}
