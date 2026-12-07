import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/security";
import { criarDesafioAltcha } from "@/lib/altcha";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Desafio do captcha ALTCHA (GET, público). Usado pelas telas /entrar e /comecar (src/components/altcha.tsx).
 * Desafio novo a cada chamada, assinado e com validade de 10 minutos; nada é gravado aqui (o registro contra
 * reuso só acontece quando a solução é conferida). Limite por IP folgado só para não virar fonte de CPU grátis.
 */
export async function GET() {
  const semCache = { "Cache-Control": "no-store, max-age=0" };
  if (!(await rateLimit("altcha-desafio", 120, 600))) {
    return NextResponse.json({ error: "Muitos pedidos. Aguarde alguns minutos." }, { status: 429, headers: semCache });
  }
  try {
    const desafio = await criarDesafioAltcha();
    if (!desafio) return NextResponse.json({ error: "Verificação indisponível." }, { status: 503, headers: semCache });
    return NextResponse.json(desafio, { headers: semCache });
  } catch {
    return NextResponse.json({ error: "Verificação indisponível." }, { status: 500, headers: semCache });
  }
}
