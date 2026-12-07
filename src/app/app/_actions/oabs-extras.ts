"use server";
/**
 * Escritório › Plano: mudar a quantidade de OABs adicionais na assinatura no cartão que já existe, sem passar pelo
 * checkout (que troca a assinatura inteira).
 *  - Em TESTE: muda na própria assinatura de teste, sem cobrança agora; a 1ª fatura (fim do teste) já vem com elas.
 *  - ATIVA e paga, aumentar: cobra HOJE o proporcional ao restante do período já pago (always_invoice) e só muda se
 *    o pagamento passar (pending_if_incomplete). 3DS: devolve o client_secret; o navegador conclui e chama
 *    confirmarOabsExtrasAction (3DS fechado ou recusado: a fatura é anulada). Depois renova junto com o plano.
 *    Cobrança de hoje abaixo do mínimo (fim do período): entra sem cobrança e vale na renovação.
 *  - ATIVA, diminuir: sem estorno, vale na próxima renovação. Só é aceito se as OABs ativas já cabem no novo limite
 *    (a pessoa pausa antes). A quantidade já paga no período fica nos metadados da assinatura (oabs_pagas): voltar
 *    até ela no mesmo período não cobra de novo; só o que passar dela é cobrado.
 *  - Cobrança adiada (crédito de indicação, adiamento do admin; trialing na Stripe) com a próxima em até 45 dias:
 *    sem cobrança hoje, entra na próxima. Mais longe (troca para o anual): formulário.
 *  - Aumento anterior à espera do banco: nunca é retomado (podia ser de outra quantidade); é anulado e segue o novo.
 *  - Cortesia, sem cartão, pagamento pendente etc.: needCheckout (formulário do plano, como antes).
 * Só sócios com "plano.gerenciar". Tudo com a trava de cobrança do escritório. Nunca lançam.
 */
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireOffice, logActivity } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { can } from "@/lib/permissions";
import { rateLimitKey } from "@/lib/security";
import {
  isStripeConfigured, getSubscription, getInvoice, getPaymentIntent, invoiceOutcome, latestInvoiceId, invoicePaymentIntentId,
  voidInvoice, cancelPaymentIntent, itensMudancaOabExtra, mudarOabsExtrasSemCobranca, mudarOabsExtrasCobrandoAgora,
  previaMudancaOabExtra, periodoDaAssinatura, oabsExtrasDaAssinatura, fromUnix, StripeError, type StSubscription,
} from "@/lib/stripe";
import { onInvoice, sincronizarOabsExtras } from "@/lib/stripe-eventos";
import { encerrarTentativasVelhas } from "@/lib/cobrar-agora";
import { comTravaCobranca, TRAVA_OCUPADA_MSG } from "@/lib/trava-cobranca";
import {
  modoOabExtra, mudancaOabExtra, textoPreviaOabExtra, proporcionalOabExtraCents, inicioDoPeriodo, parseCycle, brl,
  modoNaStripe, oabsPagasNoPeriodo, ajustarCobrancaMinima, oabsCobradasHoje,
  type SubOabExtra,
} from "@/lib/plans";

type R =
  | { ok: true; message?: string; previa?: string; action?: { clientSecret: string } }
  | { ok: false; error: string; needCheckout?: boolean };
const fail = (error: string, needCheckout = false): R => ({ ok: false, error, ...(needCheckout ? { needCheckout } : {}) });

type Admin = ReturnType<typeof createAdminClient>;
type Ctx = Awaited<ReturnType<typeof requireOffice>>;
type SubRow = SubOabExtra & {
  id: string; extra_oabs: number; billing_cycle: string | null; stripe_customer_id: string | null; card_last4: string | null;
};
const COLS = "id, status, plan, extra_oabs, amount_cents, billing_cycle, payment_method, stripe_subscription_id, stripe_customer_id, current_period_end, card_last4";

const USE_FORMULARIO = "Por aqui não dá para mudar as OABs adicionais agora. Use o formulário “Trocar de plano” abaixo.";
const SEM_RESPOSTA = "O sistema de pagamento não respondeu agora. Nada foi cobrado. Tente de novo em alguns minutos.";
const RECUSADO = "O banco não aprovou a cobrança. Nada foi cobrado e as OABs continuam como estavam. Tente de novo ou troque o cartão no formulário abaixo.";
const EM_PROCESSAMENTO = "Já existe um pagamento em processamento. Aguarde alguns minutos e atualize a página.";

async function sociosCtx() {
  const ctx = await requireOffice();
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

/** Assinatura que pode mudar as OABs por aqui, o modo e as OABs ativas. */
async function carregar(admin: Admin, ctx: Ctx) {
  const [{ data, error }, { count, error: oErr }] = await Promise.all([
    admin.from("subscriptions").select(COLS).eq("office_id", ctx.office.id).order("created_at", { ascending: false }).limit(50),
    admin.from("oabs").select("id", { count: "exact", head: true }).eq("office_id", ctx.office.id).eq("active", true),
  ]);
  if (error || oErr) throw new Error(`oabs-extras: ${(error ?? oErr)!.message}`);
  const subs = (data ?? []) as SubRow[];
  const ids = subs.filter((s) => s.payment_method === "credit_card" && !!s.stripe_subscription_id).map((s) => s.id);
  let cobrou = new Set<string>();
  if (ids.length) {
    const { data: pg, error: pErr } = await admin.from("payments").select("subscription_id").eq("office_id", ctx.office.id).eq("status", "paid").in("subscription_id", ids);
    if (pErr) throw new Error(`payments: ${pErr.message}`);
    cobrou = new Set(((pg ?? []) as { subscription_id: string | null }[]).map((r) => r.subscription_id).filter((x): x is string => !!x));
  }
  const r = modoOabExtra({
    officePlan: ctx.office.plan, officeStatus: ctx.office.status, trialEndsAt: ctx.office.trial_ends_at, subs,
    jaCobrou: (s) => cobrou.has((s as SubRow).id),
  });
  return { modo: r.modo, sub: r.sub as SubRow | null, ativas: count ?? 0 };
}

/** Anula a fatura de um aumento não pago (a mudança pendente não pode mais ser paga) e cancela o pagamento dela. */
async function descartarMudanca(invoiceId: string) {
  const inv = await getInvoice(invoiceId);
  if (inv.status !== "open") return inv.status;
  const piId = invoicePaymentIntentId(inv);
  const depois = await voidInvoice(inv.id);
  if (depois === "paid") return "paid";
  if (piId) {
    const pi = await getPaymentIntent(piId).catch(() => null);
    if (pi?.status === "succeeded") return "paid";
    if (pi && ["requires_action", "requires_confirmation", "requires_payment_method"].includes(pi.status)) await cancelPaymentIntent(piId);
  }
  return depois ?? "void";
}

/** Aplica um aumento pago: registra o pagamento (fatura de mudança) e copia as OABs da Stripe. Devolve o valor pago. */
async function aplicarPago(admin: Admin, stSubId: string, invoiceId: string | null): Promise<number> {
  let pago = 0;
  if (invoiceId) {
    const inv = await getInvoice(invoiceId);
    if (inv.billing_reason === "subscription_update" && inv.status === "paid") {
      pago = inv.amount_paid;
      await onInvoice(admin, inv.id, "paid"); // registra em payments e sincroniza (mesmo efeito do webhook)
      return pago;
    }
  }
  await sincronizarOabsExtras(admin, await getSubscription(stSubId));
  return pago;
}

/**
 * Depois que a Stripe já mudou (ou cobrou): copia para cá sem deixar um erro nosso virar "nada foi cobrado".
 * Falhou: fica no log e o webhook acerta depois. Devolve se deu certo.
 */
async function aplicarSemFalhar(onde: string, fn: () => Promise<unknown>): Promise<boolean> {
  try { await fn(); return true; }
  catch (e) {
    const digest = (e as { digest?: unknown } | null)?.digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
    console.error(`${onde}: aplicar aqui depois da Stripe`, (e as Error).message);
    return false;
  }
}

const plural = (n: number) => (n === 1 ? "1 OAB adicional" : `${n} OABs adicionais`);
const CONFIRMADO_DEPOIS = "Pagamento confirmado. As OABs passam a valer em instantes; atualize a página.";

/**
 * O que acontece ao mudar para `novo`, com a assinatura da Stripe já conferida:
 *  - teste: sem cobrança, entra na 1ª cobrança; adiada (crédito/adiamento): sem cobrança, entra na próxima;
 *  - ativa: aumentar cobra hoje o proporcional só das OABs além das já pagas no período (e nada se ficar abaixo do
 *    mínimo cobrável); diminuir vale na renovação.
 */
function decidir(modoSt: "teste" | "ativa" | "adiada", sub: SubRow, st: StSubscription, novo: number, ativas: number) {
  const cycle = parseCycle(sub.billing_cycle);
  const periodo = periodoDaAssinatura(st);
  const fim = periodo.fim ?? sub.current_period_end;
  if (modoSt !== "ativa") {
    const m = mudancaOabExtra("teste", sub.plan, sub.extra_oabs, novo, ativas);
    const proximaCobranca = modoSt === "adiada" ? fromUnix(st.trial_end) : null;
    return { m, cycle, fim, pagas: sub.extra_oabs, proximaCobranca, inicio: periodo.inicio };
  }
  const pagas = oabsPagasNoPeriodo(st.metadata, fim, sub.extra_oabs);
  let m = mudancaOabExtra("ativa", sub.plan, sub.extra_oabs, novo, ativas, pagas);
  const inicio = periodo.inicio ?? (fim ? inicioDoPeriodo(fim, cycle) : null);
  if (m.kind === "cobrar_agora" && fim && inicio) {
    m = ajustarCobrancaMinima(m, proporcionalOabExtraCents({ delta: oabsCobradasHoje(m), cycle, inicio, fim }));
  }
  return { m, cycle, fim, pagas, proximaCobranca: null, inicio };
}

/* ---------------- Prévia ---------------- */

/** Texto do que acontece ao mudar para `novo` OABs adicionais (nada é alterado). Confere a Stripe como a ação. */
export async function previaOabsExtrasAction(novo: number): Promise<R> {
  try {
    const g = await sociosCtx();
    if ("error" in g) return fail(g.error!);
    const { ctx } = g;
    const admin = createAdminClient();
    const { modo, sub, ativas } = await carregar(admin, ctx);
    if (modo === "indisponivel") return fail("O seu plano não aceita OABs adicionais. Troque para o plano Banca.");
    if (modo === "checkout" || !sub?.stripe_subscription_id) return fail(USE_FORMULARIO, true);
    if (!isStripeConfigured()) return fail("Pagamento ainda não configurado. Fale com o suporte.");
    let st: StSubscription;
    try { st = await getSubscription(sub.stripe_subscription_id); }
    catch (e) { console.error("previaOabsExtras: Stripe", (e as Error).message); return fail(SEM_RESPOSTA); }
    const modoSt = modoNaStripe(modo, st);
    if (modoSt === "checkout") return fail(USE_FORMULARIO, true);
    const naStripe = oabsExtrasDaAssinatura(st);
    if (naStripe === null) return fail(USE_FORMULARIO, true);
    if (!st.pending_update && naStripe !== sub.extra_oabs) {
      await aplicarSemFalhar("previaOabsExtras", () => sincronizarOabsExtras(admin, st));
      revalidatePath("/app", "layout");
      return fail("A quantidade de OABs adicionais foi atualizada. Atualize a página e confira.");
    }
    // Uma inclusão anterior à espera do banco (3DS não concluído) é descartada ao confirmar esta: a prévia vale.
    const { m, cycle, fim, proximaCobranca, inicio } = decidir(modoSt, sub, st, novo, ativas);
    if (m.kind === "invalido" || m.kind === "igual" || m.kind === "pausar_antes") return fail(textoPreviaOabExtra(m, cycle));
    if (m.kind !== "cobrar_agora") return { ok: true, previa: textoPreviaOabExtra(m, cycle, { fimPeriodo: fim, proximaCobranca }) };
    // Aumentar: prévia da própria Stripe (só a parte cobrada hoje, sem as já pagas no período); sem resposta, a conta
    // pelos dias restantes. A cobrança real é a da Stripe.
    const cobradas = oabsCobradasHoje(m);
    let hoje: number;
    try {
      const items = await itensMudancaOabExtra(st, cycle, novo);
      const total = await previaMudancaOabExtra({ customerId: st.customer, subId: st.id, items, prorationDate: Math.floor(Date.now() / 1000) });
      hoje = Math.round((total * cobradas) / m.delta);
    } catch (e) {
      console.error("previaOabsExtras: prévia da Stripe", (e as Error).message);
      hoje = fim && inicio ? proporcionalOabExtraCents({ delta: cobradas, cycle, inicio, fim }) : 0;
    }
    return { ok: true, previa: textoPreviaOabExtra(m, cycle, { hojeCents: hoje, fimPeriodo: fim }) };
  } catch (e) {
    return capturar(e, "previaOabsExtras", "Não foi possível calcular agora. Tente de novo em alguns minutos.");
  }
}

/* ---------------- Alterar ---------------- */

export async function alterarOabsExtrasAction(novo: number): Promise<R> {
  try {
    const g = await sociosCtx();
    if ("error" in g) return fail(g.error!);
    const { ctx } = g;
    if (!isStripeConfigured()) return fail("Pagamento ainda não configurado. Fale com o suporte.");
    if (!(await rateLimitKey("oabs-extras", ctx.office.id, 20, 3600, { failClosed: true }))) {
      return fail("Muitas tentativas. Aguarde um pouco e tente de novo.");
    }
    const admin = createAdminClient();
    return await comTravaCobranca(admin, ctx.office.id, () => fail(TRAVA_OCUPADA_MSG), () => alterar(ctx, admin, novo));
  } catch (e) {
    // Pode ter falhado depois de algo mudar na Stripe: não afirma que nada foi cobrado.
    return capturar(e, "alterarOabsExtras", "Não foi possível concluir agora. Atualize a página e confira antes de tentar de novo.");
  }
}

const ANTERIOR_PAGA = "Uma inclusão anterior de OABs acabou de ser paga. Atualize a página e confira.";

async function alterar(ctx: Ctx, admin: Admin, novo: number): Promise<R> {
  // Tentativa de cobrança em aberto (checkout em outra aba): a recente pode estar sendo paga; a velha é encerrada.
  const velhas = await encerrarTentativasVelhas(admin, ctx.office.id);
  if (velhas.pagas) { revalidatePath("/app", "layout"); return fail("Um pagamento deste escritório acabou de ser confirmado. Atualize a página."); }
  if (velhas.recentes) return fail(EM_PROCESSAMENTO);

  const { modo, sub, ativas } = await carregar(admin, ctx);
  if (modo === "indisponivel") return fail("O seu plano não aceita OABs adicionais. Troque para o plano Banca.");
  if (modo === "checkout" || !sub?.stripe_subscription_id) return fail(USE_FORMULARIO, true);

  let st: StSubscription;
  try { st = await getSubscription(sub.stripe_subscription_id); }
  catch (e) { console.error("alterarOabsExtras: Stripe", (e as Error).message); return fail(SEM_RESPOSTA); }

  // Aumento anterior ainda pendente (3DS não concluído, ou recusado): nunca é retomado aqui (podia ser de outra
  // quantidade e outro valor). Pago: aplica e avisa. Senão: descarta e segue com o pedido de agora.
  if (st.pending_update) {
    const invId = latestInvoiceId(st);
    if (!invId) return fail(EM_PROCESSAMENTO);
    const out = await invoiceOutcome(invId);
    if (out.kind === "processing") return fail(EM_PROCESSAMENTO);
    if (out.kind === "paid" || (await descartarMudanca(invId)) === "paid") {
      await aplicarSemFalhar("alterarOabsExtras", () => aplicarPago(admin, st.id, invId));
      revalidatePath("/app", "layout");
      return fail(ANTERIOR_PAGA);
    }
    st = await getSubscription(st.id);
    if (st.pending_update) return fail(EM_PROCESSAMENTO);
  }

  const modoSt = modoNaStripe(modo, st);
  if (modoSt === "checkout") return fail(USE_FORMULARIO, true);

  // A quantidade na Stripe é a referência; se a nossa ficou para trás, acerta antes de calcular.
  const naStripe = oabsExtrasDaAssinatura(st);
  if (naStripe === null) return fail(USE_FORMULARIO, true);
  if (naStripe !== sub.extra_oabs) {
    await sincronizarOabsExtras(admin, st);
    revalidatePath("/app", "layout");
    return fail("A quantidade de OABs adicionais foi atualizada. Confira o valor e tente de novo.");
  }

  const { m, cycle, fim, pagas, proximaCobranca } = decidir(modoSt, sub, st, novo, ativas);
  if (m.kind === "igual") return { ok: true, message: "Nada mudou." };
  if (m.kind === "invalido" || m.kind === "pausar_antes") return fail(textoPreviaOabExtra(m, cycle));
  if (modoSt === "ativa" && !fim) return fail(USE_FORMULARIO, true);

  const chave = `oabs-${st.id}-${randomUUID()}`;

  if (m.kind !== "cobrar_agora") {
    // Teste, cobrança adiada, diminuir, ou voltar até as já pagas: sem cobrança agora (proration none).
    // Ao diminuir, guarda quantas já estão pagas neste período: voltar a elas não cobra de novo.
    const meta: Record<string, string> = m.kind === "reduzir" && fim ? { oabs_pagas: String(pagas), oabs_pagas_fim: fim } : {};
    let st2: StSubscription;
    try { st2 = await mudarOabsExtrasSemCobranca(st.id, await itensMudancaOabExtra(st, cycle, novo), novo, chave, meta); }
    catch (e) { console.error("alterarOabsExtras: mudar sem cobrança", (e as Error).message); return fail(SEM_RESPOSTA.replace("Nada foi cobrado. ", "Nada mudou. ")); }
    const aplicou = await aplicarSemFalhar("alterarOabsExtras", () => sincronizarOabsExtras(admin, st2));
    await logActivity(ctx.office.id, ctx.user.id, "plan.extra_oabs", "subscription", sub.id, { de: sub.extra_oabs, para: novo, quando: m.kind });
    revalidatePath("/app", "layout");
    if (!aplicou) return { ok: true, message: `Pronto: ${plural(novo)}. Pode levar alguns instantes para aparecer; atualize a página.` };
    const fimTxt = periodoDaAssinatura(st2).fim ?? fim;
    return { ok: true, message: `Pronto: ${plural(novo)}. ${textoPreviaOabExtra(m, cycle, { fimPeriodo: fimTxt, proximaCobranca })}.` };
  }

  // Aumentar com a assinatura ativa. Primeiro volta, sem cobrança, até as já pagas neste período (se diminuiu antes).
  let base = sub.extra_oabs;
  if (m.jaPagas) {
    base = sub.extra_oabs + m.jaPagas;
    try { st = await mudarOabsExtrasSemCobranca(st.id, await itensMudancaOabExtra(st, cycle, base), base, `${chave}-pagas`); }
    catch (e) { console.error("alterarOabsExtras: voltar às já pagas", (e as Error).message); return fail(SEM_RESPOSTA.replace("Nada foi cobrado. ", "Nada mudou. ")); }
    await aplicarSemFalhar("alterarOabsExtras", () => sincronizarOabsExtras(admin, st));
  }
  // Depois cobra hoje o proporcional só das que passam delas; só muda se o pagamento passar.
  const recusado = base !== sub.extra_oabs
    ? `O banco não aprovou a cobrança. Voltou, sem cobrança, a quantidade já paga neste período (${plural(base)}); o resto não foi cobrado. Tente de novo ou troque o cartão no formulário abaixo.`
    : RECUSADO;
  let st2: StSubscription;
  try {
    st2 = await mudarOabsExtrasCobrandoAgora(st.id, await itensMudancaOabExtra(st, cycle, novo), Math.floor(Date.now() / 1000), chave);
  } catch (e) {
    console.error("alterarOabsExtras: cobrar agora", (e as Error).message);
    if (base !== sub.extra_oabs) revalidatePath("/app", "layout");
    if (e instanceof StripeError && (e.status === 402 || e.code === "card_declined")) return fail(recusado);
    return fail(base !== sub.extra_oabs
      ? `O sistema de pagamento não respondeu. Voltou, sem cobrança, a quantidade já paga neste período (${plural(base)}); o resto não foi cobrado. Tente de novo em alguns minutos.`
      : SEM_RESPOSTA);
  }
  return resultadoAumento(ctx, admin, sub, st2, novo, recusado);
}

/** Lê o resultado do aumento cobrado agora: pago aplica; 3DS devolve o client_secret; recusado descarta. */
async function resultadoAumento(ctx: Ctx, admin: Admin, sub: SubRow, st: StSubscription, novo: number | null, recusado = RECUSADO): Promise<R> {
  const invId = latestInvoiceId(st);
  const final = sub.card_last4 ? ` final ${sub.card_last4}` : "";
  const pronto = async (): Promise<R> => {
    // A Stripe já cobrou e mudou: erro daqui em diante não pode virar "nada foi cobrado".
    let pago = 0;
    const aplicou = await aplicarSemFalhar("alterarOabsExtras", async () => { pago = await aplicarPago(admin, st.id, invId); });
    revalidatePath("/app", "layout");
    if (!aplicou) return { ok: true, message: CONFIRMADO_DEPOIS };
    // Quantidade que ficou valendo (lida da Stripe; sem resposta, a pedida).
    const n = oabsExtrasDaAssinatura(await getSubscription(st.id).catch(() => st)) ?? novo ?? sub.extra_oabs;
    await logActivity(ctx.office.id, ctx.user.id, "plan.extra_oabs", "subscription", sub.id, { de: sub.extra_oabs, para: n, quando: "agora", pago_cents: pago, fatura: invId });
    return { ok: true, message: `Pronto: ${plural(n)}, valendo já.${pago > 0 ? ` Cobramos ${brl(pago)} hoje no cartão${final}.` : ""} Daqui em diante, elas renovam junto com o plano.` };
  };
  if (!st.pending_update) return pronto();
  if (!invId) return fail(EM_PROCESSAMENTO);
  let out: Awaited<ReturnType<typeof invoiceOutcome>>;
  try { out = await invoiceOutcome(invId); }
  catch (e) { console.error("alterarOabsExtras: ler resultado", (e as Error).message); return fail(EM_PROCESSAMENTO); }
  if (out.kind === "action") return { ok: true, action: { clientSecret: out.clientSecret } };
  if (out.kind === "processing") return { ok: true, message: "Pagamento em processamento. As OABs passam a valer assim que ele for confirmado." };
  if (out.kind === "paid") {
    // A Stripe aplica a mudança ao receber o pagamento; confere de novo.
    const st2 = await getSubscription(st.id).catch(() => null);
    if (!st2 || st2.pending_update) return { ok: true, message: CONFIRMADO_DEPOIS };
    return pronto();
  }
  try {
    if ((await descartarMudanca(invId)) === "paid") return pronto();
  } catch (e) {
    // Não deu para anular: a mudança pendente expira sozinha; se a fatura for paga depois, o webhook avisa o admin.
    console.error("alterarOabsExtras: descartar mudança recusada", invId, (e as Error).message);
    return fail("O banco não aprovou a cobrança e as OABs continuam como estavam. Atualize a página em alguns minutos para conferir.");
  }
  return fail(recusado);
}

/* ---------------- Depois do 3DS ---------------- */

/** Depois da autenticação do banco no navegador: confere o pagamento do aumento e aplica (ou descarta se não pago). */
export async function confirmarOabsExtrasAction(): Promise<R> {
  try {
    const g = await sociosCtx();
    if ("error" in g) return fail(g.error!);
    const { ctx } = g;
    if (!isStripeConfigured()) return fail("Pagamento ainda não configurado. Fale com o suporte.");
    const admin = createAdminClient();
    return await comTravaCobranca(admin, ctx.office.id, () => fail(TRAVA_OCUPADA_MSG), async () => {
      const { modo, sub } = await carregar(admin, ctx);
      if (modo !== "ativa" || !sub?.stripe_subscription_id) return fail("Não encontramos a inclusão de OABs. Atualize a página.");
      let st: StSubscription;
      try { st = await getSubscription(sub.stripe_subscription_id); }
      catch (e) { console.error("confirmarOabsExtras: Stripe", (e as Error).message); return fail("O sistema de pagamento não respondeu agora. Atualize a página em alguns minutos para conferir."); }
      if (!st.pending_update) {
        // Já aplicada (pagamento confirmado): registra e sincroniza, idempotente.
        const naStripe = oabsExtrasDaAssinatura(st);
        if (naStripe === null || naStripe === sub.extra_oabs) return { ok: true, message: "Nada pendente. Atualize a página para ver as OABs." };
        return resultadoAumento(ctx, admin, sub, st, naStripe);
      }
      const r = await resultadoAumento(ctx, admin, sub, st, null);
      if (!(r.ok && r.action)) return r;
      // Ainda pedindo autenticação depois do 3DS (fechado ou recusado): anula a fatura e o pagamento, para que ela
      // não seja paga depois sem as OABs. Só então diz que nada foi cobrado.
      const invId = latestInvoiceId(st);
      let situacao: string | null = null;
      try { situacao = invId ? await descartarMudanca(invId) : null; }
      catch (e) {
        console.error("confirmarOabsExtras: descartar 3DS não concluído", invId, (e as Error).message);
        return fail("O banco não confirmou o pagamento. Atualize a página em alguns minutos para conferir.");
      }
      if (situacao === "paid") {
        const st2 = await getSubscription(st.id).catch(() => null);
        if (!st2 || st2.pending_update) return { ok: true, message: CONFIRMADO_DEPOIS };
        return resultadoAumento(ctx, admin, sub, st2, oabsExtrasDaAssinatura(st2));
      }
      return fail("O banco não confirmou o pagamento. Nada foi cobrado e as OABs continuam como estavam.");
    });
  } catch (e) {
    return capturar(e, "confirmarOabsExtras", "Não foi possível confirmar agora. Atualize a página em alguns minutos.");
  }
}
