"use server";
/**
 * Escritório › Plano: cancelar e reativar a assinatura pelo próprio painel.
 * Só sócios (titular ou sócio-administrador) com a permissão "plano.gerenciar".
 * Idempotentes: clicar duas vezes não cancela nem cria nada em dobro. Nunca lançam.
 */
import { revalidatePath } from "next/cache";
import { requireOffice, logActivity } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { can } from "@/lib/permissions";
import {
  cancelSubscription, getSubscription, cancelPendingPixPayments, enforceBillingAccess, createCardSubscription,
  isPagarmeConfigured, PagarmeError,
} from "@/lib/pagarme";
import {
  LIVE_SUB_STATUSES, cancellationOutcome, cancellationMessage, reactivationStart, planTotalCents, normalizePlan, allowsExtraOabs,
  brDay, ddmm, trialDates, subscriptionStartDate, MOTIVOS_CANCELAMENTO,
} from "@/lib/plans";

type R = { ok: true; message?: string } | { ok: false; error: string; needCheckout?: boolean };
const fail = (error: string, extra: { needCheckout?: boolean } = {}): R => ({ ok: false, error, ...extra });


type SubRow = {
  id: string; status: string; plan: string; extra_oabs: number; payment_method: string | null;
  pagarme_subscription_id: string | null; pagarme_customer_id: string | null; pagarme_card_id: string | null;
  card_brand: string | null; card_last4: string | null;
  current_period_end: string | null; trial_ends_at: string | null; canceled_at: string | null; created_at: string;
};
const COLS = "id, status, plan, extra_oabs, payment_method, pagarme_subscription_id, pagarme_customer_id, pagarme_card_id, card_brand, card_last4, current_period_end, trial_ends_at, canceled_at, created_at";

async function sociosCtx() {
  const ctx = await requireOffice();
  if (ctx.preview) return { error: PREVIEW_BLOCKED_MSG } as const;
  if ((ctx.role !== "owner" && ctx.role !== "admin") || !(await can(ctx, "plano.gerenciar"))) {
    return { error: "Só sócios que gerenciam o plano podem fazer isso." } as const;
  }
  return { ctx } as const;
}

/**
 * Cancela a assinatura:
 *  - no teste: cancela no Pagar.me (sem cobrança) e o acesso segue até o fim do teste;
 *  - com período pago: cancela no Pagar.me agora (sem novas cobranças) e o acesso segue até o fim do período;
 *  - com pagamento pendente e sem período vigente: modo leitura agora.
 */
export async function cancelarAssinaturaAction(motivo?: string): Promise<R> {
  try {
    const g = await sociosCtx();
    if ("error" in g) return fail(g.error!);
    const { ctx } = g;
    const reason = (MOTIVOS_CANCELAMENTO as readonly string[]).includes(String(motivo)) ? String(motivo) : null;
    const admin = createAdminClient();
    const { data, error } = await admin.from("subscriptions").select(COLS).eq("office_id", ctx.office.id).order("created_at", { ascending: false });
    if (error) return fail("Não foi possível consultar a assinatura. Tente de novo.");
    const subs = (data ?? []) as SubRow[];
    const live = subs.filter((s) => (LIVE_SUB_STATUSES as readonly string[]).includes(s.status));
    const outcome = cancellationOutcome({ officeStatus: ctx.office.status, trialEndsAt: ctx.office.trial_ends_at, subs });
    // Idempotente: já cancelada (ex.: clique duplo) não é erro.
    if (!live.length) return { ok: true, message: "A assinatura já estava cancelada." };

    for (const s of live) {
      if (s.pagarme_subscription_id) {
        try { await cancelSubscription(s.pagarme_subscription_id); }
        catch (e) {
          // Já cancelada no Pagar.me (ex.: o webhook ainda não chegou): segue com o registro local.
          const ja = await getSubscription(s.pagarme_subscription_id)
            .then((r) => r.status === "canceled", (err) => err instanceof PagarmeError && err.status === 404);
          if (!ja) {
            console.error("cancelarAssinatura: Pagar.me", s.id, (e as Error).message);
            const st = e instanceof PagarmeError ? e.status : -1;
            return fail(st === 401 || st === 403
              ? "Pagamento não configurado neste ambiente. Fale com o suporte para cancelar."
              : "O Pagar.me não confirmou o cancelamento agora. Nada foi alterado. Tente de novo em alguns minutos ou fale com o suporte.");
          }
        }
      } else {
        await cancelPendingPixPayments(admin, s.id); // QR Pix em aberto deixa de valer
      }
      // Período pago fica como está (acesso até o fim dele). Tentativa nunca paga e teste não têm período pago.
      const t = new Date().toISOString();
      const neverPaid = s.status === "pending" || s.status === "future" || s.status === "trialing";
      const { error: upErr } = await admin.from("subscriptions")
        .update({ status: "canceled", canceled_at: t, updated_at: t, ...(neverPaid ? { current_period_end: null } : {}) })
        .eq("id", s.id).in("status", [...LIVE_SUB_STATUSES]);
      if (upErr) return fail("O cancelamento foi feito no Pagar.me, mas não foi registrado aqui. Tente de novo para concluir.");
    }
    // Sem período pago vigente (pagamento pendente), o modo leitura começa agora.
    if (outcome.kind === "due" || outcome.kind === "paid") {
      try { await enforceBillingAccess(admin, [ctx.office.id]); }
      catch (e) { console.error("cancelarAssinatura: acesso", (e as Error).message); }
    }
    await logActivity(ctx.office.id, ctx.user.id, "subscription.canceled", "subscription", live.map((s) => s.id).join(","), {
      motivo: reason, quando: outcome.kind, acesso_ate: "accessUntil" in outcome ? outcome.accessUntil : null, por: "painel",
    });
    revalidatePath("/app", "layout");
    return { ok: true, message: cancellationMessage(outcome) };
  } catch (e) {
    const digest = (e as { digest?: unknown } | null)?.digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
    console.error("cancelarAssinatura", (e as Error).message);
    return fail("Não foi possível cancelar agora. Tente de novo em alguns minutos.");
  }
}

/**
 * Reativa a assinatura cancelada, sem cobrança em dobro:
 *  - ainda no teste: nova assinatura no mesmo cartão com a 1ª cobrança no fim do teste;
 *  - ainda no período pago: nova assinatura com a 1ª cobrança no fim do período (cartão: start_at; Pix: o cron
 *    gera o Pix 3 dias antes do vencimento, como numa renovação);
 *  - sem período vigente: needCheckout (assinar de novo, com cobrança agora, no formulário do plano).
 */
export async function reativarAssinaturaAction(): Promise<R> {
  try {
    const g = await sociosCtx();
    if ("error" in g) return fail(g.error!);
    const { ctx } = g;
    const admin = createAdminClient();
    const { data, error } = await admin.from("subscriptions").select(COLS).eq("office_id", ctx.office.id).order("created_at", { ascending: false });
    if (error) return fail("Não foi possível consultar a assinatura. Tente de novo.");
    const subs = (data ?? []) as SubRow[];
    if (subs.some((s) => (LIVE_SUB_STATUSES as readonly string[]).includes(s.status))) return { ok: true, message: "A assinatura já está ativa." };
    const last = subs.find((s) => s.status === "canceled");
    if (!last) return fail("Não há assinatura cancelada para reativar. Escolha um plano abaixo.", { needCheckout: true });
    const when = reactivationStart({ officeStatus: ctx.office.status, trialEndsAt: ctx.office.trial_ends_at, subs });
    if (when.kind === "now") return fail("O período já terminou. Escolha o plano e a forma de pagamento abaixo para assinar de novo.", { needCheckout: true });

    const plan = normalizePlan(last.plan);
    const extra = allowsExtraOabs(plan) ? last.extra_oabs : 0;
    const amount = planTotalCents(plan, extra);
    const base = {
      office_id: ctx.office.id, pagarme_customer_id: last.pagarme_customer_id, plan, extra_oabs: extra, amount_cents: amount,
      card_brand: last.card_brand, card_last4: last.card_last4,
    };

    // Pix (só fora do teste): sem assinatura no Pagar.me; o período volta a valer e o cron gera o próximo Pix.
    if (last.payment_method === "pix" || !last.pagarme_card_id || !last.pagarme_customer_id) {
      if (when.kind !== "paid" || last.payment_method !== "pix" || !last.pagarme_customer_id) {
        return fail("Para reativar, cadastre o cartão de novo abaixo.", { needCheckout: true });
      }
      const { error: insErr } = await admin.from("subscriptions").insert({
        ...base, payment_method: "pix", status: "active", current_period_end: when.startAt,
      });
      if (insErr) return fail("Não foi possível reativar agora. Tente de novo.");
      await logActivity(ctx.office.id, ctx.user.id, "subscription.reactivated", "subscription", last.id, { plan, method: "pix", start_at: when.startAt });
      revalidatePath("/app", "layout");
      return { ok: true, message: `Assinatura reativada. O próximo Pix vence em ${ddmm(brDay(when.startAt))}.` };
    }

    if (!isPagarmeConfigured()) return fail("Pagamento ainda não configurado. Fale com o suporte.");
    let sub: Awaited<ReturnType<typeof createCardSubscription>>;
    try {
      sub = await createCardSubscription({
        customerId: last.pagarme_customer_id, cardId: last.pagarme_card_id, plan, extraOabs: extra, officeId: ctx.office.id, startAt: when.startAt,
        // Chave própria de cada reativação (a linha cancelada muda a cada ciclo cancelar/reativar): nunca reaproveita
        // a resposta guardada da assinatura cancelada; clique duplo no mesmo minuto devolve a mesma assinatura nova.
        idempotencyKey: `react-${last.id}-${new Date().toISOString().slice(0, 16)}`,
      });
    } catch (e) {
      console.error("reativarAssinatura: Pagar.me", (e as Error).message);
      const st = e instanceof PagarmeError ? e.status : -1;
      if (st === 400 || st === 422) return fail("O cartão salvo não foi aceito. Cadastre o cartão de novo abaixo.", { needCheckout: true });
      return fail("O Pagar.me não respondeu agora. Tente de novo em alguns minutos.");
    }
    if (sub.status === "failed" || sub.status === "canceled") return fail("O cartão salvo foi recusado. Cadastre outro cartão abaixo.", { needCheckout: true });
    const row = when.kind === "trial"
      ? { status: "trialing", trial_ends_at: when.startAt, current_period_end: null }
      // Período já pago: a nova assinatura começa "ativa" até o fim dele; a 1ª fatura (no start_at) estende o período.
      : { status: "active", current_period_end: when.startAt };
    const { error: insErr } = await admin.from("subscriptions").insert({
      ...base, pagarme_subscription_id: sub.id, pagarme_card_id: last.pagarme_card_id, payment_method: "credit_card", ...row,
    });
    if (insErr) {
      if (insErr.code === "23505") {
        // Clique duplo: a outra requisição já gravou ESTA assinatura, e ela está viva.
        const { data: mesma } = await admin.from("subscriptions").select("id, status").eq("pagarme_subscription_id", sub.id).maybeSingle();
        if (mesma && (LIVE_SUB_STATUSES as readonly string[]).includes(String(mesma.status))) return { ok: true, message: "A assinatura já está ativa." };
        if (mesma) {
          console.error("reativarAssinatura: Pagar.me devolveu uma assinatura já cancelada", sub.id);
          return fail("Não foi possível reativar agora. Nenhuma cobrança foi agendada. Tente de novo em alguns minutos.");
        }
      }
      try { await cancelSubscription(sub.id); } catch (e) { console.error("reativarAssinatura: desfazer", sub.id, (e as Error).message); }
      if (insErr.code === "23505") {
        // Outra reativação (outra aba) gravou uma assinatura viva antes desta: vale a dela.
        const { data: viva } = await admin.from("subscriptions").select("id").eq("office_id", ctx.office.id).in("status", [...LIVE_SUB_STATUSES]).limit(1);
        if (viva?.length) return { ok: true, message: "A assinatura já está ativa." };
      }
      return fail("Não foi possível reativar agora. Nenhuma cobrança foi agendada. Tente de novo.");
    }
    await logActivity(ctx.office.id, ctx.user.id, "subscription.reactivated", "subscription", sub.id, { plan, method: "card", start_at: when.startAt, quando: when.kind });
    revalidatePath("/app", "layout");
    const dia = when.kind === "trial" ? trialDates(when.startAt).chargeDay : subscriptionStartDate(when.startAt);
    return { ok: true, message: `Assinatura reativada. A próxima cobrança, de ${(amount / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}, será em ${ddmm(dia)}.` };
  } catch (e) {
    const digest = (e as { digest?: unknown } | null)?.digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
    console.error("reativarAssinatura", (e as Error).message);
    return fail("Não foi possível reativar agora. Tente de novo em alguns minutos.");
  }
}
