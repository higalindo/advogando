import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimitKey, sameOrigin } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Limite do app para o login por código (OTP), contado no servidor por e-mail e por IP.
 * O formulário de /entrar pede autorização aqui ANTES de pedir ou conferir o código no Supabase.
 *
 * Por que o envio continua saindo do navegador: o Supabase limita "sign-in" e "verificação de token"
 * por IP. Se o servidor fizesse as chamadas, todos os clientes dividiriam o IP do servidor e o limite.
 * Quem chamar o Supabase direto (sem passar aqui) esbarra no captcha (Turnstile, quando ativo no painel)
 * e nos limites do próprio Supabase Auth.
 */
const schema = z.object({
  action: z.enum(["send", "verify", "password"]),
  email: z.string().trim().toLowerCase().email().max(160),
});

const LIMITS = {
  // envio: no máximo 5 códigos por e-mail por hora e 20 por IP por hora
  send: { email: [5, 3600], ip: [20, 3600] },
  // conferência: no máximo 8 tentativas por e-mail e 30 por IP a cada 15 minutos
  verify: { email: [8, 900], ip: [30, 900] },
  // senha: no máximo 10 tentativas por e-mail e 30 por IP a cada 15 minutos
  password: { email: [10, 900], ip: [30, 900] },
} as const;

export async function POST(req: Request) {
  if (!(await sameOrigin())) return NextResponse.json({ ok: false, error: "Origem inválida. Recarregue a página." }, { status: 403 });
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ ok: false, error: "Confira o e-mail digitado." }, { status: 400 });

  const { action, email } = p.data;
  const lim = LIMITS[action];
  const ip = await clientIp();
  const okEmail = await rateLimitKey(`otp-${action}-email`, email, lim.email[0], lim.email[1]);
  const okIp = await rateLimitKey(`otp-${action}-ip`, ip, lim.ip[0], lim.ip[1]);
  if (!okEmail || !okIp) {
    const error = action === "send"
      ? "Muitos pedidos de código. Aguarde alguns minutos e tente de novo."
      : action === "verify"
        ? "Muitas tentativas com código errado. Aguarde 15 minutos e peça um código novo."
        : "Muitas tentativas de entrar com senha. Aguarde 15 minutos ou use o código por e-mail.";
    return NextResponse.json({ ok: false, error }, { status: 429 });
  }
  return NextResponse.json({ ok: true });
}
