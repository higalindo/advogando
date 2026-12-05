import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { H1, Table, dt } from "../ui";

export const metadata = { title: "Atividade" };

export default async function Atividade({ searchParams }: { searchParams: Promise<{ office?: string; action?: string }> }) {
  await requirePlatformAdmin();
  const sp = await searchParams;
  const sb = createAdminClient();
  let q = sb.from("activity_log").select("id, action, entity, entity_id, meta, created_at, office_id, user_id, offices(name)");
  if (sp.office && /^[0-9a-f-]{36}$/i.test(sp.office)) q = q.eq("office_id", sp.office);
  if (sp.action) q = q.ilike("action", `${sp.action.replace(/[^a-z._]/gi, "")}%`);
  const { data } = await q.order("created_at", { ascending: false }).limit(300);
  // activity_log.user_id aponta para auth.users (sem FK para profiles), então buscamos os e-mails à parte
  const ids = [...new Set((data ?? []).map((l) => l.user_id).filter(Boolean))] as string[];
  const { data: people } = ids.length ? await sb.from("profiles").select("id, email").in("id", ids) : { data: [] };
  const email = (id: string | null) => (people ?? []).find((p) => p.id === id)?.email ?? "sistema";

  return (
    <>
      <H1 desc="Últimas 300 ações registradas. Clique no escritório para ver só a atividade dele.">Atividade dos usuários</H1>
      <form className="mb-5 flex flex-wrap gap-2">
        <select name="action" defaultValue={sp.action ?? ""} className="input w-56" aria-label="Tipo">
          <option value="">Todas as ações</option><option value="office">Escritório</option><option value="publication">Publicações</option><option value="deadline">Prazos</option>
          <option value="process">Processos</option><option value="subscription">Assinaturas</option><option value="member">Equipe</option><option value="export">Exportações</option><option value="admin">Ações de admin</option>
        </select>
        <button className="btn-ghost">Filtrar</button>
      </form>
      <Table head={["Quando", "Escritório", "Usuário", "Ação", "Detalhe"]}>
        {(data ?? []).map((l) => (
          <tr key={l.id}>
            <td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(l.created_at)}</td>
            <td className="p-3">{l.office_id ? <a className="font-medium text-ink underline-offset-4 hover:underline" href={`/admin/atividade?office=${l.office_id}`}>{(l.offices as unknown as { name: string } | null)?.name ?? "—"}</a> : "—"}</td>
            <td className="p-3 text-caption">{email(l.user_id)}</td>
            <td className="p-3 text-data">{l.action}</td>
            <td className="max-w-xs truncate p-3 text-data text-muted">{Object.keys(l.meta ?? {}).length ? JSON.stringify(l.meta) : l.entity}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}
