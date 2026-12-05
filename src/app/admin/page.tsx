import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { brl } from "@/lib/plans";
import { H1, Stat, usd, monthStart, dt } from "./ui";
import { fetchAll } from "./fetch-all";

// O template "%s · Admin | Advogando" do layout não vale para a page do mesmo segmento: título completo aqui.
export const metadata = { title: { absolute: "Visão geral · Admin | Advogando" } };

export default async function AdminHome() {
  await requirePlatformAdmin();
  const sb = createAdminClient();
  const ms = monthStart();
  const c = (t: string, f?: (q: any) => any) => { let q = sb.from(t).select("*", { count: "exact", head: true }); if (f) q = f(q); return q.then((r: { count: number | null }) => r.count ?? 0); }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const [users, offices, trialing, active, pastDue, pubs, pubsMonth, procs, clients, deadlines, leadsMonth] = await Promise.all([
    c("profiles"), c("offices"), c("offices", (q) => q.eq("status", "trialing")), c("offices", (q) => q.eq("status", "active")), c("offices", (q) => q.eq("status", "past_due")),
    c("publications"), c("publications", (q) => q.gte("created_at", ms)), c("processes"), c("clients"), c("deadlines"), c("signup_leads", (q) => q.gte("created_at", ms)),
  ]);
  const [{ data: subs }, ai, { data: lastRun }] = await Promise.all([
    sb.from("subscriptions").select("amount_cents").in("status", ["active", "paid"]),
    fetchAll((a, b) => sb.from("ai_usage").select("cost_usd").gte("created_at", ms).order("id").range(a, b)),
    sb.from("djen_sync_runs").select("started_at, finished_at, oabs_checked, new_publications, errors").order("started_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const mrr = (subs ?? []).reduce((s, x) => s + x.amount_cents, 0);
  const aiCost = (ai ?? []).reduce((s, x) => s + Number(x.cost_usd), 0);
  const conv = offices ? Math.round((active / offices) * 100) : 0;

  return (
    <>
      <H1>Visão geral</H1>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="MRR (assinaturas ativas)" value={brl(mrr)} />
        <Stat label="Escritórios" value={offices} sub={`${active} pagantes · ${trialing} em teste · ${pastDue} inadimplentes`} />
        <Stat label="Conversão teste → pago" value={`${conv}%`} />
        <Stat label="Usuários" value={users} sub={`${leadsMonth} leads no mês`} />
        <Stat label="IA no mês" value={usd(aiCost)} sub={`${ai?.length ?? 0} chamadas`} />
        <Stat label="Publicações" value={pubs.toLocaleString("pt-BR")} sub={`${pubsMonth.toLocaleString("pt-BR")} neste mês`} />
        <Stat label="Processos / clientes" value={`${procs} / ${clients}`} />
        <Stat label="Prazos" value={deadlines} />
      </div>
      <div className="card mt-6 p-5 text-sm">
        <h2 className="font-bold">Última captura do DJEN</h2>
        {lastRun ? (
          <p className="mt-1 text-ink-2">{dt(lastRun.started_at)} · {lastRun.oabs_checked} OABs · {lastRun.new_publications} novas · {(lastRun.errors as unknown[]).length} erros {lastRun.finished_at ? "" : "· em andamento"}</p>
        ) : <p className="mt-1 text-muted">Nenhuma execução ainda.</p>}
      </div>
    </>
  );
}
