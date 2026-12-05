import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { requireOffice, logActivity } from "@/lib/auth";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { sameOrigin } from "@/lib/security";
import {
  createCustomer, createCardSubscription, createPixOrder, cancelSubscription, cancelPendingPixPayments, cancelCharge, getSubscription,
  isPagarmeConfigured, PagarmeError,
} from "@/lib/pagarme";
import { planTotalCents, subscriptionGrantsAccess, UFS, LIVE_SUB_STATUSES } from "@/lib/plans";
import { isValidCPF, isValidCNPJ } from "@/lib/doc";
import { trialKeys } from "@/lib/oab";

export const runtime = "nodejs";

const schema = z.object({
  plan: z.enum(["mesa", "sala", "andar", "sede"], { errorMap: () => ({ message: "Escolha um plano válido." }) }),
  extraOabs: z.number({ invalid_type_error: "Informe a quantidade de OABs adicionais." })
    .int("Informe um número inteiro de OABs adicionais.").min(0, "OABs adicionais não podem ser negativas.").max(90, "No máximo 90 OABs adicionais.").default(0),
  method: z.enum(["credit_card", "pix"], { errorMap: () => ({ message: "Escolha cartão ou Pix." }) }),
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

const json = (body: unknown, status = 200) => NextResponse.json(body, { status });

/** Mensagem para o usuário conforme a falha do Pagar.me (não culpa os dados quando o problema é nosso ou da rede). */
function pagarmeFailure(e: unknown) {
  const st = e instanceof PagarmeError ? e.status : -1;
  if (st === 401 || st === 403) return json({ error: "Pagamento ainda não configurado. Fale com o suporte." }, 503);
  if (st === 400 || st === 422) return json({ error: "O Pagar.me recusou os dados. Confira CPF/CNPJ, endereço e cartão." }, 400);
  return json({ error: "O Pagar.me não respondeu agora. Tente de novo em alguns minutos." }, 502);
}

/** Assinar ou trocar de plano: só sócio/admin do escritório. O número do cartão nunca chega aqui (só o token). */
export async function POST(req: Request) {
  if (!(await sameOrigin())) return json({ error: "Origem inválida." }, 403);
  const ctx = await requireOffice();
  if (ctx.preview) return json({ error: PREVIEW_BLOCKED_MSG }, 403);
  if (ctx.role === "member") return json({ error: "Só sócios podem assinar." }, 403);
  // E2E-53: sem chaves no servidor não há o que o usuário corrigir.
  if (!isPagarmeConfigured()) return json({ error: "Pagamento ainda não configurado. Fale com o suporte." }, 503);
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: p.error.issues[0]?.message ?? "Dados inválidos." }, 400);
  if (p.data.method === "credit_card" && !p.data.cardToken) return json({ error: "Cartão não informado." }, 400);

  const sb = createAdminClient();
  const officeId = ctx.office.id;
  const extra = p.data.plan === "sede" ? p.data.extraOabs : 0;
  const amount = planTotalCents(p.data.plan, extra);

  // P1-4: o CPF/CNPJ do pagador passa a barrar um novo teste grátis (chave "doc:" em hash, como no onboarding).
  const docKeys = trialKeys({ email: ctx.user.email ?? "", uf: "", numero: "", documento: p.data.document }).claim.filter((k) => k.startsWith("doc:"));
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
  const samePaid = live.find((s) => (s.status === "active" || s.status === "paid") && s.plan === p.data.plan && s.extra_oabs === extra && subscriptionGrantsAccess(s));
  if (ctx.office.status === "active" && samePaid) return json({ error: "Este plano já está ativo no seu escritório." }, 409);

  // P1-11: Pix igual ainda válido → reaproveita o mesmo QR em vez de abrir outra assinatura.
  if (p.data.method === "pix") {
    const pend = live.find((s) => s.status === "pending" && s.payment_method === "pix" && s.plan === p.data.plan && s.extra_oabs === extra);
    if (pend) {
      const { data: pay } = await sb.from("payments").select("pix_qr_code, pix_qr_code_url, pix_expires_at")
        .eq("subscription_id", pend.id).eq("method", "pix").in("status", ["pending", "waiting_payment"])
        .gt("pix_expires_at", new Date(Date.now() + 10 * 60_000).toISOString())
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (pay?.pix_qr_code) return json({ ok: true, reused: true, pix: { qrCode: pay.pix_qr_code, qrCodeUrl: pay.pix_qr_code_url, expiresAt: pay.pix_expires_at } });
    }
  }

  // P1-11: tentativas anteriores ainda não pagas (pendentes) são canceladas antes de criar a nova.
  // Assinaturas ativas ou em atraso continuam até a nova ser confirmada; o webhook cancela as antigas nessa hora.
  for (const s of live.filter((x) => x.status === "pending" || x.status === "future")) {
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
    await sb.from("subscriptions").update({ status: "canceled", canceled_at: t, updated_at: t, current_period_end: null }).eq("id", s.id).in("status", ["pending", "future"]);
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

  if (p.data.method === "credit_card") {
    let sub: Awaited<ReturnType<typeof createCardSubscription>>;
    try {
      sub = await createCardSubscription({ customerId, cardToken: p.data.cardToken!, plan: p.data.plan, extraOabs: extra, officeId, billingAddress: p.data.address });
    } catch (e) {
      console.error("checkout: assinatura cartão", (e as Error).message);
      return pagarmeFailure(e);
    }
    if (sub.status === "failed" || sub.status === "canceled") {
      return json({ error: "Cartão recusado. Confira os dados ou use outro cartão." }, 402);
    }
    // Fica "pending" até o webhook confirmar a fatura paga (invoice.paid consultada na API).
    const { error: insErr } = await sb.from("subscriptions").insert({
      office_id: officeId, pagarme_customer_id: customerId, pagarme_subscription_id: sub.id,
      plan: p.data.plan, extra_oabs: extra, amount_cents: amount, payment_method: "credit_card", status: "pending",
      // Sem período até o webhook confirmar a fatura paga: tentativa pendente não pode valer como período pago.
      current_period_end: null,
    });
    if (insErr) {
      // Clique duplo com o mesmo token: a mesma assinatura (idempotente) já foi gravada pela outra requisição.
      if (insErr.code === "23505") {
        const { data: mesma } = await sb.from("subscriptions").select("id").eq("pagarme_subscription_id", sub.id).maybeSingle();
        if (mesma) return json({ ok: true, status: "pending" });
        // Outra tentativa de cartão (outra aba/outro cartão) já está em andamento: desfaz esta para não cobrar duas vezes.
        try { await cancelSubscription(sub.id); } catch (e) { console.error("checkout: desfazer assinatura duplicada", sub.id, (e as Error).message); }
        return json({ error: "Já existe um pagamento com cartão em processamento. Aguarde alguns minutos antes de tentar de novo." }, 409);
      }
      console.error("checkout: gravar assinatura", insErr.message);
      try { await cancelSubscription(sub.id); } catch (e) { console.error("checkout: desfazer assinatura", sub.id, (e as Error).message); }
      return json({ error: "Não foi possível concluir a assinatura. Nenhuma cobrança foi mantida. Tente de novo." }, 500);
    }
    await logActivity(officeId, ctx.user.id, "subscription.created", "subscription", sub.id, { plan: p.data.plan, method: "card" });
    return json({ ok: true, status: "pending" });
  }

  // Pix: chave de idempotência por plano e minuto (clique duplo não gera dois pedidos; outro plano gera outro pedido).
  const nowIso = new Date().toISOString();
  const cycleKey = nowIso.slice(0, 10);
  let order: Awaited<ReturnType<typeof createPixOrder>>;
  try {
    order = await createPixOrder({
      customerId, plan: p.data.plan, extraOabs: extra, officeId, cycleKey,
      idempotencyKey: `pix-${officeId}-${p.data.plan}-${extra}-${nowIso.slice(0, 16)}`,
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
    office_id: officeId, pagarme_customer_id: customerId, plan: p.data.plan, extra_oabs: extra,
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
  await logActivity(officeId, ctx.user.id, "subscription.created", "subscription", subRow.id, { plan: p.data.plan, method: "pix" });
  return json({ ok: true, pix: { qrCode: qr, qrCodeUrl: ch.last_transaction?.qr_code_url, expiresAt: ch.last_transaction?.expires_at } });
}
