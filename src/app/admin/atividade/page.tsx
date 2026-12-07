import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { H1, Table, dt, LoadError, param } from "../ui";

/** Metadado legível: pares "chave: valor", sem campos nulos/vazios. */
function detalhe(meta: unknown): string {
  if (!meta || typeof meta !== "object") return "";
  const fmt = (v: unknown): string =>
    typeof v === "boolean" ? (v ? "sim" : "não")
      : typeof v === "string" || typeof v === "number" ? String(v)
      : Array.isArray(v) ? v.map(fmt).join(", ")
      : JSON.stringify(v);
  return Object.entries(meta as Record<string, unknown>)
    .filter(([, v]) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `${k.replace(/_/g, " ")}: ${fmt(v)}`)
    .join(" · ");
}

export const metadata = { title: "Atividade" };

export default async function Atividade({ searchParams }: { searchParams: Promise<{ office?: string | string[]; action?: string | string[] }> }) {
  await requirePlatformAdmin();
  const sp = await searchParams;
  const office = param(sp.office), action = param(sp.action).replace(/[^a-z._]/gi, "").slice(0, 60);
  const porEscritorio = /^[0-9a-f-]{36}$/i.test(office);
  const sb = createAdminClient();
  let q = sb.from("activity_log").select("id, action, entity, entity_id, meta, created_at, office_id, user_id, offices(name)");
  if (porEscritorio) q = q.eq("office_id", office);
  if (action) q = q.ilike("action", `${action}%`);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(300);
  // activity_log.user_id aponta para auth.users (sem FK para profiles), então buscamos os e-mails à parte
  const ids = [...new Set((data ?? []).map((l) => l.user_id).filter(Boolean))] as string[];
  const { data: people, error: peopleErr } = ids.length ? await sb.from("profiles").select("id, email").in("id", ids) : { data: [], error: null };
  const email = (id: string | null) => (people ?? []).find((p) => p.id === id)?.email ?? "sistema";

  return (
    <>
      <H1 desc="Últimas 300 ações registradas. Clique no escritório para ver só a atividade dele.">Atividade dos usuários</H1>
      <LoadError show={error || peopleErr} />
      <form className="mb-5 flex flex-wrap gap-2">
        {porEscritorio && <input type="hidden" name="office" value={office} />}
        <select name="action" defaultValue={action} className="input w-56" aria-label="Tipo">
          <option value="">Todas as ações</option><option value="office">Escritório</option><option value="publication">Publicações</option><option value="deadline">Prazos</option>
          <option value="process">Processos</option><option value="subscription">Assinaturas</option><option value="member">Equipe</option><option value="export">Exportações</option><option value="admin">Ações de admin</option>
        </select>
        <button className="btn-ghost">Filtrar</button>
        {porEscritorio && <a href={action ? `/admin/atividade?action=${action}` : "/admin/atividade"} className="btn-ghost">Ver todos os escritórios</a>}
      </form>
      <Table head={["Quando", "Escritório", "Usuário", "Ação", "Detalhe"]}>
        {(data ?? []).map((l) => (
          <tr key={l.id}>
            <td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(l.created_at)}</td>
            <td className="p-3">{l.office_id ? <a className="font-medium text-ink underline-offset-4 hover:underline" href={`/admin/atividade?office=${l.office_id}`}>{(l.offices as unknown as { name: string } | null)?.name ?? "—"}</a> : "—"}</td>
            <td className="p-3 text-caption">{email(l.user_id)}</td>
            <td className="p-3 text-data">{l.action}</td>
            {(() => { const d = detalhe(l.meta) || l.entity || ""; return <td className="max-w-xs truncate p-3 text-small text-muted" title={d || undefined}>{d || "—"}</td>; })()}
          </tr>
        ))}
      </Table>
    </>
  );
}
