import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { rateLimitKey } from "@/lib/security";
import { createCustomer, createSetupIntent } from "@/lib/stripe";
import { abrirCheckout, chavesDoTeste, falhaStripe, json, motivoSemTeste, planoSchema, testeDisponivel } from "@/lib/checkout";

export const runtime = "nodejs";

const schema = z.object(planoSchema, { invalid_type_error: "Dados inválidos." });

/**
 * 1º passo do checkout: confere se pode assinar (e se pode ter teste grátis) ANTES de a pessoa digitar o cartão
 * e prepara um SetupIntent da Stripe para o formulário de cartão embutido na nossa página.
 * O número do cartão vai do navegador direto para a Stripe; aqui só passam ids.
 */
export async function POST(req: Request) {
  const a = await abrirCheckout();
  if ("res" in a) return a.res;
  const { ctx } = a;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: p.error.issues[0]?.message ?? "Dados inválidos." }, 400);

  // A27: limite de tentativas (teste de cartões roubados). Fail-closed: se o limitador falhar, bloqueia.
  const limites = [
    rateLimitKey("checkout-card-user", ctx.user.id, 6, 3600, { failClosed: true }),
    rateLimitKey("checkout-card-office", ctx.office.id, 12, 86_400, { failClosed: true }),
  ];
  if ((await Promise.all(limites)).some((ok) => !ok)) return json({ error: "Muitas tentativas de pagamento. Aguarde um pouco e tente de novo." }, 429);

  const sb = createAdminClient();
  const officeId = ctx.office.id;

  if (p.data.trial) {
    if (!testeDisponivel(ctx.office)) return json({ error: "O teste grátis deste escritório já foi usado. Assine com a cobrança começando hoje.", code: "trial_used" }, 409);
    try {
      const motivo = await motivoSemTeste(sb, officeId, await chavesDoTeste(sb, officeId, ctx.user.email ?? "", p.data.document));
      if (motivo) return json({ error: `${motivo} Assine com a cobrança começando hoje.`, code: "trial_used" }, 409);
    } catch (e) {
      console.error("checkout/intent: teste", (e as Error).message);
      return json({ error: "Não foi possível conferir o teste grátis agora. Tente de novo em instantes." }, 500);
    }
  }

  // Cliente da Stripe do escritório (o mais recente gravado; senão cria, com chave de idempotência por escritório).
  const { data: subCli, error: cliErr } = await sb.from("subscriptions").select("stripe_customer_id")
    .eq("office_id", officeId).not("stripe_customer_id", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (cliErr) return json({ error: "Não foi possível consultar sua assinatura. Tente de novo." }, 500);
  let customerId = (subCli?.stripe_customer_id as string | null) ?? null;
  try {
    customerId ??= (await createCustomer({
      officeId, email: ctx.user.email!, name: ctx.profile?.full_name ?? ctx.office.name, document: p.data.document,
    })).id;
    const si = await createSetupIntent({ customerId, officeId, idempotencyKey: `si-${officeId}-${randomUUID()}` });
    if (!si.client_secret) throw new Error("SetupIntent sem client_secret");
    return json({ ok: true, clientSecret: si.client_secret });
  } catch (e) {
    console.error("checkout/intent", (e as Error).message);
    return falhaStripe(e);
  }
}
