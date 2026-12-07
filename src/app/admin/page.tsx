import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { brl, parseCycle } from "@/lib/plans";
import { H1, Stat, usd, monthStart, dt, LoadError } from "./ui";
import { fetchAll } from "./fetch-all";

// O template "%s · Admin | Advogando" do layout não vale para a page do mesmo segmento: título completo aqui.
export const metadata = { title: { absolute: "Visão geral · Admin | Advogando" } };

export default async function AdminHome() {
  await requirePlatformAdmin();
  const sb = createAdminClient();
  const ms = monthStart();
  // Contagem que falha não vira 0 em silêncio: marca `falhou` e a página mostra o aviso.
  let falhou = false;
  const c = (t: string, f?: (q: any) => any) => { let q = sb.from(t).select("*", { count: "exact", head: true }); if (f) q = f(q); return q.then((r: { count: number | null; error: unknown }) => { if (r.error) falhou = true; return r.count ?? 0; }); }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const [users, offices, trialing, active, pastDue, encerrados, pubs, pubsMonth, procs, clients, deadlines, leadsMonth] = await Promise.all([
    c("profiles"), c("offices"), c("offices", (q) => q.eq("status", "trialing")), c("offices", (q) => q.eq("status", "active")), c("offices", (q) => q.eq("status", "past_due")),
    c("offices", (q) => q.in("status", ["expired", "canceled"])),
    c("publications"), c("publications", (q) => q.gte("created_at", ms)), c("processes"), c("clients"), c("deadlines"), c("signup_leads", (q) => q.gte("created_at", ms)),
  ]);
  const [{ data: subs, error: subsErr }, { rows: ai, incompleto: aiIncompleto }, { data: lastRun, error: runErr }] = await Promise.all([
    sb.from("subscriptions").select("office_id, amount_cents, billing_cycle, payment_method").in("status", ["active", "paid"]),
    fetchAll((a, b) => sb.from("ai_usage").select("cost_usd").gte("created_at", ms).order("id").range(a, b)),
    sb.from("djen_sync_runs").select("started_at, finished_at, oabs_checked, new_publications, errors").order("started_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  // Mesma conta da tela Assinaturas: o anual entra como 1/12 e cortesia (sem pagamento, valor zero) não é pagante.
  const mrr = (subs ?? []).reduce((s, x) => { const v = Number(x.amount_cents) || 0; return s + (parseCycle(x.billing_cycle) === "annual" ? Math.round(v / 12) : v); }, 0);
  const officesPagantes = new Set((subs ?? []).filter((s) => s.payment_method || Number(s.amount_cents) > 0).map((s) => s.office_id)).size;
  const aiCost = ai.reduce((s, x) => s + Number(x.cost_usd), 0);
  // Conversão de verdade: dos escritórios que já saíram do teste (pagantes, inadimplentes, expirados e
  // cancelados), quantos viraram assinatura. Quem ainda está em teste não entra na conta.
  const pagantes = officesPagantes + pastDue;
  const saiuDoTeste = pagantes + encerrados;
  const conv = saiuDoTeste ? Math.round((pagantes / saiuDoTeste) * 100) : null;

  return (
    <>
      <H1 desc="Números de toda a plataforma. Valores em reais vêm das assinaturas ativas; o custo de IA é do mês corrente.">Visão geral</H1>
      <LoadError show={falhou || subsErr || aiIncompleto || runErr} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="MRR (assinaturas ativas)" value={brl(mrr)} />
        <Stat label="Escritórios" value={offices} sub={`${officesPagantes} pagantes · ${Math.max(0, active - officesPagantes)} em cortesia · ${trialing} em teste · ${pastDue} inadimplentes`} />
        <Stat label="Conversão teste → pago" value={conv === null ? "—" : `${conv}%`} sub={saiuDoTeste ? `${pagantes} de ${saiuDoTeste} que saíram do teste` : "Nenhum teste encerrado ainda"} />
        <Stat label="Usuários" value={users} sub={`${leadsMonth} leads no mês`} />
        <Stat label="IA no mês" value={usd(aiCost)} sub={`${ai.length} chamadas`} />
        <Stat label="Publicações" value={pubs.toLocaleString("pt-BR")} sub={`${pubsMonth.toLocaleString("pt-BR")} neste mês`} />
        <Stat label="Processos / clientes" value={`${procs} / ${clients}`} />
        <Stat label="Prazos" value={deadlines} />
      </div>
      <div className="card mt-6 p-5">
        <h2 className="text-heading text-ink">Última captura do DJEN</h2>
        {lastRun ? (
          <p className="mt-2 text-body text-ink-2"><time className="text-data text-ink">{dt(lastRun.started_at)}</time> · <span className="tabular">{lastRun.oabs_checked}</span> OABs · <span className="tabular">{lastRun.new_publications}</span> novas · <span className={(lastRun.errors as unknown[]).length ? "font-semibold text-danger" : ""}><span className="tabular">{(lastRun.errors as unknown[]).length}</span> erros</span>{lastRun.finished_at ? "" : <span className="badge ml-2 border-warn/30 bg-warn-50 text-warn">em andamento</span>}</p>
        ) : <p className="mt-2 text-body text-muted">Nenhuma execução ainda.</p>}
      </div>
    </>
  );
}
