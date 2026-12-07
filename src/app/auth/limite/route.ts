import { NextResponse } from "next/server";
import { z } from "zod";
import { sameOrigin } from "@/lib/security";
import { conferirLimiteAuth } from "@/lib/auth-limite";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Limite do app para entrar, criar conta e pedir nova senha, contado no servidor por e-mail e por IP.
 *
 * As telas /entrar e /comecar agora falam com o Supabase Auth pelo SERVIDOR (server actions em
 * src/app/entrar/auth-actions.ts e src/app/comecar/actions.ts), que conferem o captcha ALTCHA e aplicam os mesmos
 * limites (src/lib/auth-limite.ts). Esta rota continua respondendo para páginas antigas ainda abertas no navegador
 * (que pedem autorização aqui antes de chamar o Supabase direto) e pode sair depois de alguns dias.
 */
const schema = z.object({
  action: z.enum(["password", "signup", "reset", "resend"]),
  email: z.string().trim().toLowerCase().email().max(160),
});

export async function POST(req: Request) {
  if (!(await sameOrigin())) return NextResponse.json({ ok: false, error: "Origem inválida. Recarregue a página." }, { status: 403 });
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ ok: false, error: "Confira o e-mail digitado." }, { status: 400 });

  const bloqueio = await conferirLimiteAuth(p.data.action, p.data.email);
  if (bloqueio) return NextResponse.json({ ok: false, error: bloqueio }, { status: 429 });
  return NextResponse.json({ ok: true });
}
