import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { ActionButton } from "@/components/app/action";
import { setUserBlocked } from "../actions";
import { H1, Table, dt } from "../ui";

export const metadata = { title: "Usuários" };

export default async function Usuarios({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { user } = await requirePlatformAdmin();
  const sp = await searchParams;
  const sb = createAdminClient();
  let q = sb.from("profiles").select("id, email, full_name, phone, role_type, is_platform_admin, is_blocked, last_seen_at, created_at, marketing_opt_in, office_members(role, offices(name))");
  if (sp.q) { const t = sp.q.slice(0, 60).replace(/[%,()]/g, " "); q = q.or(`email.ilike.%${t}%,full_name.ilike.%${t}%`); }
  const { data } = await q.order("created_at", { ascending: false }).limit(500);

  return (
    <>
      <H1>Usuários ({data?.length ?? 0})</H1>
      <form className="mb-4 flex gap-2"><input name="q" defaultValue={sp.q} className="input w-72" placeholder="Nome ou e-mail" aria-label="Buscar" /><button className="btn-ghost">Buscar</button></form>
      <Table head={["Pessoa", "Escritório", "Perfil", "Cadastro", "Último acesso", ""]}>
        {(data ?? []).map((u) => {
          const m = (u.office_members as unknown as { role: string; offices: { name: string } | null }[])?.[0];
          return (
            <tr key={u.id} className={u.is_blocked ? "opacity-50" : ""}>
              <td className="p-3"><p className="font-semibold">{u.full_name ?? "—"}{u.is_platform_admin && <span className="badge ml-2 border-brand/30 bg-brand-50 text-brand">admin</span>}</p><p className="text-xs text-muted">{u.email}{u.phone ? ` · ${u.phone}` : ""}</p></td>
              <td className="p-3">{m?.offices?.name ?? "—"}<span className="block text-xs text-muted">{m?.role}</span></td>
              <td className="p-3 text-xs">{u.role_type ?? "—"}{u.marketing_opt_in ? " · aceita marketing" : ""}</td>
              <td className="p-3 text-xs">{dt(u.created_at)}</td>
              <td className="p-3 text-xs">{dt(u.last_seen_at)}</td>
              <td className="p-3">{u.id !== user.id && (
                <ActionButton action={setUserBlocked.bind(null, u.id, !u.is_blocked)} className="btn-ghost px-2 py-1 text-xs" doneText="Feito." confirm={u.is_blocked ? "Desbloquear este usuário?" : "Bloquear o acesso deste usuário?"}>{u.is_blocked ? "Desbloquear" : "Bloquear"}</ActionButton>
              )}</td>
            </tr>
          );
        })}
      </Table>
      <p className="mt-3 text-xs text-muted">Para dar acesso de administrador: marque is_platform_admin no banco E inclua o e-mail em PLATFORM_ADMIN_EMAILS (dupla checagem proposital).</p>
    </>
  );
}
