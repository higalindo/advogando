import "server-only";
import { postponeSubscriptionBilling } from "@/lib/stripe";
import { ehPagamentoDeMudanca } from "@/lib/plans";
import type { createAdminClient } from "@/lib/supabase/server";

/**
 * Indique um colega: uso automático do crédito (1 mês por renovação), chamado pelo cron de cobrança.
 *
 * Abordagem (a mais segura com o que o app controla):
 *  - O consumo é atômico e idempotente no banco (consume_referral_credit, migração 20261208000600_1):
 *    uma linha por (assinatura, ciclo) em referral_credit_uses, crédito -1 e fim do período +1 mês na mesma transação.
 *  - Pix: o cron gera um Pix por ciclo. Com crédito, o Pix do ciclo não é gerado e o período anda 1 mês.
 *  - Cartão: a Stripe cobra sozinho. Com crédito, o período anda 1 mês e a próxima cobrança é adiada
 *    para a nova data. Se a Stripe não aceitar até o vencimento antigo, o mês volta
 *    para o crédito (refund_referral_credit) e, se a cobrança do ciclo não foi paga, o período volta ao anterior.
 * Sem a migração (função ausente), nada é consumido e a cobrança segue normal.
 */

type SB = ReturnType<typeof createAdminClient>;
const DAY = 86_400_000;

/** Chave do ciclo: data UTC do fim do período (igual à comparação feita no banco). */
export const cycleKeyOf = (periodEnd: string) => new Date(periodEnd).toISOString().slice(0, 10);

export type CreditUse = { use_id: string; old_end: string; new_end: string };

/** Créditos de indicação por escritório (0 se a coluna não existe ou a consulta falha). */
export async function referralCredits(sb: SB, officeIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < officeIds.length; i += 200) {
    const { data, error } = await sb.from("offices").select("id, referral_credit_months").in("id", officeIds.slice(i, i + 200));
    if (error) return out;
    for (const o of (data ?? []) as { id: string; referral_credit_months: number | null }[]) out.set(o.id, Number(o.referral_credit_months ?? 0));
  }
  return out;
}

/** Mensagem para quem tenta trocar/reativar enquanto um uso de crédito ainda está "pending" (adiamento em curso). */
export const CREDITO_PENDENTE_MSG = "Estamos aplicando seu crédito de indicação; tente de novo em alguns minutos.";

/**
 * Assinaturas (entre as dadas) cujo período foi estendido por crédito de indicação já confirmado na Stripe
 * (uso "done"). Numa assinatura agendada (ativa, sem pagamento), o fim dela inclui esse mês pago com
 * crédito: ao substituir ou cancelar, o fim conta como período já pago (não é zerado). Uso "pending" NÃO conta:
 * o cron ainda pode devolvê-lo (refund_referral_credit) e o escritório ganharia o mês e o crédito; quem troca ou
 * reativa recusa antes com idsComCreditoPendente. Sem a tabela: vazio. Lança se a consulta falhar por outro motivo.
 */
export async function idsComCreditoUsado(sb: SB, subscriptionIds: string[]): Promise<Set<string>> {
  return idsPorStatusCredito(sb, subscriptionIds, "done");
}

/** Assinaturas (entre as dadas) com uso de crédito ainda "pending" (adiamento na Stripe não confirmado). */
export async function idsComCreditoPendente(sb: SB, subscriptionIds: string[]): Promise<Set<string>> {
  return idsPorStatusCredito(sb, subscriptionIds, "pending");
}

async function idsPorStatusCredito(sb: SB, subscriptionIds: string[], status: "pending" | "done"): Promise<Set<string>> {
  const out = new Set<string>();
  if (!subscriptionIds.length) return out;
  const { data, error } = await sb.from("referral_credit_uses").select("subscription_id")
    .in("subscription_id", subscriptionIds).eq("pagarme_status", status);
  if (error) {
    if (/does not exist|schema cache/i.test(error.message)) return out;
    throw new Error(`referral_credit_uses: ${error.message}`);
  }
  for (const r of (data ?? []) as { subscription_id: string | null }[]) if (r.subscription_id) out.add(r.subscription_id);
  return out;
}

/** Tenta consumir 1 mês de crédito para o ciclo. Null = nada consumido (sem crédito, ciclo já usado, função ausente). */
export async function consumeCredit(sb: SB, subscriptionId: string, cycleKey: string, method: "pix" | "credit_card"): Promise<CreditUse | null> {
  const { data, error } = await sb.rpc("consume_referral_credit", { p_sub: subscriptionId, p_cycle: cycleKey, p_method: method });
  if (error) {
    if (!/function|does not exist|schema cache/i.test(error.message)) console.error("crédito de indicação", subscriptionId, error.message);
    return null;
  }
  const row = (Array.isArray(data) ? data[0] : data) as CreditUse | null | undefined;
  return row?.use_id ? row : null;
}

async function notifySocios(sb: SB, officeId: string, title: string, body: string) {
  const { data: owners } = await sb.from("office_members").select("user_id").eq("office_id", officeId).in("role", ["owner", "admin"]);
  const rows = (owners ?? []).map((o: { user_id: string }) => ({ user_id: o.user_id, office_id: officeId, title, body, link: "/app/escritorio?parte=indique" }));
  if (rows.length) await sb.from("notifications").insert(rows);
}

const dmy = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

export async function notifyCreditUsed(sb: SB, officeId: string, newEnd: string) {
  await notifySocios(sb, officeId, "Mês pago com crédito de indicação",
    `Usamos 1 mês do crédito de indicação. A próxima cobrança fica para ${dmy(newEnd)}.`);
}

/**
 * Cartão: consome crédito das assinaturas que renovam nos próximos 3 dias e adia a cobrança na Stripe;
 * depois, repete os adiamentos pendentes e resolve os que não deram certo até o vencimento antigo.
 */
export async function applyCardReferralCredits(sb: SB, now = new Date()): Promise<{ usados: number; adiados: number; devolvidos: number; erros: string[] }> {
  const erros: string[] = [];
  let usados = 0, adiados = 0, devolvidos = 0;

  // 1) Novos usos
  const { data: subs, error } = await sb.from("subscriptions")
    .select("id, office_id, stripe_subscription_id, current_period_end")
    .eq("payment_method", "credit_card").eq("status", "active").not("stripe_subscription_id", "is", null)
    .gt("current_period_end", now.toISOString()).lt("current_period_end", new Date(now.getTime() + 3 * DAY).toISOString());
  if (error) erros.push(`cartão: ${error.message}`);
  const lista = (subs ?? []) as { id: string; office_id: string; stripe_subscription_id: string; current_period_end: string }[];
  const creditos = await referralCredits(sb, [...new Set(lista.map((s) => s.office_id))]);
  for (const s of lista) {
    if ((creditos.get(s.office_id) ?? 0) < 1) continue;
    const use = await consumeCredit(sb, s.id, cycleKeyOf(s.current_period_end), "credit_card");
    if (!use) continue;
    usados++;
    creditos.set(s.office_id, (creditos.get(s.office_id) ?? 1) - 1);
    if (await tryPostpone(sb, use.use_id, s.stripe_subscription_id, use.new_end)) adiados++;
    await notifyCreditUsed(sb, s.office_id, use.new_end);
  }

  // 2) Adiamentos pendentes (falha de rede na Stripe): tenta de novo até o vencimento antigo.
  const { data: pend, error: pErr } = await sb.from("referral_credit_uses")
    .select("id, office_id, subscription_id, old_period_end, new_period_end, created_at, subscriptions(stripe_subscription_id)")
    .eq("pagarme_status", "pending").limit(200);
  if (pErr && !/does not exist|schema cache/i.test(pErr.message)) erros.push(`pendentes: ${pErr.message}`);
  type Pend = { id: string; office_id: string; subscription_id: string; old_period_end: string; new_period_end: string; created_at: string; subscriptions: { stripe_subscription_id: string | null } | { stripe_subscription_id: string | null }[] | null };
  for (const u of (pend ?? []) as unknown as Pend[]) {
    const sub = Array.isArray(u.subscriptions) ? u.subscriptions[0] : u.subscriptions;
    const pgId = sub?.stripe_subscription_id ?? null;
    const venceu = Date.parse(u.old_period_end) < now.getTime();
    if (!venceu && pgId) {
      if (await tryPostpone(sb, u.id, pgId, u.new_period_end)) adiados++;
      continue;
    }
    // Passou do vencimento antigo sem adiar: a Stripe cobrou (ou tentou) na data antiga. Devolve o mês.
    if (Date.parse(u.old_period_end) + 2 * DAY > now.getTime()) continue; // espera o webhook da fatura
    // Só conta a renovação: o proporcional de OABs adicionais (fatura de mudança) não paga o ciclo.
    const { data: pagos, error: pgErr } = await sb.from("payments").select("raw")
      .eq("subscription_id", u.subscription_id).eq("status", "paid").gte("created_at", u.created_at).limit(50);
    if (pgErr) { erros.push(`pagamentos ${u.id}: ${pgErr.message}`); continue; }
    const pago = ((pagos ?? []) as { raw: unknown }[]).some((p) => !ehPagamentoDeMudanca(p.raw));
    const { data: ok, error: rErr } = await sb.rpc("refund_referral_credit", {
      p_use: u.id, p_reason: "O adiamento da cobrança na Stripe não foi confirmado a tempo.", p_revert_period: !pago,
    });
    if (rErr) { erros.push(`devolução ${u.id}: ${rErr.message}`); continue; }
    if (ok) {
      devolvidos++;
      await notifySocios(sb, u.office_id, "Crédito de indicação devolvido",
        "Não conseguimos adiar a mensalidade no cartão desta vez. O mês de crédito voltou para o saldo e será usado na próxima renovação.");
    }
  }
  return { usados, adiados, devolvidos, erros };
}

async function tryPostpone(sb: SB, useId: string, pgSubId: string, newEnd: string): Promise<boolean> {
  try {
    await postponeSubscriptionBilling(pgSubId, new Date(newEnd));
    await sb.from("referral_credit_uses").update({ pagarme_status: "done", pagarme_error: null, updated_at: new Date().toISOString() })
      .eq("id", useId).eq("pagarme_status", "pending");
    return true;
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    console.error("crédito de indicação: adiamento na Stripe", useId, msg);
    await sb.from("referral_credit_uses").update({ pagarme_error: msg, updated_at: new Date().toISOString() }).eq("id", useId).eq("pagarme_status", "pending");
    return false;
  }
}
