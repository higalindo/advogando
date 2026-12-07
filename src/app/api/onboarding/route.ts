import { NextResponse, after } from "next/server";
import { z } from "zod";
import { createClient, createAdminClient } from "@/lib/supabase/server";
import { clientIp, isUserBlocked, rateLimit, rateLimitKey, sameOrigin, sha256 } from "@/lib/security";
import { trialKeys, validarOab } from "@/lib/oab";
import { oabTrialKeys } from "@/lib/oab-chaves";
import { OAB_TESTE_USADO, avisoCadastroOabTestada } from "@/lib/teste-oab";
import { logActivity } from "@/lib/auth";
import { UFS, PLAN_CODES, parsePlan, allowsExtraOabs, type PlanCode } from "@/lib/plans";
import { ACEITE_VERSAO, filtrarUtm, telefoneOk } from "@/lib/cadastro";
import { enviarBoasVindasUmaVez, lerEmailVerificado, origemDosLinks } from "@/lib/conta-avisos";

export const runtime = "nodejs";
export const preferredRegion = "gru1";
export const maxDuration = 300;

/** Uma trava por usuário: evita dois escritórios em pedidos simultâneos. Trava esquecida expira sozinha. */
const LOCK_STALE_MS = 6 * 60_000;

const texto = (msg: string) => ({ required_error: msg, invalid_type_error: msg });

const schema = z.object({
  // Quem está criando a conta (não precisa ser o titular da OAB).
  fullName: z.string(texto("Informe seu nome.")).trim().min(2, "Informe seu nome.").max(120, "O nome pode ter até 120 caracteres."),
  phone: z.string(texto("Informe o celular com DDD.")).max(30).refine(telefoneOk, "Informe o celular com DDD, ex.: (11) 91234-5678."),
  roleType: z.enum(["advogado", "escritorio", "nao_advogado"], { errorMap: () => ({ message: "Conte se você é advogado(a)." }) }),
  officeName: z.string(texto("Informe o nome do escritório."))
    .trim().min(2, "Informe o nome do escritório (pelo menos 2 letras).").max(120, "O nome do escritório pode ter até 120 caracteres."),
  city: z.string(texto("Informe a cidade.")).trim().min(2, "Informe a cidade (pelo menos 2 letras).").max(80, "A cidade pode ter até 80 caracteres."),
  oabUf: z.enum(UFS, { errorMap: () => ({ message: "Escolha a UF da OAB." }) }),
  oabNumber: z.string(texto("Informe o número da OAB.")).trim().min(1, "Informe o número da OAB.").max(10, "O número da OAB pode ter até 10 caracteres."),
  // Aceita os códigos antigos (mesa, sala, andar, sede) de links antigos.
  plan: z.preprocess((v) => parsePlan(v) ?? v, z.enum(PLAN_CODES as [PlanCode, ...PlanCode[]], { errorMap: () => ({ message: "Escolha um plano válido." }) })),
  extraOabs: z.number().int().min(0).max(90).optional().default(0),
  marketing: z.boolean().optional().default(false),
  // Aceite dos termos: marcado aqui ou em /comecar neste navegador (data enviada pelo formulário).
  acceptTerms: z.boolean().optional().default(false),
  aceiteEm: z.string().datetime().optional(),
  utm: z.record(z.string().max(200)).optional(),
  worksAlone: z.boolean().optional(),
  // A pessoa concordou em começar sem teste grátis (a OAB já teve o teste em outra conta): cobrança na hora.
  cobrarAgora: z.boolean().optional().default(false),
});

const FIELD_OF: Record<string, "pessoa" | "office" | "oab" | "plano" | "termos"> = {
  fullName: "pessoa", phone: "pessoa", roleType: "pessoa",
  officeName: "office", city: "office", worksAlone: "office",
  oabUf: "oab", oabNumber: "oab", plan: "plano", extraOabs: "plano", acceptTerms: "termos",
};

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

/** Data ISO válida e não futura (aceite gravado na criação da conta). */
const dataAceite = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isFinite(t) && t <= Date.now() + 60_000 ? new Date(t).toISOString() : null;
};

/**
 * Primeiro acesso: cria o escritório do usuário logado, com a OAB, o plano e o teste grátis (se elegível). Tudo ou nada.
 * Também grava no perfil nome, celular, se é advogado(a), consentimento de novidades e o aceite dos termos (data e versão),
 * e um registro já consumido em signup_leads (origem da visita e indicação; painel admin e programa de indicação).
 */
export async function POST(req: Request) {
  if (!(await sameOrigin())) return fail("Origem inválida. Recarregue a página e tente de novo.", 403);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return fail("Sua sessão expirou. Entre novamente.", 401);
  if (await isUserBlocked(user.id)) return fail("Acesso bloqueado. Fale com o suporte.", 403, { blocked: true });
  // Conta com e-mail confirmado no Supabase Auth. Com o "Confirm email" desligado (decisão do produto), o Supabase já
  // confirma no cadastro; a verificação própria (profiles.email_verificado_em) NÃO é exigida aqui: o teste grátis
  // continua protegido por trial_registry (e-mail canônico e OAB) e pelo cartão.
  if (!user.email_confirmed_at) return fail("Confirme seu e-mail pelo link que enviamos para continuar.", 403);

  // Conta também as tentativas com OAB recusada (422), que podem gerar consultas pagas.
  if (!(await rateLimit("onboarding", 10, 3600)) || !(await rateLimitKey("onboarding-user", user.id, 6, 3600, { failClosed: true }))) {
    return fail("Muitas tentativas. Aguarde alguns minutos e tente de novo.", 429);
  }

  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) {
    const issue = p.error.issues[0];
    return fail(issue?.message ?? "Confira os dados e tente de novo.", 400, { field: FIELD_OF[String(issue?.path[0] ?? "")] ?? "office" });
  }
  const d = p.data;
  // Aceite: só o deste navegador (marcado agora ou em /comecar). Dados gravados na conta no signUp (user_metadata)
  // não valem: quem cria a conta com o e-mail de outra pessoa poderia preenchê-los.
  const aceiteEm = d.acceptTerms ? dataAceite(d.aceiteEm) ?? new Date().toISOString() : null;
  if (!aceiteEm) return fail("Para continuar, aceite os termos de uso e a política de privacidade.", 400, { field: "termos" });
  const aceiteVersao = ACEITE_VERSAO;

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
    const extraOabs = allowsExtraOabs(d.plan) ? d.extraOabs : 0;
    // A OAB não precisa estar no nome de quem cadastra (secretaria e equipe cadastram a OAB do advogado):
    // conferimos só número e UF, e a tela mostra o nome do titular para a pessoa confirmar.
    const oab = await validarOab(d.oabUf, d.oabNumber);
    if (!oab.ok) return fail(oab.message, 422, { field: "oab" });

    // Teste grátis: uma vez por e-mail canônico e uma vez por OAB (cartão e CPF/CNPJ são conferidos no /api/checkout).
    const keys = trialKeys({ email });
    const oabKeys = oabTrialKeys(oab.uf ?? d.oabUf, oab.numero ?? d.oabNumber);
    const { data: used, error: usedErr } = await sb.from("trial_registry").select("key").in("key", [...keys.check, ...(oabKeys?.check ?? [])]);
    if (usedErr) return fail("Não foi possível concluir agora. Tente de novo em instantes.", 500);
    const usadas = ((used ?? []) as { key: string }[]).map((r) => r.key);
    const emailUsado = usadas.some((k) => !k.startsWith("oab:"));
    const oabUsada = usadas.some((k) => k.startsWith("oab:"));
    // OAB que já teve o teste em outra conta: a pessoa precisa concordar em começar sem teste (cobrança na hora).
    // Se o e-mail também já usou o teste, não há teste a perder: segue como hoje (assina em Plano).
    if (oabUsada && !emailUsado && !d.cobrarAgora) {
      return fail(avisoCadastroOabTestada(oab.uf ?? d.oabUf, oab.numero ?? d.oabNumber, d.plan, extraOabs), 409, { field: "oab", code: OAB_TESTE_USADO });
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
      name: d.officeName, city: d.city, works_alone: d.worksAlone ?? d.plan === "autonomo",
      plan: d.plan, extra_oabs: extraOabs,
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
      office_id: officeId, uf: oab.uf ?? d.oabUf, number: d.oabNumber.toUpperCase().replace(/[^0-9A-Z]/g, ""),
      holder_name: oab.holderName, verified: oab.verified, verified_source: oab.source,
    }).select("id").single();
    if (oabErr || !oabRow) throw new Error("oab");

    // A partir daqui o escritório está completo: falhas abaixo não desfazem nada.
    const done = officeId;
    officeId = null;
    if (claimed.length) await sb.from("trial_registry").update({ office_id: done }).in("key", claimed);
    claimed = [];

    const phone = d.phone.replace(/\D/g, "");
    const fullName = d.fullName.replace(/\s+/g, " ").trim();
    // Perfil: dados informados agora. O aceite (data e versão) só é gravado se a migração 20261213000100_1 rodou.
    const perfil = { full_name: fullName, phone, role_type: d.roleType, marketing_opt_in: d.marketing };
    const { error: perfilErr } = await sb.from("profiles").update({ ...perfil, accepted_terms_at: aceiteEm, terms_version: aceiteVersao }).eq("id", user.id);
    if (perfilErr) await sb.from("profiles").update(perfil).eq("id", user.id);

    // Registro do cadastro (já consumido): origem da visita para o painel admin e para o programa de indicação.
    // Origem só a deste navegador (indicação inclusive): nada do user_metadata.
    const utm = filtrarUtm(d.utm ?? {});
    const agora = new Date().toISOString();
    const { data: lead } = await sb.from("signup_leads").insert({
      name: fullName, email, phone, role_type: d.roleType,
      plan: d.plan, extra_oabs: extraOabs, oab_uf: oab.uf ?? d.oabUf, oab_number: d.oabNumber.toUpperCase(), oab_verified: oab.verified,
      oab_holder_name: oab.holderName, office_name: d.officeName, accepted_terms_at: aceiteEm, marketing_opt_in: d.marketing,
      utm, ip_hash: sha256(await clientIp()).slice(0, 32), step: 3, consumed_at: agora,
    }).select("id").maybeSingle().then((r) => r, () => ({ data: null }));

    await logActivity(done, user.id, "office.created", "office", done, {
      trialEligible, oabVerified: oab.verified, leadId: lead?.id ?? null, termos: aceiteVersao, ...(oabUsada ? { oabTesteUsado: true } : {}),
    });

    // Boas-vindas (uma vez por conta), depois da resposta. Sem e-mail verificado, leva também o link de verificação.
    // Falha ou RESEND_API_KEY ausente não afetam o cadastro.
    const origem = await origemDosLinks();
    after(async () => {
      try {
        const verificado = await lerEmailVerificado(user.id);
        await enviarBoasVindasUmaVez({ userId: user.id, email, nome: fullName, verificar: verificado === null, origem });
      } catch (e) {
        console.error("onboarding: boas-vindas", (e as Error)?.message);
      }
    });

    // Busca inicial no DJEN (últimos 30 dias da OAB + resumos por IA), depois da resposta, uma vez por OAB e só
    // para quem ganhou o teste. Nos 3 dias seguintes sem cartão, no máximo 1 nova busca por dia (cron do DJEN);
    // a captura de hora em hora começa com o cartão. Regra em src/lib/djen-acesso.ts. Falha não afeta o cadastro.
    if (trialEligible) {
      after(async () => {
        const { buscaInicialAposCadastro } = await import("@/lib/djen-inicial");
        await buscaInicialAposCadastro(done);
      });
    }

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
