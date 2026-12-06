import { addCycle, type BillingCycle } from "@/lib/plans";

/**
 * Regra da cortesia (mensalidade ou anuidade grátis dada pelo admin), usada pela action darCortesia
 * e pela lista de escritórios (para a confirmação mostrar até quando fica). Módulo puro, sem banco.
 */

export type CortesiaSub = {
  status: string;
  current_period_end: string | null;
  trial_ends_at?: string | null;
  stripe_subscription_id?: string | null;
  /** Criação da linha (para saber se uma tentativa pending/future é velha e pode ser encerrada). */
  created_at?: string | null;
};
export type CortesiaOffice = { status: string; trial_ends_at: string | null };

/** Assinaturas da Stripe que ainda vão cobrar (precisam ter a próxima cobrança adiada). */
export const STRIPE_ADIAVEIS = ["active", "paid", "trialing"] as const;
/** Situações que bloqueiam a cortesia: cobrança em atraso ou pagamento em processamento na Stripe. */
export const STRIPE_BLOQUEIA = ["past_due", "pending", "future"] as const;
/** Tentativa pending/future criada há mais tempo que isto foi abandonada: a cortesia a encerra e segue. */
export const TENTATIVA_VELHA_MS = 3 * 60_000;
/** Tentativa pending/future velha (abandonada). Sem created_at: conta como recente (bloqueia). */
export const tentativaVelha = (s: CortesiaSub, now = Date.now()) =>
  (s.status === "pending" || s.status === "future") && !!s.created_at && now - Date.parse(s.created_at) >= TENTATIVA_VELHA_MS;

const futuro = (s: string | null | undefined, now: number) => {
  const t = s ? Date.parse(s) : NaN;
  return Number.isFinite(t) && t > now ? t : null;
};

/**
 * De onde a cortesia começa a contar: o fim do período pago que ainda vale (assinatura ativa ou cancelada
 * com período pago no futuro, inclusive cortesias anteriores) ou o fim do teste grátis em curso; senão, agora.
 * Assim nenhum dia já pago ou de teste é perdido.
 */
export function inicioCortesia(office: CortesiaOffice, subs: CortesiaSub[], now = Date.now()): number {
  let base = now;
  for (const s of subs) {
    if (["active", "paid", "canceled"].includes(s.status)) base = Math.max(base, futuro(s.current_period_end, now) ?? now);
    if (s.status === "trialing") base = Math.max(base, futuro(s.trial_ends_at, now) ?? now);
  }
  if (office.status === "trialing") base = Math.max(base, futuro(office.trial_ends_at, now) ?? now);
  return base;
}

/** Novo fim do acesso com a cortesia (1 mês ou 12 meses depois do início). */
export const fimCortesia = (office: CortesiaOffice, subs: CortesiaSub[], ciclo: BillingCycle, now = Date.now()) =>
  addCycle(new Date(inicioCortesia(office, subs, now)), ciclo);

/** Motivo para não dar a cortesia agora (ou null). */
export function bloqueioCortesia(subs: CortesiaSub[], now = Date.now()): string | null {
  const st = subs.filter((s) => !!s.stripe_subscription_id);
  if (st.some((s) => s.status === "past_due")) {
    return "Há cobrança em atraso na Stripe. Resolva a fatura em aberto (ou cancele a assinatura) antes de dar a cortesia.";
  }
  // Tentativas velhas (mais de 3 minutos) não bloqueiam: darCortesia as encerra (fatura anulada) antes de seguir.
  if (st.some((s) => (s.status === "pending" || s.status === "future") && !tentativaVelha(s, now))) {
    return "Há um pagamento em processamento na Stripe. Aguarde alguns minutos e tente de novo.";
  }
  return null;
}

/** Data curta (dd/mm/aaaa) em Brasília. */
export const diaBR = (d: Date | number) =>
  new Date(d).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" });
