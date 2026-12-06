import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { brl, PLANS, normalizePlan, planName, type PlanCode } from "@/lib/plans";

const SITUACAO: Record<string, string> = {
  trialing: "Em teste (cartão)", active: "Ativa", paid: "Paga", past_due: "Em atraso", pending: "Aguardando pagamento", future: "Agendada", canceled: "Cancelada", failed: "Recusada",
};
import { H1, Table, Stat, dt, monthStart, LoadError } from "../ui";
import { fetchAll } from "../fetch-all";

export const metadata = { title: "Assinaturas" };

export default async function Assinaturas() {
  await requirePlatformAdmin();
  const sb = createAdminClient();
  const ms = monthStart();
  const [{ data: subs, error: subsErr }, { data: pays, error: paysErr }, { data: hooks, error: hooksErr }, pagosMes] = await Promise.all([
    sb.from("subscriptions").select("id, plan, extra_oabs, amount_cents, payment_method, status, current_period_end, trial_ends_at, canceled_at, created_at, offices(name)").order("created_at", { ascending: false }).limit(500),
    sb.from("payments").select("id, amount_cents, method, status, paid_at, created_at, offices(name)").order("created_at", { ascending: false }).limit(100),
    sb.from("webhook_events").select("id, type, processed_at, created_at").order("created_at", { ascending: false }).limit(30),
    // Total do mês numa leitura própria (paginada, por paid_at): a lista acima mostra só os 100 últimos.
    fetchAll((a, b) => sb.from("payments").select("id, amount_cents").eq("status", "paid").gte("paid_at", ms).order("id").range(a, b)),
  ]);
  const active = (subs ?? []).filter((s) => ["active", "paid"].includes(s.status));
  const byPlan = (Object.keys(PLANS) as PlanCode[]).map((k) => [k, active.filter((s) => normalizePlan(s.plan) === k).length] as const);
  const emTeste = (subs ?? []).filter((s) => s.status === "trialing");
  const receivedMonth = pagosMes.rows.reduce((s, p) => s + p.amount_cents, 0);

  return (
    <>
      <H1 desc="Cobrança feita pelo Pagar.me. Situações e valores como recebidos nos webhooks.">Assinaturas e pagamentos</H1>
      <LoadError show={subsErr || paysErr || hooksErr || pagosMes.incompleto} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Assinaturas ativas" value={active.length} sub={byPlan.map(([k, n]) => `${PLANS[k].name}: ${n}`).join(" · ")} />
        <Stat label="MRR" value={brl(active.reduce((s, x) => s + x.amount_cents, 0))} />
        <Stat label="Recebido no mês" value={brl(receivedMonth)} />
        <Stat label="Em teste com cartão" value={emTeste.length} sub={`1ª cobrança prevista: ${brl(emTeste.reduce((s, x) => s + x.amount_cents, 0))}`} />
        <Stat label="Cartão / Pix" value={`${active.filter((s) => s.payment_method === "credit_card").length} / ${active.filter((s) => s.payment_method === "pix").length}`} />
      </div>
      <h2 className="mb-3 text-overline text-ink-2">Assinaturas</h2>
      <Table head={["Escritório", "Plano", "Valor", "Forma", "Situação", "Período até", "Criada"]}>
        {(subs ?? []).map((s) => (
          <tr key={s.id}>
            <td className="p-3">{(s.offices as unknown as { name: string } | null)?.name}</td>
            <td className="p-3">{planName(s.plan)}{s.extra_oabs ? ` +${s.extra_oabs}` : ""}</td>
            <td className="p-3 text-data">{brl(s.amount_cents)}</td><td className="p-3">{s.payment_method === "pix" ? "Pix" : "Cartão"}</td>
            <td className="p-3">{SITUACAO[s.status] ?? s.status}{s.status === "trialing" && s.trial_ends_at ? `: 1ª cobrança ${dt(s.trial_ends_at)}` : ""}{s.canceled_at ? ` (${dt(s.canceled_at)})` : ""}</td><td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(s.current_period_end)}</td><td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(s.created_at)}</td>
          </tr>
        ))}
      </Table>
      <h2 className="mb-3 mt-10 text-overline text-ink-2">Últimos pagamentos</h2>
      <Table head={["Escritório", "Valor", "Forma", "Situação", "Pago em"]}>
        {(pays ?? []).map((p) => (
          <tr key={p.id}><td className="p-3">{(p.offices as unknown as { name: string } | null)?.name}</td><td className="p-3 text-data">{brl(p.amount_cents)}</td><td className="p-3">{p.method}</td><td className="p-3">{p.status}</td><td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(p.paid_at)}</td></tr>
        ))}
      </Table>
      <h2 className="mb-3 mt-10 text-overline text-ink-2">Webhooks do Pagar.me</h2>
      <Table head={["Evento", "Recebido", "Processado"]}>
        {(hooks ?? []).map((h) => <tr key={h.id}><td className="p-3 text-data">{h.type}</td><td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(h.created_at)}</td><td className="whitespace-nowrap p-3 text-data text-ink-2">{h.processed_at ? dt(h.processed_at) : <span className="badge border-danger/30 bg-danger-50 font-sans text-danger">pendente</span>}</td></tr>)}
      </Table>
    </>
  );
}
