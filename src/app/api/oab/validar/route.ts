import { NextResponse } from "next/server";
import { z } from "zod";
import { validarOab } from "@/lib/oab";
import { rateLimit, sameOrigin } from "@/lib/security";

export const runtime = "nodejs";
export const preferredRegion = "gru1";

const schema = z.object({ uf: z.string().length(2), numero: z.string().min(1).max(10), nome: z.string().max(120).optional() });

export async function POST(req: Request) {
  if (!(await sameOrigin())) return NextResponse.json({ error: "origem inválida" }, { status: 403 });
  if (!(await rateLimit("oab", 10, 600))) return NextResponse.json({ error: "Muitas tentativas. Aguarde alguns minutos." }, { status: 429 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  const r = await validarOab(parsed.data.uf, parsed.data.numero, parsed.data.nome);
  // não devolvemos o nome completo do titular para quem não confirmou (evita consulta de terceiros)
  return NextResponse.json({ ok: r.ok, verified: r.verified, message: r.message });
}
