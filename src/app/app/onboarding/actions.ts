"use server";
/**
 * Cadastro em etapas, etapa 1 (Plano): cria o escritório "rascunho" do titular com o plano escolhido e reserva o
 * teste grátis do e-mail (trial_registry, como o primeiro acesso antigo). Antes do cartão, escolher de novo só troca
 * o plano do rascunho. Depois do cartão, a troca de plano fica em Escritório › Plano.
 * Os dados reais do escritório (nome, cidade, OABs) chegam na etapa 3 (POST /api/onboarding).
 */
import { z } from "zod";
import { cookies } from "next/headers";
import { createClient, createAdminClient } from "@/lib/supabase/server";
import { isUserBlocked, rateLimitKey } from "@/lib/security";
import { vinculoAtual } from "@/lib/auth";
import { comTravaCobranca, TRAVA_OCUPADA_MSG } from "@/lib/trava-cobranca";
import { trialKeys } from "@/lib/oab";
import { PLAN_CODES, allowsExtraOabs, parsePlan, type PlanCode } from "@/lib/plans";
import { etapaDoEscritorio, gravarOnboarding, type OfficeCadastro } from "@/lib/cadastro-etapas-servidor";
import { META_DIAS_PADRAO } from "@/lib/meta-interna";

/** Postgres/PostgREST: coluna inexistente (migração ainda não aplicada). Mesma regra de src/app/app/actions.ts. */
const colunaAusente = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42703" || e.code === "PGRST204" || /column .* does not exist|could not find .* column/i.test(e.message ?? ""));

export type RespostaPlano = { ok: true } | { ok: false; error: string; entrar?: boolean };

const schema = z.object({
  plan: z.preprocess((v) => parsePlan(v) ?? v, z.enum(PLAN_CODES as [PlanCode, ...PlanCode[]], { errorMap: () => ({ message: "Escolha um plano válido." }) })),
  extraOabs: z.number().int().min(0).max(90).optional().default(0),
  cycle: z.enum(["monthly", "annual"]).optional().default("monthly"),
});

/** Uma trava por usuário: evita dois escritórios em pedidos simultâneos. Trava esquecida expira sozinha. */
const LOCK_STALE_MS = 6 * 60_000;
type Admin = ReturnType<typeof createAdminClient>;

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

export async function escolherPlanoAction(input: z.input<typeof schema>): Promise<RespostaPlano> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user?.email) return { ok: false, error: "Sua sessão expirou. Entre novamente.", entrar: true };
    if (await isUserBlocked(user.id)) return { ok: false, error: "Acesso bloqueado. Fale com o suporte." };
    // Com o "Confirm email" desligado (decisão do produto), o Supabase já confirma no cadastro.
    if (!user.email_confirmed_at) return { ok: false, error: "Confirme seu e-mail pelo link que enviamos para continuar." };
    if (!(await rateLimitKey("cadastro-plano", user.id, 30, 3600, { failClosed: true }))) {
      return { ok: false, error: "Muitas tentativas. Aguarde alguns minutos e tente de novo." };
    }
    const p = schema.safeParse(input);
    if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Escolha um plano válido." };
    const { plan, cycle } = p.data;
    const extra = allowsExtraOabs(plan) ? p.data.extraOabs : 0;
    const sb = createAdminClient();

    // Já tem escritório: antes do cartão, só troca o plano do rascunho; depois, a etapa certa abre ao recarregar.
    const vinculo = await vinculoAtual(supabase, user.id);
    if (vinculo) {
      const officeId = (vinculo.offices as OfficeCadastro).id;
      // Dentro da trava de cobrança (a mesma do /api/checkout): o cartão não começa o teste no meio da troca.
      return await comTravaCobranca(sb, officeId, (): RespostaPlano => ({ ok: false, error: TRAVA_OCUPADA_MSG }), () => trocarPlano(sb, officeId, vinculo.role, { plan, extra, cycle }));
    }

    const lockKey = `lock:onboarding:${user.id}`;
    if (!(await acquireLock(sb, lockKey))) {
      return { ok: false, error: "Já estamos preparando seu escritório. Aguarde alguns segundos e recarregue a página." };
    }
    let claimed: string[] = [];
    let officeId: string | null = null;
    try {
      // Outro pedido pode ter criado o escritório entre a primeira checagem e a trava.
      const { data: again } = await sb.from("office_members").select("office_id").eq("user_id", user.id).limit(1);
      if (again?.length) return { ok: true };

      // Teste grátis: uma vez por e-mail canônico (OAB, CPF/CNPJ e cartão são conferidos nas etapas seguintes).
      const email = user.email.trim().toLowerCase();
      const keys = trialKeys({ email });
      const { data: used, error: usedErr } = await sb.from("trial_registry").select("key").in("key", keys.check);
      if (usedErr) return { ok: false, error: "Não foi possível continuar agora. Tente de novo em instantes." };
      let trialEligible = !(used ?? []).length;
      if (trialEligible) {
        // Reserva atômica (INSERT ... ON CONFLICT DO NOTHING RETURNING): só um pedido leva cada chave.
        const { data: ins, error: insErr } = await sb.from("trial_registry")
          .upsert(keys.claim.map((key) => ({ key })), { onConflict: "key", ignoreDuplicates: true }).select("key");
        if (insErr) return { ok: false, error: "Não foi possível continuar agora. Tente de novo em instantes." };
        claimed = ((ins ?? []) as { key: string }[]).map((r) => r.key);
        if (claimed.length < keys.claim.length) {
          trialEligible = false; // outra conta levou a chave ao mesmo tempo
          if (claimed.length) await sb.from("trial_registry").delete().in("key", claimed);
          claimed = [];
        }
      }

      // Rascunho: teste RESERVADO (trialing, sem trial_ends_at, sem acesso) até o cartão; sem teste: "expired" até
      // a assinatura ser paga na etapa do cartão. Nome provisório; os dados reais vêm na etapa do escritório.
      const rascunho = {
        name: "Meu escritório", city: null, works_alone: plan === "autonomo",
        plan, extra_oabs: extra,
        status: trialEligible ? "trialing" : "expired",
        trial_ends_at: null,
        created_by: user.id,
        onboarding: { etapa: "cartao", ciclo: cycle, plano_em: new Date().toISOString() },
      };
      // Escritório novo nasce com a meta interna padrão (1 dia útil antes do vencimento). Sem a coluna
      // offices.meta_dias (migração 20261205000002 pendente), cria sem o campo.
      let { data: office, error } = await sb.from("offices").insert({ ...rascunho, meta_dias: META_DIAS_PADRAO }).select("id").single();
      if (error && colunaAusente(error)) ({ data: office, error } = await sb.from("offices").insert(rascunho).select("id").single());
      if (error || !office) throw new Error(`office: ${error?.message ?? "sem linha"}`);
      officeId = office.id as string;
      const { error: memErr } = await sb.from("office_members").insert({ office_id: officeId, user_id: user.id, role: "owner" });
      if (memErr) throw new Error(`member: ${memErr.message}`);

      // Registro do rascunho (obrigatório): é ele que separa o cadastro em etapas do cadastro antigo na regra das
      // etapas (cadastro-etapas.ts), já que offices.created_at é editável pelo dono. Sem ele, desfaz tudo.
      const { error: logErr } = await sb.from("activity_log").insert({
        office_id: officeId, user_id: user.id, action: "office.draft_created", entity: "office", entity_id: officeId,
        meta: { plan, extra_oabs: extra, cycle, trialEligible },
      });
      if (logErr) throw new Error(`activity_log: ${logErr.message}`);

      const done = officeId;
      officeId = null;
      if (claimed.length) await sb.from("trial_registry").update({ office_id: done }).in("key", claimed);
      claimed = [];
      return { ok: true };
    } finally {
      // Desfaz o que ficou pela metade (escritório sem titular e chave do teste reservada).
      if (officeId) await sb.from("offices").delete().eq("id", officeId).then(() => {}, () => {});
      if (claimed.length) await sb.from("trial_registry").delete().in("key", claimed).then(() => {}, () => {});
      await sb.from("trial_registry").delete().eq("key", lockKey).then(() => {}, () => {});
    }
  } catch (e) {
    const digest = (e as { digest?: unknown } | null)?.digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
    console.error("cadastro: plano", (e as Error)?.message);
    return { ok: false, error: "Não foi possível continuar agora. Tente de novo." };
  }
}

/**
 * Troca o plano do rascunho (só na etapa do cartão), dentro da trava de cobrança. Relê o escritório na hora e grava
 * só se ele ainda está como antes do cartão (sem fim de teste gravado, status de rascunho): se o cartão acabou de
 * começar o teste em outra aba, nada muda (o plano do escritório nunca fica diferente do plano da assinatura).
 * Cadastro antigo (teste reservado) também pode trocar; a etapa gravada não muda nada na regra das etapas.
 */
async function trocarPlano(sb: Admin, officeId: string, papel: string, p: { plan: PlanCode; extra: number; cycle: "monthly" | "annual" }): Promise<RespostaPlano> {
  const { data: atual, error: lerErr } = await sb.from("offices").select("id, status, trial_ends_at, created_at, onboarding").eq("id", officeId).maybeSingle();
  if (lerErr || !atual) return { ok: false, error: "Não foi possível trocar o plano agora. Tente de novo." };
  if ((await etapaDoEscritorio(atual as OfficeCadastro, papel, sb)) !== "cartao") return { ok: true };
  // Tentativa de cobrança recente (3DS em andamento em outra aba): espera ela terminar.
  const { data: tent } = await sb.from("subscriptions").select("id").eq("office_id", officeId).in("status", ["pending", "future"])
    .gte("created_at", new Date(Date.now() - 3 * 60_000).toISOString()).limit(1);
  if (tent?.length) return { ok: false, error: "Há um pagamento em confirmação neste escritório. Aguarde alguns minutos e tente de novo." };
  const { data: mudou, error } = await sb.from("offices")
    .update({ plan: p.plan, extra_oabs: p.extra, works_alone: p.plan === "autonomo" })
    .eq("id", officeId).is("trial_ends_at", null).in("status", ["trialing", "expired", "canceled"]).select("id");
  if (error) return { ok: false, error: "Não foi possível trocar o plano agora. Tente de novo." };
  if (!mudou?.length) return { ok: true }; // o cartão acabou de ser cadastrado: a etapa certa abre ao recarregar
  await gravarOnboarding(officeId, { ciclo: p.cycle }, sb);
  return { ok: true };
}

/**
 * Abre outro escritório de que a pessoa participa (tela do cadastro: "Você também participa de…"). Grava o mesmo
 * cookie do menu da conta (switchOffice), mas sem passar pela regra do cadastro do escritório atual (que é justamente
 * o que prende a pessoa aqui). O escritório escolhido passa pela regra do cadastro ao abrir.
 */
export async function entrarNoEscritorioAction(officeId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(String(officeId))) return { ok: false, error: "Escritório inválido." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sua sessão expirou. Entre novamente." };
  const { data } = await supabase.from("office_members").select("office_id").eq("user_id", user.id).eq("office_id", officeId).maybeSingle();
  if (!data) return { ok: false, error: "Você não participa desse escritório." };
  (await cookies()).set("adv_office", officeId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return { ok: true };
}
