import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { validarOab } from "@/lib/oab";
import { rateLimit, rateLimitKey, sameOrigin } from "@/lib/security";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const preferredRegion = "gru1";

const schema = z.object({ uf: z.string().length(2), numero: z.string().min(1).max(10), nome: z.string().max(120).optional() });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Teto diário de consultas pagas (Infosimples) no site inteiro, somando todos os IPs. */
const TETO_DIARIO = Number(process.env.OAB_LOOKUP_DAILY_CAP ?? "") || 300;

/**
 * Confere uma OAB (consulta paga ao CNA via Infosimples quando configurado).
 * Só para quem está no cadastro (cookie adv_lead do /comecar) ou logado; limites fail-closed:
 * se o banco do rate limit falhar, a consulta é recusada (não deixa a conta paga correr solta).
 */
export async function POST(req: Request) {
  if (!(await sameOrigin())) return NextResponse.json({ error: "origem inválida" }, { status: 403 });

  const lead = (await cookies()).get("adv_lead")?.value ?? "";
  let autorizado = UUID.test(lead);
  let chave = autorizado ? `lead:${lead}` : "";
  if (!autorizado) {
    const { data } = await (await createClient()).auth.getUser().catch(() => ({ data: { user: null } }));
    if (data.user) { autorizado = true; chave = `user:${data.user.id}`; }
  }
  if (!autorizado) return NextResponse.json({ error: "Comece o cadastro para conferir a OAB." }, { status: 401 });

  // Em sequência: quem já estourou o limite por IP/pessoa não consome o teto global (senão um só cliente esgotaria o dia de todos).
  const ok = (await rateLimit("oab", 10, 600, { failClosed: true }))
    && (await rateLimitKey("oab-quem", chave, 20, 86_400, { failClosed: true }))
    && (await rateLimitKey("oab-global", "site", TETO_DIARIO, 86_400, { failClosed: true }));
  if (!ok) return NextResponse.json({ error: "Muitas tentativas. Aguarde alguns minutos." }, { status: 429 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  const r = await validarOab(parsed.data.uf, parsed.data.numero, parsed.data.nome);
  // não devolvemos o nome completo do titular para quem não confirmou (evita consulta de terceiros)
  return NextResponse.json({ ok: r.ok, verified: r.verified, message: r.message });
}
