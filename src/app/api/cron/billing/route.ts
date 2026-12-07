import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { createAdminClient } from "@/lib/supabase/server";
import { settleEndedTrials } from "@/lib/cobranca";
import { revokeUnpaidOffices } from "@/lib/auth";
import { applyCardReferralCredits } from "@/lib/indicacao-credito";
import { sendPush } from "@/lib/push";
import { CARD_RENEWAL_TOLERANCE_DAYS, trialNoticeDue, trialNoticeText, trialDates } from "@/lib/plans";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const DAY = 86_400_000;

/**
 * Rotina diária de cobrança:
 *  0) Teste com cartão vencido → assinatura "active" até o fim do teste (a 1ª cobrança é feita pela Stripe nesse dia).
 *  1) Teste vencido sem cartão → "expired" (fica só leitura). 1b) Aviso de fim de teste (só no último dia).
 *  3b) Cartão com crédito de indicação: usa 1 mês e adia a próxima cobrança na Stripe.
 *  4) Período pago vencido sem pagamento (cartão sem renovação confirmada; Pix antigo, que não é mais gerado) → past_due.
 * A cobrança é só no cartão, feita pela própria Stripe (mensal ou anual); o Pix foi desligado.
 *  5) Acesso: escritório active/past_due sem assinatura que cubra hoje (fim do período pago, + carência curta
 *     se pendente; cancelada só até o fim do período) → "expired" ou "canceled". Regra em billingRevocation (src/lib/auth.ts), que requireOffice também aplica na hora.
 * Todas as checagens de acesso do app (officeHasAccess, office_has_access no banco, hasAccess dos crons)
 * usam offices.status; o acesso é tirado aqui (diário) e em requireOffice (na hora, ao abrir o app).
 */
async function executar(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sb = createAdminClient();
  const now = new Date();
  const errors: string[] = [];

  // 0) Teste com cartão que terminou: vira assinatura ativa com a 1ª cobrança feita pela Stripe no fim do teste.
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

  // 1b) Aviso de fim de teste (só no último dia), uma vez (billing_notices é único por escritório/tipo/fim).
  let trialNotices = 0;
  try { trialNotices = await sendTrialNotices(sb, now.getTime()); }
  catch (e) { errors.push(`avisos do teste: ${(e as Error).message.slice(0, 120)}`); }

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
    trialsSettled: trialsSettled.length, trialNotices, expiredTrials: expiredTrials.length, referralCard: cardCredit,
    pastDue: lapsedOffices.length, revoked: revoked.length, errors: errors.length,
  }, { status: errors.length ? 500 : 200 });
}

type SB = ReturnType<typeof createAdminClient>;

/**
 * Avisos de fim do teste com cartão: "Seu teste termina em dd/mm; a primeira cobrança de R$ X será em dd/mm."
 * No sino (notifications) e no celular (push) de titular e sócios, só no último dia (o de 2 dias antes foi desligado).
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
    .in("office_id", [...new Set(list.map((s) => s.office_id))]).in("kind", ["trial_d0"]);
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

/** Exceção não tratada: responde 500 e avisa os admins da plataforma (1 alerta por cron a cada 6 h). */
export const GET = comAlertaDeFalha("billing", executar);
