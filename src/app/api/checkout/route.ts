import { NextResponse, after } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { requireOffice, logActivity } from "@/lib/auth";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { can } from "@/lib/permissions";
import { rateLimitKey, sameOrigin } from "@/lib/security";
import { enforceOabLimit } from "@/lib/billing";
import {
  createCustomer, createCardSubscription, createPixOrder, cancelSubscription, cancelPendingPixPayments, cancelCharge, getSubscription,
  createCustomerCard, preauthorizeCard, cardPreauthEnabled, cardTrialKey,
  isPagarmeConfigured, PagarmeError,
} from "@/lib/pagarme";
import {
  planTotalCents, subscriptionGrantsAccess, UFS, LIVE_SUB_STATUSES, PLAN_CODES, parsePlan, normalizePlan, allowsExtraOabs,
  trialEndsAtFrom, reactivationStart, brDay, subscriptionStartDate, ddmm, brl, PLANS, type PlanCode,
} from "@/lib/plans";
import { isValidCPF, isValidCNPJ } from "@/lib/doc";
import { trialKeys } from "@/lib/oab";

export const runtime = "nodejs";
// O início do teste busca as publicações dos últimos 30 dias em segundo plano (after).
export const maxDuration = 300;

const schema = z.object({
  // Aceita os códigos antigos (mesa, sala, andar, sede) de links e telas abertas antes da troca de nomes.
  plan: z.preprocess((v) => parsePlan(v) ?? v, z.enum(PLAN_CODES as [PlanCode, ...PlanCode[]], { errorMap: () => ({ message: "Escolha um plano válido." }) })),
  extraOabs: z.number({ invalid_type_error: "Informe a quantidade de OABs adicionais." })
    .int("Informe um número inteiro de OABs adicionais.").min(0, "OABs adicionais não podem ser negativas.").max(90, "No máximo 90 OABs adicionais.").default(0),
  method: z.enum(["credit_card", "pix"], { errorMap: () => ({ message: "Escolha cartão ou Pix." }) }),
  /** true: começa o teste grátis com o cartão (1ª cobrança no fim do teste). Só cartão. */
  trial: z.boolean().optional().default(false),
  document: z.string({ required_error: "Informe o CPF ou CNPJ do pagador.", invalid_type_error: "Informe o CPF ou CNPJ do pagador." })
    .refine((d) => (/^\d{11}$/.test(d) ? isValidCPF(d) : /^\d{14}$/.test(d) ? isValidCNPJ(d) : false), "CPF ou CNPJ inválido. Confira os números."),
  cardToken: z.string().startsWith("token_", "Cartão inválido. Digite os dados de novo.").max(100, "Cartão inválido. Digite os dados de novo.").optional(),
  address: z.object({
    line_1: z.string({ required_error: "Informe o endereço (rua e número)." }).trim().min(3, "Informe o endereço (rua e número).").max(200, "Endereço muito longo."),
    zip_code: z.string({ required_error: "Informe o CEP." }).regex(/^\d{8}$/, "CEP inválido: digite os 8 números."),
    city: z.string({ required_error: "Informe a cidade." }).trim().min(2, "Informe a cidade.").max(80, "Nome da cidade muito longo."),
    state: z.enum(UFS, { errorMap: () => ({ message: "Escolha a UF." }) }),
  }, { required_error: "Informe o endereço de cobrança.", invalid_type_error: "Informe o endereço de cobrança." }),
}, { invalid_type_error: "Dados inválidos." });

type SubRow = {
  id: string; status: string; plan: string; extra_oabs: number; payment_method: string | null;
  pagarme_subscription_id: string | null; pagarme_customer_id: string | null;
  current_period_end: string | null; created_at: string; updated_at: string | null;
};
type SB = ReturnType<typeof createAdminClient>;

const json = (body: unknown, status = 200) => NextResponse.json(body, { status });

/** Mensagem para o usuário conforme a falha do Pagar.me (não culpa os dados quando o problema é nosso ou da rede). */
function pagarmeFailure(e: unknown) {
  const st = e instanceof PagarmeError ? e.status : -1;
  if (st === 401 || st === 403) return json({ error: "Pagamento ainda não configurado. Fale com o suporte." }, 503);
  if (st === 400 || st === 422) return json({ error: "O Pagar.me recusou os dados. Confira CPF/CNPJ, endereço e cartão." }, 400);
  return json({ error: "O Pagar.me não respondeu agora. Tente de novo em alguns minutos." }, 502);
}

/**
 * Cancela as tentativas em aberto que esta nova assinatura substitui (pendentes, futuras e, no teste, a do teste).
 * Devolve uma resposta de erro se alguma não puder ser cancelada no Pagar.me (para não cobrar em dobro).
 */
async function cancelOpenAttempts(sb: SB, subs: SubRow[], statuses: string[]) {
  for (const s of subs.filter((x) => statuses.includes(x.status))) {
    if (s.pagarme_subscription_id) {
      try { await cancelSubscription(s.pagarme_subscription_id); }
      catch (e) {
        // Já cancelada (ou inexistente) no Pagar.me: segue. Qualquer outra falha bloqueia, para não cobrar em dobro.
        const gone = await getSubscription(s.pagarme_subscription_id)
          .then((r) => r.status === "canceled", (err) => err instanceof PagarmeError && err.status === 404);
        if (!gone) {
          console.error("checkout: cancelar tentativa anterior", s.id, (e as Error).message);
          return json({ error: "Não foi possível cancelar a tentativa de pagamento anterior. Tente de novo em instantes." }, 502);
        }
      }
    } else {
      await cancelPendingPixPayments(sb, s.id);
    }
    const t = new Date().toISOString();
    // Tentativa nunca paga: sem período, para a cancelada não contar como acesso pago.
    await sb.from("subscriptions").update({ status: "canceled", canceled_at: t, updated_at: t, current_period_end: null }).eq("id", s.id).in("status", statuses);
  }
  return null;
}

/** Chaves do registro de testes já usadas por OUTRO escritório. */
async function keysUsedElsewhere(sb: SB, keys: string[], officeId: string) {
  if (!keys.length) return [] as string[];
  const { data, error } = await sb.from("trial_registry").select("key, office_id").in("key", keys);
  if (error) throw new Error(`trial_registry: ${error.message}`);
  return ((data ?? []) as { key: string; office_id: string | null }[]).filter((r) => r.office_id !== officeId).map((r) => r.key);
}

/**
 * Assinar, trocar de plano ou começar o teste grátis com cartão: só sócio/admin do escritório.
 * O número do cartão nunca chega aqui (só o token gerado no navegador pelo Pagar.me).
 */
export async function POST(req: Request) {
  if (!(await sameOrigin())) return json({ error: "Origem inválida." }, 403);
  const ctx = await requireOffice();
  if (ctx.preview) return json({ error: PREVIEW_BLOCKED_MSG }, 403);
  // Mesma regra de cancelar/reativar (Escritório › Plano): sócio com a permissão de gerenciar o plano.
  if ((ctx.role !== "owner" && ctx.role !== "admin") || !(await can(ctx, "plano.gerenciar"))) {
    return json({ error: "Só sócios que gerenciam o plano podem assinar ou trocar de plano." }, 403);
  }
  // E2E-53: sem chaves no servidor não há o que o usuário corrigir.
  if (!isPagarmeConfigured()) return json({ error: "Pagamento ainda não configurado. Fale com o suporte." }, 503);
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: p.error.issues[0]?.message ?? "Dados inválidos." }, 400);
  if (p.data.method === "credit_card" && !p.data.cardToken) return json({ error: "Cartão não informado." }, 400);
  if (p.data.trial && p.data.method !== "credit_card") return json({ error: "O teste grátis é só com cartão. No Pix, a assinatura começa com o pagamento." }, 400);

  // A27: limite de tentativas (teste de cartões roubados, pedidos em massa). Fail-closed: se o limitador falhar, bloqueia.
  const limites = p.data.method === "credit_card"
    ? [rateLimitKey("checkout-card-user", ctx.user.id, 6, 3600, { failClosed: true }), rateLimitKey("checkout-card-office", ctx.office.id, 12, 86_400, { failClosed: true })]
    : [rateLimitKey("checkout-pix-office", ctx.office.id, 20, 3600, { failClosed: true })];
  if ((await Promise.all(limites)).some((ok) => !ok)) {
    return json({ error: "Muitas tentativas de pagamento. Aguarde um pouco e tente de novo." }, 429);
  }

  const sb = createAdminClient();
  const officeId = ctx.office.id;
  const plan = p.data.plan;
  const extra = allowsExtraOabs(plan) ? p.data.extraOabs : 0;
  const amount = planTotalCents(plan, extra);
  const now = Date.now();

  // Teste grátis: só para o escritório em teste (reservado no cadastro) que ainda não acabou.
  const trialEnd = ctx.office.trial_ends_at ? Date.parse(ctx.office.trial_ends_at) : NaN;
  if (p.data.trial && !(ctx.office.status === "trialing" && (!Number.isFinite(trialEnd) || trialEnd > now))) {
    return json({ error: "O teste grátis deste escritório já foi usado. Assine com a cobrança começando hoje." }, 409);
  }

  // P1-4: o CPF/CNPJ do pagador barra um novo teste grátis (chave "doc:" em hash, como no onboarding).
  const docKeys = trialKeys({ email: ctx.user.email ?? "", uf: "", numero: "", documento: p.data.document }).claim.filter((k) => k.startsWith("doc:"));
  if (p.data.trial) {
    try {
      if ((await keysUsedElsewhere(sb, docKeys, officeId)).length) {
        return json({ error: "Este CPF/CNPJ já teve um teste grátis. Assine com a cobrança começando hoje.", code: "trial_used" }, 409);
      }
    } catch (e) {
      console.error("checkout: teste", (e as Error).message);
      return json({ error: "Não foi possível conferir o teste grátis agora. Tente de novo em instantes." }, 500);
    }
  }
  if (docKeys.length) {
    const { error: trErr } = await sb.from("trial_registry")
      .upsert(docKeys.map((key) => ({ key, office_id: officeId })), { onConflict: "key", ignoreDuplicates: true });
    if (trErr) console.error("checkout: trial_registry", trErr.message);
  }

  const { data: subsData, error: subsErr } = await sb.from("subscriptions")
    .select("id, status, plan, extra_oabs, payment_method, pagarme_subscription_id, pagarme_customer_id, current_period_end, created_at, updated_at")
    .eq("office_id", officeId).order("created_at", { ascending: false });
  if (subsErr) return json({ error: "Não foi possível consultar sua assinatura. Tente de novo." }, 500);
  const subs = (subsData ?? []) as SubRow[];
  const live = subs.filter((s) => (LIVE_SUB_STATUSES as readonly string[]).includes(s.status));

  // Mesmo plano já pago e vigente: nada a assinar (E2E-53 / P1-11).
  const samePaid = live.find((s) => (s.status === "active" || s.status === "paid") && normalizePlan(s.plan) === plan && s.extra_oabs === extra && subscriptionGrantsAccess(s));
  if (ctx.office.status === "active" && samePaid) return json({ error: "Este plano já está ativo no seu escritório." }, 409);

  // P1-11: Pix igual ainda válido → reaproveita o mesmo QR em vez de abrir outra assinatura.
  if (p.data.method === "pix") {
    const pend = live.find((s) => s.status === "pending" && s.payment_method === "pix" && normalizePlan(s.plan) === plan && s.extra_oabs === extra);
    if (pend) {
      const { data: pay } = await sb.from("payments").select("pix_qr_code, pix_qr_code_url, pix_expires_at")
        .eq("subscription_id", pend.id).eq("method", "pix").in("status", ["pending", "waiting_payment"])
        .gt("pix_expires_at", new Date(Date.now() + 10 * 60_000).toISOString())
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (pay?.pix_qr_code) return json({ ok: true, reused: true, pix: { qrCode: pay.pix_qr_code, qrCodeUrl: pay.pix_qr_code_url, expiresAt: pay.pix_expires_at } });
    }
  }

  let customerId = subs.find((s) => s.pagarme_customer_id)?.pagarme_customer_id ?? null;
  try {
    customerId ??= (await createCustomer({
      name: ctx.profile?.full_name ?? ctx.office.name, email: ctx.user.email!, document: p.data.document,
      phone: ctx.profile?.phone ?? "11999999999", address: p.data.address,
    }, officeId)).id;
  } catch (e) {
    console.error("checkout: cliente", (e as Error).message);
    return pagarmeFailure(e);
  }

  /* ---------- Teste grátis com cartão ---------- */
  if (p.data.trial) {
    // Clique duplo / duas abas: um teste com cartão acabou de ser criado (menos de 2 minutos) → devolve o mesmo, sem refazer.
    const recente = live.find((s) => s.status === "trialing" && Date.now() - Date.parse(s.created_at) < 120_000);
    if (recente) return json({ ok: true, status: "trialing", trialEndsAt: ctx.office.trial_ends_at ?? trialEndsAtFrom(now).toISOString() });
    // 1) Cartão salvo no cliente (o token vale uma vez; o card_id serve para validar e para a assinatura).
    let card: Awaited<ReturnType<typeof createCustomerCard>>;
    try {
      card = await createCustomerCard({ customerId, cardToken: p.data.cardToken!, billingAddress: p.data.address });
    } catch (e) {
      console.error("checkout: salvar cartão", (e as Error).message);
      const st = e instanceof PagarmeError ? e.status : -1;
      if (st === 400 || st === 422) return json({ error: "Cartão recusado. Confira número, validade e CVV ou use outro cartão. O teste não foi iniciado." }, 402);
      return pagarmeFailure(e);
    }
    // 2) Anti-abuso: um teste por cartão. A chave é reservada AGORA (inserção atômica), antes da validação e da
    //    assinatura: dois escritórios com o mesmo cartão ao mesmo tempo não passam os dois. Sem teste, a reserva sai.
    const cardKey = cardTrialKey(card);
    let cardReserved = false;
    const releaseCard = async () => {
      if (!cardReserved || !cardKey) return;
      const { error: delErr } = await sb.from("trial_registry").delete().eq("key", cardKey).eq("office_id", officeId);
      if (delErr) console.error("checkout: liberar reserva do cartão", delErr.message);
    };
    const usedMsg = () => json({ error: "Este cartão já foi usado em um teste grátis. Use outro cartão ou assine com a cobrança começando hoje.", code: "trial_used" }, 409);
    try {
      if (cardKey) {
        if ((await keysUsedElsewhere(sb, [cardKey], officeId)).length) return usedMsg();
        const { data: ins, error: resErr } = await sb.from("trial_registry")
          .upsert([{ key: cardKey, office_id: officeId }], { onConflict: "key", ignoreDuplicates: true }).select("key");
        if (resErr) throw new Error(`trial_registry: ${resErr.message}`);
        if (ins?.length) cardReserved = true;
        // Não inseriu: a chave já existia (deste escritório, de antes) ou outra requisição levou agora.
        else if ((await keysUsedElsewhere(sb, [cardKey], officeId)).length) return usedMsg();
      }
    } catch (e) {
      console.error("checkout: teste (cartão)", (e as Error).message);
      return json({ error: "Não foi possível conferir o teste grátis agora. Tente de novo em instantes." }, 500);
    }
    // 3) Validação de R$ 1,00 sem captura (PAGARME_CARD_PREAUTH=0 desliga).
    if (cardPreauthEnabled()) {
      try {
        const auth = await preauthorizeCard({ customerId, cardId: card.id, officeId, attemptKey: `${card.id}-${new Date(now).toISOString().slice(0, 16)}` });
        if (!auth.ok) {
          await releaseCard();
          await logActivity(officeId, ctx.user.id, "trial.card_declined", "office", officeId, { status: auth.status });
          return json({ error: "O banco não autorizou o cartão. Confira os dados ou use outro cartão. O teste não foi iniciado." }, 402);
        }
      } catch (e) {
        console.error("checkout: validação do cartão", (e as Error).message);
        await releaseCard();
        const st = e instanceof PagarmeError ? e.status : -1;
        if (st === 400 || st === 422) return json({ error: "O banco não autorizou o cartão. Confira os dados ou use outro cartão. O teste não foi iniciado." }, 402);
        return pagarmeFailure(e);
      }
    }
    // 4) Assinatura com a 1ª cobrança no fim do teste (start_at). O teste começa agora se ainda não tinha começado.
    //    Na troca de cartão ou de plano, a nova é criada ANTES de cancelar a anterior: se o Pagar.me falhar aqui,
    //    o escritório continua com a assinatura do teste que já tinha.
    const startsNow = !Number.isFinite(trialEnd);
    const endsAt = startsNow ? trialEndsAtFrom(now) : new Date(trialEnd);
    let sub: Awaited<ReturnType<typeof createCardSubscription>>;
    try {
      sub = await createCardSubscription({ customerId, cardId: card.id, plan, extraOabs: extra, officeId, startAt: endsAt });
    } catch (e) {
      console.error("checkout: assinatura do teste", (e as Error).message);
      await releaseCard();
      return pagarmeFailure(e);
    }
    if (sub.status === "failed" || sub.status === "canceled") {
      await releaseCard();
      return json({ error: "Cartão recusado. Confira os dados ou use outro cartão. O teste não foi iniciado." }, 402);
    }
    // 5) Só agora a assinatura anterior do teste (e tentativas pendentes) sai. Se não sair, desfaz a nova (sem cobrança em dobro).
    const blocked = await cancelOpenAttempts(sb, live, ["pending", "future", "trialing"]);
    if (blocked) {
      try { await cancelSubscription(sub.id); } catch (e) { console.error("checkout: desfazer assinatura nova do teste", sub.id, (e as Error).message); }
      await releaseCard();
      return blocked;
    }
    const { error: insErr } = await sb.from("subscriptions").insert({
      office_id: officeId, pagarme_customer_id: customerId, pagarme_subscription_id: sub.id,
      plan, extra_oabs: extra, amount_cents: amount, payment_method: "credit_card", status: "trialing",
      trial_ends_at: endsAt.toISOString(), current_period_end: null,
      pagarme_card_id: card.id, card_brand: card.brand ?? null,
      card_last4: /^\d{4}$/.test(String(card.last_four_digits ?? "")) ? card.last_four_digits : null,
    });
    if (insErr) {
      // Clique duplo: a mesma assinatura (chave de idempotência) já foi gravada pela outra requisição: não cancela.
      if (insErr.code === "23505") {
        const { data: mesma } = await sb.from("subscriptions").select("id, status, trial_ends_at").eq("pagarme_subscription_id", sub.id).maybeSingle();
        if (mesma && (LIVE_SUB_STATUSES as readonly string[]).includes(String(mesma.status))) {
          return json({ ok: true, status: "trialing", trialEndsAt: mesma.trial_ends_at ?? endsAt.toISOString() });
        }
        if (mesma) {
          console.error("checkout: Pagar.me devolveu uma assinatura já cancelada", sub.id);
          await releaseCard();
          return json({ error: "Não foi possível começar o teste agora. Nenhuma cobrança foi agendada. Tente de novo em alguns minutos." }, 409);
        }
      }
      try { await cancelSubscription(sub.id); } catch (e) { console.error("checkout: desfazer assinatura do teste", sub.id, (e as Error).message); }
      await releaseCard();
      if (insErr.code === "23505") return json({ error: "Já existe um teste com cartão em processamento. Atualize a página." }, 409);
      console.error("checkout: gravar assinatura do teste", insErr.message);
      return json({ error: "Não foi possível começar o teste. Nenhuma cobrança foi agendada. Tente de novo." }, 500);
    }
    const { error: offErr } = await sb.from("offices")
      .update({ plan, extra_oabs: extra, ...(startsNow ? { trial_ends_at: endsAt.toISOString() } : {}) })
      .eq("id", officeId).eq("status", "trialing");
    if (offErr) console.error("checkout: escritório do teste", offErr.message);
    // Troca para um plano menor no teste: só as OABs que cabem continuam monitoradas (as mais novas são pausadas).
    else await enforceOabLimit(sb, officeId, plan, extra);
    await logActivity(officeId, ctx.user.id, "trial.started", "subscription", sub.id, {
      plan, extra_oabs: extra, trial_ends_at: endsAt.toISOString(), first_charge_cents: amount, preauth: cardPreauthEnabled(), replaced: !startsNow,
    });
    if (startsNow) {
      // Busca os últimos 30 dias das OABs do escritório (o teste começou agora).
      const { data: oabs } = await sb.from("oabs").select("id").eq("office_id", officeId).eq("active", true).limit(10);
      after(async () => {
        const { syncDjen, processAiQueue } = await import("@/lib/sync");
        for (const o of (oabs ?? []) as { id: string }[]) await syncDjen("onboarding", { oabId: o.id }).catch(() => {});
        await processAiQueue(30).catch(() => {});
      });
    }
    return json({ ok: true, status: "trialing", trialEndsAt: endsAt.toISOString() });
  }

  // P1-11: tentativas anteriores ainda não pagas (pendentes) são canceladas antes de criar a nova.
  // Assinaturas ativas, em atraso ou em teste continuam até a nova ser confirmada; o webhook cancela as antigas nessa hora.
  const blocked = await cancelOpenAttempts(sb, live, ["pending", "future"]);
  if (blocked) return blocked;

  // Assinatura cancelada com período ainda pago (escritório ativo): assinar de novo NÃO cobra agora.
  // A 1ª cobrança fica para o fim do período já pago, como na reativação pelo painel (sem cobrança em dobro).
  const resume = live.length ? null : reactivationStart({ officeStatus: ctx.office.status, trialEndsAt: ctx.office.trial_ends_at, subs }, now);
  const resumeAt = resume?.kind === "paid" ? resume.startAt : null;
  const scheduledMsg = (day: string) =>
    `Assinatura reativada. A próxima cobrança, de ${brl(amount)}, será em ${ddmm(day)}${normalizePlan(ctx.office.plan) !== plan ? `, quando o plano ${PLANS[plan].name} passa a valer` : ""}.`;

  if (p.data.method === "credit_card") {
    // Cartão salvo no cliente: o card_id fica guardado e permite reativar depois sem digitar o cartão de novo.
    let card: Awaited<ReturnType<typeof createCustomerCard>>;
    try {
      card = await createCustomerCard({ customerId, cardToken: p.data.cardToken!, billingAddress: p.data.address });
    } catch (e) {
      console.error("checkout: salvar cartão", (e as Error).message);
      const st = e instanceof PagarmeError ? e.status : -1;
      if (st === 400 || st === 422) return json({ error: "Cartão recusado. Confira número, validade e CVV ou use outro cartão." }, 402);
      return pagarmeFailure(e);
    }
    let sub: Awaited<ReturnType<typeof createCardSubscription>>;
    try {
      sub = await createCardSubscription({ customerId, cardId: card.id, plan, extraOabs: extra, officeId, startAt: resumeAt });
    } catch (e) {
      console.error("checkout: assinatura cartão", (e as Error).message);
      return pagarmeFailure(e);
    }
    if (sub.status === "failed" || sub.status === "canceled") {
      return json({ error: "Cartão recusado. Confira os dados ou use outro cartão." }, 402);
    }
    // Cobrança agora: fica "pending" até o webhook confirmar a fatura paga (invoice.paid consultada na API).
    // Reativação no período pago: "active" até o fim dele; a 1ª fatura (no start_at) estende o período.
    const { error: insErr } = await sb.from("subscriptions").insert({
      office_id: officeId, pagarme_customer_id: customerId, pagarme_subscription_id: sub.id,
      plan, extra_oabs: extra, amount_cents: amount, payment_method: "credit_card",
      pagarme_card_id: card.id, card_brand: card.brand ?? null,
      card_last4: /^\d{4}$/.test(String(card.last_four_digits ?? "")) ? card.last_four_digits : null,
      // Sem período até o webhook confirmar a fatura paga: tentativa pendente não pode valer como período pago.
      ...(resumeAt ? { status: "active", current_period_end: resumeAt } : { status: "pending", current_period_end: null }),
    });
    if (insErr) {
      // Clique duplo com o mesmo token: a mesma assinatura (idempotente) já foi gravada pela outra requisição.
      if (insErr.code === "23505") {
        const { data: mesma } = await sb.from("subscriptions").select("id, status").eq("pagarme_subscription_id", sub.id).maybeSingle();
        if (mesma && (LIVE_SUB_STATUSES as readonly string[]).includes(String(mesma.status))) {
          return resumeAt
            ? json({ ok: true, status: "scheduled", message: scheduledMsg(subscriptionStartDate(resumeAt)) })
            : json({ ok: true, status: "pending" });
        }
        // Outra tentativa de cartão (outra aba/outro cartão) já está em andamento: desfaz esta para não cobrar duas vezes.
        try { await cancelSubscription(sub.id); } catch (e) { console.error("checkout: desfazer assinatura duplicada", sub.id, (e as Error).message); }
        return json({ error: "Já existe um pagamento com cartão em processamento. Aguarde alguns minutos antes de tentar de novo." }, 409);
      }
      console.error("checkout: gravar assinatura", insErr.message);
      try { await cancelSubscription(sub.id); } catch (e) { console.error("checkout: desfazer assinatura", sub.id, (e as Error).message); }
      return json({ error: "Não foi possível concluir a assinatura. Nenhuma cobrança foi mantida. Tente de novo." }, 500);
    }
    await logActivity(officeId, ctx.user.id, resumeAt ? "subscription.reactivated" : "subscription.created", "subscription", sub.id,
      { plan, method: "card", ...(resumeAt ? { start_at: resumeAt, quando: "paid", por: "checkout" } : {}) });
    if (resumeAt) return json({ ok: true, status: "scheduled", message: scheduledMsg(subscriptionStartDate(resumeAt)) });
    return json({ ok: true, status: "pending" });
  }

  // Pix na reativação dentro do período pago: nenhum Pix agora; o período volta a valer e o cron gera o Pix
  // 3 dias antes do vencimento, como numa renovação.
  if (resumeAt) {
    const { data: subRow, error: subErr } = await sb.from("subscriptions").insert({
      office_id: officeId, pagarme_customer_id: customerId, plan, extra_oabs: extra,
      amount_cents: amount, payment_method: "pix", status: "active", current_period_end: resumeAt,
    }).select("id").single();
    if (subErr || !subRow) {
      console.error("checkout: reativar Pix", subErr?.message);
      return json({ error: "Não foi possível reativar agora. Tente de novo." }, 500);
    }
    await logActivity(officeId, ctx.user.id, "subscription.reactivated", "subscription", subRow.id, { plan, method: "pix", start_at: resumeAt, por: "checkout" });
    return json({ ok: true, status: "scheduled", message: `Assinatura reativada. O próximo Pix, de ${brl(amount)}, vence em ${ddmm(brDay(resumeAt))}.` });
  }

  // Pix: chave de idempotência por plano e minuto (clique duplo não gera dois pedidos; outro plano gera outro pedido).
  const nowIso = new Date().toISOString();
  const cycleKey = nowIso.slice(0, 10);
  let order: Awaited<ReturnType<typeof createPixOrder>>;
  try {
    order = await createPixOrder({
      customerId, plan, extraOabs: extra, officeId, cycleKey,
      idempotencyKey: `pix-${officeId}-${plan}-${extra}-${nowIso.slice(0, 16)}`,
    });
  } catch (e) {
    console.error("checkout: pedido Pix", (e as Error).message);
    return pagarmeFailure(e);
  }
  const ch = order.charges?.[0];
  const qr = ch?.last_transaction?.qr_code;
  if (!ch || !qr || ["failed", "canceled"].includes(ch.status) || ["failed", "canceled"].includes(order.status)) {
    return json({ error: "Pix indisponível no momento. Tente com cartão ou fale com o suporte." }, 502);
  }
  const { data: subRow, error: subErr } = await sb.from("subscriptions").insert({
    office_id: officeId, pagarme_customer_id: customerId, plan, extra_oabs: extra,
    amount_cents: amount, payment_method: "pix", status: "pending",
  }).select("id").single();
  if (subErr || !subRow) {
    console.error("checkout: gravar assinatura Pix", subErr?.message);
    await cancelCharge(ch.id).catch((e) => console.error("checkout: desfazer Pix", ch.id, (e as Error).message));
    return json({ error: "Não foi possível gerar o Pix. Tente de novo." }, 500);
  }
  const { error: payErr } = await sb.from("payments").insert({
    office_id: officeId, subscription_id: subRow.id, pagarme_order_id: order.id, pagarme_charge_id: ch.id,
    amount_cents: amount, method: "pix", status: ch.status ?? "pending",
    pix_qr_code: qr, pix_qr_code_url: ch.last_transaction?.qr_code_url, pix_expires_at: ch.last_transaction?.expires_at,
  });
  if (payErr) {
    await sb.from("subscriptions").update({ status: "canceled", canceled_at: nowIso, updated_at: nowIso }).eq("id", subRow.id);
    if (payErr.code === "23505") {
      // Clique duplo: o mesmo pedido (mesma chave de idempotência) já foi gravado pela outra requisição.
      // Não cancela a cobrança, que é a mesma entregue lá; devolve o mesmo QR.
      return json({ ok: true, reused: true, pix: { qrCode: qr, qrCodeUrl: ch.last_transaction?.qr_code_url, expiresAt: ch.last_transaction?.expires_at } });
    }
    // Sem a linha de pagamento o webhook não ativaria nada: não entrega um QR que não seria reconhecido.
    console.error("checkout: gravar pagamento Pix", payErr.message);
    await cancelCharge(ch.id).catch((e) => console.error("checkout: desfazer Pix", ch.id, (e as Error).message));
    return json({ error: "Não foi possível gerar o Pix. Tente de novo." }, 500);
  }
  await logActivity(officeId, ctx.user.id, "subscription.created", "subscription", subRow.id, { plan, method: "pix" });
  return json({ ok: true, pix: { qrCode: qr, qrCodeUrl: ch.last_transaction?.qr_code_url, expiresAt: ch.last_transaction?.expires_at } });
}
