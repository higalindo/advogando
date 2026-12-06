import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { PLANS, planTotalCents, normalizePlan, allowsExtraOabs, cardFingerprint, subscriptionStartDate, type PlanCode, EXTRA_OAB_CENTS, subscriptionGrantsAccess, type SubAccessRow } from "@/lib/plans";
import type { createAdminClient } from "@/lib/supabase/server";
import { enforceOabLimit } from "@/lib/billing";

/**
 * Pagar.me API v5 — https://docs.pagar.me/reference
 * Auth: Basic (secret key como usuário, senha vazia).
 * Cartão: o navegador tokeniza com a chave pública (POST /core/v5/tokens?appId=pk_...),
 * o servidor só recebe o card_token — nunca o número do cartão.
 */
const API = "https://api.pagar.me/core/v5";

/** Erro da API do Pagar.me com o status HTTP (0 = sem resposta: rede ou tempo esgotado). */
export class PagarmeError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = "PagarmeError"; }
}

/** A chave secreta do Pagar.me está configurada no servidor? */
export function isPagarmeConfigured() {
  return !!process.env.PAGARME_SECRET_KEY;
}

function authHeader() {
  const sk = process.env.PAGARME_SECRET_KEY;
  if (!sk) throw new PagarmeError(401, "PAGARME_SECRET_KEY ausente");
  return "Basic " + Buffer.from(`${sk}:`).toString("base64");
}

async function call<T>(path: string, init: RequestInit & { idempotencyKey?: string } = {}): Promise<T> {
  const headers = {
    Authorization: authHeader(),
    "Content-Type": "application/json",
    Accept: "application/json",
    ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
    ...(init.headers ?? {}),
  };
  let res: Response;
  try {
    res = await fetch(API + path, { ...init, headers, signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new PagarmeError(0, `Pagar.me sem resposta: ${(e as Error).message}`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new PagarmeError(res.status, `Pagar.me ${res.status}: ${JSON.stringify(json).slice(0, 400)}`);
  return json as T;
}

export type Customer = {
  name: string; email: string; document: string; // CPF/CNPJ só dígitos
  phone: string;                                  // +55 DDD numero
  address?: { line_1: string; zip_code: string; city: string; state: string; country?: string };
};

function phoneObj(phone: string) {
  const d = phone.replace(/\D/g, "").replace(/^55/, "");
  return { mobile_phone: { country_code: "55", area_code: d.slice(0, 2), number: d.slice(2) } };
}

export async function createCustomer(c: Customer, officeId: string) {
  const doc = c.document.replace(/\D/g, "");
  return call<{ id: string }>("/customers", {
    method: "POST",
    idempotencyKey: `cust-${officeId}`,
    body: JSON.stringify({
      name: c.name, email: c.email, code: officeId,
      document: doc, document_type: doc.length > 11 ? "CNPJ" : "CPF",
      type: doc.length > 11 ? "company" : "individual",
      phones: phoneObj(c.phone),
      ...(c.address ? { address: { country: "BR", ...c.address } } : {}),
    }),
  });
}

/** Cartão salvo no cliente do Pagar.me (o que a API devolve e usamos). */
export type PgCard = {
  id: string; status?: string; brand?: string | null;
  first_six_digits?: string | null; last_four_digits?: string | null;
  exp_month?: number | null; exp_year?: number | null;
};

/**
 * Salva o cartão (token do navegador) no cliente: POST /customers/{id}/cards.
 * O token vale uma vez; com o card_id dá para validar (pré-autorização) e criar a assinatura com o mesmo cartão.
 */
export async function createCustomerCard(p: { customerId: string; cardToken: string; billingAddress: NonNullable<Customer["address"]> }) {
  return call<PgCard>(`/customers/${safeId(p.customerId)}/cards`, {
    method: "POST",
    idempotencyKey: `card-${p.customerId}-${p.cardToken.slice(-16)}`,
    body: JSON.stringify({ token: p.cardToken, billing_address: { country: "BR", ...p.billingAddress } }),
  });
}

/** Valor da validação do cartão (autorização sem captura, cancelada logo em seguida). */
export const CARD_PREAUTH_CENTS = 100;
/** PAGARME_CARD_PREAUTH: "0" desliga a validação de R$ 1,00; qualquer outro valor (ou vazio) liga. */
export const cardPreauthEnabled = () => (process.env.PAGARME_CARD_PREAUTH ?? "1").trim() !== "0";

/**
 * Valida o cartão com uma autorização de R$ 1,00 SEM captura (POST /orders, capture=false) e cancela a
 * autorização em seguida (DELETE /charges/{id}). Nada é cobrado: o valor só fica "reservado" por instantes.
 * Devolve ok=false quando o banco recusa. Falha ao cancelar a autorização só é registrada (ela expira sozinha).
 */
export async function preauthorizeCard(p: { customerId: string; cardId: string; officeId: string; attemptKey: string }) {
  const order = await call<PgOrder & { charges?: (PgCharge & { last_transaction?: { status?: string } | null })[] }>("/orders", {
    method: "POST",
    idempotencyKey: `preauth-${p.officeId}-${p.attemptKey}`,
    body: JSON.stringify({
      customer_id: p.customerId,
      code: `preauth-${p.officeId}`.slice(0, 52),
      items: [{ amount: CARD_PREAUTH_CENTS, description: "Validação do cartão (não é cobrada)", quantity: 1, code: "validacao" }],
      payments: [{
        payment_method: "credit_card",
        credit_card: { capture: false, installments: 1, statement_descriptor: "ADVOGANDO", card_id: p.cardId },
      }],
      metadata: { office_id: p.officeId, kind: "card_preauth" },
    }),
  });
  const ch = order.charges?.[0];
  const tx = ch?.last_transaction?.status ?? "";
  const ok = !!ch && !["failed", "canceled"].includes(ch.status) && order.status !== "failed"
    && (tx === "authorized_pending_capture" || tx === "captured" || ch.status === "paid");
  if (ch?.id && ch.status !== "failed") {
    try { await cancelCharge(ch.id); }
    catch (e) { console.error("pagarme: cancelar pré-autorização", ch.id, (e as Error).message); }
  }
  return { ok, chargeId: ch?.id ?? null, status: tx || ch?.status || order.status };
}

/** Chave do cartão em trial_registry (6 primeiros + 4 últimos + validade, em hash). Null sem os dados. */
export function cardTrialKey(card: PgCard) {
  const fp = cardFingerprint(card);
  return fp ? `card:${createHash("sha256").update(fp, "utf8").digest("hex")}` : null;
}

/**
 * Assinatura recorrente mensal no cartão (sem plano pré-cadastrado: itens avulsos).
 * startAt: 1ª cobrança agendada (teste grátis: fim do teste; reativação: fim do período já pago).
 * Cartão: cardId (já salvo no cliente) ou cardToken (do navegador).
 * start_at vai como DATA (AAAA-MM-DD, campo "date" na API v5), ver subscriptionStartDate.
 * Idempotência: a chave padrão inclui o minuto da tentativa. Sem isso, refazer a MESMA combinação depois
 * (ex.: reativar no teste, ou trocar de plano A→B→A com o mesmo cartão) receberia do Pagar.me a resposta guardada
 * da assinatura antiga, já cancelada. Quem precisa de outra regra (reativação) passa idempotencyKey.
 */
export async function createCardSubscription(p: {
  customerId: string; cardToken?: string; cardId?: string; plan: PlanCode; extraOabs: number; officeId: string;
  billingAddress?: NonNullable<Customer["address"]>; startAt?: Date | string | null; idempotencyKey?: string;
}) {
  const plan = normalizePlan(p.plan);
  const extra = allowsExtraOabs(plan) ? Math.max(0, p.extraOabs) : 0;
  if (!p.cardId && !p.cardToken) throw new PagarmeError(400, "cartão ausente");
  const items = [{
    description: `Advogando — plano ${PLANS[plan].name}`,
    quantity: 1,
    pricing_scheme: { scheme_type: "unit", price: PLANS[plan].priceCents },
  }];
  if (extra > 0) {
    items.push({
      description: "OAB adicional",
      quantity: extra,
      pricing_scheme: { scheme_type: "unit", price: EXTRA_OAB_CENTS },
    });
  }
  const startDay = p.startAt ? subscriptionStartDate(p.startAt) : null;
  const cardRef = p.cardId ?? p.cardToken!;
  const attempt = new Date().toISOString().slice(0, 16);
  return call<{ id: string; status: string; start_at?: string; next_billing_at?: string; current_cycle?: { end_at: string } }>("/subscriptions", {
    method: "POST",
    idempotencyKey: p.idempotencyKey ?? `sub-${p.officeId}-${plan}-${extra}-${cardRef.slice(-8)}-${startDay ?? "now"}-${attempt}`,
    body: JSON.stringify({
      customer_id: p.customerId,
      payment_method: "credit_card",
      interval: "month",
      interval_count: 1,
      billing_type: "prepaid",
      currency: "BRL",
      installments: 1,
      statement_descriptor: "ADVOGANDO",
      ...(p.cardId
        ? { card_id: p.cardId }
        : { card: { token: p.cardToken, ...(p.billingAddress ? { billing_address: { country: "BR", ...p.billingAddress } } : {}) } }),
      ...(startDay ? { start_at: startDay } : {}),
      items,
      metadata: { office_id: p.officeId, plan, extra_oabs: String(extra), ...(startDay ? { start_at: startDay } : {}) },
    }),
  });
}

/**
 * Pix: o Pagar.me não renova assinatura em Pix automaticamente.
 * Geramos um pedido Pix por ciclo (mensal) e o cron de cobrança cria o próximo antes do vencimento.
 */
export async function createPixOrder(p: {
  customerId: string; plan: PlanCode; extraOabs: number; officeId: string; cycleKey: string; idempotencyKey?: string;
  /** Valor contratado (subscriptions.amount_cents) na renovação; sem ele, o preço atual da tabela (assinatura nova). */
  amountCents?: number | null;
}) {
  const plan = normalizePlan(p.plan);
  const amount = p.amountCents != null && Number.isInteger(p.amountCents) && p.amountCents > 0 ? p.amountCents : planTotalCents(plan, p.extraOabs);
  return call<{
    id: string; status: string;
    charges: { id: string; status: string; last_transaction?: { qr_code?: string; qr_code_url?: string; expires_at?: string } }[];
  }>("/orders", {
    method: "POST",
    idempotencyKey: p.idempotencyKey ?? `pix-${p.officeId}-${p.cycleKey}`,
    body: JSON.stringify({
      customer_id: p.customerId,
      code: `${p.officeId}-${p.cycleKey}`,
      items: [{ amount, description: `Advogando — plano ${PLANS[plan].name} (mensal)`, quantity: 1, code: plan }],
      payments: [{ payment_method: "pix", pix: { expires_in: 60 * 60 * 24 * 3 } }],
      metadata: { office_id: p.officeId, plan, extra_oabs: String(p.extraOabs), cycle: p.cycleKey },
    }),
  });
}

const safeId = (id: string) => {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new PagarmeError(400, "id inválido");
  return id;
};

export async function cancelSubscription(subscriptionId: string) {
  return call(`/subscriptions/${safeId(subscriptionId)}`, { method: "DELETE", body: JSON.stringify({ cancel_pending_invoices: true }) });
}

/**
 * Indique um colega: adia a próxima cobrança da assinatura no cartão (1 mês de crédito).
 * PATCH /subscriptions/{id}/billing-date com a nova data absoluta: repetir a chamada com a mesma data é inofensivo.
 * O valor da fatura não muda (o webhook confere o valor), só a data em que ela é gerada.
 */
export async function postponeSubscriptionBilling(subscriptionId: string, nextBillingAt: Date) {
  return call<{ id: string; next_billing_at?: string }>(`/subscriptions/${safeId(subscriptionId)}/billing-date`, {
    method: "PATCH",
    body: JSON.stringify({ next_billing_at: nextBillingAt.toISOString() }),
  });
}

/** Cancela uma cobrança pendente (ex.: QR Pix que não deve mais ser pago). */
export async function cancelCharge(chargeId: string) {
  return call(`/charges/${safeId(chargeId)}`, { method: "DELETE" });
}

/* ---------------- Consultas: o webhook decide pelo que a API devolve, não pelo corpo do evento ---------------- */

type PgCustomerRef = { id?: string; code?: string | null };
export type PgCharge = {
  id: string; status: string; amount?: number; paid_amount?: number; paid_at?: string | null; payment_method?: string;
  order?: { id: string } | null; customer?: PgCustomerRef | null; metadata?: Record<string, string> | null;
};
export type PgInvoice = {
  id: string; status: string; amount?: number; subscription?: { id: string } | null;
  cycle?: { start_at?: string; end_at?: string } | null; customer?: PgCustomerRef | null;
  charge?: PgCharge | null; payment_method?: string;
};
export type PgOrder = {
  id: string; status: string; amount?: number; customer?: PgCustomerRef | null;
  charges?: PgCharge[]; metadata?: Record<string, string> | null;
};
export type PgSubscription = {
  id: string; status: string; current_cycle?: { start_at?: string; end_at?: string } | null;
  next_billing_at?: string | null; customer?: PgCustomerRef | null; metadata?: Record<string, string> | null;
};

export const getInvoice = (id: string) => call<PgInvoice>(`/invoices/${safeId(id)}`);
export const getOrder = (id: string) => call<PgOrder>(`/orders/${safeId(id)}`);
export const getCharge = (id: string) => call<PgCharge>(`/charges/${safeId(id)}`);
export const getSubscription = (id: string) => call<PgSubscription>(`/subscriptions/${safeId(id)}`);

/**
 * Webhook: o painel Pagar.me permite Basic Auth na URL do webhook.
 * Compara os SHA-256 (sempre 32 bytes) em tempo constante: não vaza nem o tamanho nem o conteúdo esperado.
 * Use uma senha longa e aleatória (32+ caracteres) em PAGARME_WEBHOOK_PASSWORD.
 */
export function verifyWebhookAuth(header: string | null) {
  const user = process.env.PAGARME_WEBHOOK_USER, pass = process.env.PAGARME_WEBHOOK_PASSWORD;
  if (!user || !pass || !header) return false;
  const h = (v: string) => createHash("sha256").update(v, "utf8").digest();
  const expected = h("Basic " + Buffer.from(`${user}:${pass}`).toString("base64"));
  return timingSafeEqual(expected, h(header.slice(0, 1024)));
}

/* ---------------- Regras de cobrança no banco (usadas pelo webhook, pelo cron e pelo cancelamento) ---------------- */

type SB = ReturnType<typeof createAdminClient>;
const PIX_OPEN = ["pending", "waiting_payment", "processing"];

/** Cancela no Pagar.me (melhor esforço) e marca como canceladas as cobranças Pix em aberto de uma assinatura. */
export async function cancelPendingPixPayments(sb: SB, subscriptionId: string) {
  const { data: open, error } = await sb.from("payments").select("id, pagarme_charge_id")
    .eq("subscription_id", subscriptionId).eq("method", "pix").in("status", PIX_OPEN);
  if (error) console.error("pix: consulta das cobranças em aberto", subscriptionId, error.message);
  for (const p of (open ?? []) as { id: string; pagarme_charge_id: string | null }[]) {
    if (p.pagarme_charge_id) {
      try { await cancelCharge(p.pagarme_charge_id); } catch (e) { console.error("pix: cancelamento da cobrança", p.id, (e as Error).message); }
    }
    const { error: upErr } = await sb.from("payments").update({ status: "canceled" }).eq("id", p.id).in("status", PIX_OPEN);
    if (upErr) console.error("pix: marcar cobrança cancelada", p.id, upErr.message);
  }
}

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
 * (dia da 1ª cobrança, start_at no Pagar.me) e o escritório "trialing" vira "active".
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
