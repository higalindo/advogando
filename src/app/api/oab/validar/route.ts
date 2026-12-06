import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { validarOab } from "@/lib/oab";
import { rateLimit, rateLimitKey, sameOrigin } from "@/lib/security";
import { createClient, createAdminClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const preferredRegion = "gru1";

const schema = z.object({ uf: z.string().length(2), numero: z.string().min(1).max(14) });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Teto diário de consultas (Infosimples é pago por consulta) no site inteiro, somando todos os IPs. */
const TETO_DIARIO = Number(process.env.OAB_LOOKUP_DAILY_CAP ?? "") || 300;
/** Parte do teto para quem ainda está no cadastro do site (sem login): o resto fica garantido para quem já é cliente. */
const TETO_CADASTRO = Math.max(1, Math.floor(TETO_DIARIO * 0.6));
/** Mesma validade do lead no /api/onboarding. */
const LEAD_MAX_AGE_MS = 30 * 86_400_000;

/**
 * Confere uma OAB (consulta paga ao CNA via Infosimples quando configurado).
 * Só para quem está no cadastro (cookie adv_lead do /comecar) ou logado; limites fail-closed:
 * se o banco do rate limit falhar, a consulta é recusada (não deixa a conta paga correr solta).
 */
export async function POST(req: Request) {
  if (!(await sameOrigin())) return NextResponse.json({ error: "origem inválida" }, { status: 403 });

  // Logado (equipe incluindo OAB) ou no cadastro do site com um lead que existe de verdade, recente e não usado.
  // Cookie com UUID inventado não passa: senão cada UUID novo zeraria o limite por pessoa.
  let chave = "";
  let cadastro = false;
  const { data: auth } = await (await createClient()).auth.getUser().catch(() => ({ data: { user: null } }));
  if (auth.user) chave = `user:${auth.user.id}`;
  else {
    const lead = (await cookies()).get("adv_lead")?.value ?? "";
    if (UUID.test(lead)) {
      const { data, error } = await createAdminClient().from("signup_leads").select("id").eq("id", lead).is("consumed_at", null)
        .gte("created_at", new Date(Date.now() - LEAD_MAX_AGE_MS).toISOString()).maybeSingle();
      if (error) return NextResponse.json({ error: "Não foi possível conferir agora. Tente de novo em instantes." }, { status: 503 });
      if (data) { chave = `lead:${data.id}`; cadastro = true; }
    }
  }
  if (!chave) return NextResponse.json({ error: "Comece o cadastro para conferir a OAB." }, { status: 401 });

  // Em sequência: quem já estourou o limite por IP/pessoa não consome o teto global (senão um só cliente esgotaria o dia de todos).
  const ok = (await rateLimit("oab", 10, 600, { failClosed: true }))
    && (await rateLimitKey("oab-quem", chave, 20, 86_400, { failClosed: true }))
    && (await rateLimitKey("oab-global", cadastro ? "cadastro" : "clientes", cadastro ? TETO_CADASTRO : TETO_DIARIO - TETO_CADASTRO, 86_400, { failClosed: true }));
  if (!ok) return NextResponse.json({ error: "Muitas tentativas. Aguarde alguns minutos." }, { status: 429 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  const r = await validarOab(parsed.data.uf, parsed.data.numero);
  // O nome do titular volta para quem está cadastrando conferir que é a OAB certa (dado público do CNA/DJEN).
  // Só para quem está logado ou tem lead válido do cadastro, com limite por IP, por pessoa e teto diário (acima).
  return NextResponse.json({ ok: r.ok, verified: r.verified, message: r.message, holderName: r.verified ? r.holderName : null, aviso: r.aviso ?? null });
}
