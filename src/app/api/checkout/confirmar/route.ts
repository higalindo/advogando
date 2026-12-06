import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { logActivity } from "@/lib/auth";
import { rateLimitKey } from "@/lib/security";
import { concluirTentativa } from "@/lib/cobrar-agora";
import { abrirCheckout, json } from "@/lib/checkout";
import { comTravaCobranca, TRAVA_OCUPADA_MSG } from "@/lib/trava-cobranca";

export const runtime = "nodejs";

const schema = z.object({ subscriptionId: z.string().uuid("Pagamento não encontrado.") });

/** 3º passo (só quando o banco pediu autenticação): depois do 3DS no navegador, confere a cobrança e ativa. */
export async function POST(req: Request) {
  const a = await abrirCheckout();
  if ("res" in a) return a.res;
  const { ctx } = a;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: p.error.issues[0]?.message ?? "Dados inválidos." }, 400);
  if (!(await rateLimitKey("checkout-confirmar", ctx.office.id, 30, 3600, { failClosed: true }))) {
    return json({ error: "Muitas tentativas. Aguarde um pouco e tente de novo." }, 429);
  }
  const sb = createAdminClient();
  // Mesma trava das outras operações de pagamento do escritório (a conferência pode encerrar a tentativa).
  return comTravaCobranca(sb, ctx.office.id, () => json({ error: TRAVA_OCUPADA_MSG }, 409), async () => {
    const r = await concluirTentativa(sb, ctx.office.id, p.data.subscriptionId);
    if (!r) return json({ error: "Pagamento não encontrado." }, 404);
    switch (r.kind) {
      case "paid":
        await logActivity(ctx.office.id, ctx.user.id, "subscription.created", "subscription", r.subId, { method: "card", sca: true });
        return json({ ok: true, status: "active" });
      case "action":
        return json({ ok: true, status: "action", clientSecret: r.clientSecret, subscriptionId: r.subId });
      case "processing":
        return json({ ok: true, status: "pending" });
      default:
        return json({ error: "O banco não confirmou o pagamento. Nada foi cobrado. Tente de novo ou use outro cartão." }, 402);
    }
  });
}
