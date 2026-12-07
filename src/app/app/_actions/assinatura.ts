"use server";
/**
 * Escritório › Plano: cancelar, reativar e trocar do mensal para o anual pelo próprio painel.
 * Só sócios (titular ou sócio-administrador) com a permissão "plano.gerenciar".
 * Idempotentes: clicar duas vezes não cancela nem cria nada em dobro. Nunca lançam.
 * Cada uma roda com a trava de cobrança do escritório (src/lib/trava-cobranca.ts): uma operação de pagamento de
 * cada vez (abas, clique duplo, cortesia do admin ao mesmo tempo).
 */
import { revalidatePath } from "next/cache";
import { requireOffice, logActivity } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { can } from "@/lib/permissions";
import { cancelSubscription, type createSubscription, isStripeConfigured, StripeError } from "@/lib/stripe";
import { enforceBillingAccess } from "@/lib/cobranca";
import { assinarECobrarAgora, criarAssinaturaNaoDesfeita, encerrarTentativaNaStripe, encerrarTentativasVelhas } from "@/lib/cobrar-agora";
import { onInvoice } from "@/lib/stripe-eventos";
import { comTravaCobranca, TRAVA_OCUPADA_MSG } from "@/lib/trava-cobranca";
import { idsComCreditoUsado, idsComCreditoPendente, CREDITO_PENDENTE_MSG } from "@/lib/indicacao-credito";
import {
  LIVE_SUB_STATUSES, cancellationOutcome, cancellationMessage, reactivationStart, planTotalCents, normalizePlan, allowsExtraOabs,
  ddmm, trialDates, subscriptionStartDate, MOTIVOS_CANCELAMENTO, parseCycle, addMonths, subscriptionGrantsAccess, brl, brDay, cycleSuffix,
} from "@/lib/plans";

type R =
  | { ok: true; message?: string; action?: { clientSecret: string; subscriptionId: string } }
  | { ok: false; error: string; needCheckout?: boolean };
const fail = (error: string, extra: { needCheckout?: boolean } = {}): R => ({ ok: false, error, ...extra });


type SubRow = {
  id: string; status: string; plan: string; extra_oabs: number; payment_method: string | null;
  billing_cycle: string | null; stripe_subscription_id: string | null; stripe_customer_id: string | null; stripe_payment_method_id: string | null;
  card_brand: string | null; card_last4: string | null;
  current_period_end: string | null; trial_ends_at: string | null; canceled_at: string | null; created_at: string;
};
const COLS = "id, status, plan, extra_oabs, payment_method, billing_cycle, stripe_subscription_id, stripe_customer_id, stripe_payment_method_id, card_brand, card_last4, current_period_end, trial_ends_at, canceled_at, created_at";

type Admin = ReturnType<typeof createAdminClient>;
type Ctx = Awaited<ReturnType<typeof requireOffice>>;
const isLive = (s: SubRow) => (LIVE_SUB_STATUSES as readonly string[]).includes(s.status);
/** Cortesia do admin: sem forma de pagamento e sem assinatura na Stripe. Nunca é cancelada pelo painel. */
const isCortesia = (s: SubRow) => !s.payment_method && !s.stripe_subscription_id;
/** Fim mais distante das cortesias ainda vigentes (ativa, ou "canceled" por engano, com fim no futuro). */
function fimCortesiaVigente(subs: SubRow[], now = Date.now()): string | null {
  const fins = subs.filter((s) => isCortesia(s) && (s.status === "active" || s.status === "canceled") && !!s.current_period_end && Date.parse(s.current_period_end) > now)
    .map((s) => Date.parse(s.current_period_end!));
  return fins.length ? new Date(Math.max(...fins)).toISOString() : null;
}
/** Ids das assinaturas (entre as dadas) que já têm pagamento pago. Lança se a consulta falhar. */
async function idsQueCobraram(admin: Admin, officeId: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { data, error } = await admin.from("payments").select("subscription_id").eq("office_id", officeId).eq("status", "paid").in("subscription_id", ids);
  if (error) throw new Error(`payments: ${error.message}`);
  return new Set(((data ?? []) as { subscription_id: string | null }[]).map((r) => r.subscription_id).filter((x): x is string => !!x));
}
const EM_PROCESSAMENTO = "Já existe um pagamento em processamento. Aguarde alguns minutos e atualize a página.";
const PAGAMENTO_CONFIRMADO = "Um pagamento deste escritório acabou de ser confirmado. Atualize a página para ver a situação do plano.";
/** Tentativa de cobrança criada há menos de 3 minutos (pode estar sendo paga agora em outra aba). */
const tentativaRecente = (subs: SubRow[], now = Date.now()) =>
  subs.some((s) => (s.status === "pending" || s.status === "future") && now - Date.parse(s.created_at) < 3 * 60_000);

/** `cadastro`: só o titular, durante o cadastro em etapas (cancelar o teste antes de concluir; ver requireOffice). */
async function sociosCtx(opts: { cadastro?: boolean } = {}) {
  const ctx = await requireOffice(opts);
  if (ctx.preview) return { error: PREVIEW_BLOCKED_MSG } as const;
  if ((ctx.role !== "owner" && ctx.role !== "admin") || !(await can(ctx, "plano.gerenciar"))) {
    return { error: "Só sócios que gerenciam o plano podem fazer isso." } as const;
  }
  return { ctx } as const;
}

/** Erros do Next (redirect/notFound) sobem; os demais viram a mensagem dada. */
function capturar(e: unknown, onde: string, msg: string): R {
  const digest = (e as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
  console.error(onde, (e as Error).message);
  return fail(msg);
}

/**
 * Cancela a assinatura:
 *  - no teste: cancela na Stripe (sem cobrança) e o acesso segue até o fim do teste;
 *  - com período pago: cancela na Stripe agora (sem novas cobranças) e o acesso segue até o fim do período;
 *  - com pagamento pendente e sem período vigente: modo leitura agora.
 */
export async function cancelarAssinaturaAction(motivo?: string): Promise<R> {
  return cancelarCom(motivo, false);
}

/**
 * Cancelar o teste durante o cadastro em etapas (o cartão já foi cadastrado, mas o painel ainda não abre): mesma
 * regra de cancelarAssinaturaAction, só para o titular. Sem isto, quem desiste na etapa do escritório não teria
 * como evitar a cobrança no fim do teste.
 */
export async function cancelarTesteDoCadastroAction(motivo?: string): Promise<R> {
  return cancelarCom(motivo, true);
}

async function cancelarCom(motivo: string | undefined, cadastro: boolean): Promise<R> {
  try {
    const g = await sociosCtx({ cadastro });
    if (cadastro && g.ctx && g.ctx.role !== "owner") return fail("Só o titular pode cancelar o teste durante o cadastro.");
    if ("error" in g) return fail(g.error!);
    const { ctx } = g;
    const reason = (MOTIVOS_CANCELAMENTO as readonly string[]).includes(String(motivo)) ? String(motivo) : null;
    const admin = createAdminClient();
    return await comTravaCobranca(admin, ctx.office.id, () => fail(TRAVA_OCUPADA_MSG), () => cancelar(ctx, admin, reason));
  } catch (e) {
    return capturar(e, "cancelarAssinatura", "Não foi possível cancelar agora. Tente de novo em alguns minutos.");
  }
}

async function cancelar(ctx: Ctx, admin: Admin, reason: string | null): Promise<R> {
  const { data, error } = await admin.from("subscriptions").select(COLS).eq("office_id", ctx.office.id).order("created_at", { ascending: false });
  if (error) return fail("Não foi possível consultar a assinatura. Tente de novo.");
  const subs = (data ?? []) as SubRow[];
  // Só as assinaturas de cartão são canceladas: a cortesia do admin segue até o fim dela.
  const live = subs.filter((s) => isLive(s) && !isCortesia(s));
  const outcome = cancellationOutcome({ officeStatus: ctx.office.status, trialEndsAt: ctx.office.trial_ends_at, subs });
  // Idempotente: já cancelada (ex.: clique duplo) não é erro.
  if (!live.length) {
    const fimC = fimCortesiaVigente(subs);
    if (fimC) return { ok: true, message: `Não há assinatura no cartão para cancelar. A cortesia segue até ${ddmm(brDay(fimC))}, sem cobrança.` };
    return { ok: true, message: "A assinatura já estava cancelada." };
  }
  // Pagamento começando agora (outra aba): cancelar no meio dele poderia cobrar sem registro.
  if (tentativaRecente(live)) return fail(EM_PROCESSAMENTO);
  const cobrou = await idsQueCobraram(admin, ctx.office.id, live.map((s) => s.id));
  // Agendada com o fim estendido por crédito de indicação: esse mês já está pago (com o crédito) e não se perde.
  const creditou = await idsComCreditoUsado(admin, live.map((s) => s.id));

  /** Acesso e registro do que já saiu (no fim, ou quando o laço para no meio com alguma já cancelada). */
  const concluir = async (canceladas: SubRow[], parcial: boolean) => {
    // Sem período pago vigente (pagamento pendente), o modo leitura começa agora.
    if (outcome.kind === "due" || outcome.kind === "paid") {
      try { await enforceBillingAccess(admin, [ctx.office.id]); }
      catch (e) { console.error("cancelarAssinatura: acesso", (e as Error).message); }
    }
    await logActivity(ctx.office.id, ctx.user.id, "subscription.canceled", "subscription", canceladas.map((s) => s.id).join(","), {
      motivo: reason, quando: outcome.kind, acesso_ate: "accessUntil" in outcome ? outcome.accessUntil : null, por: "painel",
      ...(parcial ? { parcial: true, restantes: live.filter((s) => !canceladas.includes(s)).map((s) => s.id) } : {}),
    });
    revalidatePath("/app", "layout");
  };
  const canceladas: SubRow[] = [];

  for (const s of live) {
    if (s.stripe_subscription_id) {
      try {
        if (s.status === "pending" || s.status === "future") {
          // Tentativa em aberto: anula a fatura e o 3DS pendente antes de cancelar (nada pode ser pago depois).
          const r = await encerrarTentativaNaStripe(s.stripe_subscription_id);
          if (r.paga) {
            await onInvoice(admin, r.paga, "paid").catch((e2) => console.error("cancelarAssinatura: ativar tentativa paga", r.paga, (e2 as Error).message));
            revalidatePath("/app", "layout");
            return fail(PAGAMENTO_CONFIRMADO);
          }
        } else {
          await cancelSubscription(s.stripe_subscription_id); // já cancelada na Stripe não é erro
        }
      } catch (e) {
        console.error("cancelarAssinatura: Stripe", s.id, (e as Error).message);
        const st = e instanceof StripeError ? e.status : -1;
        if (canceladas.length) {
          // Parte já saiu: aplica o acesso e registra o que foi feito; a mensagem diz que falta concluir.
          await concluir(canceladas, true);
          return fail("O cancelamento foi feito só em parte: o sistema de pagamento não confirmou o restante agora. Tente de novo em alguns minutos para concluir ou fale com o suporte.");
        }
        return fail(st === 401 || st === 403
          ? "Pagamento não configurado neste ambiente. Fale com o suporte para cancelar."
          : "O sistema de pagamento não confirmou o cancelamento agora. Nada foi alterado. Tente de novo em alguns minutos ou fale com o suporte.");
      }
    }
    // Período pago fica como está (acesso até o fim dele). Tentativa nunca paga, teste e assinatura agendada
    // que nunca cobrou (ativa sem pagamento, à espera do fim da cortesia/período) não têm período pago — exceto
    // a agendada estendida por crédito de indicação (o mês do crédito vale como pago).
    const t = new Date().toISOString();
    const neverPaid = s.status === "pending" || s.status === "future" || s.status === "trialing"
      || (s.status === "active" && !!s.stripe_subscription_id && s.payment_method === "credit_card" && !cobrou.has(s.id) && !creditou.has(s.id));
    const { error: upErr } = await admin.from("subscriptions")
      .update({ status: "canceled", canceled_at: t, updated_at: t, ...(neverPaid ? { current_period_end: null } : {}) })
      .eq("id", s.id).in("status", [...LIVE_SUB_STATUSES]);
    if (upErr) {
      // As que já saíram (Stripe e banco) recebem acesso e registro agora, como na falha da Stripe no meio do laço.
      if (canceladas.length) await concluir(canceladas, true);
      return fail("O cancelamento foi feito no sistema de pagamento, mas não foi registrado aqui. Tente de novo para concluir.");
    }
    canceladas.push(s);
  }
  await concluir(canceladas, false);
  return { ok: true, message: cancellationMessage(outcome) };
}

/**
 * Reativa a assinatura cancelada, sem cobrança em dobro:
 *  - ainda no teste: nova assinatura no mesmo cartão com a 1ª cobrança no fim do teste;
 *  - ainda no período pago: nova assinatura no mesmo cartão com a 1ª cobrança no fim do período;
 *  - sem período vigente: needCheckout (assinar de novo, com cobrança agora, no formulário do plano).
 */
export async function reativarAssinaturaAction(): Promise<R> {
  try {
    const g = await sociosCtx();
    if ("error" in g) return fail(g.error!);
    const { ctx } = g;
    const admin = createAdminClient();
    return await comTravaCobranca(admin, ctx.office.id, () => fail(TRAVA_OCUPADA_MSG), () => reativar(ctx, admin));
  } catch (e) {
    return capturar(e, "reativarAssinatura", "Não foi possível reativar agora. Tente de novo em alguns minutos.");
  }
}

async function reativar(ctx: Ctx, admin: Admin): Promise<R> {
  const { data, error } = await admin.from("subscriptions").select(COLS).eq("office_id", ctx.office.id).order("created_at", { ascending: false });
  if (error) return fail("Não foi possível consultar a assinatura. Tente de novo.");
  const subs = (data ?? []) as SubRow[];
  // A cortesia do admin não é assinatura a reativar (nem conta como "ativa" aqui).
  if (subs.some((s) => isLive(s) && !isCortesia(s))) return { ok: true, message: "A assinatura já está ativa." };
  // A última cancelada com cartão (a cortesia não tem cartão para reativar).
  const last = subs.find((s) => s.status === "canceled" && !!s.stripe_payment_method_id);
  if (!last) return fail("Não há assinatura no cartão para reativar. Escolha um plano abaixo.", { needCheckout: true });
  // Crédito de indicação com adiamento ainda não confirmado: o fim do período pode voltar atrás (mês devolvido).
  if ((await idsComCreditoPendente(admin, subs.filter((s) => !isCortesia(s)).map((s) => s.id))).size) return fail(CREDITO_PENDENTE_MSG);
  const base = reactivationStart({ officeStatus: ctx.office.status, trialEndsAt: ctx.office.trial_ends_at, subs: subs.filter((s) => !isCortesia(s)) });
  // Com cortesia vigente, a 1ª cobrança nunca cai antes do fim dela.
  const fimC = base.kind === "trial" ? null : fimCortesiaVigente(subs);
  const when: { kind: "trial" | "paid"; startAt: string } | null = base.kind === "trial" ? base
    : base.kind === "paid" ? { kind: "paid", startAt: fimC && Date.parse(fimC) > Date.parse(base.startAt) ? fimC : base.startAt }
    : fimC ? { kind: "paid", startAt: fimC } : null;
  // Sem período vigente, ou terminando em menos de 2 minutos (não dá para agendar): assinar de novo no formulário.
  if (!when || Date.parse(when.startAt) - Date.now() < 2 * 60_000) {
    return fail("O período já terminou. Escolha o plano e a forma de pagamento abaixo para assinar de novo.", { needCheckout: true });
  }

  const plan = normalizePlan(last.plan);
  const extra = allowsExtraOabs(plan) ? last.extra_oabs : 0;
  const cycle = parseCycle(last.billing_cycle);
  const amount = planTotalCents(plan, extra, cycle);
  if (!last.stripe_payment_method_id || !last.stripe_customer_id) {
    return fail("Para reativar, cadastre o cartão de novo abaixo.", { needCheckout: true });
  }
  if (!isStripeConfigured()) return fail("Pagamento ainda não configurado. Fale com o suporte.");
  let sub: Awaited<ReturnType<typeof createSubscription>>;
  try {
    // Se a chave devolver uma assinatura já desfeita (gravação anterior falhou), nasce outra.
    sub = await criarAssinaturaNaoDesfeita(admin, {
      customerId: last.stripe_customer_id, paymentMethodId: last.stripe_payment_method_id, plan, extraOabs: extra, officeId: ctx.office.id,
      cycle, trialEnd: when.startAt, kind: "reativacao",
      // Chave própria de cada reativação: clique duplo no mesmo minuto devolve a mesma assinatura nova.
      idempotencyKey: `react-${last.id}-${new Date().toISOString().slice(0, 16)}`,
    });
  } catch (e) {
    console.error("reativarAssinatura: Stripe", (e as Error).message);
    const st = e instanceof StripeError ? e.status : -1;
    if (st === 400 || st === 402) return fail("O cartão salvo não foi aceito. Cadastre o cartão de novo abaixo.", { needCheckout: true });
    return fail("O sistema de pagamento não respondeu agora. Tente de novo em alguns minutos.");
  }
  const row = when.kind === "trial"
    ? { status: "trialing", trial_ends_at: when.startAt, current_period_end: null }
    // Período já pago: a nova assinatura começa "ativa" até o fim dele; a 1ª fatura (no fim) estende o período.
    : { status: "active", current_period_end: when.startAt };
  const { error: insErr } = await admin.from("subscriptions").insert({
    office_id: ctx.office.id, stripe_customer_id: last.stripe_customer_id, stripe_subscription_id: sub.id,
    stripe_payment_method_id: last.stripe_payment_method_id, plan, extra_oabs: extra, amount_cents: amount, billing_cycle: cycle,
    card_brand: last.card_brand, card_last4: last.card_last4, payment_method: "credit_card", ...row,
  });
  if (insErr) {
    if (insErr.code === "23505") {
      // Clique duplo: a outra requisição já gravou ESTA assinatura, e ela está viva.
      const { data: mesma } = await admin.from("subscriptions").select("id, status").eq("stripe_subscription_id", sub.id).maybeSingle();
      if (mesma && (LIVE_SUB_STATUSES as readonly string[]).includes(String(mesma.status))) return { ok: true, message: "A assinatura já está ativa." };
    }
    try { await cancelSubscription(sub.id); } catch (e) { console.error("reativarAssinatura: desfazer", sub.id, (e as Error).message); }
    if (insErr.code === "23505") {
      // Outra reativação (outra aba) gravou uma assinatura viva antes desta: vale a dela.
      const { data: viva } = await admin.from("subscriptions").select("id").eq("office_id", ctx.office.id).in("status", [...LIVE_SUB_STATUSES]).limit(1);
      if (viva?.length) return { ok: true, message: "A assinatura já está ativa." };
    }
    return fail("Não foi possível reativar agora. Nenhuma cobrança foi agendada. Tente de novo.");
  }
  await logActivity(ctx.office.id, ctx.user.id, "subscription.reactivated", "subscription", sub.id, { plan, cycle, method: "card", start_at: when.startAt, quando: when.kind });
  revalidatePath("/app", "layout");
  const dia = when.kind === "trial" ? trialDates(when.startAt).chargeDay : subscriptionStartDate(when.startAt);
  return { ok: true, message: `Assinatura reativada. A próxima cobrança, de ${brl(amount)}, será em ${ddmm(dia)}.` };
}

/**
 * Troca do mensal para o anual (Escritório › Plano), no cartão salvo:
 *  - cobra agora o valor do ano (10 mensalidades: 2 meses grátis);
 *  - os dias do mês já pago não se perdem: o ano começa a contar no fim do período mensal atual
 *    (a próxima cobrança fica para 12 meses depois desse fim);
 *  - só depois do pagamento confirmado a assinatura mensal é encerrada (sem cobrança em dobro). Recusado: nada muda.
 *  - se o banco pedir autenticação, devolve action para o navegador confirmar (3DS) e chamar /api/checkout/confirmar.
 */
export async function migrarParaAnualAction(): Promise<R> {
  try {
    const g = await sociosCtx();
    if ("error" in g) return fail(g.error!);
    const { ctx } = g;
    if (ctx.office.status !== "active") return fail("A troca para o anual é para assinaturas ativas. No teste grátis, escolha o anual ao cadastrar o cartão.");
    if (!isStripeConfigured()) return fail("Pagamento ainda não configurado. Fale com o suporte.");
    const admin = createAdminClient();
    return await comTravaCobranca(admin, ctx.office.id, () => fail(TRAVA_OCUPADA_MSG), () => migrarParaAnual(ctx, admin));
  } catch (e) {
    return capturar(e, "migrarParaAnual", "Não foi possível trocar para o anual agora. Nada foi cobrado. Tente de novo em alguns minutos.");
  }
}

async function migrarParaAnual(ctx: Ctx, admin: Admin): Promise<R> {
  // Tentativa de cobrança em aberto: a recente (menos de 3 minutos) pode estar sendo paga em outra aba; a mais
  // velha foi abandonada e é encerrada aqui (fatura anulada), para não travar a troca para sempre.
  const velhas = await encerrarTentativasVelhas(admin, ctx.office.id);
  if (velhas.pagas) { revalidatePath("/app", "layout"); return fail(PAGAMENTO_CONFIRMADO); }
  if (velhas.recentes) return fail(EM_PROCESSAMENTO);
  const { data, error } = await admin.from("subscriptions").select(COLS).eq("office_id", ctx.office.id).order("created_at", { ascending: false });
  if (error) return fail("Não foi possível consultar a assinatura. Tente de novo.");
  const subs = (data ?? []) as SubRow[];
  if (subs.some((s) => s.status === "pending" || s.status === "future")) return fail(EM_PROCESSAMENTO);
  // Durante a cortesia nada é cobrado: a escolha do anual é pelo formulário, que agenda a 1ª cobrança para o fim dela.
  const fimCortesia = fimCortesiaVigente(subs);
  if (fimCortesia) {
    const dia = subscriptionStartDate(fimCortesia);
    return fail(`O escritório está em cortesia até ${ddmm(dia)}/${dia.slice(0, 4)}. Para seguir no anual depois dela, escolha o plano anual no formulário abaixo; a 1ª cobrança fica para o fim da cortesia.`, { needCheckout: true });
  }
  // A assinatura paga é a do cartão (com assinatura na Stripe) que já cobrou. A cortesia do admin não conta.
  const atual = subs.find((s) => s.payment_method === "credit_card" && !!s.stripe_subscription_id
    && (s.status === "active" || s.status === "paid") && subscriptionGrantsAccess(s));
  if (!atual) return fail("Não encontramos uma assinatura ativa. Escolha o plano abaixo.", { needCheckout: true });
  if (parseCycle(atual.billing_cycle) === "annual") return { ok: true, message: "A assinatura já é anual." };
  // Assinatura agendada (ainda não cobrou: começa no fim do período já pago): o anual é escolhido no formulário,
  // que troca a agendada sem cobrar hoje.
  if (!(await idsQueCobraram(admin, ctx.office.id, [atual.id])).has(atual.id)) {
    return fail("A assinatura atual ainda não fez a primeira cobrança. Para seguir no anual, escolha o plano anual no formulário abaixo; a cobrança continua na data já marcada.", { needCheckout: true });
  }
  if (!atual.stripe_customer_id || !atual.stripe_payment_method_id) {
    return fail("Cadastre o cartão abaixo escolhendo o plano anual.", { needCheckout: true });
  }
  // O fim do período (base do ano) pode incluir um mês de crédito ainda não confirmado na Stripe.
  if ((await idsComCreditoPendente(admin, [atual.id])).has(atual.id)) return fail(CREDITO_PENDENTE_MSG);
  const plan = normalizePlan(atual.plan);
  const extra = allowsExtraOabs(plan) ? atual.extra_oabs : 0;
  const amount = planTotalCents(plan, extra, "annual");
  const fimPago = atual.current_period_end && Date.parse(atual.current_period_end) > Date.now() ? new Date(atual.current_period_end) : new Date();
  const bonusAte = addMonths(fimPago, 12).toISOString();
  const r = await assinarECobrarAgora(admin, {
    officeId: ctx.office.id, customerId: atual.stripe_customer_id, paymentMethodId: atual.stripe_payment_method_id,
    plan, extraOabs: extra, cycle: "annual", card: { brand: atual.card_brand, last4: atual.card_last4 },
    attemptKey: `${atual.id}-${new Date().toISOString().slice(0, 16)}`, kind: "migracao-anual", metadata: { bonus_ate: bonusAte },
  });
  const final = atual.card_last4 ? ` final ${atual.card_last4}` : "";
  switch (r.kind) {
    case "paid":
      await logActivity(ctx.office.id, ctx.user.id, "subscription.annual", "subscription", r.subId, { plan, amount_cents: amount, ate: bonusAte });
      revalidatePath("/app", "layout");
      return { ok: true, message: `Pronto: plano anual ativo. Cobramos ${brl(amount)} no cartão${final}. A próxima cobrança será em ${ddmm(brDay(bonusAte))}/${brDay(bonusAte).slice(0, 4)}.` };
    case "action":
      return { ok: true, action: { clientSecret: r.clientSecret, subscriptionId: r.subId } };
    case "processing":
      revalidatePath("/app", "layout");
      return { ok: true, message: `O pagamento de ${brl(amount)}${cycleSuffix("annual")} está sendo processado. O plano anual passa a valer assim que ele for confirmado.` };
    case "declined":
      return fail(`O cartão${final} foi recusado. Nada foi cobrado e o plano mensal continua. Para usar outro cartão, escolha o plano anual abaixo.`, { needCheckout: true });
    case "busy":
      return fail(EM_PROCESSAMENTO);
    default:
      return fail("O sistema de pagamento não respondeu agora. Nada foi cobrado. Tente de novo em alguns minutos.");
  }
}
