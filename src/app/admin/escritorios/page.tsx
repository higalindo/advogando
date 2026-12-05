import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { PLANS } from "@/lib/plans";
import { ActionButton } from "@/components/app/action";
import { extendTrial } from "../actions";
import { H1, Table, usd, dt } from "../ui";
import { PlanEditor } from "./plan-editor";

export const metadata = { title: "Escritórios" };

const SITUACAO: Record<string, string> = { trialing: "Em teste", active: "Ativo", past_due: "Inadimplente", canceled: "Cancelado", expired: "Expirado" };

export default async function Escritorios({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  await requirePlatformAdmin();
  const sp = await searchParams;
  let q = createAdminClient().from("admin_office_overview").select("*");
  // Object.hasOwn: "in" aceitaria chaves do protótipo (?status=toString) e quebraria a consulta.
  const status = typeof sp.status === "string" && Object.hasOwn(SITUACAO, sp.status) ? sp.status : "";
  if (status) q = q.eq("status", status);
  // Busca literal: % e _ do usuário não viram curinga.
  const busca = typeof sp.q === "string" ? sp.q.slice(0, 60).replace(/[\\%_]/g, (c) => `\\${c}`) : "";
  if (busca) q = q.ilike("name", `%${busca}%`);
  const { data } = await q.order("created_at", { ascending: false }).limit(500);

  return (
    <>
      <H1>Escritórios ({data?.length ?? 0})</H1>
      <form className="mb-4 flex flex-wrap gap-2">
        <input name="q" defaultValue={typeof sp.q === "string" ? sp.q : ""} className="input w-64" placeholder="Nome" aria-label="Buscar" />
        <select name="status" defaultValue={status} className="input w-44" aria-label="Situação">
          <option value="">Todas as situações</option><option value="trialing">Em teste</option><option value="active">Ativo</option><option value="past_due">Inadimplente</option><option value="canceled">Cancelado</option><option value="expired">Expirado</option>
        </select>
        <button className="btn-ghost">Filtrar</button>
      </form>
      <Table head={["Escritório", "Plano / situação", "Equipe", "OABs", "Publicações", "Processos", "Clientes", "Prazos", "IA no mês", "Última atividade", ""]}>
        {(data ?? []).map((o) => (
          <tr key={o.id} className="align-top">
            <td className="p-3"><p className="font-semibold">{o.name}</p><p className="text-xs text-muted">{o.city} · desde {dt(o.created_at)}</p></td>
            <td className="p-3"><p>{PLANS[o.plan as keyof typeof PLANS]?.name}{o.extra_oabs ? ` +${o.extra_oabs}` : ""}</p><p className={`text-xs ${o.status === "past_due" ? "font-semibold text-danger" : "text-muted"}`}>{SITUACAO[o.status] ?? o.status}{o.status === "trialing" ? ` até ${dt(o.trial_ends_at)}` : ""}</p></td>
            <td className="p-3">{o.members}</td><td className="p-3">{o.oabs}</td><td className="p-3">{o.publications}</td><td className="p-3">{o.processes}</td><td className="p-3">{o.clients}</td><td className="p-3">{o.deadlines}</td>
            <td className="p-3">{usd(o.ai_cost_month)}<span className="block text-xs text-muted">{o.ai_calls_month} chamadas</span></td>
            <td className="p-3 text-xs">{dt(o.last_activity)}</td>
            <td className="space-y-1 p-3">
              {(() => {
                const pagante = o.status === "active" || o.status === "past_due";
                const emTeste = o.status === "trialing" && !!o.trial_ends_at && new Date(o.trial_ends_at).getTime() > Date.now();
                const confirmar = emTeste
                  ? `Somar 7 dias ao teste (hoje vai até ${dt(o.trial_ends_at)})?`
                  : o.status === "trialing" ? "O teste já venceu. Reabrir por 7 dias a partir de agora?"
                  : `Este escritório está ${SITUACAO[o.status] ?? o.status}. Reabrir como teste por 7 dias a partir de agora?`;
                return (
                  <>
                    <ActionButton action={extendTrial.bind(null, o.id, 7)} className="btn-ghost px-2 py-1 text-xs" doneText="Feito." confirm={confirmar}
                      disabled={pagante} describedBy={pagante ? `trial-${o.id}` : undefined}>+7 dias de teste</ActionButton>
                    {pagante && <p id={`trial-${o.id}`} className="text-xs text-muted">Tem assinatura: o teste não se aplica. Use &quot;ajustar&quot;.</p>}
                  </>
                );
              })()}
              <PlanEditor key={o.id} id={o.id} plan={o.plan} status={o.status} />
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}
