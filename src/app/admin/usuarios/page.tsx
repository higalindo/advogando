import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { ActionButton } from "@/components/app/action";
import { setUserBlocked } from "../actions";
import { H1, Table, dt, LoadError, param } from "../ui";

export const metadata = { title: "Usuários" };

export default async function Usuarios({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { user } = await requirePlatformAdmin();
  const busca = param((await searchParams).q);
  const sb = createAdminClient();
  let q = sb.from("profiles").select("id, email, full_name, phone, role_type, is_platform_admin, is_blocked, last_seen_at, created_at, marketing_opt_in, office_members(role, offices(name))");
  if (busca) { const t = busca.slice(0, 60).replace(/[%,()]/g, " "); q = q.or(`email.ilike.%${t}%,full_name.ilike.%${t}%`); }
  const { data, error } = await q.order("created_at", { ascending: false }).limit(500);

  return (
    <>
      <H1 desc={<><span className="tabular">{data?.length ?? 0}</span> pessoa(s){busca ? " na busca" : ""}. Mostra até 500, das mais novas às mais antigas.</>}>Usuários</H1>
      <LoadError show={error} />
      <form className="mb-5 flex flex-wrap gap-2"><input name="q" defaultValue={busca} className="input w-72" placeholder="Nome ou e-mail" aria-label="Buscar" /><button className="btn-ghost">Buscar</button></form>
      <Table head={["Pessoa", "Escritório", "Perfil", "Cadastro", "Último acesso", ""]}>
        {(data ?? []).map((u) => {
          const m = (u.office_members as unknown as { role: string; offices: { name: string } | null }[])?.[0];
          return (
            <tr key={u.id} className={u.is_blocked ? "bg-sunken" : ""}>
              <td className="p-3"><p className="text-ui font-semibold text-ink">{u.full_name ?? "—"}{u.is_platform_admin && <span className="badge ml-2 border-brand/30 bg-brand-50 text-brand-700">admin</span>}{u.is_blocked && <span className="badge ml-2 border-danger/30 bg-danger-50 text-danger">bloqueado</span>}</p><p className="text-caption text-muted">{u.email}{u.phone ? <> · <span className="tabular">{u.phone}</span></> : ""}</p></td>
              <td className="p-3">{m?.offices?.name ?? "—"}<span className="block text-caption text-muted">{m?.role}</span></td>
              <td className="p-3 text-caption">{u.role_type ?? "—"}{u.marketing_opt_in ? " · aceita marketing" : ""}</td>
              <td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(u.created_at)}</td>
              <td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(u.last_seen_at)}</td>
              <td className="p-3">{u.id !== user.id && (
                <ActionButton action={setUserBlocked.bind(null, u.id, !u.is_blocked)} className="btn-ghost px-2 py-1 text-caption" doneText="Feito." confirm={u.is_blocked ? "Desbloquear este usuário?" : "Bloquear o acesso deste usuário?"}>{u.is_blocked ? "Desbloquear" : "Bloquear"}</ActionButton>
              )}</td>
            </tr>
          );
        })}
      </Table>
      <p className="mt-4 text-caption text-muted">Para dar acesso de administrador: marque is_platform_admin no banco, inclua o e-mail em PLATFORM_ADMIN_EMAILS e na tabela platform_admin_emails (dupla checagem proposital, também no banco). Para tirar o acesso, desfaça os três.</p>
    </>
  );
}
