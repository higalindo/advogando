import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { rateLimit, sameOrigin, sha256, clientIp } from "@/lib/security";
import { trialKeys, validarOab } from "@/lib/oab";
import { UFS, PLAN_CODES, parsePlan, allowsExtraOabs, type PlanCode } from "@/lib/plans";

export const runtime = "nodejs";
export const preferredRegion = "gru1";

const step1 = z.object({
  step: z.literal(1),
  name: z.string().trim().min(2, "Informe seu nome.").max(120, "Nome muito longo (até 120 caracteres)."),
  email: z.string().trim().toLowerCase().email("Confira o e-mail digitado.").max(160, "E-mail muito longo."),
  // Aceita celular (11 dígitos, começando com 9 após o DDD) ou fixo (10 dígitos), com ou sem máscara.
  phone: z.string().max(30).refine((v) => /^[1-9]{2}(9\d{8}|[2-8]\d{7})$/.test(v.replace(/\D/g, "")), "Informe o telefone com DDD, ex.: (11) 91234-5678."),
  roleType: z.enum(["advogado", "escritorio", "nao_advogado"]),
  website: z.string().max(0).optional(), // honeypot: robôs preenchem
  utm: z.record(z.string().max(200)).optional(),
});

const step2 = z.object({
  step: z.literal(2),
  // Aceita os códigos antigos (mesa, sala, andar, sede) de links e telas abertas antes da troca de nomes.
  plan: z.preprocess((v) => parsePlan(v) ?? v, z.enum(PLAN_CODES as [PlanCode, ...PlanCode[]], { errorMap: () => ({ message: "Escolha um plano válido." }) })),
  extraOabs: z.number().int().min(0).max(90).default(0),
  oabUf: z.enum(UFS),
  oabNumber: z.string().trim().min(1).max(10),
  officeName: z.string().trim().max(120).optional(),
  acceptTerms: z.literal(true),
  marketing: z.boolean().default(false),
});

export async function POST(req: Request) {
  if (!(await sameOrigin())) return NextResponse.json({ error: "origem inválida" }, { status: 403 });
  if (!(await rateLimit("signup", 12, 3600))) return NextResponse.json({ error: "Muitas tentativas. Tente de novo mais tarde." }, { status: 429 });

  const body = await req.json().catch(() => null);
  const sb = createAdminClient();
  const jar = await cookies();

  if (body?.step === 1) {
    const p = step1.safeParse(body);
    if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message ?? "Dados inválidos" }, { status: 400 });
    if (p.data.website) return NextResponse.json({ ok: true }); // honeypot
    const { data, error } = await sb.from("signup_leads").insert({
      name: p.data.name, email: p.data.email, phone: p.data.phone.replace(/\D/g, ""), role_type: p.data.roleType,
      utm: p.data.utm ?? {}, ip_hash: sha256(await clientIp()).slice(0, 32), step: 1,
    }).select("id").single();
    if (error) return NextResponse.json({ error: "Não foi possível salvar agora." }, { status: 500 });
    jar.set("adv_lead", data.id, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 60 * 60 * 24 * 30, path: "/" });
    return NextResponse.json({ ok: true });
  }

  if (body?.step === 2) {
    const leadId = jar.get("adv_lead")?.value;
    if (!leadId) return NextResponse.json({ error: "Sessão de cadastro expirada. Recomece." }, { status: 400 });
    const p = step2.safeParse(body);
    if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message ?? "Dados inválidos" }, { status: 400 });

    const { data: lead } = await sb.from("signup_leads").select("*").eq("id", leadId).maybeSingle();
    if (!lead) return NextResponse.json({ error: "Cadastro não encontrado. Recomece." }, { status: 400 });

    const oab = await validarOab(p.data.oabUf, p.data.oabNumber, lead.role_type === "advogado" ? lead.name : undefined);
    if (!oab.ok) return NextResponse.json({ error: oab.message, field: "oab" }, { status: 422 });

    // Teste grátis só para quem nunca testou (e-mail OU OAB)
    // (só informativo: a concessão de fato acontece no onboarding, com as mesmas chaves normalizadas)
    const keys = trialKeys({ email: lead.email, uf: oab.uf ?? p.data.oabUf, numero: oab.numero ?? p.data.oabNumber });
    const { data: used } = await sb.from("trial_registry").select("key").in("key", keys.check);
    const trialEligible = !used?.length;

    await sb.from("signup_leads").update({
      plan: p.data.plan, extra_oabs: allowsExtraOabs(p.data.plan) ? p.data.extraOabs : 0,
      oab_uf: p.data.oabUf, oab_number: p.data.oabNumber.toUpperCase(), oab_verified: oab.verified,
      oab_holder_name: oab.holderName, office_name: p.data.officeName || null,
      accepted_terms_at: new Date().toISOString(), marketing_opt_in: p.data.marketing, step: 3,
    }).eq("id", leadId);

    return NextResponse.json({ ok: true, trialEligible, oabVerified: oab.verified, email: lead.email });
  }

  return NextResponse.json({ error: "Etapa inválida" }, { status: 400 });
}
