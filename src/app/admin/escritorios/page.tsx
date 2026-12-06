import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { planName } from "@/lib/plans";
import { ActionButton } from "@/components/app/action";
import { extendTrial, darCortesia } from "../actions";
import { H1, Table, usd, dt, LoadError } from "../ui";
import { fimCortesia, bloqueioCortesia, diaBR, STRIPE_ADIAVEIS, type CortesiaSub } from "../cortesia";
import { PlanEditor } from "./plan-editor";

export const metadata = { title: "Escritórios" };

const SITUACAO: Record<string, string> = { trialing: "Em teste", active: "Ativo", past_due: "Inadimplente", canceled: "Cancelado", expired: "Expirado" };
const VIVAS = ["active", "paid", "past_due", "trialing", "pending", "future"];

type SubLinha = CortesiaSub & { office_id: string; payment_method: string | null; amount_cents: number };

export default async function Escritorios({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  await requirePlatformAdmin();
  const sp = await searchParams;
  const sb = createAdminClient();
  let q = sb.from("admin_office_overview").select("*");
  // Object.hasOwn: "in" aceitaria chaves do protótipo (?status=toString) e quebraria a consulta.
  const status = typeof sp.status === "string" && Object.hasOwn(SITUACAO, sp.status) ? sp.status : "";
  if (status) q = q.eq("status", status);
  // Busca literal: % e _ do usuário não viram curinga.
  const busca = typeof sp.q === "string" ? sp.q.slice(0, 60).replace(/[\\%_]/g, (c) => `\\${c}`) : "";
  if (busca) q = q.ilike("name", `%${busca}%`);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(500);

  // Assinaturas que importam para o ajuste e a cortesia: as vivas e as canceladas com período pago ainda valendo.
  const ids = (data ?? []).map((o) => o.id as string);
  const agora = Date.now();
  const agoraISO = new Date(agora).toISOString();
  const porEscritorio = new Map<string, SubLinha[]>();
  let subsErr = false;
  const COLS = "office_id, status, current_period_end, trial_ends_at, stripe_subscription_id, payment_method, amount_cents, created_at";
  for (let i = 0; i < ids.length; i += 200) {
    const parte = ids.slice(i, i + 200);
    const [vivas, canceladas] = await Promise.all([
      sb.from("subscriptions").select(COLS).in("office_id", parte).in("status", VIVAS),
      sb.from("subscriptions").select(COLS).in("office_id", parte).eq("status", "canceled").gt("current_period_end", agoraISO),
    ]);
    if (vivas.error || canceladas.error) subsErr = true;
    for (const s of [...(vivas.data ?? []), ...(canceladas.data ?? [])] as SubLinha[]) {
      porEscritorio.set(s.office_id, [...(porEscritorio.get(s.office_id) ?? []), s]);
    }
  }
  // Escritórios com assinatura viva na Stripe: o ajuste manual avisa que a cobrança continua lá.
  const temCobranca = (id: string) => (porEscritorio.get(id) ?? []).some((s) => !!s.stripe_subscription_id && s.status !== "canceled");

  return (
    <>
      <H1 desc={<><span className="tabular">{data?.length ?? 0}</span> escritório(s){status ? ` com situação "${SITUACAO[status]}"` : ""}{busca ? " na busca" : ""}. Mostra até 500, do mais novo ao mais antigo.</>}>Escritórios</H1>
      <LoadError show={error || subsErr} />
      <form className="mb-5 flex flex-wrap gap-2">
        <input name="q" defaultValue={typeof sp.q === "string" ? sp.q : ""} className="input w-64" placeholder="Buscar por nome" aria-label="Buscar escritório por nome" />
        <select name="status" defaultValue={status} className="input w-44" aria-label="Situação">
          <option value="">Todas as situações</option><option value="trialing">Em teste</option><option value="active">Ativo</option><option value="past_due">Inadimplente</option><option value="canceled">Cancelado</option><option value="expired">Expirado</option>
        </select>
        <button className="btn-ghost">Filtrar</button>
      </form>
      <Table head={["Escritório", "Plano / situação", "Equipe", "OABs", "Publicações", "Processos", "Clientes", "Prazos", "IA no mês", "Última atividade", ""]}>
        {(data ?? []).map((o) => {
          const subs = porEscritorio.get(o.id) ?? [];
          // Cortesia vigente: linha ativa sem forma de pagamento e de valor zero, com período no futuro.
          const cortesiaAte = subs
            .filter((s) => s.status === "active" && !s.payment_method && !s.amount_cents && !!s.current_period_end && Date.parse(s.current_period_end) > agora)
            .map((s) => Date.parse(s.current_period_end as string)).sort((a, b) => b - a)[0];
          return (
            <tr key={o.id} className="align-top">
              <td className="p-3"><p className="text-ui font-semibold text-ink">{o.name}</p><p className="text-caption text-muted">{o.city} · desde <span className="tabular">{dt(o.created_at)}</span></p></td>
              <td className="p-3">
                <p>{planName(o.plan)}{o.extra_oabs ? ` +${o.extra_oabs}` : ""}</p>
                <p className={`text-caption ${o.status === "past_due" ? "font-semibold text-danger" : "text-muted"}`}>{SITUACAO[o.status] ?? o.status}{o.status === "trialing" ? ` até ${dt(o.trial_ends_at)}` : ""}</p>
                {cortesiaAte && <p className="text-caption font-medium text-brand-700">Cortesia até <span className="tabular">{diaBR(cortesiaAte)}</span></p>}
              </td>
              <td className="p-3 text-data">{o.members}</td><td className="p-3 text-data">{o.oabs}</td><td className="p-3 text-data">{o.publications}</td><td className="p-3 text-data">{o.processes}</td><td className="p-3 text-data">{o.clients}</td><td className="p-3 text-data">{o.deadlines}</td>
              <td className="whitespace-nowrap p-3"><span className="text-data">{usd(o.ai_cost_month)}</span><span className="block text-caption tabular text-muted">{o.ai_calls_month} chamadas</span></td>
              <td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(o.last_activity)}</td>
              <td className="space-y-1 p-3">
                {(() => {
                  const pagante = o.status === "active" || o.status === "past_due";
                  const emTeste = o.status === "trialing" && !!o.trial_ends_at && new Date(o.trial_ends_at).getTime() > Date.now();
                  const confirmar = emTeste
                    ? `Somar 7 dias ao teste (hoje vai até ${dt(o.trial_ends_at)})? Se o teste tem cartão, a 1ª cobrança na Stripe também é adiada para o novo fim. Se não der para mover a cobrança, nada é alterado.`
                    : o.status === "trialing" ? "O teste já venceu. Reabrir por 7 dias a partir de agora?"
                    : `Este escritório está ${SITUACAO[o.status] ?? o.status}. Reabrir como teste por 7 dias a partir de agora?`;
                  return (
                    <>
                      <ActionButton action={extendTrial.bind(null, o.id, 7)} className="btn-ghost px-2 py-1 text-caption" doneText="Feito." confirm={confirmar}
                        disabled={pagante} describedBy={pagante ? `trial-${o.id}` : undefined}>+7 dias de teste</ActionButton>
                      {pagante && <p id={`trial-${o.id}`} className="text-caption text-muted">Tem assinatura: o teste não se aplica. Use a cortesia abaixo.</p>}
                    </>
                  );
                })()}
                {(() => {
                  // Sem as assinaturas lidas não dá para saber até quando fica nem se há cobrança a adiar.
                  const bloqueio = subsErr ? "Não foi possível ler as assinaturas. Atualize a página." : bloqueioCortesia(subs);
                  const office = { status: o.status as string, trial_ends_at: (o.trial_ends_at as string | null) ?? null };
                  const stripe = subs.some((s) => !!s.stripe_subscription_id && (STRIPE_ADIAVEIS as readonly string[]).includes(s.status));
                  const aviso = stripe
                    ? "A próxima cobrança no cartão (Stripe) é adiada para essa data. Se a Stripe não aceitar, nada é alterado."
                    : "Não há cobrança na Stripe para adiar.";
                  const msg = (rotulo: string, fim: Date) =>
                    `Dar ${rotulo} para "${o.name}"?\n\nO acesso fica liberado até ${diaBR(fim)} (somado ao período pago ou ao teste que ainda vale) e o escritório passa a Ativo. ${aviso}`;
                  return (
                    <div className="flex flex-col items-start gap-1 pt-1">
                      <ActionButton action={darCortesia.bind(null, o.id, "monthly")} className="btn-ghost px-2 py-1 text-caption" doneText="Cortesia dada."
                        confirm={msg("1 mês grátis", fimCortesia(office, subs, "monthly", agora))}
                        disabled={!!bloqueio} describedBy={bloqueio ? `cortesia-${o.id}` : undefined}>Dar 1 mês grátis</ActionButton>
                      <ActionButton action={darCortesia.bind(null, o.id, "annual")} className="btn-ghost px-2 py-1 text-caption" doneText="Cortesia dada."
                        confirm={msg("1 ano grátis", fimCortesia(office, subs, "annual", agora))}
                        disabled={!!bloqueio} describedBy={bloqueio ? `cortesia-${o.id}` : undefined}>Dar 1 ano grátis</ActionButton>
                      {bloqueio && <p id={`cortesia-${o.id}`} className="max-w-[16rem] text-caption text-muted">{bloqueio}</p>}
                    </div>
                  );
                })()}
                <PlanEditor key={o.id} id={o.id} plan={o.plan} status={o.status} cobranca={subsErr ? null : temCobranca(o.id)} />
              </td>
            </tr>
          );
        })}
      </Table>
    </>
  );
}
