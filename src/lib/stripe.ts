import "server-only";
import {
  PLANS, ANNUAL_MONTHS_CHARGED, allowsExtraOabs, normalizePlan, lookupKeyPlano, lookupKeyOabExtra, extraOabCycleCents,
  stripeProdutoPlano, STRIPE_PRODUTO_OAB_EXTRA, oabsExtrasNosItens, type PlanCode, type BillingCycle,
} from "@/lib/plans";
import { sha256 } from "@/lib/security";

/**
 * Stripe (API REST v1, sem SDK): só cartão de crédito, em BRL.
 * O número do cartão nunca passa pelo nosso servidor: o navegador usa o Payment Element (Stripe.js, embutido na
 * nossa página) com um SetupIntent e o servidor só recebe ids (SetupIntent, PaymentMethod).
 * Variáveis: STRIPE_SECRET_KEY, NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY, STRIPE_WEBHOOK_SECRET,
 * opcionais STRIPE_API_VERSION e STRIPE_CARD_PREAUTH=1 (autorização de R$ 1,00 cancelada na hora).
 */

const API = "https://api.stripe.com/v1";
/** Versão da API fixada (os formatos de fatura e assinatura mudam entre versões). Troque por STRIPE_API_VERSION. */
export const STRIPE_API_VERSION = process.env.STRIPE_API_VERSION?.trim() || "2026-11-18.endive";

export class StripeError extends Error {
  constructor(
    public status: number, message: string,
    public code?: string, public declineCode?: string, public type?: string,
  ) { super(message); }
}

export const isStripeConfigured = () => !!process.env.STRIPE_SECRET_KEY?.trim();
export const stripePublishableKey = () => process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim() || null;
/** Autorização de R$ 1,00 (sem captura, cancelada na hora) ao começar o teste. Desligada por padrão. */
export const cardPreauthEnabled = () => (process.env.STRIPE_CARD_PREAUTH ?? "0").trim() === "1";
export const CARD_PREAUTH_CENTS = 100;

type Params = Record<string, unknown>;

/** Codifica objetos aninhados no formato da Stripe: a[b][0][c]=valor. */
function encode(params: Params, prefix = "", out: [string, string][] = []): [string, string][] {
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item !== null && typeof item === "object") encode(item as Params, `${key}[${i}]`, out);
        else out.push([`${key}[${i}]`, String(item)]);
      });
    } else if (typeof v === "object") encode(v as Params, key, out);
    else out.push([key, String(v)]);
  }
  return out;
}

async function call<T>(method: "GET" | "POST" | "DELETE", path: string, params: Params = {}, idempotencyKey?: string): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new StripeError(401, "Stripe não configurada");
  const qs = new URLSearchParams(encode(params)).toString();
  const url = method === "POST" || !qs ? `${API}${path}` : `${API}${path}?${qs}`;
  const headers: Record<string, string> = { authorization: `Bearer ${key}`, "stripe-version": STRIPE_API_VERSION };
  if (method === "POST") headers["content-type"] = "application/x-www-form-urlencoded";
  if (method === "POST" && idempotencyKey) headers["idempotency-key"] = idempotencyKey.slice(0, 255);
  let r: Response;
  try {
    r = await fetch(url, { method, headers, body: method === "POST" ? qs : undefined, signal: AbortSignal.timeout(30_000), cache: "no-store" });
  } catch (e) {
    throw new StripeError(0, `sem resposta da Stripe: ${(e as Error).message}`);
  }
  const j = await r.json().catch(() => ({})) as { error?: { message?: string; code?: string; decline_code?: string; type?: string } };
  if (!r.ok) throw new StripeError(r.status, j.error?.message ?? `HTTP ${r.status}`, j.error?.code, j.error?.decline_code, j.error?.type);
  return j as T;
}

/** Id seguro para usar em caminho de URL (ids da Stripe: letras, números e _). */
function safeId(id: string) {
  if (!/^[A-Za-z0-9_]{3,255}$/.test(id)) throw new StripeError(400, "id inválido");
  return id;
}
const unix = (d: Date | string | number) => Math.floor(new Date(d).getTime() / 1000);
export const fromUnix = (s: number | null | undefined) => (typeof s === "number" && s > 0 ? new Date(s * 1000).toISOString() : null);

/* ---------------- Tipos (só o que usamos) ---------------- */

export type StCard = { brand?: string | null; last4?: string | null; fingerprint?: string | null; exp_month?: number; exp_year?: number; country?: string | null };
export type StPaymentMethod = { id: string; type: string; customer?: string | null; card?: StCard | null };
export type StSetupIntent = {
  id: string; status: string; customer?: string | null; client_secret?: string;
  payment_method?: string | StPaymentMethod | null; metadata?: Record<string, string>;
  last_setup_error?: { message?: string; code?: string; decline_code?: string } | null;
};
export type StPaymentIntent = {
  id: string; status: string; amount: number; client_secret?: string; customer?: string | null;
  last_payment_error?: { message?: string; code?: string; decline_code?: string } | null;
  latest_charge?: string | null;
};
export type StInvoice = {
  id: string; status: string; customer?: string | null; amount_paid: number; amount_due: number; total?: number;
  billing_reason?: string | null; created?: number; period_end?: number;
  subscription?: string | null; // versões antigas
  parent?: { subscription_details?: { subscription?: string | null } | null } | null; // versões novas
  payment_intent?: string | null; // versões antigas
  payments?: { data?: { payment?: { payment_intent?: string | null; charge?: string | null } | null; status?: string }[] } | null;
  lines?: { data?: { period?: { start?: number; end?: number } | null; parent?: unknown; subscription?: string | null; amount?: number | null; quantity?: number | null }[] } | null;
  status_transitions?: { paid_at?: number | null } | null;
};
export type StSubscription = {
  id: string; status: string; customer: string; trial_end?: number | null; cancel_at_period_end?: boolean;
  metadata?: Record<string, string>; default_payment_method?: string | null;
  latest_invoice?: string | StInvoice | null;
  items?: { data?: StSubItem[] };
  current_period_end?: number; // versões antigas
  current_period_start?: number; // versões antigas
  /** Mudança aguardando pagamento (payment_behavior=pending_if_incomplete). */
  pending_update?: { expires_at?: number } | null;
};
export type StSubItem = {
  id: string; quantity?: number; current_period_start?: number; current_period_end?: number;
  price?: { id: string; lookup_key?: string | null; product?: string | { id?: string } | null };
};
export type StCharge = { id: string; payment_intent?: string | null; refunded?: boolean; amount_refunded?: number; amount?: number; status?: string; disputed?: boolean };
export type StDispute = { id: string; charge: string; payment_intent?: string | null; status: string; amount: number };

/* ---------------- Leitura tolerante a versões ---------------- */

export function invoiceSubscriptionId(inv: StInvoice): string | null {
  return inv.parent?.subscription_details?.subscription ?? inv.subscription ?? inv.lines?.data?.find((l) => l.subscription)?.subscription ?? null;
}
export function invoicePaymentIntentId(inv: StInvoice): string | null {
  const paid = inv.payments?.data?.find((p) => p.status === "paid") ?? inv.payments?.data?.[0];
  return paid?.payment?.payment_intent ?? inv.payment_intent ?? null;
}
/** Fim do período cobrado pela fatura (linha da assinatura). */
export function invoicePeriodEnd(inv: StInvoice): string | null {
  const ends = (inv.lines?.data ?? []).map((l) => l.period?.end ?? 0).filter((n) => n > 0);
  return fromUnix(ends.length ? Math.max(...ends) : null);
}
export function invoicePaidAt(inv: StInvoice): string {
  return fromUnix(inv.status_transitions?.paid_at ?? null) ?? new Date().toISOString();
}

/* ---------------- Produtos e preços (um produto por plano; preços achados por lookup_key) ---------------- */

type Produto = { id: string; name: string };
const priceCache = new Map<string, string>();
const produtoOk = new Set<string>();

/** Produto com id fixo. Normalmente já existe (criado pelo script do catálogo); se faltar, é criado aqui. */
async function ensureProduct(prod: Produto) {
  if (produtoOk.has(prod.id)) return;
  try {
    await call<{ id: string }>("GET", `/products/${safeId(prod.id)}`);
  } catch (e) {
    if (!(e instanceof StripeError) || e.status !== 404) throw e;
    try {
      await call("POST", "/products", { id: prod.id, name: prod.name, statement_descriptor: "ADVOGANDO" }, `product-${prod.id}`);
    } catch (e2) {
      // Outra requisição criou ao mesmo tempo: segue.
      if (!(e2 instanceof StripeError) || e2.code !== "resource_already_exists") throw e2;
    }
  }
  produtoOk.add(prod.id);
}

/**
 * Preço recorrente em BRL com lookup_key estável (o valor e o ciclo entram na chave: mudou, nasce outro).
 * Normalmente só encontra o preço (o script do catálogo cria antes); se faltar, cria no produto certo.
 */
async function priceFor(lookupKey: string, cents: number, nickname: string, interval: "month" | "year", prod: Produto) {
  const hit = priceCache.get(lookupKey);
  if (hit) return hit;
  const list = await call<{ data: { id: string; unit_amount: number; active: boolean }[] }>("GET", "/prices", { "lookup_keys[]": lookupKey, active: "true", limit: 1 });
  let id = list.data?.find((p) => p.unit_amount === cents)?.id;
  if (!id) {
    await ensureProduct(prod);
    const p = await call<{ id: string }>("POST", "/prices", {
      product: prod.id, currency: "brl", unit_amount: cents, recurring: { interval },
      lookup_key: lookupKey, nickname,
    }, `price-${lookupKey}`);
    id = p.id;
  }
  priceCache.set(lookupKey, id);
  return id;
}

/** Preço da OAB adicional no ciclo (produto advogando_oab_extra). */
export function extraOabPriceId(cycle: BillingCycle = "monthly") {
  const anual = cycle === "annual";
  return priceFor(lookupKeyOabExtra(cycle), extraOabCycleCents(cycle), `OAB adicional${anual ? " (anual)" : ""}`, anual ? "year" : "month", STRIPE_PRODUTO_OAB_EXTRA);
}

/**
 * Itens da assinatura: o plano e, no plano que permite, as OABs adicionais.
 * Anual: preço de 10 mensalidades, cobrado 1 vez por ano (2 meses grátis). Soma igual a planTotalCents.
 */
export async function subscriptionItems(planCode: PlanCode, extraOabs: number, cycle: BillingCycle = "monthly") {
  const plan = normalizePlan(planCode);
  const extra = allowsExtraOabs(plan) ? Math.max(0, Math.floor(extraOabs)) : 0;
  const anual = cycle === "annual";
  const interval = anual ? "year" : "month";
  const planCents = PLANS[plan].priceCents * (anual ? ANNUAL_MONTHS_CHARGED : 1);
  const items: { price: string; quantity: number }[] = [
    { price: await priceFor(lookupKeyPlano(plan, cycle), planCents, `Plano ${PLANS[plan].name}${anual ? " (anual)" : ""}`, interval, stripeProdutoPlano(plan)), quantity: 1 },
  ];
  if (extra > 0) items.push({ price: await extraOabPriceId(cycle), quantity: extra });
  return items;
}

/* ---------------- Cliente, cartão e SetupIntent ---------------- */

export async function createCustomer(c: { officeId: string; email: string; name: string; document: string }) {
  const cust = await call<{ id: string }>("POST", "/customers", {
    email: c.email, name: c.name, preferred_locales: ["pt-BR"], metadata: { office_id: c.officeId },
  }, `cust-${c.officeId}`);
  // CPF/CNPJ no cliente (aparece na fatura). Falha aqui não impede a cobrança.
  const d = c.document.replace(/\D/g, "");
  const value = d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`
    : d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : null;
  if (value) {
    await call("POST", `/customers/${safeId(cust.id)}/tax_ids`, { type: d.length === 11 ? "br_cpf" : "br_cnpj", value }, `taxid-${cust.id}-${d}`)
      .catch((e) => console.error("stripe: tax_id", (e as Error).message));
  }
  return cust;
}

/** SetupIntent para o Payment Element salvar o cartão (com 3DS se o banco pedir, no próprio diálogo da Stripe). */
export function createSetupIntent(p: { customerId: string; officeId: string; idempotencyKey: string }) {
  return call<StSetupIntent>("POST", "/setup_intents", {
    customer: p.customerId, usage: "off_session", allowed_payment_method_types: ["card"],
    metadata: { office_id: p.officeId },
  }, p.idempotencyKey);
}
export const getSetupIntent = (id: string) => call<StSetupIntent>("GET", `/setup_intents/${safeId(id)}`, { "expand[]": "payment_method" });
export const getPaymentMethod = (id: string) => call<StPaymentMethod>("GET", `/payment_methods/${safeId(id)}`);

/** Chave anti-abuso do cartão no trial_registry: fingerprint da Stripe (mesmo cartão = mesma chave), em hash. */
export function cardTrialKey(pm: StPaymentMethod) {
  const fp = pm.card?.fingerprint;
  return fp ? `card:${sha256(`stripe:${fp}`)}` : null;
}

/** Cartão salvo passa a ser o padrão do cliente (renovações e novas tentativas usam este). */
export const setDefaultPaymentMethod = (customerId: string, pmId: string) =>
  call("POST", `/customers/${safeId(customerId)}`, { invoice_settings: { default_payment_method: pmId } }, `cust-pm-${customerId}-${pmId}`);

/**
 * Validação de R$ 1,00 sem captura, cancelada em seguida (não vira cobrança).
 * ok=false: o banco recusou ou pediu autenticação que não dá para fazer agora.
 */
export async function preauthorizeCard(p: { customerId: string; paymentMethodId: string; officeId: string; attemptKey: string }) {
  let pi: StPaymentIntent;
  try {
    pi = await call<StPaymentIntent>("POST", "/payment_intents", {
      amount: CARD_PREAUTH_CENTS, currency: "brl", customer: p.customerId, payment_method: p.paymentMethodId,
      allowed_payment_method_types: ["card"], capture_method: "manual", confirm: "true", off_session: "true",
      description: "Validação do cartão (cancelada na hora)", metadata: { office_id: p.officeId, kind: "card_preauth" },
    }, `preauth-${p.attemptKey}`);
  } catch (e) {
    if (e instanceof StripeError && (e.status === 402 || e.code === "card_declined" || e.code === "authentication_required")) return { ok: false, status: e.declineCode ?? e.code ?? "declined" };
    throw e;
  }
  const ok = pi.status === "requires_capture";
  if (["requires_capture", "requires_action", "requires_confirmation", "requires_payment_method"].includes(pi.status)) {
    await call("POST", `/payment_intents/${safeId(pi.id)}/cancel`, {}, `preauth-cancel-${pi.id}`)
      .catch((e) => console.error("stripe: cancelar validação do cartão", pi.id, (e as Error).message)); // expira sozinha em ~7 dias
  }
  return { ok, status: pi.status };
}

/* ---------------- Assinaturas ---------------- */

/**
 * Assinatura mensal no cartão salvo.
 * - trialEnd no futuro: nada é cobrado agora; a 1ª fatura sai em trialEnd (teste grátis, reativação no período
 *   pago, adiamento).
 * - Sem trialEnd: a 1ª fatura nasce em aberto e NÃO é cobrada sozinha (default_incomplete). Quem chamou grava a
 *   assinatura no banco e só então cobra com payInvoice: o aviso de pagamento nunca chega antes da nossa linha.
 */
export async function createSubscription(p: {
  customerId: string; paymentMethodId: string; plan: PlanCode; extraOabs: number; officeId: string;
  cycle?: BillingCycle; trialEnd?: Date | string | null; idempotencyKey: string; kind: string;
  /** Metadados extras (gravados só pelo servidor; ex.: bonus_ate na troca do mensal para o anual). */
  metadata?: Record<string, string>;
}) {
  const cycle: BillingCycle = p.cycle === "annual" ? "annual" : "monthly";
  const plan = normalizePlan(p.plan);
  const extra = allowsExtraOabs(plan) ? Math.max(0, p.extraOabs) : 0;
  const trialEnd = p.trialEnd && Date.parse(String(p.trialEnd)) > Date.now() + 60_000 ? unix(p.trialEnd) : null;
  return call<StSubscription>("POST", "/subscriptions", {
    customer: p.customerId,
    items: await subscriptionItems(plan, extra, cycle),
    default_payment_method: p.paymentMethodId,
    payment_behavior: "default_incomplete",
    collection_method: "charge_automatically",
    payment_settings: { payment_method_types: ["card"] },
    ...(trialEnd ? { trial_end: trialEnd, trial_settings: { end_behavior: { missing_payment_method: "cancel" } } } : {}),
    metadata: { ...(p.metadata ?? {}), office_id: p.officeId, plan, extra_oabs: String(extra), cycle, kind: p.kind },
    "expand[]": "latest_invoice",
  }, p.idempotencyKey);
}

export const getSubscription = (id: string) => call<StSubscription>("GET", `/subscriptions/${safeId(id)}`);

/* ---------------- OABs adicionais na assinatura viva ---------------- */

/** OABs adicionais na assinatura da Stripe (null se há item não reconhecido). */
export const oabsExtrasDaAssinatura = (st: StSubscription) => oabsExtrasNosItens(st.items?.data);

/** Período atual da assinatura (do item do plano nas versões novas; da assinatura nas antigas). */
export function periodoDaAssinatura(st: StSubscription): { inicio: string | null; fim: string | null } {
  const it = st.items?.data?.[0];
  return { inicio: fromUnix(it?.current_period_start ?? st.current_period_start), fim: fromUnix(it?.current_period_end ?? st.current_period_end) };
}

/** Item a mandar para a Stripe: o da OAB adicional com a nova quantidade (removido se zerar; criado se faltar). */
export type ItemMudanca = { id: string; quantity?: number; deleted?: boolean } | { price: string; quantity: number };

export async function itensMudancaOabExtra(st: StSubscription, cycle: BillingCycle, novo: number): Promise<ItemMudanca[]> {
  const item = st.items?.data?.find((i) => (i.price?.lookup_key ?? "").startsWith("advogando_oab_extra_")
    || (typeof i.price?.product === "string" ? i.price.product : i.price?.product?.id) === STRIPE_PRODUTO_OAB_EXTRA.id);
  if (item) return [novo > 0 ? { id: item.id, quantity: novo } : { id: item.id, deleted: true }];
  return novo > 0 ? [{ price: await extraOabPriceId(cycle), quantity: novo }] : [];
}

/**
 * Muda as OABs adicionais SEM cobrança agora (proration_behavior=none): no teste (a 1ª fatura já vem com elas) e
 * para diminuir (vale a partir da próxima renovação, sem estorno). `metaExtra`: outros metadados gravados junto
 * (ex.: oabs_pagas/oabs_pagas_fim ao diminuir, para não cobrar de novo se a pessoa voltar no mesmo período).
 */
export const mudarOabsExtrasSemCobranca = (subId: string, items: ItemMudanca[], extra: number, idempotencyKey: string, metaExtra: Record<string, string> = {}) =>
  call<StSubscription>("POST", `/subscriptions/${safeId(subId)}`, {
    items, proration_behavior: "none", metadata: { ...metaExtra, extra_oabs: String(extra) },
  }, idempotencyKey);

/**
 * Aumenta as OABs adicionais cobrando AGORA o proporcional ao restante do período já pago
 * (proration_behavior=always_invoice). payment_behavior=pending_if_incomplete: a mudança só vale se o pagamento
 * passar; recusado ou à espera do 3DS, a assinatura fica como estava (pending_update) e a fatura em aberto.
 * Metadados não são aceitos numa mudança pendente: são gravados depois (best effort).
 */
export const mudarOabsExtrasCobrandoAgora = (subId: string, items: ItemMudanca[], prorationDate: number, idempotencyKey: string) =>
  call<StSubscription>("POST", `/subscriptions/${safeId(subId)}`, {
    items, proration_behavior: "always_invoice", proration_date: prorationDate, payment_behavior: "pending_if_incomplete",
    "expand[]": "latest_invoice",
  }, idempotencyKey);

/** Grava os metadados da assinatura (sem efeito em cobrança). */
export const setSubscriptionMetadata = (subId: string, metadata: Record<string, string>) =>
  call<StSubscription>("POST", `/subscriptions/${safeId(subId)}`, { metadata });

/**
 * Prévia (sem criar nada) do que a Stripe cobraria hoje ao aumentar as OABs adicionais com cobrança imediata.
 * Devolve o valor em centavos.
 */
export async function previaMudancaOabExtra(p: { customerId: string; subId: string; items: ItemMudanca[]; prorationDate: number }) {
  const inv = await call<{ amount_due?: number; total?: number }>("POST", "/invoices/create_preview", {
    customer: safeId(p.customerId), subscription: safeId(p.subId),
    subscription_details: { items: p.items, proration_behavior: "always_invoice", proration_date: p.prorationDate },
  });
  return Math.max(0, inv.amount_due ?? inv.total ?? 0);
}

/** Cancela já (sem rateio e sem fatura final). Já cancelada: não é erro. */
export async function cancelSubscription(id: string) {
  try {
    return await call<StSubscription>("DELETE", `/subscriptions/${safeId(id)}`);
  } catch (e) {
    if (e instanceof StripeError && (e.status === 404 || e.status === 400)) {
      const s = await getSubscription(id).catch(() => null);
      if (!s || s.status === "canceled" || s.status === "incomplete_expired") return s;
    }
    throw e;
  }
}

/** Adia a próxima cobrança para `date` (crédito de indicação, prorrogação do teste): vira período sem cobrança. */
export const postponeSubscriptionBilling = (id: string, date: Date | string) =>
  call<StSubscription>("POST", `/subscriptions/${safeId(id)}`, { trial_end: unix(date), proration_behavior: "none" }, `postpone-${id}-${unix(date)}`);

/** Troca o cartão de uma assinatura existente (as próximas faturas usam este). Idempotente por assinatura + cartão. */
export const updateSubscriptionPaymentMethod = (subId: string, pmId: string) =>
  call<StSubscription>("POST", `/subscriptions/${safeId(subId)}`, { default_payment_method: safeId(pmId) }, `sub-pm-${subId}-${pmId}`);

/* ---------------- Faturas, cobranças e reembolsos ---------------- */

export const getInvoice = (id: string) => call<StInvoice>("GET", `/invoices/${safeId(id)}`, { "expand[]": "payments" });
export const getPaymentIntent = (id: string) => call<StPaymentIntent>("GET", `/payment_intents/${safeId(id)}`);
export const getCharge = (id: string) => call<StCharge>("GET", `/charges/${safeId(id)}`);
export const getDispute = (id: string) => call<StDispute>("GET", `/disputes/${safeId(id)}`);

/** Estorno total de um pagamento (cobrança indevida, cancelado no teste). */
export const refundPaymentIntent = (paymentIntentId: string, reason: string) =>
  call<{ id: string; status: string }>("POST", "/refunds", { payment_intent: paymentIntentId, metadata: { motivo: reason } }, `refund-${paymentIntentId}`);

/**
 * Anula a fatura em aberto (tentativa abandonada): o pagamento dela não pode mais ser concluído (nem pelo 3DS).
 * Já paga, já anulada ou não anulável (rascunho, incobrável): não é erro aqui; devolve a situação lida.
 */
export async function voidInvoice(id: string): Promise<string | null> {
  try {
    const inv = await call<StInvoice>("POST", `/invoices/${safeId(id)}/void`, {}, `void-${id}`);
    return inv.status ?? "void";
  } catch (e) {
    if (e instanceof StripeError && e.status >= 400 && e.status < 500) {
      const inv = await getInvoice(id).catch(() => null);
      return inv?.status ?? null;
    }
    throw e;
  }
}

/** Cancela um PaymentIntent que ainda aguarda o cliente (3DS). Já cancelado, pago ou não cancelável: não é erro. */
export async function cancelPaymentIntent(id: string) {
  try {
    await call<StPaymentIntent>("POST", `/payment_intents/${safeId(id)}/cancel`, {}, `pi-cancel-${id}`);
  } catch (e) {
    if (e instanceof StripeError && e.status >= 400 && e.status < 500) return;
    throw e;
  }
}

/** Id da fatura mais recente da assinatura. */
export const latestInvoiceId = (sub: StSubscription) => (typeof sub.latest_invoice === "string" ? sub.latest_invoice : sub.latest_invoice?.id) ?? null;

/**
 * Cobra agora a fatura em aberto no cartão salvo, com a pessoa presente (off_session=false: se o banco pedir
 * autenticação, o pagamento fica aguardando o 3DS em vez de ser recusado). Recusa e pedido de 3DS NÃO lançam:
 * o resultado é lido depois com invoiceOutcome. Lança só em falha de rede ou de configuração.
 */
export async function payInvoice(invoiceId: string, paymentMethodId: string, attemptKey: string) {
  try {
    await call<StInvoice>("POST", `/invoices/${safeId(invoiceId)}/pay`, { payment_method: paymentMethodId, off_session: "false" }, `pay-${invoiceId}-${attemptKey}`);
  } catch (e) {
    if (e instanceof StripeError && (e.status === 402 || e.code === "invoice_payment_intent_requires_action" || e.code === "card_declined" || e.code === "invoice_not_open")) return;
    throw e;
  }
}

export type InvoiceOutcome =
  | { kind: "paid"; invoiceId: string }
  | { kind: "action"; clientSecret: string; invoiceId: string }
  | { kind: "processing"; invoiceId: string }
  | { kind: "declined"; message: string; invoiceId: string | null };

/** Situação de uma fatura cobrada agora: paga, aguardando 3DS (com o client_secret) ou recusada. */
export async function invoiceOutcome(invoiceId: string): Promise<InvoiceOutcome> {
  const inv = await getInvoice(invoiceId);
  if (inv.status === "paid") return { kind: "paid", invoiceId: inv.id };
  const piId = invoicePaymentIntentId(inv);
  if (piId) {
    const pi = await getPaymentIntent(piId);
    if (pi.status === "succeeded") return { kind: "paid", invoiceId: inv.id };
    if (pi.status === "processing") return { kind: "processing", invoiceId: inv.id };
    if ((pi.status === "requires_action" || pi.status === "requires_confirmation") && pi.client_secret) return { kind: "action", clientSecret: pi.client_secret, invoiceId: inv.id };
    return { kind: "declined", message: pi.last_payment_error?.message ?? "recusado", invoiceId: inv.id };
  }
  return { kind: "declined", message: "pagamento não iniciado", invoiceId: inv.id };
}

/* ---------------- Webhook ---------------- */

export { verifyWebhookSignature } from "@/lib/stripe-assinatura";
