import "server-only";
import { normalizePlan, allowsExtraOabs, subscriptionGrantsAccess, type SubAccessRow } from "@/lib/plans";
import type { createAdminClient } from "@/lib/supabase/server";
import { enforceOabLimit } from "@/lib/billing";

/**
 * Regras de acesso pela cobrança, independentes do provedor de pagamento (hoje a Stripe):
 * corte de quem não pagou e virada do teste com cartão para assinatura ativa.
 */

type SB = ReturnType<typeof createAdminClient>;

/**
 * Tira o acesso dos escritórios `active`/`past_due` cujas assinaturas não cobrem mais o dia de hoje
 * (fim do período pago, mais a carência curta quando o pagamento está pendente). Ver subscriptionGrantsAccess.
 * Ficam de fora, de propósito:
 *  - escritórios que nunca pagaram (nenhuma assinatura que já cobrou e nenhum pagamento confirmado):
 *    cortesia ou ajuste manual do admin da plataforma. Checkout pendente ou abandonado não conta, para não
 *    tirar a cortesia de quem só abriu o checkout;
 *  - escritórios cujo último ajuste manual do admin (activity_log "admin.office.plan_changed") é posterior
 *    à última movimentação de assinatura que já cobrou.
 * Devolve os ids rebaixados.
 */
export async function enforceBillingAccess(sb: SB, officeIds: string[], now = Date.now()) {
  const revoked: string[] = [];
  for (let i = 0; i < officeIds.length; i += 100) {
    const ids = officeIds.slice(i, i + 100);
    const [offs, subs, overrides, paidPays] = await Promise.all([
      sb.from("offices").select("id, status").in("id", ids).in("status", ["active", "past_due"]),
      sb.from("subscriptions").select("office_id, status, payment_method, current_period_end, created_at, updated_at, canceled_at").in("office_id", ids),
      sb.from("activity_log").select("office_id, created_at").in("office_id", ids).eq("action", "admin.office.plan_changed"),
      sb.from("payments").select("office_id").in("office_id", ids).in("status", ["paid", "refunded", "chargedback"]),
    ]);
    // Sem os dados completos não decide nada (uma falha de consulta não pode tirar acesso de cortesia).
    const err = offs.error ?? subs.error ?? overrides.error ?? paidPays.error;
    if (err) throw new Error(`enforceBillingAccess: ${err.message}`);
    type S = SubAccessRow & { office_id: string; canceled_at: string | null };
    const byOffice = new Map<string, S[]>();
    for (const s of (subs.data ?? []) as S[]) {
      // Só assinaturas que já cobraram: ativa/em atraso, ou cancelada com período pago registrado.
      const billed = ["active", "paid", "past_due"].includes(s.status) || (s.status === "canceled" && !!s.current_period_end);
      if (billed) byOffice.set(s.office_id, [...(byOffice.get(s.office_id) ?? []), s]);
    }
    const everPaid = new Set(((paidPays.data ?? []) as { office_id: string | null }[]).map((p) => p.office_id));
    const lastAdmin = new Map<string, number>();
    for (const a of (overrides.data ?? []) as { office_id: string; created_at: string }[]) {
      lastAdmin.set(a.office_id, Math.max(lastAdmin.get(a.office_id) ?? 0, Date.parse(a.created_at)));
    }
    for (const o of (offs.data ?? []) as { id: string; status: string }[]) {
      const list = byOffice.get(o.id) ?? [];
      if (!list.length && !everPaid.has(o.id)) continue;
      const lastSub = list.length
        ? Math.max(...list.flatMap((s) => [s.created_at, s.updated_at, s.canceled_at].filter(Boolean).map((d) => Date.parse(d as string))))
        : 0;
      if ((lastAdmin.get(o.id) ?? 0) > lastSub) continue;
      if (list.some((s) => subscriptionGrantsAccess(s, now))) continue;
      const next = list.some((s) => s.status === "canceled") && !list.some((s) => s.status === "past_due") ? "canceled" : "expired";
      const { error } = await sb.from("offices").update({ status: next }).eq("id", o.id).in("status", ["active", "past_due"]);
      if (error) console.error("enforceBillingAccess: update", o.id, error.message);
      else revoked.push(o.id);
    }
  }
  return revoked;
}

/**
 * Fim do teste com cartão: a assinatura "trialing" vira "active" com o período terminando no fim do teste
 * (dia da 1ª cobrança, trial_end na Stripe) e o escritório "trialing" vira "active".
 * Daí em diante vale a mesma regra de uma renovação no cartão: a 1ª fatura paga estende o período (webhook);
 * recusada → past_due (webhook); sem notícia → past_due pelo cron após a folga e modo leitura após a carência.
 * Idempotente. officeIds: só esses escritórios; null: todos com teste vencido. Devolve os escritórios ativados.
 */
export async function settleEndedTrials(sb: SB, officeIds: string[] | null, now = Date.now()) {
  const iso = new Date(now).toISOString();
  let q = sb.from("subscriptions").select("id, office_id, plan, extra_oabs, trial_ends_at")
    .eq("status", "trialing").not("trial_ends_at", "is", null).lte("trial_ends_at", iso).limit(1000);
  if (officeIds) q = q.in("office_id", officeIds);
  const { data, error } = await q;
  if (error) throw new Error(`settleEndedTrials: ${error.message}`);
  const settled: string[] = [];
  for (const s of (data ?? []) as { id: string; office_id: string; plan: string; extra_oabs: number; trial_ends_at: string }[]) {
    const { data: up, error: upErr } = await sb.from("subscriptions")
      .update({ status: "active", current_period_end: s.trial_ends_at, updated_at: iso })
      .eq("id", s.id).eq("status", "trialing").select("id");
    if (upErr) { console.error("settleEndedTrials: assinatura", s.id, upErr.message); continue; }
    if (!up?.length) continue; // outro processo (webhook/cron) já resolveu
    const { error: offErr } = await sb.from("offices")
      .update({ status: "active", plan: normalizePlan(s.plan), extra_oabs: allowsExtraOabs(s.plan) ? s.extra_oabs : 0 })
      .eq("id", s.office_id).eq("status", "trialing");
    if (offErr) console.error("settleEndedTrials: escritório", s.office_id, offErr.message);
    else await enforceOabLimit(sb, s.office_id, normalizePlan(s.plan), allowsExtraOabs(s.plan) ? s.extra_oabs : 0);
    settled.push(s.office_id);
  }
  return settled;
}
