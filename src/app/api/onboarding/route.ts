import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createClient, createAdminClient } from "@/lib/supabase/server";
import { isUserBlocked, rateLimit, rateLimitKey, sameOrigin } from "@/lib/security";
import { trialKeys, validarOab } from "@/lib/oab";
import { oabTrialKeys } from "@/lib/oab-chaves";
import { OAB_TESTE_USADO, avisoCadastroOabTestada } from "@/lib/teste-oab";
import { logActivity } from "@/lib/auth";
import { UFS, normalizePlan, allowsExtraOabs } from "@/lib/plans";

export const runtime = "nodejs";
export const preferredRegion = "gru1";
export const maxDuration = 300;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Uma trava por usuário: evita dois escritórios em pedidos simultâneos. Trava esquecida expira sozinha. */
const LOCK_STALE_MS = 6 * 60_000;
/** Lead do /comecar só vale por 30 dias (mesmo prazo do cookie adv_lead). */
const LEAD_MAX_AGE_MS = 30 * 86_400_000;

const schema = z.object({
  officeName: z.string({ required_error: "Informe o nome do escritório.", invalid_type_error: "Informe o nome do escritório." })
    .trim().min(2, "Informe o nome do escritório (pelo menos 2 letras).").max(120, "O nome do escritório pode ter até 120 caracteres."),
  city: z.string({ required_error: "Informe a cidade.", invalid_type_error: "Informe a cidade." })
    .trim().min(2, "Informe a cidade (pelo menos 2 letras).").max(80, "A cidade pode ter até 80 caracteres."),
  worksAlone: z.boolean({ required_error: "Conte se você trabalha sozinho ou com equipe.", invalid_type_error: "Conte se você trabalha sozinho ou com equipe." }),
  oabUf: z.enum(UFS, { errorMap: () => ({ message: "Escolha a UF da OAB." }) }),
  oabNumber: z.string({ required_error: "Informe o número da OAB.", invalid_type_error: "Informe o número da OAB." })
    .trim().min(1, "Informe o número da OAB.").max(10, "O número da OAB pode ter até 10 caracteres."),
  // Nome de quem está criando a conta (só para o perfil, quando ainda não há nome). Não precisa ser o titular da OAB.
  fullName: z.string({ invalid_type_error: "Informe seu nome." })
    .trim().max(120, "O nome pode ter até 120 caracteres.").optional(),
  // A pessoa concordou em começar sem teste grátis (a OAB já teve o teste em outra conta): cobrança na hora.
  cobrarAgora: z.boolean().optional().default(false),
});

const FIELD_OF: Record<string, "office" | "oab"> = { officeName: "office", city: "office", worksAlone: "office", fullName: "office", oabUf: "oab", oabNumber: "oab" };

type Admin = ReturnType<typeof createAdminClient>;
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status });

/** Trava por usuário em trial_registry (chave primária = exclusão mútua, sem depender de migração nova). */
async function acquireLock(sb: Admin, key: string): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    const { error } = await sb.from("trial_registry").insert({ key });
    if (!error) return true;
    if (error.code !== "23505") return false;
    const { data } = await sb.from("trial_registry").select("created_at").eq("key", key).maybeSingle();
    if (!data || Date.now() - new Date(data.created_at as string).getTime() < LOCK_STALE_MS) return false;
    await sb.from("trial_registry").delete().eq("key", key).eq("created_at", data.created_at);
  }
  return false;
}

/** Cria o escritório do usuário logado, com a OAB e o teste grátis (se elegível). Tudo ou nada. */
export async function POST(req: Request) {
  if (!(await sameOrigin())) return fail("Origem inválida. Recarregue a página e tente de novo.", 403);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return fail("Sua sessão expirou. Entre novamente.", 401);
  if (await isUserBlocked(user.id)) return fail("Acesso bloqueado. Fale com o suporte.", 403, { blocked: true });
  // Só e-mail confirmado (código, Google ou link): o teste e o lead do site são vinculados a esse e-mail.
  if (!user.email_confirmed_at) return fail("Confirme seu e-mail para continuar. Entre de novo com o código enviado ao seu e-mail.", 403);

  // Conta também as tentativas com OAB recusada (422), que podem gerar consultas pagas.
  if (!(await rateLimit("onboarding", 10, 3600)) || !(await rateLimitKey("onboarding-user", user.id, 6, 3600, { failClosed: true }))) {
    return fail("Muitas tentativas. Aguarde alguns minutos e tente de novo.", 429);
  }

  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) {
    const issue = p.error.issues[0];
    return fail(issue?.message ?? "Confira os dados e tente de novo.", 400, { field: FIELD_OF[String(issue?.path[0] ?? "")] ?? "office" });
  }

  const sb = createAdminClient();
  const { data: existing } = await sb.from("office_members").select("office_id").eq("user_id", user.id).limit(1);
  if (existing?.length) return NextResponse.json({ ok: true, officeId: existing[0].office_id });

  const lockKey = `lock:onboarding:${user.id}`;
  if (!(await acquireLock(sb, lockKey))) {
    return fail("Já estamos configurando seu escritório. Aguarde alguns segundos e recarregue a página.", 409);
  }

  let claimed: string[] = [];
  let officeId: string | null = null;
  try {
    // Outro pedido pode ter concluído entre a primeira checagem e a trava.
    const { data: again } = await sb.from("office_members").select("office_id").eq("user_id", user.id).limit(1);
    if (again?.length) return NextResponse.json({ ok: true, officeId: again[0].office_id });

    const email = user.email.trim().toLowerCase();
    // Lead do /comecar: só se veio DESTE navegador (cookie adv_lead) E é do mesmo e-mail da conta logada.
    const jar = await cookies();
    const leadId = jar.get("adv_lead")?.value ?? "";
    const { data: lead } = UUID_RE.test(leadId)
      ? await sb.from("signup_leads").select("*").eq("id", leadId).eq("email", email).is("consumed_at", null)
        .not("accepted_terms_at", "is", null).gte("created_at", new Date(Date.now() - LEAD_MAX_AGE_MS).toISOString()).maybeSingle()
      : { data: null };

    const { data: profile } = await sb.from("profiles").select("full_name, phone, role_type").eq("id", user.id).maybeSingle();
    // A OAB não precisa estar no nome de quem cadastra (secretaria e equipe cadastram a OAB do advogado):
    // conferimos só número e UF, e a tela mostra o nome do titular para a pessoa confirmar.
    const informado = (p.data.fullName ?? "").replace(/\s+/g, " ").trim();
    const profileName = (profile?.full_name ?? "").trim();
    const oab = await validarOab(p.data.oabUf, p.data.oabNumber);
    if (!oab.ok) return fail(oab.message, 422, { field: "oab" });

    // Teste grátis: uma vez por e-mail canônico e uma vez por OAB (cartão e CPF/CNPJ são conferidos no /api/checkout).
    const keys = trialKeys({ email });
    const oabKeys = oabTrialKeys(oab.uf ?? p.data.oabUf, oab.numero ?? p.data.oabNumber);
    const { data: used, error: usedErr } = await sb.from("trial_registry").select("key").in("key", [...keys.check, ...(oabKeys?.check ?? [])]);
    if (usedErr) return fail("Não foi possível concluir agora. Tente de novo em instantes.", 500);
    const usadas = ((used ?? []) as { key: string }[]).map((r) => r.key);
    const emailUsado = usadas.some((k) => !k.startsWith("oab:"));
    const oabUsada = usadas.some((k) => k.startsWith("oab:"));
    // OAB que já teve o teste em outra conta: a pessoa precisa concordar em começar sem teste (cobrança na hora).
    // Se o e-mail também já usou o teste, não há teste a perder: segue como hoje (assina em Plano).
    if (oabUsada && !emailUsado && !p.data.cobrarAgora) {
      return fail(avisoCadastroOabTestada(oab.uf ?? p.data.oabUf, oab.numero ?? p.data.oabNumber, normalizePlan(lead?.plan), lead?.extra_oabs ?? 0), 409, { field: "oab", code: OAB_TESTE_USADO });
    }
    const claimKeys = [...keys.claim, ...(oabKeys ? [oabKeys.claim] : [])];
    let trialEligible = !emailUsado && !oabUsada;
    if (trialEligible) {
      // Reserva atômica (INSERT ... ON CONFLICT DO NOTHING RETURNING): só um pedido leva cada chave.
      const { data: ins, error: insErr } = await sb.from("trial_registry")
        .upsert(claimKeys.map((key) => ({ key })), { onConflict: "key", ignoreDuplicates: true }).select("key");
      if (insErr) return fail("Não foi possível concluir agora. Tente de novo em instantes.", 500);
      claimed = ((ins ?? []) as { key: string }[]).map((r) => r.key);
      if (claimed.length < claimKeys.length) {
        trialEligible = false; // outra conta levou alguma chave ao mesmo tempo
        if (claimed.length) await sb.from("trial_registry").delete().in("key", claimed);
        claimed = [];
      }
    }

    // Teste grátis com cartão: aqui ele só fica RESERVADO (trialing, sem trial_ends_at, sem acesso). Os 7 dias
    // começam quando o cartão é cadastrado em Escritório › Plano (/api/checkout com trial=true), que grava o fim.
    const { data: office, error } = await sb.from("offices").insert({
      name: p.data.officeName, city: p.data.city, works_alone: p.data.worksAlone,
      plan: normalizePlan(lead?.plan), extra_oabs: allowsExtraOabs(lead?.plan) ? (lead?.extra_oabs ?? 0) : 0,
      status: trialEligible ? "trialing" : "expired",
      trial_ends_at: null,
      created_by: user.id,
      onboarding: { steps: { oab: true } },
    }).select("id").single();
    if (error || !office) throw new Error("office");
    officeId = office.id as string;

    const { error: memErr } = await sb.from("office_members").insert({ office_id: officeId, user_id: user.id, role: "owner" });
    if (memErr) throw new Error("member");
    const { data: oabRow, error: oabErr } = await sb.from("oabs").insert({
      office_id: officeId, uf: oab.uf ?? p.data.oabUf, number: p.data.oabNumber.toUpperCase().replace(/[^0-9A-Z]/g, ""),
      holder_name: oab.holderName, verified: oab.verified, verified_source: oab.source,
    }).select("id").single();
    if (oabErr || !oabRow) throw new Error("oab");

    // A partir daqui o escritório está completo: falhas abaixo não desfazem nada.
    const done = officeId;
    officeId = null;
    if (claimed.length) await sb.from("trial_registry").update({ office_id: done }).in("key", claimed);
    claimed = [];

    if (lead) {
      await sb.from("signup_leads").update({ consumed_at: new Date().toISOString() }).eq("id", lead.id).is("consumed_at", null);
      // Não sobrescreve nome e telefone já preenchidos no perfil.
      const patch: Record<string, unknown> = { marketing_opt_in: !!lead.marketing_opt_in };
      if (!profile?.full_name && lead.name) patch.full_name = lead.name;
      if (!profile?.phone && lead.phone) patch.phone = lead.phone;
      if (!profile?.role_type && lead.role_type) patch.role_type = lead.role_type;
      await sb.from("profiles").update(patch).eq("id", user.id);
      try { jar.delete("adv_lead"); } catch { /* ok */ }
    } else if (!profileName && informado) {
      await sb.from("profiles").update({ full_name: informado }).eq("id", user.id);
    }
    await logActivity(done, user.id, "office.created", "office", done, { trialEligible, oabVerified: oab.verified, leadId: lead?.id ?? null, ...(oabUsada ? { oabTesteUsado: true } : {}) });

    // A busca dos últimos 30 dias (DJEN + resumos por IA) NÃO roda aqui: o teste só fica reservado e começa quando
    // o cartão é cadastrado (/api/checkout com trial=true), que dispara a busca nessa hora.

    return NextResponse.json({ ok: true, officeId: done, trialEligible, oabVerified: oab.verified, oabTesteUsado: oabUsada });
  } catch (e) {
    console.error("onboarding", (e as Error).message);
    return fail("Não foi possível criar o escritório. Tente de novo.", 500);
  } finally {
    // Desfaz o que ficou pela metade (escritório sem membro/OAB e chaves do teste reservadas).
    if (officeId) await sb.from("offices").delete().eq("id", officeId).then(() => {}, () => {});
    if (claimed.length) await sb.from("trial_registry").delete().in("key", claimed).then(() => {}, () => {});
    await sb.from("trial_registry").delete().eq("key", lockKey).then(() => {}, () => {});
  }
}
