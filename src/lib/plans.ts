export type PlanCode = "mesa" | "sala" | "andar" | "sede";

export const EXTRA_OAB_CENTS = 3990;
export const TRIAL_DAYS = 7;

export const PLANS: Record<PlanCode, {
  code: PlanCode; name: string; priceCents: number; oabs: number; tagline: string; recommended?: boolean;
}> = {
  mesa:  { code: "mesa",  name: "Mesa",  priceCents: 7990,  oabs: 1,  tagline: "Para quem advoga sozinho." },
  sala:  { code: "sala",  name: "Sala",  priceCents: 19990, oabs: 3,  tagline: "Para sócios e escritórios pequenos.", recommended: true },
  andar: { code: "andar", name: "Andar", priceCents: 29990, oabs: 5,  tagline: "Para escritórios com equipe." },
  sede:  { code: "sede",  name: "Sede",  priceCents: 49990, oabs: 10, tagline: "Para sociedades maiores." },
};

export const PLAN_FEATURES = [
  "Captura no DJEN de hora em hora nos dias úteis, em todos os tribunais",
  "Resumo de cada publicação com IA",
  "Prazo sugerido com a conta explicada e meta interna",
  "Lembretes de prazo no celular e no sino do app",
  "Agenda, Board de tarefas e processos",
  "Clientes (CPF/CNPJ validado) e financeiro do escritório",
  "Usuários ilimitados, com convites para a equipe",
  "Exportação dos seus dados quando quiser",
];

export function planTotalCents(plan: PlanCode, extraOabs = 0) {
  const p = PLANS[plan];
  return p.priceCents + (plan === "sede" ? Math.max(0, extraOabs) * EXTRA_OAB_CENTS : 0);
}

export function planOabLimit(plan: PlanCode, extraOabs = 0) {
  return PLANS[plan].oabs + (plan === "sede" ? Math.max(0, extraOabs) : 0);
}

export const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const UFS = ["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"] as const;

/* ---------------- Regras de acesso pela cobrança (sem colunas novas de banco) ---------------- */

const DAY_MS = 86_400_000;

/** Carência curta: pagamento vencido e não pago perde o acesso depois destes dias. */
export const BILLING_GRACE_DAYS = 5;
/** Folga para a renovação no cartão (o evento do Pagar.me pode chegar com atraso). */
export const CARD_RENEWAL_TOLERANCE_DAYS = 2;
/** Situações de assinatura que ainda podem cobrar ou ser pagas. */
export const LIVE_SUB_STATUSES = ["active", "paid", "past_due", "pending", "future"] as const;

export type SubAccessRow = {
  status: string;
  payment_method?: string | null;
  current_period_end: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

/** Soma 1 mês de calendário (dia 31 cai no último dia do mês seguinte). */
export function addOneMonth(d: Date) {
  const r = new Date(d.getTime());
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + 1);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}

/**
 * A assinatura ainda garante acesso em `now`?
 * - ativa: até o fim do período pago (+ carência, pois o vencimento sem pagamento vira past_due);
 * - past_due: até o fim do período pago + carência curta;
 * - cancelada: só até o fim do período já pago, sem carência;
 * - pendente/futura: não garante acesso.
 */
export function subscriptionGrantsAccess(s: SubAccessRow, now = Date.now()) {
  const tol = s.payment_method === "credit_card" ? CARD_RENEWAL_TOLERANCE_DAYS * DAY_MS : 0;
  const grace = BILLING_GRACE_DAYS * DAY_MS;
  let end = s.current_period_end ? Date.parse(s.current_period_end) : NaN;
  if (s.status === "canceled") return Number.isFinite(end) && end > now;
  if (s.status === "active" || s.status === "paid") {
    if (!Number.isFinite(end) && s.created_at) end = addOneMonth(new Date(s.created_at)).getTime();
    return Number.isFinite(end) && end + tol + grace > now;
  }
  if (s.status === "past_due") {
    if (!Number.isFinite(end) && s.updated_at) end = Date.parse(s.updated_at);
    return Number.isFinite(end) && end + tol + grace > now;
  }
  return false;
}
