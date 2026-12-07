import "server-only";
import type { createAdminClient } from "@/lib/supabase/server";
import {
  getInvoice, getCharge, getDispute, getSubscription, getPaymentIntent, cancelSubscription, refundPaymentIntent, postponeSubscriptionBilling,
  invoiceSubscriptionId, invoicePaymentIntentId, invoicePeriodEnd, invoicePaidAt, oabsExtrasDaAssinatura, setSubscriptionMetadata,
  type StInvoice, type StSubscription,
} from "@/lib/stripe";
import { enforceBillingAccess } from "@/lib/cobranca";
import { addCycle, parseCycle, LIVE_SUB_STATUSES, BILLING_GRACE_DAYS, CARD_RENEWAL_TOLERANCE_DAYS, normalizePlan, allowsExtraOabs, extraOabCycleCents, quantidadeCobradaNaMudanca } from "@/lib/plans";
import { qualifyReferral } from "@/lib/indicacao";
import { enforceOabLimit, recordBillingIssue } from "@/lib/billing";

/**
 * Efeitos dos eventos da Stripe nas NOSSAS tabelas. Usado pelo webhook e, de forma síncrona, pelo checkout e pela
 * cobrança imediata (para não depender do webhook chegar). Tudo idempotente: upserts, updates condicionais por
 * status e maxISO no período. O estado vem sempre da API da Stripe (o objeto é consultado de novo pelo id) e o
 * plano e o valor vêm da nossa linha em subscriptions, nunca de metadados.
 * Erro de banco lança (o webhook responde 500 e a Stripe reenvia).
 */

type SB = ReturnType<typeof createAdminClient>;
type LocalSub = {
  id: string; office_id: string; plan: string; extra_oabs: number; amount_cents: number; status: string;
  payment_method: string | null; current_period_end: string | null; stripe_subscription_id: string | null;
  stripe_customer_id: string | null; trial_ends_at?: string | null; canceled_at?: string | null; billing_cycle?: string | null;
};
type LocalPay = { id: string; office_id: string | null; subscription_id: string | null; amount_cents: number; status: string };
const SUB_COLS = "id, office_id, plan, extra_oabs, amount_cents, status, payment_method, current_period_end, stripe_subscription_id, stripe_customer_id, trial_ends_at, canceled_at, billing_cycle";
const PAY_COLS = "id, office_id, subscription_id, amount_cents, status";

export function must<T>(r: { data: T; error: { message: string; code?: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.code ?? ""} ${r.error.message}`);
  return r.data;
}
const nowISO = () => new Date().toISOString();
const maxISO = (a: string | null | undefined, b: string) => (a && Date.parse(a) > Date.parse(b) ? a : b);
const rawDe = (inv: StInvoice) => ({ invoice_id: inv.id, amount_paid: inv.amount_paid, billing_reason: inv.billing_reason ?? null, status: inv.status });

async function activateOffice(sb: SB, sub: LocalSub) {
  const plan = normalizePlan(sub.plan);
  const extra = allowsExtraOabs(plan) ? sub.extra_oabs : 0;
  must(await sb.from("offices").update({ status: "active", plan, extra_oabs: extra }).eq("id", sub.office_id), "offices.activate");
  await enforceOabLimit(sb, sub.office_id, plan, extra);
}

/** Confirmada a assinatura nova, as outras vivas do escritório são canceladas (sem cobrança paralela). */
async function cancelOtherSubs(sb: SB, officeId: string, keepId: string) {
  const others = (must(await sb.from("subscriptions").select("id, stripe_subscription_id")
    .eq("office_id", officeId).neq("id", keepId).in("status", [...LIVE_SUB_STATUSES]), "subscriptions.others") ?? []) as { id: string; stripe_subscription_id: string | null }[];
  for (const o of others) {
    // Falha ao cancelar lança: a anterior continuaria cobrando (ex.: a do teste). O webhook responde 500 e a Stripe reenvia.
    if (o.stripe_subscription_id) await cancelSubscription(o.stripe_subscription_id);
    const t = nowISO();
    must(await sb.from("subscriptions").update({ status: "canceled", canceled_at: t, updated_at: t }).eq("id", o.id), "subscriptions.cancelOther");
  }
}

/**
 * Depois de estornar a cobrança de uma assinatura que já está cancelada aqui: encerra também na Stripe (senão ela
 * renova, cobra e é estornada todo mês). Falhou: fica registrado para o admin cancelar no painel. Nunca lança.
 */
async function encerrarAposEstorno(sb: SB, stSubId: string, sub: LocalSub, invId: string) {
  try {
    await cancelSubscription(stSubId);
  } catch (e) {
    console.error("stripe: cancelar assinatura depois do estorno", stSubId, (e as Error).message);
    await recordBillingIssue(sb, { kind: "cancelamento_pendente", ref: stSubId, officeId: sub.office_id, subscriptionId: sub.id,
      detail: `Cobrança da fatura ${invId} estornada, mas a assinatura ${stSubId} não foi cancelada na Stripe. Cancelar no painel (senão ela renova).` });
  }
}

async function subPorStripe(sb: SB, stSubId: string) {
  return must(await sb.from("subscriptions").select(SUB_COLS).eq("stripe_subscription_id", stSubId).maybeSingle(), "subscriptions.byStripe") as LocalSub | null;
}

/**
 * OABs adicionais: copia para a nossa assinatura (e para o escritório) a quantidade que está na assinatura da
 * Stripe, com o valor do ciclo ajustado pelas OABs que mudaram. Só para assinatura viva do plano que aceita OAB adicional, sem mudança
 * pendente de pagamento e com todos os itens reconhecidos. Diminuiu: aplica o limite (o painel só deixa diminuir
 * quando as ativas já cabem, então normalmente nada é pausado). Devolve a quantidade aplicada ou null (nada feito).
 * Erro de banco lança.
 */
export async function sincronizarOabsExtras(sb: SB, st: StSubscription): Promise<number | null> {
  if (st.pending_update) return null; // aumento ainda não pago: nada muda
  const sub = await subPorStripe(sb, st.id);
  if (!sub || !(LIVE_SUB_STATUSES as readonly string[]).includes(sub.status)) return null;
  const plan = normalizePlan(sub.plan);
  if (!allowsExtraOabs(plan)) return null;
  const extra = oabsExtrasDaAssinatura(st);
  if (extra === null) { console.error("stripe: itens da assinatura não reconhecidos (OABs adicionais)", st.id); return null; }
  // Valor: o atual mais (ou menos) as OABs que mudaram. Assim um preço antigo do plano (contratado antes de um
  // reajuste) não é trocado pelo de hoje, e a conferência da renovação continua batendo com a Stripe.
  const amount = Math.max(0, sub.amount_cents + (extra - sub.extra_oabs) * extraOabCycleCents(parseCycle(sub.billing_cycle)));
  if (extra !== sub.extra_oabs) {
    must(await sb.from("subscriptions").update({ extra_oabs: extra, amount_cents: amount, updated_at: nowISO() }).eq("id", sub.id), "subscriptions.extraOabs");
  }
  // O limite do escritório acompanha (no teste e com o plano ativo/em atraso; não reativa nada).
  must(await sb.from("offices").update({ extra_oabs: extra }).eq("id", sub.office_id).eq("plan", plan)
    .in("status", ["active", "trialing", "past_due"]), "offices.extraOabs");
  if (extra < sub.extra_oabs) await enforceOabLimit(sb, sub.office_id, plan, extra);
  if (st.metadata?.extra_oabs !== String(extra)) {
    await setSubscriptionMetadata(st.id, { extra_oabs: String(extra) }).catch((e) => console.error("stripe: metadados das OABs adicionais", st.id, (e as Error).message));
  }
  return extra;
}

/**
 * Fatura de MUDANÇA na assinatura (billing_reason subscription_update): o proporcional das OABs adicionais
 * incluídas no meio do período (ou uma fatura zerada de adiamento). Não é 1ª cobrança nem assinatura nova:
 * registra o pagamento, sincroniza as OABs e NÃO ativa, não estende o período e não cancela nenhuma outra.
 */
async function onInvoiceMudanca(sb: SB, inv: StInvoice, sub: LocalSub, stSubId: string): Promise<string> {
  if (inv.amount_paid > 0) {
    must(await sb.from("payments").upsert({
      office_id: sub.office_id, subscription_id: sub.id, stripe_invoice_id: inv.id, stripe_payment_intent_id: invoicePaymentIntentId(inv),
      amount_cents: inv.amount_paid, method: "credit_card", status: "paid", paid_at: invoicePaidAt(inv), raw: { ...rawDe(inv), motivo: "oabs_adicionais" },
    }, { onConflict: "stripe_invoice_id", ignoreDuplicates: true }), "payments.update");
  }
  if (sub.status === "canceled") {
    if (inv.amount_paid > 0) {
      await recordBillingIssue(sb, { kind: "pago_apos_cancelamento", ref: inv.id, officeId: sub.office_id, subscriptionId: sub.id, amountCents: inv.amount_paid,
        detail: `Fatura ${inv.id} (mudança de OABs adicionais) paga com a assinatura já cancelada aqui. Conferir e estornar.` });
    }
    return "mudança paga em assinatura cancelada: revisar";
  }
  const st = await getSubscription(stSubId);
  const extra = await sincronizarOabsExtras(sb, st);
  // Pago, mas a assinatura não ficou com as OABs cobradas (a mudança pendente venceu antes do pagamento, por ex.):
  // a pessoa pagou e não recebeu. Fica registrado para o admin estornar ou aplicar.
  const cobradas = quantidadeCobradaNaMudanca(inv.lines?.data);
  const naStripe = oabsExtrasDaAssinatura(st);
  if (inv.amount_paid > 0 && !st.pending_update && cobradas !== null && naStripe !== null && naStripe < cobradas) {
    await recordBillingIssue(sb, { kind: "oabs_pagas_sem_aplicar", ref: inv.id, officeId: sub.office_id, subscriptionId: sub.id, amountCents: inv.amount_paid,
      detail: `Fatura ${inv.id} (inclusão de OABs adicionais, ${cobradas} no total) paga, mas a assinatura ${stSubId} está com ${naStripe}. Conferir e estornar ou aplicar.` });
    return "mudança paga sem aplicar: revisar";
  }
  return extra === null ? "mudança na assinatura: nada a sincronizar" : `OABs adicionais: ${extra}`;
}

/** Fatura paga ou recusada (cartão). */
export async function onInvoice(sb: SB, invoiceId: string, kind: "paid" | "failed"): Promise<string> {
  const inv = await getInvoice(invoiceId);
  const stSubId = invoiceSubscriptionId(inv);
  if (!stSubId) return "fatura sem assinatura";
  const sub = await subPorStripe(sb, stSubId);
  if (!sub) {
    if (kind === "paid" && inv.status === "paid" && inv.amount_paid > 0) {
      await recordBillingIssue(sb, { kind: "assinatura_desconhecida", ref: inv.id, officeId: null, amountCents: inv.amount_paid,
        detail: `Fatura ${inv.id} paga na Stripe para a assinatura ${stSubId}, que não existe aqui. Conferir e estornar ou vincular.` });
    }
    return "assinatura desconhecida";
  }
  if (sub.stripe_customer_id && inv.customer && inv.customer !== sub.stripe_customer_id) {
    console.error("stripe: cliente da fatura não confere com a assinatura", inv.id);
    return "cliente divergente";
  }

  if (kind === "failed") {
    if (inv.status === "paid") return "fatura já paga";
    // Aumento de OABs adicionais recusado (ou à espera do 3DS): a mudança fica pendente e expira sozinha; a
    // assinatura continua como estava. Não é renovação recusada: nada vira past_due.
    if (inv.billing_reason === "subscription_update") return "mudança na assinatura não paga: nada muda";
    if (sub.status === "pending" || sub.status === "future") {
      // Aguardando o 3DS no navegador (a Stripe também avisa "falhou" nesse caso): não encerra ainda.
      const piId = invoicePaymentIntentId(inv);
      if (piId) {
        const pi = await getPaymentIntent(piId);
        if (["requires_action", "requires_confirmation", "processing"].includes(pi.status)) return "aguardando autenticação";
      }
      // Primeira cobrança recusada: a tentativa é encerrada (sem novas cobranças) e não gera período.
      await cancelSubscription(stSubId);
      const t = nowISO();
      must(await sb.from("subscriptions").update({ status: "canceled", canceled_at: t, updated_at: t, current_period_end: null })
        .eq("id", sub.id).in("status", ["pending", "future"]), "subscriptions.firstFailed");
      return "primeira cobrança recusada";
    }
    if (sub.status === "trialing") {
      // 1ª cobrança depois do teste recusada: igual a uma renovação recusada (carência a partir do fim do teste);
      // a Stripe segue tentando (Smart Retries). Fatura paga depois reativa (ramo "paid").
      const t = nowISO();
      must(await sb.from("subscriptions").update({ status: "past_due", current_period_end: sub.trial_ends_at ?? t, updated_at: t })
        .eq("id", sub.id).eq("status", "trialing"), "subscriptions.trialFailed");
      must(await sb.from("offices").update({ status: "past_due" }).eq("id", sub.office_id).in("status", ["trialing", "active"]), "offices.trialFailed");
      return "past_due (1ª cobrança após o teste)";
    }
    if (sub.status !== "active" && sub.status !== "paid") return "nada a fazer";
    const t = nowISO();
    must(await sb.from("subscriptions").update({ status: "past_due", updated_at: t }).eq("id", sub.id).in("status", ["active", "paid"]), "subscriptions.pastDue");
    must(await sb.from("offices").update({ status: "past_due" }).eq("id", sub.office_id).eq("status", "active"), "offices.pastDue");
    return "past_due";
  }

  if (inv.status !== "paid") return `fatura ${inv.status}`;
  // Mudança no meio do período (OABs adicionais): tratada à parte, antes de tudo o que é de 1ª cobrança/renovação.
  if (inv.billing_reason === "subscription_update") return onInvoiceMudanca(sb, inv, sub, stSubId);
  // Fatura zerada (início do teste, adiamento): não é pagamento.
  if (!(inv.amount_paid > 0)) return "fatura sem valor";
  const piId = invoicePaymentIntentId(inv);
  must(await sb.from("payments").upsert({
    office_id: sub.office_id, subscription_id: sub.id, stripe_invoice_id: inv.id, stripe_payment_intent_id: piId,
    amount_cents: inv.amount_paid, method: "credit_card", status: "paid", paid_at: invoicePaidAt(inv), raw: rawDe(inv),
  }, { onConflict: "stripe_invoice_id", ignoreDuplicates: true }), "payments.card");

  if (sub.status === "canceled") {
    // Cancelada ainda no teste: a promessa é "você não será cobrado". Se a Stripe cobrar mesmo assim
    // (cancelamento e fim do teste quase ao mesmo tempo), estorna na hora.
    const canceledInTrial = !!sub.trial_ends_at && !sub.current_period_end
      && (!sub.canceled_at || Date.parse(sub.canceled_at) <= Date.parse(sub.trial_ends_at));
    if (canceledInTrial && piId) {
      try {
        await refundPaymentIntent(piId, "cancelada no teste");
        await encerrarAposEstorno(sb, stSubId, sub, inv.id);
        must(await sb.from("payments").update({ status: "refunded" }).eq("stripe_invoice_id", inv.id), "payments.trialRefund");
        console.error("stripe: cobrança de assinatura cancelada no teste estornada", sub.id, inv.id);
        return "cancelada no teste: cobrança estornada";
      } catch (e) {
        console.error("stripe: estorno de assinatura cancelada no teste FALHOU (estornar no painel)", sub.id, inv.id, (e as Error).message);
        return "cancelada no teste: estornar no painel";
      }
    }
    // Tentativa encerrada sem nunca ter tido período nem teste (pending/future abandonada, ou agendada cancelada antes
    // da 1ª cobrança) que acabou paga mesmo assim (3DS concluído no meio do encerramento): a pessoa já ouviu que nada
    // foi cobrado. Se é o 1º pagamento desta assinatura, estorna na hora (mesmo padrão do "cancelada no teste").
    const tentativaEncerrada = !sub.trial_ends_at && !sub.current_period_end && !!sub.canceled_at;
    if (tentativaEncerrada && piId) {
      const { count, error: cErr } = await sb.from("payments").select("id", { count: "exact", head: true })
        .eq("subscription_id", sub.id).eq("status", "paid").neq("stripe_invoice_id", inv.id);
      if (cErr) throw new Error(`payments.attemptPaid: ${cErr.code ?? ""} ${cErr.message}`);
      if (!count) {
        const motivo = "tentativa de pagamento encerrada antes da confirmação";
        try {
          await refundPaymentIntent(piId, motivo);
        } catch (e) {
          console.error("stripe: estorno de tentativa encerrada FALHOU (estornar no painel)", sub.id, inv.id, (e as Error).message);
          await recordBillingIssue(sb, { kind: "pago_apos_cancelamento", ref: inv.id, officeId: sub.office_id, subscriptionId: sub.id,
            amountCents: inv.amount_paid, expectedCents: sub.amount_cents,
            detail: `Fatura ${inv.id} paga depois que a tentativa foi encerrada (nunca teve período). O estorno automático falhou: estornar no painel da Stripe.` });
          return "tentativa encerrada paga: estornar no painel";
        }
        await encerrarAposEstorno(sb, stSubId, sub, inv.id);
        must(await sb.from("payments").update({ status: "refunded", raw: { ...rawDe(inv), estorno: motivo } }).eq("stripe_invoice_id", inv.id), "payments.attemptRefund");
        const { error: logErr } = await sb.from("activity_log").insert({
          office_id: sub.office_id, user_id: null, action: "billing.attempt_refunded", entity: "subscription", entity_id: sub.id,
          meta: { invoice: inv.id, payment_intent: piId, amount_cents: inv.amount_paid, motivo },
        });
        if (logErr) console.error("stripe: registro do estorno da tentativa", logErr.message);
        console.error("stripe: cobrança de tentativa encerrada estornada", sub.id, inv.id);
        return "tentativa encerrada: cobrança estornada";
      }
    }
    // Ciclo que começou ANTES do cancelamento: o período foi pago e vale até o fim dele, sem renovar.
    const starts = (inv.lines?.data ?? []).map((l) => l.period?.start ?? 0).filter((n) => n > 0);
    const cycleStart = starts.length ? Math.min(...starts) * 1000 : NaN;
    const end = invoicePeriodEnd(inv);
    if (!canceledInTrial && sub.canceled_at && end && Number.isFinite(cycleStart) && cycleStart <= Date.parse(sub.canceled_at)) {
      if (inv.amount_paid !== sub.amount_cents) {
        await recordBillingIssue(sb, { kind: "valor_divergente", ref: inv.id, officeId: sub.office_id, subscriptionId: sub.id,
          amountCents: inv.amount_paid, expectedCents: sub.amount_cents, detail: `Fatura ${inv.id} de assinatura cancelada com valor diferente do contratado.` });
        return "valor divergente";
      }
      const novoFim = maxISO(sub.current_period_end, end);
      if (Date.parse(novoFim) > Date.now()) {
        must(await sb.from("subscriptions").update({ current_period_end: novoFim, updated_at: nowISO() }).eq("id", sub.id).eq("status", "canceled"), "subscriptions.paidAfterCancel");
        const reativado = must(await sb.from("offices").update({ status: "active", plan: normalizePlan(sub.plan), extra_oabs: allowsExtraOabs(sub.plan) ? sub.extra_oabs : 0 })
          .eq("id", sub.office_id).in("status", ["canceled", "expired", "past_due"]).select("id"), "offices.paidAfterCancel") as { id: string }[] | null;
        if (reativado?.length) await enforceOabLimit(sb, sub.office_id, normalizePlan(sub.plan), allowsExtraOabs(sub.plan) ? sub.extra_oabs : 0);
        await qualifyReferral(sub.office_id);
        return "cancelada: ciclo pago antes do cancelamento vale até o fim";
      }
    }
    await recordBillingIssue(sb, { kind: "pago_apos_cancelamento", ref: inv.id, officeId: sub.office_id, subscriptionId: sub.id,
      amountCents: inv.amount_paid, expectedCents: sub.amount_cents, detail: `Fatura ${inv.id} paga depois do cancelamento da assinatura. Ativar ou estornar.` });
    return "pagamento após cancelamento: revisar";
  }
  if (inv.amount_paid !== sub.amount_cents) {
    await recordBillingIssue(sb, { kind: "valor_divergente", ref: inv.id, officeId: sub.office_id, subscriptionId: sub.id,
      amountCents: inv.amount_paid, expectedCents: sub.amount_cents, detail: `Fatura ${inv.id} com valor diferente do contratado.` });
    return "valor divergente";
  }
  let end = maxISO(sub.current_period_end, invoicePeriodEnd(inv) ?? addCycle(new Date(), parseCycle(sub.billing_cycle)).toISOString());
  // Troca do mensal para o anual: o ano pago agora começa no fim do mês que já estava pago (bonus_ate, gravado
  // só pelo nosso servidor nos metadados). A próxima cobrança na Stripe é adiada para essa data.
  if (inv.billing_reason === "subscription_create") {
    const bonus = (await getSubscription(stSubId)).metadata?.bonus_ate;
    if (bonus && Number.isFinite(Date.parse(bonus)) && Date.parse(bonus) > Date.parse(end)) {
      try {
        await postponeSubscriptionBilling(stSubId, bonus);
        end = new Date(Date.parse(bonus)).toISOString();
      } catch (e) {
        console.error("stripe: adiar a renovação do anual (dias do mês já pago)", stSubId, (e as Error).message);
        await recordBillingIssue(sb, { kind: "bonus_anual_pendente", ref: inv.id, officeId: sub.office_id, subscriptionId: sub.id, amountCents: inv.amount_paid,
          detail: `Troca para o anual paga, mas a próxima cobrança não foi adiada para ${bonus.slice(0, 10)} (dias do mês já pago). Adiar no painel da Stripe.` });
      }
    }
  }
  must(await sb.from("subscriptions").update({ status: "active", current_period_end: end, updated_at: nowISO() }).eq("id", sub.id), "subscriptions.activate");
  await activateOffice(sb, sub);
  await cancelOtherSubs(sb, sub.office_id, sub.id);
  await qualifyReferral(sub.office_id);
  return "ativado";
}

/** Assinatura encerrada na Stripe (cancelada por nós, pelo painel ou depois das novas tentativas). */
export async function onSubscriptionDeleted(sb: SB, stSubId: string): Promise<string> {
  const s = await getSubscription(stSubId);
  if (s.status !== "canceled" && s.status !== "incomplete_expired") return `assinatura ${s.status}`;
  const sub = await subPorStripe(sb, stSubId);
  if (!sub) return "assinatura desconhecida";
  if (sub.status !== "canceled") {
    const t = nowISO();
    // Quem nunca pagou (pending/future/trialing) fica sem período; as pagas mantêm o fim do período pago.
    const neverPaid = sub.status === "pending" || sub.status === "future" || sub.status === "trialing";
    must(await sb.from("subscriptions").update({ status: "canceled", canceled_at: t, updated_at: t, ...(neverPaid ? { current_period_end: null } : {}) })
      .eq("id", sub.id), "subscriptions.canceled");
  }
  await enforceBillingAccess(sb, [sub.office_id]);
  return "cancelada";
}

async function pagamentoPorPi(sb: SB, piId: string | null | undefined) {
  if (!piId) return null;
  return must(await sb.from("payments").select(PAY_COLS).eq("stripe_payment_intent_id", piId).maybeSingle(), "payments.byPi") as LocalPay | null;
}

/**
 * Estorno parcial: não muda o pagamento nem a assinatura (o período continua pago), só fica registrado no
 * activity_log (visível em /admin/atividade). Um registro por valor estornado acumulado da cobrança (reenvio do
 * mesmo evento não duplica). Falha ao registrar não lança (o efeito é só informativo).
 */
async function registrarEstornoParcial(sb: SB, ch: { id: string; payment_intent?: string | null; amount_refunded?: number; amount?: number }, row: LocalPay | null) {
  try {
    const acao = "billing.partial_refund";
    const { data: ja, error: jErr } = await sb.from("activity_log").select("meta").eq("action", acao).eq("entity_id", ch.id);
    if (jErr) { console.error("stripe: estorno parcial (consulta)", jErr.message); return; }
    if (((ja ?? []) as { meta: { amount_refunded?: number } | null }[]).some((r) => r.meta?.amount_refunded === (ch.amount_refunded ?? null))) return;
    const { error } = await sb.from("activity_log").insert({
      office_id: row?.office_id ?? null, user_id: null, action: acao, entity: "charge", entity_id: ch.id,
      meta: { payment_id: row?.id ?? null, subscription_id: row?.subscription_id ?? null, payment_intent: ch.payment_intent ?? null,
        amount_refunded: ch.amount_refunded ?? null, amount: ch.amount ?? row?.amount_cents ?? null },
    });
    if (error) console.error("stripe: estorno parcial (registro)", error.message);
  } catch (e) {
    console.error("stripe: estorno parcial", ch.id, (e as Error).message);
  }
}

/** Estorno total feito na Stripe (pelo painel ou pelo suporte): só marca o pagamento. Parcial: só registra. */
export async function onChargeRefunded(sb: SB, chargeId: string): Promise<string> {
  const ch = await getCharge(chargeId);
  if (!ch.refunded) {
    await registrarEstornoParcial(sb, ch, await pagamentoPorPi(sb, ch.payment_intent));
    return "estorno parcial";
  }
  const row = await pagamentoPorPi(sb, ch.payment_intent);
  if (!row) return "cobrança desconhecida";
  must(await sb.from("payments").update({ status: "refunded", stripe_charge_id: ch.id }).eq("id", row.id), "payments.refunded");
  return "refunded";
}

/** Contestação (chargeback): o período deixa de estar pago e não há carência. */
export async function onDispute(sb: SB, disputeId: string): Promise<string> {
  const d = await getDispute(disputeId);
  const piId = d.payment_intent ?? (await getCharge(d.charge)).payment_intent ?? null;
  const row = await pagamentoPorPi(sb, piId);
  if (!row) return "cobrança desconhecida";
  must(await sb.from("payments").update({ status: "chargedback", stripe_charge_id: d.charge }).eq("id", row.id), "payments.dispute");
  if (row.subscription_id) {
    const t = nowISO();
    const semCarencia = new Date(Date.now() - (BILLING_GRACE_DAYS + CARD_RENEWAL_TOLERANCE_DAYS + 1) * 86_400_000).toISOString();
    must(await sb.from("subscriptions").update({ status: "past_due", current_period_end: semCarencia, updated_at: t })
      .eq("id", row.subscription_id).in("status", ["active", "paid", "past_due"]), "subscriptions.chargeback");
    if (row.office_id) {
      must(await sb.from("offices").update({ status: "past_due" }).eq("id", row.office_id).eq("status", "active"), "offices.chargeback");
      await enforceBillingAccess(sb, [row.office_id]);
    }
  }
  return "chargedback";
}

/** Processa um evento da Stripe pelo tipo e id do objeto. */
export async function handleStripeEvent(sb: SB, type: string, objId: string): Promise<string> {
  if (!objId) return "evento sem objeto";
  switch (type) {
    case "invoice.paid": return onInvoice(sb, objId, "paid");
    case "invoice.payment_failed": return onInvoice(sb, objId, "failed");
    case "customer.subscription.deleted": return onSubscriptionDeleted(sb, objId);
    // Tentativa abandonada no 3DS: a Stripe a expira em ~23 h (incomplete_expired) com um "updated".
    case "customer.subscription.updated": return onSubscriptionDeleted(sb, objId);
    case "charge.refunded": return onChargeRefunded(sb, objId);
    case "charge.dispute.created": return onDispute(sb, objId);
    default: return "ignorado";
  }
}
