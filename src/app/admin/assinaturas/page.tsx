import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { brl, PLANS, normalizePlan, planName, parseCycle, cycleName, cycleSuffix, type PlanCode } from "@/lib/plans";
import { H1, Table, Stat, dt, monthStart, LoadError } from "../ui";
import { fetchAll } from "../fetch-all";

const SITUACAO: Record<string, string> = {
  trialing: "Em teste (cartão)", active: "Ativa", paid: "Paga", past_due: "Em atraso", pending: "Aguardando pagamento", future: "Agendada", canceled: "Cancelada", failed: "Recusada",
};
const PAGAMENTO: Record<string, string> = { paid: "Pago", refunded: "Estornado", chargedback: "Contestado", failed: "Recusado", pending: "Pendente", canceled: "Cancelado" };

export const metadata = { title: "Assinaturas" };

type Sub = {
  id: string; plan: string; extra_oabs: number; amount_cents: number | null; payment_method: string | null; status: string;
  billing_cycle: string | null; current_period_end: string | null; trial_ends_at: string | null; canceled_at: string | null; created_at: string;
  stripe_subscription_id: string | null; stripe_customer_id: string | null; pagarme_subscription_id: string | null;
  offices: { name: string } | { name: string }[] | null;
};
type Pay = {
  id: string; amount_cents: number | null; method: string | null; status: string; paid_at: string | null; created_at: string;
  stripe_invoice_id: string | null; pagarme_charge_id: string | null; offices: { name: string } | { name: string }[] | null;
};

const nome = (o: Sub["offices"]) => (Array.isArray(o) ? o[0]?.name : o?.name) ?? "—";
const cents = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) ? n : 0);
/** Cortesia do admin: sem forma de pagamento e de valor zero. */
const ehCortesia = (s: Pick<Sub, "payment_method" | "amount_cents">) => !s.payment_method && cents(s.amount_cents) === 0;
const forma = (s: Sub) => (ehCortesia(s) ? "Cortesia" : s.payment_method === "pix" ? "Pix (antigo)" : s.payment_method === "credit_card" ? "Cartão" : "—");
const metodo = (m: string | null) => (m === "credit_card" ? "Cartão" : m === "pix" ? "Pix (antigo)" : m ?? "—");

export default async function Assinaturas() {
  await requirePlatformAdmin();
  const sb = createAdminClient();
  const ms = monthStart();
  const [{ data: subsData, error: subsErr }, { data: paysData, error: paysErr }, { data: hooks, error: hooksErr }, pagosMes, vig] = await Promise.all([
    sb.from("subscriptions").select("id, plan, extra_oabs, amount_cents, payment_method, status, billing_cycle, current_period_end, trial_ends_at, canceled_at, created_at, stripe_subscription_id, stripe_customer_id, pagarme_subscription_id, offices(name)").order("created_at", { ascending: false }).limit(500),
    sb.from("payments").select("id, amount_cents, method, status, paid_at, created_at, stripe_invoice_id, pagarme_charge_id, offices(name)").order("created_at", { ascending: false }).limit(100),
    sb.from("webhook_events").select("id, type, processed_at, created_at").order("created_at", { ascending: false }).limit(30),
    // Total do mês numa leitura própria (paginada, por paid_at): a lista acima mostra só os 100 últimos.
    fetchAll((a, b) => sb.from("payments").select("id, amount_cents").eq("status", "paid").gte("paid_at", ms).order("id").range(a, b)),
    // Indicadores sobre todas as assinaturas vigentes ou em teste: a lista da tela mostra só as 500 mais recentes.
    fetchAll((a, b) => sb.from("subscriptions").select("id, plan, amount_cents, payment_method, status, billing_cycle, current_period_end").in("status", ["active", "paid", "trialing"]).order("id").range(a, b)),
  ]);
  const subs = (subsData ?? []) as unknown as Sub[];
  const pays = (paysData ?? []) as unknown as Pay[];
  const vivas = vig.rows as unknown as Sub[];
  const vigentes = vivas.filter((s) => ["active", "paid"].includes(s.status));
  const pagantes = vigentes.filter((s) => !ehCortesia(s));
  const agora = Date.now();
  const cortesias = vigentes.filter((s) => ehCortesia(s) && !!s.current_period_end && Date.parse(s.current_period_end) > agora);
  const byPlan = (Object.keys(PLANS) as PlanCode[]).map((k) => [k, pagantes.filter((s) => normalizePlan(s.plan) === k).length] as const);
  const emTeste = vivas.filter((s) => s.status === "trialing");
  const receivedMonth = pagosMes.rows.reduce((s, p) => s + cents(p.amount_cents), 0);
  // MRR: o anual entra como 1/12 do valor do ano.
  const mrr = pagantes.reduce((t, s) => t + (parseCycle(s.billing_cycle) === "annual" ? Math.round(cents(s.amount_cents) / 12) : cents(s.amount_cents)), 0);
  const anuais = pagantes.filter((s) => parseCycle(s.billing_cycle) === "annual").length;

  return (
    <>
      <H1 desc="Cobrança feita pela Stripe (só cartão de crédito). Situações e valores como recebidos nos webhooks. Cortesias dadas pelo admin aparecem com valor zero.">Assinaturas e pagamentos</H1>
      <LoadError show={subsErr || paysErr || hooksErr || pagosMes.incompleto || vig.incompleto} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <Stat label="Assinaturas pagas" value={pagantes.length} sub={byPlan.map(([k, n]) => `${PLANS[k].name}: ${n}`).join(" · ")} />
        <Stat label="MRR" value={brl(mrr)} sub={`Mensal: ${pagantes.length - anuais} · Anual: ${anuais}`} />
        <Stat label="Recebido no mês" value={brl(receivedMonth)} />
        <Stat label="Em teste com cartão" value={emTeste.length} sub={`1ª cobrança prevista: ${brl(emTeste.reduce((t, x) => t + cents(x.amount_cents), 0))}`} />
        <Stat label="Cortesias vigentes" value={cortesias.length} />
      </div>
      <h2 className="mb-3 text-overline text-ink-2">Assinaturas (500 mais recentes)</h2>
      <Table head={["Escritório", "Plano", "Ciclo", "Valor", "Forma", "Situação", "Período até", "Criada", "Ids"]}>
        {subs.map((s) => {
          const ciclo = parseCycle(s.billing_cycle);
          return (
            <tr key={s.id}>
              <td className="p-3">{nome(s.offices)}</td>
              <td className="p-3">{planName(s.plan)}{s.extra_oabs ? ` +${s.extra_oabs}` : ""}</td>
              <td className="p-3">{cycleName(ciclo)}</td>
              <td className="whitespace-nowrap p-3 text-data">{ehCortesia(s) ? "Grátis" : `${brl(cents(s.amount_cents))}${cycleSuffix(ciclo)}`}</td>
              <td className="p-3">{forma(s)}</td>
              <td className="p-3">{SITUACAO[s.status] ?? s.status}{s.status === "trialing" && s.trial_ends_at ? `: 1ª cobrança ${dt(s.trial_ends_at)}` : ""}{s.canceled_at ? ` (${dt(s.canceled_at)})` : ""}</td>
              <td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(s.current_period_end)}</td>
              <td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(s.created_at)}</td>
              <td className="p-3 font-mono text-[0.75rem] text-muted">
                {s.stripe_subscription_id && <span className="block">{s.stripe_subscription_id}</span>}
                {s.stripe_customer_id && <span className="block">{s.stripe_customer_id}</span>}
                {s.pagarme_subscription_id && <span className="block font-sans">Pagar.me (histórico): <span className="font-mono">{s.pagarme_subscription_id}</span></span>}
                {!s.stripe_subscription_id && !s.stripe_customer_id && !s.pagarme_subscription_id && "—"}
              </td>
            </tr>
          );
        })}
      </Table>
      <h2 className="mb-3 mt-10 text-overline text-ink-2">Últimos pagamentos</h2>
      <Table head={["Escritório", "Valor", "Forma", "Situação", "Pago em", "Fatura"]}>
        {pays.map((p) => (
          <tr key={p.id}>
            <td className="p-3">{nome(p.offices)}</td>
            <td className="p-3 text-data">{brl(cents(p.amount_cents))}</td>
            <td className="p-3">{metodo(p.method)}</td>
            <td className="p-3">{PAGAMENTO[p.status] ?? p.status}</td>
            <td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(p.paid_at)}</td>
            <td className="p-3 font-mono text-[0.75rem] text-muted">{p.stripe_invoice_id ?? (p.pagarme_charge_id ? <span className="font-sans">Pagar.me (histórico): <span className="font-mono">{p.pagarme_charge_id}</span></span> : "—")}</td>
          </tr>
        ))}
      </Table>
      <h2 className="mb-3 mt-10 text-overline text-ink-2">Webhooks da Stripe</h2>
      <Table head={["Evento", "Recebido", "Processado"]}>
        {(hooks ?? []).map((h) => <tr key={h.id}><td className="p-3 text-data">{h.type}</td><td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(h.created_at)}</td><td className="whitespace-nowrap p-3 text-data text-ink-2">{h.processed_at ? dt(h.processed_at) : <span className="badge border-danger/30 bg-danger-50 font-sans text-danger">pendente</span>}</td></tr>)}
      </Table>
    </>
  );
}
