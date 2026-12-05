import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { PLANS, planTotalCents, type PlanCode, EXTRA_OAB_CENTS, subscriptionGrantsAccess, type SubAccessRow } from "@/lib/plans";
import type { createAdminClient } from "@/lib/supabase/server";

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

/** Assinatura recorrente mensal no cartão (sem plano pré-cadastrado: itens avulsos). */
export async function createCardSubscription(p: {
  customerId: string; cardToken: string; plan: PlanCode; extraOabs: number; officeId: string;
  billingAddress: NonNullable<Customer["address"]>;
}) {
  const items = [{
    description: `Advogando — plano ${PLANS[p.plan].name}`,
    quantity: 1,
    pricing_scheme: { scheme_type: "unit", price: PLANS[p.plan].priceCents },
  }];
  if (p.plan === "sede" && p.extraOabs > 0) {
    items.push({
      description: "OAB adicional",
      quantity: p.extraOabs,
      pricing_scheme: { scheme_type: "unit", price: EXTRA_OAB_CENTS },
    });
  }
  return call<{ id: string; status: string; next_billing_at?: string; current_cycle?: { end_at: string } }>("/subscriptions", {
    method: "POST",
    idempotencyKey: `sub-${p.officeId}-${p.plan}-${p.extraOabs}-${p.cardToken.slice(-8)}`,
    body: JSON.stringify({
      customer_id: p.customerId,
      payment_method: "credit_card",
      interval: "month",
      interval_count: 1,
      billing_type: "prepaid",
      currency: "BRL",
      installments: 1,
      statement_descriptor: "ADVOGANDO",
      card: { token: p.cardToken, billing_address: { country: "BR", ...p.billingAddress } },
      items,
      metadata: { office_id: p.officeId, plan: p.plan, extra_oabs: String(p.extraOabs) },
    }),
  });
}

/**
 * Pix: o Pagar.me não renova assinatura em Pix automaticamente.
 * Geramos um pedido Pix por ciclo (mensal) e o cron de cobrança cria o próximo antes do vencimento.
 */
export async function createPixOrder(p: { customerId: string; plan: PlanCode; extraOabs: number; officeId: string; cycleKey: string; idempotencyKey?: string }) {
  const amount = planTotalCents(p.plan, p.extraOabs);
  return call<{
    id: string; status: string;
    charges: { id: string; status: string; last_transaction?: { qr_code?: string; qr_code_url?: string; expires_at?: string } }[];
  }>("/orders", {
    method: "POST",
    idempotencyKey: p.idempotencyKey ?? `pix-${p.officeId}-${p.cycleKey}`,
    body: JSON.stringify({
      customer_id: p.customerId,
      code: `${p.officeId}-${p.cycleKey}`,
      items: [{ amount, description: `Advogando — plano ${PLANS[p.plan].name} (mensal)`, quantity: 1, code: p.plan }],
      payments: [{ payment_method: "pix", pix: { expires_in: 60 * 60 * 24 * 3 } }],
      metadata: { office_id: p.officeId, plan: p.plan, extra_oabs: String(p.extraOabs), cycle: p.cycleKey },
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
