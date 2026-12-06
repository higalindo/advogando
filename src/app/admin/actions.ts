"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logActivity } from "@/lib/auth";
import { PLAN_CODES, BILLING_CYCLES, parsePlan, normalizePlan, allowsExtraOabs, addDaysYmd, brDay, brMidnight, type PlanCode, type BillingCycle } from "@/lib/plans";
import { postponeSubscriptionBilling, isStripeConfigured } from "@/lib/stripe";
import { adminGuard, SEM_PERMISSAO } from "./guard";
import { fimCortesia, bloqueioCortesia, diaBR, tentativaVelha, STRIPE_ADIAVEIS, type CortesiaSub } from "./cortesia";
import { encerrarTentativasVelhas } from "@/lib/cobrar-agora";
import { comTravaCobranca, TRAVA_OCUPADA_MSG } from "@/lib/trava-cobranca";

type R = { ok: true } | { ok: false; error: string };
const fail = (error: string): R => ({ ok: false, error });

const idRe = /^[0-9a-f-]{36}$/i;
const dayRe = /^\d{4}-\d{2}-\d{2}$/;
const scopeRe = /^(NACIONAL|JF|[A-Z0-9]{2,10})$/;

/** Número obrigatório com faixa e mensagens em português. */
const num = (rotulo: string, min: number, max: number, inteiro = true) => {
  const faixa = `${rotulo}: informe um valor de ${min.toLocaleString("pt-BR")} a ${max.toLocaleString("pt-BR")}.`;
  const base = z.number({ required_error: `${rotulo}: campo obrigatório.`, invalid_type_error: `${rotulo}: informe um número.` })
    .finite(`${rotulo}: informe um número.`);
  return (inteiro ? base.int(`${rotulo}: use um número inteiro.`) : base).min(min, faixa).max(max, faixa);
};

/** Registro de atividade é melhor esforço: não derruba a action. */
async function log(...args: Parameters<typeof logActivity>) {
  try { await logActivity(...args); } catch { /* sem log, a ação já foi feita */ }
}

/** Data AAAA-MM-DD que existe no calendário. */
function diaValido(s: string) {
  if (!dayRe.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export async function saveTracking(input: { meta_pixel_id: string; google_tag_id: string; google_ads_conversion: string; gsc_verification: string }): Promise<R> {
  const g = await adminGuard();
  if (!g) return fail(SEM_PERMISSAO);
  const { ctx, sb } = g;
  const p = z.object({
    meta_pixel_id: z.string().regex(/^\d{0,20}$/, "Pixel do Meta: só números"),
    google_tag_id: z.string().regex(/^((G|GT|AW)-[A-Z0-9]{4,14})?$/, "Google Tag no formato G-XXXX, GT-XXXX ou AW-XXXX"),
    google_ads_conversion: z.string().regex(/^(AW-\d+\/[\w-]+)?$/, "Conversão no formato AW-123/abc"),
    gsc_verification: z.string().regex(/^[\w-]{0,80}$/, "Código do Search Console inválido"),
  }).safeParse(Object.fromEntries(Object.entries(input ?? {}).map(([k, v]) => [k, String(v ?? "").trim()])));
  if (!p.success) return fail(p.error.issues[0].message);
  const { error } = await sb.from("site_settings").upsert({ key: "tracking", value: p.data, is_public: true, updated_by: ctx.user.id, updated_at: new Date().toISOString() });
  if (error) return fail("Não foi possível salvar.");
  await log(null, ctx.user.id, "admin.tracking.updated", "site_settings", "tracking");
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function saveAiSettings(input: {
  model_summary: string; model_chat: string; monthly_budget_usd: number; chat_ai_enabled: boolean; chat_max_ai_calls_per_session: number;
  chat_ai_calls_per_ip_day?: number; chat_ai_calls_per_day?: number; chat_daily_budget_usd?: number;
}): Promise<R> {
  const g = await adminGuard();
  if (!g) return fail(SEM_PERMISSAO);
  const { ctx, sb } = g;
  const modelo = (rotulo: string) => z.string({ required_error: `${rotulo}: campo obrigatório.`, invalid_type_error: `${rotulo}: campo obrigatório.` })
    .trim().min(1, `${rotulo}: campo obrigatório.`).max(120, `${rotulo}: no máximo 120 caracteres.`)
    .regex(/^[\w.-]+\/[\w.:-]+$/, `${rotulo}: use o formato provedor/modelo.`);
  const p = z.object({
    model_summary: modelo("Modelo dos resumos"),
    model_chat: modelo("Modelo do chat"),
    // 0 pausa a IA (resolverOrcamento em lib/ai-guard). Vazio é recusado (z.number não aceita "").
    monthly_budget_usd: num("Orçamento mensal", 0, 100000, false),
    chat_ai_enabled: z.boolean({ invalid_type_error: "Opção de IA no chat inválida.", required_error: "Opção de IA no chat inválida." }),
    chat_max_ai_calls_per_session: num("Máximo de respostas com IA por conversa", 0, 50),
    // Cota própria do chat do site (api/chat/route.ts). Opcionais: se não vierem, fica o valor salvo antes.
    chat_ai_calls_per_ip_day: num("Respostas com IA por visitante (IP) por dia", 0, 200).optional(),
    chat_ai_calls_per_day: num("Respostas com IA por dia (todos os visitantes)", 0, 1000).optional(),
    chat_daily_budget_usd: num("Gasto diário do chat (US$)", 0, 100, false).optional(),
  }).safeParse(input ?? {});
  if (!p.success) return fail(p.error.issues[0].message);
  // Preserva as chaves que o formulário não envia (ex.: cotas do chat gravadas antes ou por outra tela).
  const { data: atual, error: eLer } = await sb.from("site_settings").select("value").eq("key", "ai").maybeSingle();
  if (eLer) return fail("Não foi possível ler a configuração atual. Tente de novo.");
  const anterior = atual?.value && typeof atual.value === "object" && !Array.isArray(atual.value) ? (atual.value as Record<string, unknown>) : {};
  const novos = Object.fromEntries(Object.entries(p.data).filter(([, v]) => v !== undefined));
  const value = { ...anterior, ...novos };
  const { error } = await sb.from("site_settings").upsert({ key: "ai", value, is_public: false, updated_by: ctx.user.id, updated_at: new Date().toISOString() });
  if (error) return fail("Não foi possível salvar.");
  await log(null, ctx.user.id, "admin.ai.updated", "site_settings", "ai", value);
  revalidatePath("/admin/configuracoes");
  revalidatePath("/admin/ia");
  return { ok: true };
}

export async function saveDjenSettings(input: { enabled: boolean; backfill_days: number; max_pages_per_oab: number }): Promise<R> {
  const g = await adminGuard();
  if (!g) return fail(SEM_PERMISSAO);
  const { ctx, sb } = g;
  const p = z.object({
    enabled: z.boolean({ invalid_type_error: "Opção de captura inválida.", required_error: "Opção de captura inválida." }),
    backfill_days: num("Dias da primeira captura", 1, 90),
    max_pages_per_oab: num("Máximo de páginas por OAB", 1, 50),
  }).safeParse(input ?? {});
  if (!p.success) return fail(p.error.issues[0].message);
  const { error } = await sb.from("site_settings").upsert({ key: "djen", value: p.data, is_public: false, updated_by: ctx.user.id, updated_at: new Date().toISOString() });
  if (error) return fail("Não foi possível salvar.");
  await log(null, ctx.user.id, "admin.djen.updated", "site_settings", "djen", p.data);
  revalidatePath("/admin/configuracoes");
  return { ok: true };
}

export async function saveFaq(form: FormData): Promise<R> {
  const g = await adminGuard();
  if (!g) return fail(SEM_PERMISSAO);
  const { ctx, sb } = g;
  const p = z.object({
    id: z.string().regex(idRe, "Resposta inválida.").optional().or(z.literal("")),
    question: z.string().trim().min(3, "Pergunta: de 3 a 200 caracteres.").max(200, "Pergunta: de 3 a 200 caracteres."),
    answer: z.string().trim().min(3, "Resposta: de 3 a 2.000 caracteres.").max(2000, "Resposta: de 3 a 2.000 caracteres."),
    keywords: z.string().max(500, "Palavras-chave: no máximo 500 caracteres.").optional().default(""),
    cta: z.enum(["", "trial", "pricing"], { errorMap: () => ({ message: "Botão inválido." }) }).optional().default(""),
    position: z.coerce.number({ invalid_type_error: "Ordem: informe um número." }).int("Ordem: use um número inteiro.").min(0, "Ordem: de 0 a 999.").max(999, "Ordem: de 0 a 999."),
    active: z.string().optional(),
  }).safeParse(Object.fromEntries(form));
  if (!p.success) return fail(p.error.issues[0].message);
  const row = {
    question: p.data.question, answer: p.data.answer, cta: p.data.cta || null, position: p.data.position, active: p.data.active === "on",
    keywords: p.data.keywords.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean).slice(0, 30),
  };
  if (p.data.id) {
    const { data, error } = await sb.from("chat_faq").update(row).eq("id", p.data.id).select("id");
    if (error) return fail("Não foi possível salvar.");
    if (!data?.length) return fail("Resposta não encontrada. Atualize a página.");
    await log(null, ctx.user.id, "admin.faq.updated", "chat_faq", p.data.id);
  } else {
    const { data, error } = await sb.from("chat_faq").insert(row).select("id").single();
    if (error || !data) return fail("Não foi possível salvar.");
    await log(null, ctx.user.id, "admin.faq.created", "chat_faq", data.id);
  }
  revalidatePath("/admin/configuracoes");
  return { ok: true };
}

export async function deleteFaq(id: string): Promise<R> {
  const g = await adminGuard();
  if (!g) return fail(SEM_PERMISSAO);
  const { ctx, sb } = g;
  if (typeof id !== "string" || !idRe.test(id)) return fail("Resposta inválida.");
  const { data, error } = await sb.from("chat_faq").delete().eq("id", id).select("id");
  if (error) return fail("Não foi possível excluir.");
  if (!data?.length) return fail("Resposta não encontrada. Atualize a página.");
  await log(null, ctx.user.id, "admin.faq.deleted", "chat_faq", id);
  revalidatePath("/admin/configuracoes");
  return { ok: true };
}

export async function saveHoliday(form: FormData): Promise<R> {
  const g = await adminGuard();
  if (!g) return fail(SEM_PERMISSAO);
  const { ctx, sb } = g;
  const p = z.object({
    day: z.string().refine(diaValido, "Data inválida."),
    scope: z.string().trim().toUpperCase().regex(scopeRe, "Abrangência: NACIONAL, JF ou a sigla do tribunal (2 a 10 letras ou números)."),
    name: z.string().trim().min(2, "Nome: de 2 a 120 caracteres.").max(120, "Nome: de 2 a 120 caracteres."),
    kind: z.enum(["feriado", "suspensao", "ponto_facultativo"], { errorMap: () => ({ message: "Tipo inválido." }) }),
    replace: z.string().optional(),
  }).safeParse(Object.fromEntries(form));
  if (!p.success) return fail(p.error.issues[0].message);
  const { replace, ...row } = p.data;
  const { data: atual, error: e1 } = await sb.from("holidays").select("name, kind").eq("day", row.day).eq("scope", row.scope).maybeSingle();
  if (e1) return fail("Não foi possível salvar.");
  const dataBR = row.day.split("-").reverse().join("/");
  if (atual && replace !== "on") {
    return fail(`Já existe "${atual.name}" em ${dataBR} (${row.scope}). Marque "Substituir se já existir" para trocar.`);
  }
  if (atual) {
    const { data: up, error } = await sb.from("holidays").update({ name: row.name, kind: row.kind }).eq("day", row.day).eq("scope", row.scope).select("day");
    if (error) return fail("Não foi possível salvar.");
    if (!up?.length) return fail("O feriado foi excluído nesse meio-tempo. Atualize a página.");
  } else {
    const { error } = await sb.from("holidays").insert(row);
    // 23505: alguém incluiu a mesma data e abrangência entre a leitura e a gravação.
    if (error) return fail(error.code === "23505" ? `Já existe um feriado em ${dataBR} (${row.scope}). Atualize a página.` : "Não foi possível salvar.");
  }
  await log(null, ctx.user.id, atual ? "admin.holiday.replaced" : "admin.holiday.created", "holidays", `${row.day}:${row.scope}`, atual ? { antes: atual } : {});
  revalidatePath("/admin/configuracoes");
  return { ok: true };
}

export async function deleteHoliday(day: string, scope: string): Promise<R> {
  const g = await adminGuard();
  if (!g) return fail(SEM_PERMISSAO);
  const { ctx, sb } = g;
  // Exclusão aceita abrangências antigas fora do padrão atual (até 40 caracteres), para nenhum feriado ficar preso na lista.
  if (typeof day !== "string" || typeof scope !== "string" || !diaValido(day) || !scope.trim() || scope.length > 40) return fail("Feriado inválido.");
  const { data, error } = await sb.from("holidays").delete().eq("day", day).eq("scope", scope).select("day");
  if (error) return fail("Não foi possível excluir.");
  if (!data?.length) return fail("Feriado não encontrado. Atualize a página.");
  await log(null, ctx.user.id, "admin.holiday.deleted", "holidays", `${day}:${scope}`);
  revalidatePath("/admin/configuracoes");
  return { ok: true };
}

export async function setUserBlocked(userId: string, blocked: boolean): Promise<R> {
  const g = await adminGuard();
  if (!g) return fail(SEM_PERMISSAO);
  const { ctx, sb } = g;
  if (typeof userId !== "string" || !idRe.test(userId) || typeof blocked !== "boolean") return fail("Valores inválidos.");
  if (userId === ctx.user.id) return fail("Você não pode bloquear a própria conta.");
  const { data, error } = await sb.from("profiles").update({ is_blocked: blocked }).eq("id", userId).select("id");
  if (error) return fail("Não foi possível atualizar.");
  if (!data?.length) return fail("Usuário não encontrado.");
  // Sessões já abertas são barradas em requireUser() (is_blocked) a cada requisição.
  await log(null, ctx.user.id, blocked ? "admin.user.blocked" : "admin.user.unblocked", "user", userId);
  revalidatePath("/admin/usuarios");
  return { ok: true };
}

/**
 * Teste grátis: em teste, soma ao fim atual (ou a hoje, se já venceu); expirado ou cancelado volta a teste por N dias.
 * Escritório pagante (ativo ou inadimplente) não vira teste: a situação é de cobrança e muda só em "ajustar".
 * Roda com a trava de cobrança do escritório: uma troca de plano/cartão no teste ao mesmo tempo poderia deixar a
 * assinatura nova cobrando no fim antigo.
 */
export async function extendTrial(officeId: string, days: number): Promise<R> {
  const g = await adminGuard();
  if (!g) return fail(SEM_PERMISSAO);
  const { sb } = g;
  if (typeof officeId !== "string" || !idRe.test(officeId) || !Number.isInteger(days) || days < 1 || days > 60) return fail("Valores inválidos.");
  return comTravaCobranca(sb, officeId, () => fail(TRAVA_OCUPADA_MSG), () => extendTrialComTrava(g, officeId, days));
}

async function extendTrialComTrava(g: NonNullable<Awaited<ReturnType<typeof adminGuard>>>, officeId: string, days: number): Promise<R> {
  const { ctx, sb } = g;
  const { data: o, error: e1 } = await sb.from("offices").select("id, status, trial_ends_at").eq("id", officeId).maybeSingle();
  if (e1) return fail("Não foi possível ler o escritório.");
  if (!o) return fail("Escritório não encontrado.");
  if (o.status === "active" || o.status === "past_due") {
    return fail("Escritório com assinatura: o teste não se aplica. Para cortesia, use \"Dar 1 mês grátis\" ou \"Dar 1 ano grátis\".");
  }
  const agora = Date.now();
  const fimAtual = o.trial_ends_at ? new Date(o.trial_ends_at).getTime() : NaN;
  const base = o.status === "trialing" && Number.isFinite(fimAtual) && fimAtual > agora ? fimAtual : agora;
  // Fim alinhado a 00:00 (Brasília) do dia da cobrança, como no início do teste (trialEndsAtFrom).
  const until = brMidnight(addDaysYmd(brDay(base), days)).toISOString();

  // Teste com cartão: a 1ª cobrança está agendada na Stripe para o fim ANTIGO. Só mudar offices.trial_ends_at
  // cobraria no meio do teste estendido. O fim do teste é movido na própria assinatura da Stripe (sem cobrança).
  let movida: { assinatura: string; para: string } | null = null;
  if (o.status === "trialing") {
    const { data: ts, error: tsErr } = await sb.from("subscriptions")
      .select("id, stripe_subscription_id")
      .eq("office_id", officeId).eq("status", "trialing").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (tsErr) return fail("Não foi possível ler a assinatura do teste.");
    if (ts?.stripe_subscription_id) {
      if (!isStripeConfigured()) return fail("Stripe não configurada neste ambiente: a cobrança do teste não pode ser adiada.");
      try { await postponeSubscriptionBilling(ts.stripe_subscription_id as string, until); }
      catch (e) {
        console.error("extendTrial: adiar na Stripe", (e as Error).message);
        return fail("A Stripe não aceitou adiar a cobrança agora. Nada foi alterado. Tente de novo.");
      }
      const { error: uErr } = await sb.from("subscriptions").update({ trial_ends_at: until, updated_at: new Date().toISOString() }).eq("id", ts.id).eq("status", "trialing");
      if (uErr) console.error("extendTrial: gravar fim do teste na assinatura", uErr.message);
      movida = { assinatura: ts.stripe_subscription_id as string, para: until };
    }
  }

  // .eq("status") evita sobrescrever uma mudança feita entre a leitura e a gravação (ex.: webhook de pagamento).
  const { data, error } = await sb.from("offices").update({ status: "trialing", trial_ends_at: until }).eq("id", officeId).eq("status", o.status).select("id");
  if (error) return fail(movida ? "A 1ª cobrança foi adiada na Stripe, mas o novo fim do teste não foi gravado. Tente de novo." : "Não foi possível estender o teste.");
  if (!data?.length) {
    return fail(movida
      ? "A 1ª cobrança foi adiada na Stripe, mas a situação do escritório mudou antes de gravar o novo fim do teste. Atualize a página e confira."
      : "A situação do escritório mudou. Atualize a página e tente de novo.");
  }
  await log(officeId, ctx.user.id, "admin.trial.extended", "office", officeId, { days, status_antes: o.status, fim_antes: o.trial_ends_at, fim_novo: until, assinatura: movida });
  revalidatePath("/admin/escritorios");
  return { ok: true };
}

const PLANOS = PLAN_CODES;
const SITUACOES = ["trialing", "active", "past_due", "expired", "canceled"] as const;

export async function setOfficePlan(officeId: string, planIn: PlanCode, status: (typeof SITUACOES)[number]): Promise<R> {
  const plan = parsePlan(planIn); // aceita os códigos antigos (mesa, sala, andar, sede)
  const g = await adminGuard();
  if (!g) return fail(SEM_PERMISSAO);
  const { ctx, sb } = g;
  if (typeof officeId !== "string" || !idRe.test(officeId) || !plan || !PLANOS.includes(plan) || !SITUACOES.includes(status)) return fail("Valores inválidos.");
  const { data: o, error: e1 } = await sb.from("offices").select("id, plan, status, trial_ends_at").eq("id", officeId).maybeSingle();
  if (e1) return fail("Não foi possível ler o escritório.");
  if (!o) return fail("Escritório não encontrado.");
  if (o.plan === plan && o.status === status) return { ok: true };
  // Voltar para "Em teste" com o teste vencido deixaria o escritório sem acesso, sem aviso.
  const testeVigente = !!o.trial_ends_at && new Date(o.trial_ends_at).getTime() > Date.now();
  if (status === "trialing" && o.status !== "trialing" && !testeVigente) {
    const pagante = o.status === "active" || o.status === "past_due";
    return fail(pagante
      ? "O teste deste escritório já venceu: em \"Em teste\" ele ficaria sem acesso. Para reabrir o teste, marque \"Expirado\" e depois use \"+7 dias de teste\"."
      : "O teste deste escritório já venceu: em \"Em teste\" ele ficaria sem acesso. Use \"+7 dias de teste\" para reabrir.");
  }
  // .eq("status"/"plan") evita sobrescrever uma mudança feita entre a leitura e a gravação (ex.: webhook de pagamento).
  const { data, error } = await sb.from("offices").update({ plan, status }).eq("id", officeId).eq("status", o.status).eq("plan", o.plan).select("id");
  if (error) return fail("Não foi possível salvar.");
  if (!data?.length) return fail("A situação do escritório mudou. Atualize a página e tente de novo.");
  // Este registro NÃO é melhor esforço: o corte por falta de pagamento (billingRevocation em lib/auth.ts e enforceBillingAccess em lib/cobranca.ts) lê
  // "admin.office.plan_changed" com office_id para respeitar o ajuste manual. Sem ele, o próximo cron desfaria a mudança.
  const meta = { plan, status, plan_antes: o.plan, status_antes: o.status };
  const registro = { office_id: officeId, user_id: ctx.user.id, action: "admin.office.plan_changed", entity: "office", entity_id: officeId, meta };
  let { error: eLog } = await sb.from("activity_log").insert(registro);
  if (eLog) ({ error: eLog } = await sb.from("activity_log").insert(registro));
  if (eLog) {
    // Desfaz a mudança (só se ninguém mexeu de novo) para não deixar um ajuste que a cobrança não enxerga.
    const { data: volta } = await sb.from("offices").update({ plan: o.plan, status: o.status }).eq("id", officeId).eq("plan", plan).eq("status", status).select("id");
    revalidatePath("/admin/escritorios");
    return fail(volta?.length
      ? "Não foi possível registrar o ajuste no histórico. Nada foi alterado: tente de novo."
      : "O plano foi salvo, mas o registro no histórico falhou. Confira o escritório: a cobrança automática pode desfazer o ajuste.");
  }
  revalidatePath("/admin/escritorios");
  return { ok: true };
}

/**
 * Cortesia: 1 mensalidade ou 1 anuidade grátis para um escritório cadastrado.
 *  - Grava uma linha em subscriptions "active", sem forma de pagamento (payment_method null), valor 0, no ciclo
 *    escolhido, com o período até (fim do período pago ou do teste que ainda vale, senão agora) + 1 ou 12 meses.
 *    subscriptionGrantsAccess/billingRevocation dão acesso a essa linha até o fim do período (+ carência), e o cron
 *    de cobrança não a marca como atrasada (só olha payment_method pix/credit_card).
 *  - Assinatura viva na Stripe (ativa ou em teste com cartão): a próxima cobrança é adiada para o novo fim ANTES de
 *    gravar (se a Stripe falhar, nada é gravado). A linha dela acompanha o novo fim (current_period_end na ativa,
 *    trial_ends_at na de teste), para não cair em atraso no meio da cortesia nem cobrar duas vezes depois.
 *  - Cobrança em atraso ou pagamento em processamento na Stripe: recusa (a fatura aberta continuaria sendo cobrada).
 *    Tentativa de pagamento abandonada (pending/future há mais de 3 minutos) é encerrada antes (fatura anulada).
 *  - Roda com a trava de cobrança do escritório (src/lib/trava-cobranca.ts).
 *  - O escritório fica "active", mesmo se estava em teste, expirado ou cancelado.
 */
export async function darCortesia(officeId: string, ciclo: BillingCycle): Promise<R> {
  const g = await adminGuard();
  if (!g) return fail(SEM_PERMISSAO);
  const { sb } = g;
  if (typeof officeId !== "string" || !idRe.test(officeId) || !(BILLING_CYCLES as readonly string[]).includes(ciclo)) return fail("Valores inválidos.");
  // Mesma trava das operações de pagamento do escritório: a cortesia não corre junto com checkout, reativação etc.
  return comTravaCobranca(sb, officeId, () => fail(TRAVA_OCUPADA_MSG), () => darCortesiaComTrava(g, officeId, ciclo));
}

async function darCortesiaComTrava(g: NonNullable<Awaited<ReturnType<typeof adminGuard>>>, officeId: string, ciclo: BillingCycle): Promise<R> {
  const { ctx, sb } = g;
  const rotulo = ciclo === "annual" ? "1 ano grátis" : "1 mês grátis";

  const { data: o, error: e1 } = await sb.from("offices").select("id, plan, extra_oabs, status, trial_ends_at").eq("id", officeId).maybeSingle();
  if (e1) return fail("Não foi possível ler o escritório.");
  if (!o) return fail("Escritório não encontrado.");
  const lerSubs = () => sb.from("subscriptions")
    .select("id, status, current_period_end, trial_ends_at, stripe_subscription_id, created_at").eq("office_id", officeId);
  let { data: subsData, error: e2 } = await lerSubs();
  if (e2) return fail("Não foi possível ler as assinaturas do escritório.");
  // Tentativa de cobrança no cartão abandonada (pending/future há mais de 3 minutos): é encerrada aqui (fatura
  // anulada, 3DS pendente cancelado) para não travar a cortesia. A recente continua bloqueando (pode estar sendo paga).
  if (((subsData ?? []) as CortesiaSub[]).some((s) => !!s.stripe_subscription_id && tentativaVelha(s))) {
    if (!isStripeConfigured()) return fail("Stripe não configurada neste ambiente: a tentativa de pagamento em aberto não pode ser encerrada. Nada foi alterado.");
    let velhas: Awaited<ReturnType<typeof encerrarTentativasVelhas>>;
    try { velhas = await encerrarTentativasVelhas(sb, officeId); }
    catch (e) { console.error("darCortesia: encerrar tentativas velhas", (e as Error).message); return fail("Não foi possível encerrar a tentativa de pagamento em aberto. Nada foi alterado. Tente de novo."); }
    if (velhas.pagas) return fail("Um pagamento deste escritório acabou de ser confirmado na Stripe. Nada foi alterado. Atualize a página e confira antes de dar a cortesia.");
    ({ data: subsData, error: e2 } = await lerSubs());
    if (e2) return fail("Não foi possível ler as assinaturas do escritório.");
  }
  const subs = (subsData ?? []) as (CortesiaSub & { id: string })[];

  const bloqueio = bloqueioCortesia(subs);
  if (bloqueio) return fail(bloqueio);

  // Clique duplo: cortesia gravada para este escritório há menos de 1 minuto não é repetida.
  const { data: recente, error: eRec } = await sb.from("subscriptions").select("id")
    .eq("office_id", officeId).eq("status", "active").is("payment_method", null).eq("amount_cents", 0)
    .gte("created_at", new Date(Date.now() - 60_000).toISOString()).limit(1);
  if (eRec) return fail("Não foi possível conferir as cortesias recentes do escritório. Nada foi alterado.");
  if (recente?.length) return fail("Este escritório acabou de receber uma cortesia (há menos de 1 minuto). Nada foi alterado. Confira a lista antes de dar outra.");

  const now = Date.now();
  const fim = fimCortesia({ status: o.status as string, trial_ends_at: (o.trial_ends_at as string | null) ?? null }, subs, ciclo, now);
  const fimISO = fim.toISOString();
  const ate = diaBR(fim);

  // 1) Stripe primeiro: sem adiar a próxima cobrança, a cortesia cobraria no meio do período grátis.
  const vivas = subs.filter((s) => !!s.stripe_subscription_id && (STRIPE_ADIAVEIS as readonly string[]).includes(s.status));
  if (vivas.length && !isStripeConfigured()) return fail("Stripe não configurada neste ambiente: a próxima cobrança não pode ser adiada. Nada foi alterado.");
  const adiadas: string[] = [];
  for (const s of vivas) {
    try {
      await postponeSubscriptionBilling(s.stripe_subscription_id as string, fim);
      adiadas.push(s.stripe_subscription_id as string);
    } catch (e) {
      console.error("darCortesia: adiar na Stripe", s.stripe_subscription_id, (e as Error).message);
      return fail(adiadas.length
        ? `A Stripe adiou só parte das cobranças deste escritório. Nada foi gravado aqui. Tente de novo (repetir não cobra nem adia em dobro).`
        : "A Stripe não aceitou adiar a próxima cobrança agora. Nada foi alterado. Tente de novo.");
    }
  }

  // 2) Linha da cortesia. Se falhar, repetir é seguro: o início é recalculado igual e a Stripe recebe a mesma data.
  const plan = normalizePlan(o.plan);
  const extra = allowsExtraOabs(plan) ? Number(o.extra_oabs ?? 0) : 0;
  const t = new Date(now).toISOString();
  const { data: nova, error: eIns } = await sb.from("subscriptions").insert({
    office_id: officeId, plan, extra_oabs: extra, amount_cents: 0, status: "active", payment_method: null,
    billing_cycle: ciclo, current_period_end: fimISO, created_at: t, updated_at: t,
  }).select("id").single();
  if (eIns || !nova) {
    console.error("darCortesia: gravar", eIns?.message);
    return fail(adiadas.length
      ? `A próxima cobrança foi adiada na Stripe para ${ate}, mas a cortesia não foi gravada. Tente de novo (não cobra nem adia em dobro).`
      : "Não foi possível gravar a cortesia. Tente de novo.");
  }

  // 3) Assinaturas da Stripe acompanham o novo fim: a ativa não cai em atraso no cron; a de teste só vira ativa
  //    (settleEndedTrials) e cobra no fim da cortesia. Uma nova tentativa em caso de falha.
  const pendencias: string[] = [];
  for (const s of vivas) {
    const patch = s.status === "trialing"
      ? { trial_ends_at: fimISO, updated_at: t }
      : { current_period_end: fimISO, updated_at: t };
    let { error } = await sb.from("subscriptions").update(patch).eq("id", s.id).eq("status", s.status);
    if (error) ({ error } = await sb.from("subscriptions").update(patch).eq("id", s.id).eq("status", s.status));
    if (error) { console.error("darCortesia: alinhar assinatura", s.id, error.message); pendencias.push(s.id); }
  }

  // 4) Escritório ativo (em teste, expirado ou cancelado também).
  let { error: eOff } = await sb.from("offices").update({ status: "active" }).eq("id", officeId);
  if (eOff) ({ error: eOff } = await sb.from("offices").update({ status: "active" }).eq("id", officeId));

  await log(officeId, ctx.user.id, "admin.cortesia", "office", officeId, {
    ciclo, fim: fimISO, status_antes: o.status, cortesia_id: nova.id, stripe_adiadas: adiadas, pendencias,
  });
  revalidatePath("/admin/escritorios");
  revalidatePath("/admin/assinaturas");

  if (eOff) return fail(`Cortesia de ${rotulo} gravada até ${ate}, mas o escritório não foi marcado como ativo. Use "ajustar" e marque "Ativo".`);
  if (pendencias.length) {
    return fail(`Cortesia de ${rotulo} gravada até ${ate} e cobrança adiada na Stripe, mas a assinatura do cartão não foi atualizada aqui. Confira em Assinaturas.`);
  }
  return { ok: true };
}

export async function runSyncNow(): Promise<R> {
  const g = await adminGuard();
  if (!g) return fail(SEM_PERMISSAO);
  try {
    const { syncDjen, processAiQueue } = await import("@/lib/sync");
    await syncDjen("admin");
    await processAiQueue(25);
  } catch {
    return fail("A captura falhou. Tente de novo em alguns minutos.");
  }
  await log(null, g.ctx.user.id, "admin.djen.sync_now", "site_settings", "djen");
  revalidatePath("/admin/djen");
  return { ok: true };
}
