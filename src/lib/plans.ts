/**
 * Planos, preços e regras puras de cobrança (sem imports: roda no navegador, no servidor e nos testes).
 * Códigos atuais: autonomo, escritorio, equipe, banca. Os antigos (mesa, sala, andar, sede) ainda podem
 * chegar por links (?plano=mesa) ou por linhas do banco antes da migração 20261209000100_1_planos.sql:
 * passe tudo o que vem de fora por parsePlan()/normalizePlan().
 */
export type PlanCode = "autonomo" | "escritorio" | "equipe" | "banca";

export const EXTRA_OAB_CENTS = 3990;
export const TRIAL_DAYS = 7;

export const PLANS: Record<PlanCode, {
  code: PlanCode; name: string; priceCents: number; oabs: number; tagline: string; recommended?: boolean;
}> = {
  autonomo:   { code: "autonomo",   name: "Autônomo",   priceCents: 7990,  oabs: 1,  tagline: "Para quem advoga por conta própria." },
  escritorio: { code: "escritorio", name: "Escritório", priceCents: 19990, oabs: 3,  tagline: "Para sociedades e escritórios pequenos.", recommended: true },
  equipe:     { code: "equipe",     name: "Equipe",     priceCents: 29990, oabs: 5,  tagline: "Para escritórios com time de apoio." },
  banca:      { code: "banca",      name: "Banca",      priceCents: 49990, oabs: 10, tagline: "Para bancas com várias frentes." },
};

export const PLAN_CODES = Object.keys(PLANS) as PlanCode[];
/** Plano padrão quando nada (ou algo inválido) foi escolhido. */
export const DEFAULT_PLAN: PlanCode = "escritorio";
/** Único plano que aceita OABs adicionais. */
export const EXTRA_OAB_PLAN: PlanCode = "banca";

/** Códigos antigos → atuais (links antigos e linhas ainda não migradas). */
export const LEGACY_PLAN_CODES: Readonly<Record<string, PlanCode>> = { mesa: "autonomo", sala: "escritorio", andar: "equipe", sede: "banca" };

export const isPlanCode = (v: unknown): v is PlanCode =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(PLANS, v);

/** Código atual do plano (aceita os antigos, espaços e maiúsculas); null se não for um plano. */
export function parsePlan(v: unknown): PlanCode | null {
  if (typeof v !== "string") return null;
  const k = v.trim().toLowerCase();
  if (isPlanCode(k)) return k;
  return Object.prototype.hasOwnProperty.call(LEGACY_PLAN_CODES, k) ? LEGACY_PLAN_CODES[k] : null;
}

/** Como parsePlan, mas sempre devolve um plano (o padrão quando o valor não é reconhecido). */
export function normalizePlan(v: unknown, fallback: PlanCode = DEFAULT_PLAN): PlanCode {
  return parsePlan(v) ?? fallback;
}

/** Nome do plano para exibir (aceita código antigo). */
export const planName = (v: unknown) => PLANS[normalizePlan(v)].name;

/** O plano aceita OABs adicionais? */
export const allowsExtraOabs = (plan: unknown) => parsePlan(plan) === EXTRA_OAB_PLAN;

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

/** Regra do teste grátis, igual em todo lugar (site, cadastro, FAQ, chat, ajuda). */
export const TRIAL_RULE = "7 dias grátis. Cadastre o cartão; a primeira cobrança é só no 8º dia e você cancela em 1 clique antes disso.";

/* ---------------- Ciclo de cobrança: mensal ou anual ---------------- */

/** Mensal (cobrado todo mês) ou anual (cobrado 1 vez por ano). */
export type BillingCycle = "monthly" | "annual";
export const BILLING_CYCLES = ["monthly", "annual"] as const;
/** No anual, paga-se 10 mensalidades pelos 12 meses: 2 meses grátis. */
export const ANNUAL_MONTHS_CHARGED = 10;
export const ANNUAL_FREE_MONTHS = 12 - ANNUAL_MONTHS_CHARGED;
/** Ciclo a partir de qualquer valor (aceita "anual"/"mensal"); o padrão é mensal. */
export const parseCycle = (v: unknown): BillingCycle => (v === "annual" || v === "anual" ? "annual" : "monthly");
export const cycleName = (c: BillingCycle) => (c === "annual" ? "Anual" : "Mensal");
/** Sufixo do preço: "/mês" ou "/ano". */
export const cycleSuffix = (c: BillingCycle) => (c === "annual" ? "/ano" : "/mês");

/** Valor de UMA cobrança do plano no ciclo (no anual, 10× o mensal, incluindo as OABs adicionais). */
export function planTotalCents(plan: PlanCode | string, extraOabs = 0, cycle: BillingCycle = "monthly") {
  const code = normalizePlan(plan);
  const mensal = PLANS[code].priceCents + (code === EXTRA_OAB_PLAN ? Math.max(0, extraOabs) * EXTRA_OAB_CENTS : 0);
  return cycle === "annual" ? mensal * ANNUAL_MONTHS_CHARGED : mensal;
}

/** Quanto o anual economiza em relação a 12 mensalidades (= 2 mensalidades). */
export const annualSavingsCents = (plan: PlanCode | string, extraOabs = 0) =>
  planTotalCents(plan, extraOabs) * 12 - planTotalCents(plan, extraOabs, "annual");

export function planOabLimit(plan: PlanCode | string, extraOabs = 0) {
  const code = normalizePlan(plan);
  return PLANS[code].oabs + (code === EXTRA_OAB_PLAN ? Math.max(0, extraOabs) : 0);
}

export const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Preço para vitrine (site, planos, cadastro): "R$79,90", sem o espaço entre o símbolo e o número. */
export const preco = (cents: number) => brl(cents).replace(/\s/g, "");

export const UFS = ["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"] as const;

/* ---------------- Regras de acesso pela cobrança ---------------- */

const DAY_MS = 86_400_000;

/** Carência curta: pagamento vencido e não pago perde o acesso depois destes dias. */
export const BILLING_GRACE_DAYS = 5;
/** Folga para a renovação no cartão (o evento da Stripe pode chegar com atraso). */
export const CARD_RENEWAL_TOLERANCE_DAYS = 2;
/**
 * Situações de assinatura que ainda podem cobrar ou ser pagas.
 * "trialing": assinatura no cartão criada no teste grátis, com a 1ª cobrança agendada (trial_end na Stripe) para o fim do teste.
 */
export const LIVE_SUB_STATUSES = ["active", "paid", "past_due", "pending", "future", "trialing"] as const;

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

/** Soma meses de calendário (dia 31 cai no último dia do mês de destino). */
export function addMonths(d: Date, n: number) {
  const r = new Date(d.getTime());
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + n);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}

/** Fim de um período do ciclo a partir de `d` (1 mês ou 12 meses). */
export const addCycle = (d: Date, cycle: BillingCycle) => addMonths(d, cycle === "annual" ? 12 : 1);

/**
 * A assinatura ainda garante acesso em `now`?
 * - ativa: até o fim do período pago (+ carência, pois o vencimento sem pagamento vira past_due);
 * - past_due: até o fim do período pago + carência curta;
 * - cancelada: só até o fim do período já pago, sem carência;
 * - pendente/futura/em teste: não garante acesso (no teste, quem garante é offices.trial_ends_at).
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

/* ---------------- Datas no fuso de Brasília ---------------- */

const BR_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" });

/** Dia (AAAA-MM-DD) em Brasília. */
export function brDay(d: Date | number | string) {
  return BR_DAY.format(new Date(typeof d === "string" ? Date.parse(d) : d));
}

/** Soma dias a um AAAA-MM-DD (calendário, sem fuso). */
export function addDaysYmd(ymd: string, days: number) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Dias de calendário de `a` até `b` (AAAA-MM-DD). */
export function daysBetweenYmd(a: string, b: string) {
  const t = (s: string) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((t(b) - t(a)) / DAY_MS);
}

/** "dd/mm" de um AAAA-MM-DD. */
export const ddmm = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;

/* ---------------- Teste grátis com cartão ---------------- */

/** 00:00 em Brasília (UTC-3, sem horário de verão desde 2019) de um AAAA-MM-DD. */
export const brMidnight = (ymd: string) => new Date(`${ymd}T00:00:00-03:00`);

/**
 * Fim do teste a partir do momento em que ele começa: 00:00 (Brasília) do dia da 1ª cobrança (início + 7 dias).
 * A Stripe recebe esse instante como trial_end: alinhar o fim do teste ao início do dia da cobrança faz o
 * "cancele até" mostrado no app coincidir com o dia em que a cobrança acontece.
 * Ex.: começou em 01/12 às 10h → fim 08/12 00:00 → teste até 07/12, 1ª cobrança em 08/12.
 */
export function trialEndsAtFrom(start: Date | number = Date.now()) {
  return brMidnight(addDaysYmd(brDay(new Date(start)), TRIAL_DAYS));
}

/**
 * Dia (AAAA-MM-DD) de início/retomada da cobrança, para exibir nas mensagens do app.
 * Usa o dia em UTC do instante: para o fim do teste (00:00 Brasília = 03:00 UTC) é o mesmo dia de Brasília;
 * para um fim de ciclo às 00:00 UTC é o próprio dia do ciclo. Nunca cai num dia antes do instante.
 */
export function subscriptionStartDate(startAt: Date | string) {
  return new Date(startAt).toISOString().slice(0, 10);
}

/**
 * Datas do teste para exibir: o último dia de teste e o dia da 1ª cobrança ("8º dia").
 * Ex.: teste começou em 01/12 às 10h → trial_ends_at 08/12 às 10h → teste até 07/12, 1ª cobrança em 08/12.
 */
export function trialDates(trialEndsAt: string | Date) {
  const chargeDay = brDay(trialEndsAt instanceof Date ? trialEndsAt : Date.parse(trialEndsAt));
  return { lastDay: addDaysYmd(chargeDay, -1), chargeDay };
}

export type TrialNotice = "trial_d2" | "trial_d0";

/**
 * Aviso de fim de teste devido hoje (cron diário, idempotente pelo registro do que já foi enviado):
 *  - "trial_d0": é o último dia de teste (ou já passou dele, mas a cobrança ainda não aconteceu).
 * O aviso de 2 dias antes ("trial_d2") foi desligado: o tipo continua para ler registros antigos.
 * Se o cron falhar num dia, o aviso sai no dia seguinte (enquanto a cobrança não acontece).
 */
export function trialNoticeDue(trialEndsAt: string | null, now: number, sent: readonly string[]): TrialNotice | null {
  const end = trialEndsAt ? Date.parse(trialEndsAt) : NaN;
  if (!Number.isFinite(end) || end <= now) return null;
  const left = daysBetweenYmd(brDay(now), trialDates(trialEndsAt!).lastDay);
  if (left <= 0) return sent.includes("trial_d0") ? null : "trial_d0";
  return null;
}

/** Texto do aviso de fim de teste. */
export function trialNoticeText(kind: TrialNotice, trialEndsAt: string, amountCents: number) {
  const { lastDay, chargeDay } = trialDates(trialEndsAt);
  return {
    title: kind === "trial_d0" ? "Último dia do teste grátis" : "Seu teste grátis termina em breve",
    body: `Seu teste termina em ${ddmm(lastDay)}; a primeira cobrança de ${brl(amountCents)} será em ${ddmm(chargeDay)}. Para não ser cobrado, cancele em Escritório › Plano.`,
  };
}

/* ---------------- Cancelamento e reativação ---------------- */

type SubLite = { status: string; current_period_end: string | null; canceled_at?: string | null };
export type CancelInput = { officeStatus: string; trialEndsAt: string | null; subs: SubLite[] };
export type CancelOutcome =
  | { kind: "trial"; accessUntil: string }   // no teste: nada é cobrado; acesso até o fim do teste
  | { kind: "paid"; accessUntil: string }    // com período pago: sem novas cobranças; acesso até o fim dele
  | { kind: "due" }                          // pagamento pendente sem período vigente: modo leitura agora
  | { kind: "none" };                        // nada a cancelar

const isLive = (s: SubLite) => (LIVE_SUB_STATUSES as readonly string[]).includes(s.status);

/** O que acontece se o escritório cancelar a assinatura agora. */
export function cancellationOutcome(i: CancelInput, now = Date.now()): CancelOutcome {
  const live = i.subs.filter(isLive);
  if (!live.length) return { kind: "none" };
  if (i.officeStatus === "trialing" && i.trialEndsAt && Date.parse(i.trialEndsAt) > now) return { kind: "trial", accessUntil: i.trialEndsAt };
  const ends = live
    .filter((s) => ["active", "paid", "past_due", "trialing"].includes(s.status) && s.current_period_end && Date.parse(s.current_period_end) > now)
    .map((s) => Date.parse(s.current_period_end!));
  if (ends.length) return { kind: "paid", accessUntil: new Date(Math.max(...ends)).toISOString() };
  return { kind: "due" };
}

/** Frase da confirmação do cancelamento (o que a pessoa precisa saber antes de clicar). */
export function cancellationMessage(o: CancelOutcome) {
  switch (o.kind) {
    case "trial": return `Você não será cobrado. O acesso continua até ${ddmm(trialDates(o.accessUntil).lastDay)} (fim do teste).`;
    case "paid": return `Não haverá novas cobranças. Você mantém o acesso até ${ddmm(brDay(o.accessUntil))}, fim do período já pago.`;
    case "due": return "Não haverá novas cobranças. Como o pagamento está pendente, o escritório passa para modo leitura agora.";
    default: return "Não há assinatura para cancelar.";
  }
}

export type Reactivation =
  | { kind: "trial"; startAt: string }  // ainda no teste: 1ª cobrança no fim do teste
  | { kind: "paid"; startAt: string }   // ainda no período pago: 1ª cobrança no fim dele (sem cobrança em dobro)
  | { kind: "now" };                    // sem período vigente: assinar de novo, com cobrança agora

/** Quando começa a cobrar uma assinatura reativada. */
export function reactivationStart(i: CancelInput, now = Date.now()): Reactivation {
  if (i.officeStatus === "trialing" && i.trialEndsAt && Date.parse(i.trialEndsAt) > now) return { kind: "trial", startAt: i.trialEndsAt };
  const ends = i.subs
    .filter((s) => s.status === "canceled" && s.current_period_end && Date.parse(s.current_period_end) > now)
    .map((s) => Date.parse(s.current_period_end!));
  if (ends.length && (i.officeStatus === "active" || i.officeStatus === "past_due")) return { kind: "paid", startAt: new Date(Math.max(...ends)).toISOString() };
  return { kind: "now" };
}

/**
 * Assinatura cancelada pelo escritório que ainda dá acesso (para "Assinatura cancelada em dd/mm. Acesso até dd/mm.").
 * Null se há assinatura viva (nada cancelado) ou se o acesso já acabou.
 */
export function canceledState(i: CancelInput, now = Date.now()): { canceledAt: string | null; accessUntil: string; trial: boolean } | null {
  if (i.subs.some(isLive)) return null;
  const last = i.subs.filter((s) => s.status === "canceled").sort((a, b) => Date.parse(b.canceled_at ?? "") - Date.parse(a.canceled_at ?? ""))[0];
  if (!last) return null;
  if (i.officeStatus === "trialing" && i.trialEndsAt && Date.parse(i.trialEndsAt) > now) {
    return { canceledAt: last.canceled_at ?? null, accessUntil: i.trialEndsAt, trial: true };
  }
  if ((i.officeStatus === "active" || i.officeStatus === "past_due") && last.current_period_end && Date.parse(last.current_period_end) > now) {
    return { canceledAt: last.canceled_at ?? null, accessUntil: last.current_period_end, trial: false };
  }
  return null;
}

/** "Assinatura cancelada em dd/mm. Acesso até dd/mm." */
export function canceledStateText(c: { canceledAt: string | null; accessUntil: string; trial: boolean }) {
  const ate = ddmm(c.trial ? trialDates(c.accessUntil).lastDay : brDay(c.accessUntil));
  return `${c.canceledAt ? `Assinatura cancelada em ${ddmm(brDay(c.canceledAt))}. ` : "Assinatura cancelada. "}Acesso até ${ate}.`;
}

/** Chave anti-abuso do cartão (6 primeiros + 4 últimos + validade), antes do hash. Null se faltar algum dado. */
export function cardFingerprint(c: { first_six_digits?: string | null; last_four_digits?: string | null; exp_month?: number | string | null; exp_year?: number | string | null }) {
  const six = String(c.first_six_digits ?? "").replace(/\D/g, "");
  const four = String(c.last_four_digits ?? "").replace(/\D/g, "");
  const mm = Number(c.exp_month), yy = Number(c.exp_year);
  if (six.length !== 6 || four.length !== 4 || !(mm >= 1 && mm <= 12) || !(yy > 0)) return null;
  const yyyy = yy < 100 ? 2000 + yy : yy;
  return `${six}${four}${String(mm).padStart(2, "0")}${yyyy}`;
}

/** Motivos do cancelamento (opcional; vão para o registro de atividades). */
export const MOTIVOS_CANCELAMENTO = ["Preço", "Faltou função", "Vou usar outro", "Outro"] as const;

/* ---------------- Catálogo na Stripe (um produto por plano; preços por lookup_key) ---------------- */

/** Produto da Stripe de cada plano (id fixo, criado antes pelo script do catálogo). */
export const stripeProdutoPlano = (plan: PlanCode) => ({ id: `advogando_plano_${plan}`, name: `Advogando — Plano ${PLANS[plan].name}` });
/** Produto da Stripe da OAB adicional. */
export const STRIPE_PRODUTO_OAB_EXTRA = { id: "advogando_oab_extra", name: "Advogando — OAB adicional" } as const;
/** lookup_key do preço do plano no ciclo (o valor entra na chave: mudou o preço, nasce outro). */
export function lookupKeyPlano(plan: PlanCode, cycle: BillingCycle = "monthly") {
  const cents = PLANS[plan].priceCents * (cycle === "annual" ? ANNUAL_MONTHS_CHARGED : 1);
  return `advogando_${plan}_${cents}${cycle === "annual" ? "_ano" : ""}`;
}
/** lookup_key do preço da OAB adicional no ciclo. */
export function lookupKeyOabExtra(cycle: BillingCycle = "monthly") {
  return `advogando_oab_extra_${extraOabCycleCents(cycle)}${cycle === "annual" ? "_ano" : ""}`;
}

/* ---------------- OABs adicionais na assinatura viva (sem passar pelo checkout) ---------------- */

/** Máximo de OABs adicionais aceitas no formulário. */
export const MAX_EXTRA_OABS = 90;
/** Valor de 1 OAB adicional por cobrança do ciclo (mensal R$ 39,90; anual 10×: R$ 399,00). */
export const extraOabCycleCents = (cycle: BillingCycle = "monthly") => EXTRA_OAB_CENTS * (cycle === "annual" ? ANNUAL_MONTHS_CHARGED : 1);

/** Item de assinatura da Stripe (só o que importa para achar a OAB adicional). */
export type ItemStripeOab = { quantity?: number | null; price?: { lookup_key?: string | null; product?: string | { id?: string } | null } | null };

/**
 * Quantas OABs adicionais a assinatura da Stripe tem, pelos itens (preço advogando_oab_extra_* ou produto
 * advogando_oab_extra). Null se algum item não é reconhecido (nem plano nem OAB adicional): aí não dá para
 * afirmar a quantidade e nada deve ser sincronizado.
 */
export function oabsExtrasNosItens(items: readonly ItemStripeOab[] | null | undefined): number | null {
  if (!items?.length) return null;
  let extra = 0;
  for (const it of items) {
    const lk = it.price?.lookup_key ?? "";
    const prod = typeof it.price?.product === "string" ? it.price.product : it.price?.product?.id ?? "";
    if (lk.startsWith("advogando_oab_extra_") || prod === STRIPE_PRODUTO_OAB_EXTRA.id) { extra += Math.max(0, Math.trunc(it.quantity ?? 0)); continue; }
    if (/^advogando_[a-z]+_\d+(_ano)?$/.test(lk) || prod.startsWith("advogando_plano_") || prod === "advogando_assinatura") continue;
    return null;
  }
  return extra;
}

/** Assinatura local, só os campos que decidem o caminho da mudança de OABs adicionais. */
export type SubOabExtra = {
  status: string; plan: string; payment_method: string | null; stripe_subscription_id: string | null;
  amount_cents: number; current_period_end: string | null;
};

/**
 * Por onde muda a quantidade de OABs adicionais:
 *  - "indisponivel": o plano não aceita OAB adicional;
 *  - "teste": assinatura no cartão em teste grátis → muda na própria assinatura, nada é cobrado agora;
 *  - "ativa": assinatura no cartão ativa e já paga → aumentar cobra hoje o proporcional; diminuir vale na renovação;
 *  - "checkout": cortesia, sem cartão, mais de uma assinatura viva, pagamento pendente etc. → formulário do plano.
 */
export type ModoOabExtra = "indisponivel" | "teste" | "ativa" | "checkout";

export function modoOabExtra(i: {
  officePlan: string; officeStatus: string; trialEndsAt: string | null;
  /** Assinaturas do escritório (todas; só as vivas contam). */
  subs: readonly SubOabExtra[];
  /** A assinatura viva já teve pagamento pago? */
  jaCobrou: (s: SubOabExtra) => boolean;
}, now = Date.now()): { modo: ModoOabExtra; sub: SubOabExtra | null } {
  if (!allowsExtraOabs(i.officePlan)) return { modo: "indisponivel", sub: null };
  const vivas = i.subs.filter((s) => (LIVE_SUB_STATUSES as readonly string[]).includes(s.status));
  if (vivas.length !== 1) return { modo: "checkout", sub: null };
  const s = vivas[0];
  if (!allowsExtraOabs(s.plan)) return { modo: "checkout", sub: null };
  // Cortesia (valor 0, sem forma de pagamento) e assinatura sem cartão na Stripe: formulário do plano.
  if (s.payment_method !== "credit_card" || !s.stripe_subscription_id || !(s.amount_cents > 0)) return { modo: "checkout", sub: null };
  if (s.status === "trialing") {
    const emTeste = i.officeStatus === "trialing" && !!i.trialEndsAt && Date.parse(i.trialEndsAt) > now;
    return emTeste ? { modo: "teste", sub: s } : { modo: "checkout", sub: null };
  }
  if ((s.status === "active" || s.status === "paid") && i.officeStatus === "active" && i.jaCobrou(s)
    && !!s.current_period_end && Date.parse(s.current_period_end) > now) return { modo: "ativa", sub: s };
  return { modo: "checkout", sub: null };
}

export type MudancaOabExtra =
  | { kind: "invalido" }
  | { kind: "igual" }
  | { kind: "pausar_antes"; excedentes: number; limite: number }  // diminuir exige pausar OABs antes
  | { kind: "teste"; delta: number }                              // no teste: entra na 1ª cobrança
  // ativa, aumentar: proporcional hoje só das que passam das já pagas no período (`jaPagas` delas não são cobradas)
  | { kind: "cobrar_agora"; delta: number; jaPagas?: number }
  // ativa, aumentar sem cobrança hoje: voltar até as já pagas neste período, ou faltam poucas horas para a renovação
  | { kind: "incluir_sem_cobranca"; delta: number; motivo: "ja_pagas" | "fim_do_periodo" }
  | { kind: "reduzir"; delta: number };                           // ativa, diminuir: vale na renovação (delta < 0)

/**
 * O que acontece ao mudar de `atual` para `novo` OABs adicionais.
 * Diminuir só é aceito se as OABs ativas já cabem no novo limite (a pessoa pausa antes): assim o limite nunca cai
 * abaixo do que está em uso. `pagas`: quantas já foram pagas no período atual (diminuiu sem estorno e quer voltar):
 * até esse número não se cobra de novo.
 */
export function mudancaOabExtra(modo: "teste" | "ativa", plan: string, atual: number, novo: unknown, ativas: number, pagas = atual): MudancaOabExtra {
  if (typeof novo !== "number" || !Number.isInteger(novo) || novo < 0 || novo > MAX_EXTRA_OABS) return { kind: "invalido" };
  if (novo === atual) return { kind: "igual" };
  const delta = novo - atual;
  if (delta < 0) {
    const limite = planOabLimit(plan, novo);
    if (ativas > limite) return { kind: "pausar_antes", excedentes: ativas - limite, limite };
  }
  if (modo === "teste") return { kind: "teste", delta };
  if (delta < 0) return { kind: "reduzir", delta };
  const jaPagas = Math.max(0, Math.min(novo, pagas) - atual);
  if (jaPagas >= delta) return { kind: "incluir_sem_cobranca", delta, motivo: "ja_pagas" };
  return jaPagas > 0 ? { kind: "cobrar_agora", delta, jaPagas } : { kind: "cobrar_agora", delta };
}

/** OABs cobradas hoje num aumento (as já pagas no período não entram). */
export const oabsCobradasHoje = (m: MudancaOabExtra) => (m.kind === "cobrar_agora" ? m.delta - (m.jaPagas ?? 0) : 0);

/**
 * Menor cobrança proporcional feita na hora. Abaixo disso (fim do período) a Stripe não cobra o cartão: joga o valor
 * na próxima fatura, que sairia diferente do contratado. Margem sobre o mínimo da Stripe em BRL (R$ 0,50).
 */
export const MIN_COBRANCA_OAB_CENTS = 100;

/** Aumento cuja cobrança de hoje ficaria abaixo do mínimo: entra sem cobrança e vale na renovação. */
export function ajustarCobrancaMinima(m: MudancaOabExtra, hojeEstimadoCents: number): MudancaOabExtra {
  if (m.kind === "cobrar_agora" && hojeEstimadoCents < MIN_COBRANCA_OAB_CENTS) return { kind: "incluir_sem_cobranca", delta: m.delta, motivo: "fim_do_periodo" };
  return m;
}

/**
 * Quantas OABs adicionais já foram pagas no período atual. Ao diminuir sem estorno, guardamos nos metadados da
 * assinatura da Stripe a quantidade paga (`oabs_pagas`) e o fim do período (`oabs_pagas_fim`); vale só nesse período.
 */
export function oabsPagasNoPeriodo(meta: Record<string, string> | null | undefined, fimPeriodo: string | null, atual: number): number {
  const n = Number(meta?.oabs_pagas);
  const fim = meta?.oabs_pagas_fim;
  if (!fimPeriodo || !fim || !Number.isInteger(n) || n < 0) return atual;
  if (Date.parse(fim) !== Date.parse(fimPeriodo)) return atual;
  return Math.max(atual, n);
}

/**
 * Como a assinatura da Stripe recebe a mudança, conferindo com o modo calculado aqui:
 *  - teste aqui e trialing lá: "teste";
 *  - ativa aqui e active lá: "ativa";
 *  - ativa aqui e trialing lá: cobrança adiada (crédito de indicação, adiamento do admin). Se a próxima cobrança é
 *    em até 45 dias: "adiada" (sem cobrança hoje; entra na próxima). Mais longe (troca para o anual): "checkout";
 *  - qualquer outra coisa: "checkout".
 */
export function modoNaStripe(modo: "teste" | "ativa", st: { status: string; trial_end?: number | null }, now = Date.now()): "teste" | "ativa" | "adiada" | "checkout" {
  if (modo === "teste") return st.status === "trialing" ? "teste" : "checkout";
  if (st.status === "active") return "ativa";
  if (st.status === "trialing" && st.trial_end && st.trial_end * 1000 > now && st.trial_end * 1000 - now <= 45 * 86_400_000) return "adiada";
  return "checkout";
}

/** Linha de fatura da Stripe (só o que importa para a quantidade cobrada numa mudança). */
export type LinhaFaturaOab = { amount?: number | null; quantity?: number | null };
/** Maior quantidade cobrada nas linhas positivas de uma fatura de mudança (a nova quantidade de OABs). Null se não há. */
export function quantidadeCobradaNaMudanca(lines: readonly LinhaFaturaOab[] | null | undefined): number | null {
  const qs = (lines ?? []).filter((l) => (l.amount ?? 0) > 0 && typeof l.quantity === "number").map((l) => l.quantity as number);
  return qs.length ? Math.max(...qs) : null;
}

/** Pagamento do proporcional de OABs adicionais (fatura de mudança): não é renovação. */
export const ehPagamentoDeMudanca = (raw: unknown) => {
  const r = (raw ?? {}) as { billing_reason?: unknown; motivo?: unknown };
  return r.billing_reason === "subscription_update" || r.motivo === "oabs_adicionais";
};

/**
 * Proporcional de `delta` OABs adicionais pelo restante do período pago (estimativa; a cobrança real é a da Stripe).
 * Restante = (fim − agora) / (fim − início), entre 0 e 1. Arredonda para o centavo.
 */
export function proporcionalOabExtraCents(p: { delta: number; cycle: BillingCycle; inicio: string | number; fim: string | number; agora?: number }) {
  const ini = typeof p.inicio === "number" ? p.inicio : Date.parse(p.inicio);
  const fim = typeof p.fim === "number" ? p.fim : Date.parse(p.fim);
  const agora = p.agora ?? Date.now();
  if (!(p.delta > 0) || !Number.isFinite(ini) || !Number.isFinite(fim) || fim <= ini) return 0;
  const frac = Math.min(1, Math.max(0, (fim - agora) / (fim - ini)));
  return Math.round(p.delta * extraOabCycleCents(p.cycle) * frac);
}

/** Início do período pago a partir do fim (quando a Stripe não informa): 1 mês ou 12 meses antes. */
export const inicioDoPeriodo = (fim: string, cycle: BillingCycle) => addMonths(new Date(fim), cycle === "annual" ? -12 : -1).toISOString();

/** Texto mostrado antes de confirmar a mudança de OABs adicionais. */
export function textoPreviaOabExtra(m: MudancaOabExtra, cycle: BillingCycle, p: { hojeCents?: number; fimPeriodo?: string | null; proximaCobranca?: string | null } = {}) {
  const suf = cycleSuffix(cycle);
  switch (m.kind) {
    case "teste":
      if (p.proximaCobranca) {
        // Cobrança adiada (crédito, adiamento): nada hoje; entra na próxima cobrança.
        const valor = `${m.delta > 0 ? "+" : "−"}${brl(Math.abs(m.delta) * extraOabCycleCents(cycle))}${suf}`;
        return `Sem cobrança hoje. Entra na próxima cobrança, em ${ddmm(brDay(p.proximaCobranca))}: ${valor}`;
      }
      return m.delta > 0
        ? `Entra no fim do teste: +${brl(m.delta * extraOabCycleCents(cycle))}${suf}`
        : `Entra no fim do teste: −${brl(-m.delta * extraOabCycleCents(cycle))}${suf}`;
    case "cobrar_agora": {
      const ate = p.fimPeriodo ? ` (proporcional até ${ddmm(brDay(p.fimPeriodo))})` : "";
      return `Cobrança hoje: ${brl(p.hojeCents ?? 0)}${ate} e depois +${brl(m.delta * extraOabCycleCents(cycle))}${suf} junto com o plano`;
    }
    case "incluir_sem_cobranca": {
      const porque = m.motivo === "ja_pagas" ? "elas já foram pagas neste período" : "o período já está no fim";
      const em = p.fimPeriodo ? ` a partir de ${ddmm(brDay(p.fimPeriodo))}` : "";
      return `Sem cobrança hoje (${porque}). Depois +${brl(m.delta * extraOabCycleCents(cycle))}${suf} junto com o plano${em}`;
    }
    case "reduzir":
      return `Sem cobrança hoje. ${p.fimPeriodo ? `A partir da renovação em ${ddmm(brDay(p.fimPeriodo))}` : "A partir da próxima renovação"}: −${brl(-m.delta * extraOabCycleCents(cycle))}${suf}`;
    case "pausar_antes":
      return `Há OABs ativas demais para esse número. Pause ${m.excedentes === 1 ? "1 OAB" : `${m.excedentes} OABs`} em Escritório › Captura antes de diminuir.`;
    case "igual":
      return "Nada muda.";
    default:
      return `Escolha um número de 0 a ${MAX_EXTRA_OABS}.`;
  }
}
