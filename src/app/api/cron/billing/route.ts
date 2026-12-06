import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { createAdminClient } from "@/lib/supabase/server";
import { createPixOrder, cancelPendingPixPayments, settleEndedTrials, cancelCharge } from "@/lib/pagarme";
import { revokeUnpaidOffices } from "@/lib/auth";
import { referralCredits, consumeCredit, cycleKeyOf, notifyCreditUsed, applyCardReferralCredits } from "@/lib/indicacao-credito";
import { sendPush } from "@/lib/push";
import { planTotalCents, CARD_RENEWAL_TOLERANCE_DAYS, BILLING_GRACE_DAYS, trialNoticeDue, trialNoticeText, trialDates, type PlanCode } from "@/lib/plans";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const DAY = 86_400_000;
/** Pix da primeira assinatura expira em 3 dias; depois disso a tentativa pendente é descartada. */
const PIX_PENDING_MAX_DAYS = 4;

/**
 * Rotina diária de cobrança:
 *  0) Teste com cartão vencido → assinatura "active" até o fim do teste (a 1ª cobrança é do Pagar.me, no start_at).
 *  1) Teste vencido sem cartão → "expired" (fica só leitura). 1b) Avisos de fim de teste (2 dias antes e no último dia).
 *  2) Pix da primeira assinatura não pago (pendente há mais de 4 dias) → assinatura cancelada (não dá acesso).
 *  3) Pix: gera o Pix do próximo ciclo 3 dias antes do vencimento e avisa o escritório (com crédito de indicação, usa 1 mês em vez de gerar o Pix).
 *  3b) Cartão com crédito de indicação: usa 1 mês e adia a próxima cobrança no Pagar.me.
 *  4) Período pago vencido sem pagamento (Pix não pago; cartão sem renovação confirmada) → past_due.
 *  5) Acesso: escritório active/past_due sem assinatura que cubra hoje (fim do período pago, + carência curta
 *     se pendente; cancelada só até o fim do período) → "expired" ou "canceled". Regra em billingRevocation (src/lib/auth.ts), que requireOffice também aplica na hora.
 * Todas as checagens de acesso do app (officeHasAccess, office_has_access no banco, hasAccess dos crons)
 * usam offices.status; o acesso é tirado aqui (diário) e em requireOffice (na hora, ao abrir o app).
 */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sb = createAdminClient();
  const now = new Date();
  const errors: string[] = [];

  // 0) Teste com cartão que terminou: vira assinatura ativa com a 1ª cobrança agendada no Pagar.me (start_at).
  let trialsSettled: string[] = [];
  try { trialsSettled = await settleEndedTrials(sb, null, now.getTime()); }
  catch (e) { errors.push(`teste com cartão: ${(e as Error).message.slice(0, 120)}`); }

  // 1) Testes vencidos sem cartão → expired. Quem ainda tem assinatura de teste viva (o passo 0 falhou) fica para amanhã.
  const expiredTrials: { id: string }[] = [];
  {
    const { data: ended, error: e1 } = await sb.from("offices").select("id").eq("status", "trialing").lt("trial_ends_at", now.toISOString()).limit(5000);
    if (e1) errors.push(`trials: ${e1.message}`);
    const endedIds = ((ended ?? []) as { id: string }[]).map((o) => o.id);
    const comCartao = new Set<string>();
    for (let i = 0; i < endedIds.length; i += 200) {
      const { data: live, error } = await sb.from("subscriptions").select("office_id").in("office_id", endedIds.slice(i, i + 200)).eq("status", "trialing");
      if (error) { errors.push(`trials (cartão): ${error.message}`); endedIds.slice(i, i + 200).forEach((id) => comCartao.add(id)); continue; }
      for (const r of (live ?? []) as { office_id: string }[]) comCartao.add(r.office_id);
    }
    const expirar = endedIds.filter((id) => !comCartao.has(id));
    for (let i = 0; i < expirar.length; i += 200) {
      const { data, error } = await sb.from("offices").update({ status: "expired" })
        .in("id", expirar.slice(i, i + 200)).eq("status", "trialing").lt("trial_ends_at", now.toISOString()).select("id");
      if (error) errors.push(`trials: ${error.message}`);
      expiredTrials.push(...((data ?? []) as { id: string }[]));
    }
  }

  // 1b) Avisos de fim de teste (2 dias antes e no último dia), uma vez cada (billing_notices é único por escritório/tipo/fim).
  let trialNotices = 0;
  try { trialNotices = await sendTrialNotices(sb, now.getTime()); }
  catch (e) { errors.push(`avisos do teste: ${(e as Error).message.slice(0, 120)}`); }

  // 2) Primeiro Pix nunca pago
  const { data: stale, error: e2 } = await sb.from("subscriptions").select("id")
    .eq("payment_method", "pix").eq("status", "pending").is("pagarme_subscription_id", null)
    .lt("created_at", new Date(now.getTime() - PIX_PENDING_MAX_DAYS * DAY).toISOString());
  if (e2) errors.push(`pix pendente: ${e2.message}`);
  for (const s of (stale ?? []) as { id: string }[]) {
    await cancelPendingPixPayments(sb, s.id);
    const t = new Date().toISOString();
    await sb.from("subscriptions").update({ status: "canceled", canceled_at: t, updated_at: t }).eq("id", s.id).eq("status", "pending");
  }

  // 3) Pix do próximo ciclo
  const in3days = new Date(now.getTime() + 3 * DAY).toISOString();
  const { data: pixSubs, error: e3 } = await sb.from("subscriptions")
    .select("id, office_id, status, plan, extra_oabs, amount_cents, pagarme_customer_id, current_period_end, offices(status)")
    .eq("payment_method", "pix").in("status", ["active", "past_due"]).lt("current_period_end", in3days)
    .gt("current_period_end", new Date(now.getTime() - BILLING_GRACE_DAYS * DAY).toISOString());
  if (e3) errors.push(`pix ciclo: ${e3.message}`);
  let pixCreated = 0, creditUsed = 0;
  const creditos = await referralCredits(sb, [...new Set(((pixSubs ?? []) as { office_id: string }[]).map((s) => s.office_id))]);
  for (const s of (pixSubs ?? []) as unknown as { id: string; office_id: string; status: string; plan: PlanCode; extra_oabs: number; amount_cents: number | null; pagarme_customer_id: string | null; current_period_end: string | null; offices: { status: string } | null }[]) {
    if (!s.pagarme_customer_id || !s.current_period_end) continue;
    if (s.offices && !["active", "past_due"].includes(s.offices.status)) continue;
    const cycleKey = s.current_period_end.slice(0, 10);
    // Já existe Pix deste ciclo pago ou ainda pagável? Se o anterior expirou sem pagamento (past_due), gera outro.
    // (limit(1): com mais de uma linha, maybeSingle() devolveria erro e duplicaria a cobrança)
    const { data: exists, error: exErr } = await sb.from("payments").select("id").eq("subscription_id", s.id).eq("method", "pix")
      .gte("created_at", new Date(now.getTime() - 9 * DAY).toISOString())
      .or(`status.eq.paid,pix_expires_at.gt.${now.toISOString()}`).limit(1).maybeSingle();
    if (exErr || exists) continue;
    // Indique um colega: com crédito, o ciclo não gera Pix; o período anda 1 mês (consumo atômico e idempotente no banco).
    if (s.status === "active" && (creditos.get(s.office_id) ?? 0) > 0) {
      const use = await consumeCredit(sb, s.id, cycleKeyOf(s.current_period_end), "pix");
      if (use) {
        creditos.set(s.office_id, (creditos.get(s.office_id) ?? 1) - 1);
        creditUsed++;
        await notifyCreditUsed(sb, s.office_id, use.new_end);
        continue;
      }
    }
    try {
      // Valor CONTRATADO da assinatura (como no cartão, que mantém o preço gravado no Pagar.me). Reajuste de tabela
      // só vale com mudança explícita da assinatura, com aviso. Linhas antigas sem valor: preço da tabela.
      const valor = s.amount_cents && s.amount_cents > 0 ? s.amount_cents : planTotalCents(s.plan, s.extra_oabs);
      const order = await createPixOrder({
        customerId: s.pagarme_customer_id, plan: s.plan, extraOabs: s.extra_oabs, officeId: s.office_id, cycleKey, amountCents: valor,
        idempotencyKey: `pix-${s.office_id}-${cycleKey}-${now.toISOString().slice(0, 10)}`,
      });
      const ch = order.charges?.[0];
      const qr = ch?.last_transaction?.qr_code;
      // Mesma validação do checkout: sem cobrança, sem QR ou com pedido recusado não grava nem avisa (tenta amanhã).
      if (!ch || !qr || ["failed", "canceled"].includes(ch.status) || ["failed", "canceled"].includes(order.status)) {
        if (ch?.id && !["failed", "canceled"].includes(ch.status)) await cancelCharge(ch.id).catch((e) => console.error("cron billing: desfazer Pix sem QR", ch.id, (e as Error).message));
        errors.push(`pix ${s.id}: pedido sem cobrança ou QR (${ch?.status ?? order.status})`);
        continue;
      }
      const { error: insErr } = await sb.from("payments").insert({
        office_id: s.office_id, subscription_id: s.id, pagarme_order_id: order.id, pagarme_charge_id: ch.id,
        amount_cents: valor, method: "pix", status: ch.status ?? "pending",
        pix_qr_code: qr, pix_qr_code_url: ch.last_transaction?.qr_code_url,
        pix_expires_at: ch.last_transaction?.expires_at,
      });
      if (insErr) {
        // Já gravado por outra execução (mesma cobrança): segue sem cancelar. Senão, o pedido não ficaria órfão no Pagar.me.
        if (insErr.code !== "23505") await cancelCharge(ch.id).catch((e) => console.error("cron billing: desfazer Pix", ch.id, (e as Error).message));
        errors.push(`pix ${s.id}: ${insErr.message}`);
        continue;
      }
      const { data: owners } = await sb.from("office_members").select("user_id").eq("office_id", s.office_id).in("role", ["owner", "admin"]);
      await sb.from("notifications").insert((owners ?? []).map((o) => ({
        user_id: o.user_id, office_id: s.office_id, title: "Pix da mensalidade disponível", body: "Pague em Escritório › Plano para não interromper a captura.", link: "/app/escritorio?parte=plano",
      })));
      await sendPush((owners ?? []).map((o) => o.user_id), { title: "Pix da mensalidade disponível", body: "Pague para não interromper a captura.", url: "/app/escritorio?parte=plano" });
      pixCreated++;
    } catch (e) { errors.push(`pix ${s.id}: ${(e as Error).message.slice(0, 120)}`); /* tenta de novo amanhã */ }
  }

  // 3b) Cartão: crédito de indicação adia a próxima cobrança em 1 mês (ver src/lib/indicacao-credito.ts)
  let cardCredit = { usados: 0, adiados: 0, devolvidos: 0 };
  try {
    const r = await applyCardReferralCredits(sb, now);
    cardCredit = { usados: r.usados, adiados: r.adiados, devolvidos: r.devolvidos };
    errors.push(...r.erros);
  } catch (e) { errors.push(`crédito cartão: ${(e as Error).message.slice(0, 120)}`); }

  // 4) Período pago vencido sem pagamento → past_due (o aviso aparece no app; a carência começa a contar)
  const t4 = now.toISOString();
  const { data: lapsedPix, error: e4a } = await sb.from("subscriptions").update({ status: "past_due", updated_at: t4 })
    .eq("payment_method", "pix").eq("status", "active").lt("current_period_end", t4).select("office_id");
  const { data: lapsedCard, error: e4b } = await sb.from("subscriptions").update({ status: "past_due", updated_at: t4 })
    .eq("payment_method", "credit_card").eq("status", "active")
    .lt("current_period_end", new Date(now.getTime() - CARD_RENEWAL_TOLERANCE_DAYS * DAY).toISOString()).select("office_id");
  if (e4a || e4b) errors.push(`past_due: ${(e4a ?? e4b)?.message}`);
  const lapsedOffices = [...new Set([...(lapsedPix ?? []), ...(lapsedCard ?? [])].map((r) => r.office_id as string))];
  if (lapsedOffices.length) {
    const { error } = await sb.from("offices").update({ status: "past_due" }).in("id", lapsedOffices).eq("status", "active");
    if (error) errors.push(`offices past_due: ${error.message}`);
  }

  // 5) Tira o acesso de quem não tem mais período pago (cancelados após o fim do período; inadimplentes após a carência)
  let revoked: string[] = [];
  try {
    const ids: string[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("offices").select("id").in("status", ["active", "past_due"]).order("id").range(from, from + 999);
      if (error) throw new Error(error.message);
      ids.push(...((data ?? []) as { id: string }[]).map((o) => o.id));
      if (!data || data.length < 1000) break;
    }
    revoked = (await revokeUnpaidOffices(sb, ids, now.getTime())).map((r) => r.id);
  } catch (e) { errors.push(`acesso: ${(e as Error).message}`); }

  if (errors.length) console.error("cron billing", errors);
  return NextResponse.json({
    trialsSettled: trialsSettled.length, trialNotices, expiredTrials: expiredTrials.length, stalePixCanceled: stale?.length ?? 0, pixCreated, referralPix: creditUsed, referralCard: cardCredit,
    pastDue: lapsedOffices.length, revoked: revoked.length, errors: errors.length,
  }, { status: errors.length ? 500 : 200 });
}

type SB = ReturnType<typeof createAdminClient>;

/**
 * Avisos de fim do teste com cartão: "Seu teste termina em dd/mm; a primeira cobrança de R$ X será em dd/mm."
 * No sino (notifications) e no celular (push) de titular e sócios, 2 dias antes e no último dia.
 * Idempotente: grava billing_notices (único por escritório + tipo + dia da cobrança) ANTES de avisar.
 */
async function sendTrialNotices(sb: SB, now: number) {
  const ate = new Date(now + 4 * DAY).toISOString();
  const { data: subs, error } = await sb.from("subscriptions").select("id, office_id, amount_cents, trial_ends_at")
    .eq("status", "trialing").gt("trial_ends_at", new Date(now).toISOString()).lte("trial_ends_at", ate).limit(2000);
  if (error) throw new Error(error.message);
  const list = (subs ?? []) as { id: string; office_id: string; amount_cents: number; trial_ends_at: string }[];
  if (!list.length) return 0;
  const { data: sentRows, error: sErr } = await sb.from("billing_notices").select("office_id, kind, ref")
    .in("office_id", [...new Set(list.map((s) => s.office_id))]).in("kind", ["trial_d2", "trial_d0"]);
  if (sErr) throw new Error(sErr.message);
  let n = 0;
  for (const s of list) {
    const ref = trialDates(s.trial_ends_at).chargeDay;
    const sent = ((sentRows ?? []) as { office_id: string; kind: string; ref: string }[])
      .filter((r) => r.office_id === s.office_id && r.ref === ref).map((r) => r.kind);
    const kind = trialNoticeDue(s.trial_ends_at, now, sent);
    if (!kind) continue;
    const { error: insErr } = await sb.from("billing_notices").insert({ office_id: s.office_id, subscription_id: s.id, kind, ref });
    if (insErr) { if (insErr.code !== "23505") console.error("cron billing: aviso do teste", s.office_id, insErr.message); continue; }
    const { title, body } = trialNoticeText(kind, s.trial_ends_at, s.amount_cents);
    const link = "/app/escritorio?parte=plano#cancelar";
    const { data: owners } = await sb.from("office_members").select("user_id").eq("office_id", s.office_id).in("role", ["owner", "admin"]);
    const ids = ((owners ?? []) as { user_id: string }[]).map((o) => o.user_id);
    if (ids.length) {
      const { error: nErr } = await sb.from("notifications").insert(ids.map((user_id) => ({ user_id, office_id: s.office_id, title, body, link })));
      if (nErr) console.error("cron billing: notificação do teste", s.office_id, nErr.message);
      await sendPush(ids, { title, body, url: link }).catch((e) => console.error("cron billing: push do teste", (e as Error).message));
    }
    n++;
  }
  return n;
}
