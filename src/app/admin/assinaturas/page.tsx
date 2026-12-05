import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { brl, PLANS, type PlanCode } from "@/lib/plans";
import { H1, Table, Stat, dt } from "../ui";

export const metadata = { title: "Assinaturas" };

export default async function Assinaturas() {
  await requirePlatformAdmin();
  const sb = createAdminClient();
  const [{ data: subs }, { data: pays }, { data: hooks }] = await Promise.all([
    sb.from("subscriptions").select("id, plan, extra_oabs, amount_cents, payment_method, status, current_period_end, canceled_at, created_at, offices(name)").order("created_at", { ascending: false }).limit(500),
    sb.from("payments").select("id, amount_cents, method, status, paid_at, created_at, offices(name)").order("created_at", { ascending: false }).limit(100),
    sb.from("webhook_events").select("id, type, processed_at, created_at").order("created_at", { ascending: false }).limit(30),
  ]);
  const active = (subs ?? []).filter((s) => ["active", "paid"].includes(s.status));
  const byPlan = (Object.keys(PLANS) as PlanCode[]).map((k) => [k, active.filter((s) => s.plan === k).length] as const);
  const ms = new Date(); ms.setUTCDate(1);
  const receivedMonth = (pays ?? []).filter((p) => p.status === "paid" && p.paid_at && new Date(p.paid_at) >= ms).reduce((s, p) => s + p.amount_cents, 0);

  return (
    <>
      <H1>Assinaturas e pagamentos</H1>
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Assinaturas ativas" value={active.length} sub={byPlan.map(([k, n]) => `${PLANS[k].name}: ${n}`).join(" · ")} />
        <Stat label="MRR" value={brl(active.reduce((s, x) => s + x.amount_cents, 0))} />
        <Stat label="Recebido no mês" value={brl(receivedMonth)} />
        <Stat label="Cartão / Pix" value={`${active.filter((s) => s.payment_method === "credit_card").length} / ${active.filter((s) => s.payment_method === "pix").length}`} />
      </div>
      <h2 className="mb-2 font-bold">Assinaturas</h2>
      <Table head={["Escritório", "Plano", "Valor", "Forma", "Situação", "Período até", "Criada"]}>
        {(subs ?? []).map((s) => (
          <tr key={s.id}>
            <td className="p-3">{(s.offices as unknown as { name: string } | null)?.name}</td>
            <td className="p-3">{PLANS[s.plan as keyof typeof PLANS]?.name}{s.extra_oabs ? ` +${s.extra_oabs}` : ""}</td>
            <td className="p-3">{brl(s.amount_cents)}</td><td className="p-3">{s.payment_method === "pix" ? "Pix" : "Cartão"}</td>
            <td className="p-3">{s.status}{s.canceled_at ? ` (${dt(s.canceled_at)})` : ""}</td><td className="p-3 text-xs">{dt(s.current_period_end)}</td><td className="p-3 text-xs">{dt(s.created_at)}</td>
          </tr>
        ))}
      </Table>
      <h2 className="mb-2 mt-8 font-bold">Últimos pagamentos</h2>
      <Table head={["Escritório", "Valor", "Forma", "Situação", "Pago em"]}>
        {(pays ?? []).map((p) => (
          <tr key={p.id}><td className="p-3">{(p.offices as unknown as { name: string } | null)?.name}</td><td className="p-3">{brl(p.amount_cents)}</td><td className="p-3">{p.method}</td><td className="p-3">{p.status}</td><td className="p-3 text-xs">{dt(p.paid_at)}</td></tr>
        ))}
      </Table>
      <h2 className="mb-2 mt-8 font-bold">Webhooks do Pagar.me</h2>
      <Table head={["Evento", "Recebido", "Processado"]}>
        {(hooks ?? []).map((h) => <tr key={h.id}><td className="mono p-3 text-xs">{h.type}</td><td className="p-3 text-xs">{dt(h.created_at)}</td><td className="p-3 text-xs">{h.processed_at ? dt(h.processed_at) : <span className="text-danger">pendente</span>}</td></tr>)}
      </Table>
    </>
  );
}
