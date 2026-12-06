import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { verifyWebhookSignature, StripeError } from "@/lib/stripe";
import { handleStripeEvent } from "@/lib/stripe-eventos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Webhook da Stripe. Eventos a assinar no painel: invoice.paid, invoice.payment_failed,
 * customer.subscription.deleted, customer.subscription.updated (tentativa abandonada no 3DS expira como
 * incomplete_expired só com um "updated"; sem ele a tentativa ficaria "pending" para sempre),
 * charge.refunded, charge.dispute.created. Todos são tratados em handleStripeEvent (src/lib/stripe-eventos.ts).
 * - Autenticação: cabeçalho Stripe-Signature conferido com STRIPE_WEBHOOK_SECRET sobre o corpo cru.
 * - O corpo é só um aviso: o estado vem da API da Stripe (objeto consultado pelo id) e das NOSSAS linhas.
 * - Idempotência pelo id do evento: duplicado só se já processado; erro de banco → 500 para a Stripe reenviar.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyWebhookSignature(raw, req.headers.get("stripe-signature"))) {
    return NextResponse.json({ error: "assinatura inválida" }, { status: 400 });
  }
  let ev: { id?: unknown; type?: unknown; data?: { object?: { id?: unknown } } } | null = null;
  try { ev = JSON.parse(raw); } catch { /* inválido abaixo */ }
  const id = typeof ev?.id === "string" ? ev.id : "";
  const type = typeof ev?.type === "string" ? ev.type : "";
  const objId = typeof ev?.data?.object?.id === "string" ? ev.data.object.id : "";
  if (!/^evt_[A-Za-z0-9]{1,100}$/.test(id) || !/^[a-z_]{1,40}(\.[a-z_]{1,40}){1,3}$/.test(type) || (objId && !/^[A-Za-z0-9_]{3,100}$/.test(objId))) {
    return NextResponse.json({ error: "payload inválido" }, { status: 400 });
  }

  const sb = createAdminClient();
  // Guarda só a referência do evento (o objeto completo é consultado na API).
  const { error: insErr } = await sb.from("webhook_events").insert({ id, type, payload: { id, type, object_id: objId || null } });
  if (insErr) {
    if (insErr.code !== "23505") {
      console.error("webhook stripe: registro do evento", insErr.code, insErr.message);
      return NextResponse.json({ error: "falha temporária" }, { status: 500 });
    }
    const { data: done, error: evErr } = await sb.from("webhook_events").select("processed_at").eq("id", id).maybeSingle();
    if (evErr) return NextResponse.json({ error: "falha temporária" }, { status: 500 });
    if (done?.processed_at) return NextResponse.json({ ok: true, duplicate: true });
  }

  let result: string;
  try {
    result = await handleStripeEvent(sb, type, objId);
  } catch (e) {
    // Objeto inexistente na Stripe (outra conta, apagado): não adianta reenviar.
    if (e instanceof StripeError && [400, 404].includes(e.status)) {
      console.error("webhook stripe: objeto não confirmado na API", type, e.status);
      result = "objeto não confirmado na Stripe";
    } else {
      console.error("webhook stripe", type, id, (e as Error).message);
      return NextResponse.json({ error: "falha temporária" }, { status: 500 });
    }
  }
  const { error: doneErr } = await sb.from("webhook_events").update({ processed_at: new Date().toISOString() }).eq("id", id);
  if (doneErr) console.error("webhook stripe: processed_at", doneErr.message);
  return NextResponse.json({ ok: true, result });
}
