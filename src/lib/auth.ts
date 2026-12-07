import "server-only";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { subscriptionGrantsAccess, normalizePlan, type SubAccessRow, type PlanCode } from "@/lib/plans";
import { createClient, createAdminClient } from "@/lib/supabase/server";
import { funcaoPadrao } from "@/lib/permissions";
import { PREVIEW_COOKIE, verifyPreview, previewClient, type PreviewPayload } from "@/lib/preview";
import { isPlatformAdmin } from "@/lib/admin-plataforma";
import { etapaDoEscritorio } from "@/lib/cadastro-etapas-servidor";
import { META_DIAS_PADRAO } from "@/lib/meta-interna";

export type Ctx = Awaited<ReturnType<typeof requireUser>>;

export type OfficeStatus = "trialing" | "active" | "past_due" | "canceled" | "expired";
export type MemberRole = "owner" | "admin" | "member";

/**
 * Linha de `offices` como chega em requireOffice (select offices(*)).
 * Colunas criadas por migrações posteriores ao init aparecem aqui; as que dependem de
 * migração opcional ficam com `?` para o código tratar a ausência (banco ainda não migrado).
 */
export type Office = {
  id: string;
  name: string;
  city: string | null;
  /** Sempre o código atual (normalizePlan converte os antigos mesa/sala/andar/sede de linhas não migradas). */
  plan: PlanCode;
  extra_oabs: number;
  status: OfficeStatus;
  trial_ends_at: string | null;
  works_alone: boolean;
  onboarding: Record<string, unknown>;
  created_by: string | null;
  created_at: string;
  /** 20261205000002_app.sql: meta interna em dias úteis antes do fatal (0 a 10; escritório novo nasce com META_DIAS_PADRAO = 1). */
  meta_dias: number;
  /** Configurações estruturadas do escritório (migração da rodada de Escritório). */
  settings?: Record<string, unknown> | null;
  /** Controles de IA do escritório (migração da rodada de Escritório). */
  ai_settings?: Record<string, unknown> | null;
};

export async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/entrar");
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).single();
  if (profile?.is_blocked) redirect("/entrar?bloqueado=1");
  return { supabase, user, profile };
}

/**
 * Vínculo atual da pessoa: o escritório escolhido no menu da conta (cookie "adv_office", gravado por switchOffice);
 * sem cookie, ou se a pessoa não participa mais daquele escritório, o primeiro vínculo. Null sem escritório.
 * Mesma escolha em requireOffice e no cadastro (/app/onboarding), para os dois nunca discordarem (sem laço).
 */
export async function vinculoAtual(supabase: Ctx["supabase"], userId: string): Promise<{ role: string; offices: unknown } | null> {
  let membership: { role: string; offices: unknown } | null = null;
  let pref: string | undefined;
  try { pref = (await cookies()).get("adv_office")?.value; } catch { pref = undefined; }
  if (pref && /^[0-9a-f-]{36}$/i.test(pref)) {
    const { data } = await supabase
      .from("office_members").select("role, offices(*)").eq("user_id", userId).eq("office_id", pref).maybeSingle();
    if (data?.offices) membership = data as { role: string; offices: unknown };
  }
  if (!membership) {
    // Sem cookie: o primeiro vínculo, preferindo escritório que não está no meio do cadastro em etapas (ex.: quem
    // começou o próprio cadastro e depois aceitou o convite de um colega entra no escritório do colega). É só
    // preferência: o escritório escolhido passa pela regra do cadastro em requireOffice do mesmo jeito.
    const { data } = await supabase
      .from("office_members").select("role, offices(*)").eq("user_id", userId)
      .order("created_at", { ascending: true }).limit(20);
    const lista = ((data ?? []) as { role: string; offices: unknown }[]).filter((m) => !!m.offices);
    membership = lista.find((m) => !emCadastro(m.offices)) ?? lista[0] ?? null;
  }
  return membership?.offices ? membership : null;
}

/** Escritório no meio do cadastro em etapas (pelo JSON gravado; só serve de preferência, nunca de permissão). */
function emCadastro(office: unknown): boolean {
  const etapa = ((office as { onboarding?: Record<string, unknown> | null } | null)?.onboarding ?? {}).etapa;
  return etapa === "cartao" || etapa === "escritorio";
}

/**
 * Usuário + escritório atual. Sem escritório → cadastro (/app/onboarding).
 * Titular com o cadastro em etapas incompleto (plano, cartão ou dados do escritório) também volta para o cadastro,
 * na etapa onde parou: nenhuma tela nem ação do app funciona antes de concluir. Sócios e membros de escritório já
 * concluído nunca ficam presos; num escritório cujo titular ainda não concluiu, também vão para /app/onboarding
 * (tela "escritório em configuração", com a troca para outro escritório). `cadastro: true` só para as rotas que o
 * próprio cadastro usa (cartão: /api/checkout/*; cancelar o teste) e só vale para o titular.
 */
export async function requireOffice(opts: { cadastro?: boolean } = {}) {
  const ctx = await requireUser();
  const membership = await vinculoAtual(ctx.supabase, ctx.user.id);
  if (!membership?.offices) redirect("/app/onboarding");
  const raw = membership.offices as unknown as Omit<Office, "meta_dias" | "onboarding"> & { meta_dias?: number | null; onboarding?: Record<string, unknown> | null };
  // O titular com `cadastro` passa (rotas do cartão); sócios e membros nunca: só entram em escritório já concluído.
  if (!(opts.cadastro && membership.role === "owner")) {
    if ((await etapaDoEscritorio(raw, membership.role)) !== "concluido") redirect("/app/onboarding");
  }
  // meta_dias pode faltar se a migração 20261205000002 ainda não rodou: cai no padrão (META_DIAS_PADRAO).
  const meta = Number(raw.meta_dias);
  const office: Office = {
    ...raw,
    plan: normalizePlan(raw.plan),
    onboarding: raw.onboarding ?? {},
    meta_dias: Number.isInteger(meta) && meta >= 0 && meta <= 10 ? meta : META_DIAS_PADRAO,
  };
  // Teste com cartão que acabou e o cron ainda não passou: vira assinatura ativa agora (sem perder o acesso
  // entre o fim do teste e a confirmação da 1ª cobrança). Ver settleEndedTrials em src/lib/cobranca.ts.
  if (office.status === "trialing" && office.trial_ends_at && Date.parse(office.trial_ends_at) <= Date.now()) {
    if (await settleTrialNow(office.id)) office.status = "active";
  }
  // P0-1: período pago (+ carência) acabou e o cron ainda não passou → corta o acesso agora.
  if (office.status === "active" || office.status === "past_due") {
    const novo = await paidAccessStatus(office.id);
    if (novo) office.status = novo;
  }
  // registra último acesso (barato, sem bloquear)
  // (o query builder do Supabase é "lazy": precisa de .then() para executar)
  createAdminClient().from("profiles").update({ last_seen_at: new Date().toISOString() }).eq("id", ctx.user.id).then(() => {}, () => {});
  const realRole = membership.role as MemberRole;

  // "Ver o app como esta função" (src/lib/preview.ts): só titular e sócios ligam; a visualização só reduz permissões.
  if (realRole === "owner" || realRole === "admin") {
    const p = await previewCookie();
    if (p && p.o === office.id && p.u === ctx.user.id) {
      const fn = await previewFunction(ctx.supabase, office.id, p.k);
      if (fn) {
        const fnRole: MemberRole = fn.base === "admin" ? "admin" : "member";
        const supabase = previewClient(ctx.supabase, { userId: ctx.user.id, role: fnRole, functionKey: fn.key });
        const preview: PreviewInfo | null = { key: fn.key, name: fn.name, base: fn.base, expiresAt: new Date(p.exp).toISOString(), realRole };
        // Só a renderização de página vê o escritório como ele é (a tela fica igual à da função).
        // Server actions e rotas de API (que podem gravar pela service role) recebem o escritório em modo leitura;
        // nas rotas de API o papel também cai para "member", o que barra as que exigem sócio (ex.: /api/checkout).
        const kind = await requestKind();
        if (kind === "page") return { ...ctx, supabase, office, role: fnRole, preview };
        const officeView: Office = { ...office, status: "expired", trial_ends_at: null };
        const role: MemberRole = kind === "route" ? "member" : fnRole;
        return { ...ctx, supabase, office: officeView, role, preview };
      }
    }
  }
  return { ...ctx, office, role: realRole, preview: null as PreviewInfo | null };
}

/* ---------------- Ver o app como uma função ---------------- */

export type PreviewInfo = { key: string; name: string; base: "admin" | "member"; expiresAt: string; realRole: MemberRole };

const previewCookie = cache(async (): Promise<PreviewPayload | null> => {
  try { return verifyPreview((await cookies()).get(PREVIEW_COOKIE)?.value); } catch { return null; }
});

/**
 * Tipo da requisição atual, para "ver como função":
 *  - "action": server action (cabeçalho next-action);
 *  - "page": renderização de página (navegação HTML ou requisição RSC do roteador);
 *  - "route": o resto (fetch para rota de API). Na dúvida, "route" (o mais restritivo).
 */
async function requestKind(): Promise<"action" | "page" | "route"> {
  try {
    const h = await headers();
    if (h.get("next-action")) return "action";
    if (h.get("rsc") === "1" || (h.get("accept") ?? "").includes("text/html")) return "page";
    return "route";
  } catch { return "route"; }
}

/** Função (padrão ou do escritório) pela chave, com nome e papel-base. Null se não existe. */
export async function previewFunction(
  supabase: Awaited<ReturnType<typeof createClient>>, officeId: string, key: string,
): Promise<{ key: string; name: string; base: "admin" | "member" } | null> {
  const preset = funcaoPadrao(key);
  const { data, error } = await supabase.from("office_roles").select("key, name, base_role").eq("office_id", officeId).eq("key", key).maybeSingle();
  const row = !error ? (data as { key: string; name: string; base_role: string } | null) : null;
  if (row) return { key: row.key, name: row.name, base: preset ? preset.base : row.base_role === "admin" ? "admin" : "member" };
  return preset ? { key: preset.key, name: preset.name, base: preset.base } : null;
}

/** A requisição atual está em "ver como função"? (Para rotas de API que gravam: devolvem bloqueio.) */
export async function isPreviewing(): Promise<boolean> {
  return !!(await previewCookie());
}

/** Admin da plataforma (regra única em isPlatformAdmin: lista de e-mails do ambiente + flag no banco + conta não bloqueada). */
export async function requirePlatformAdmin() {
  const ctx = await requireUser();
  if (!(await isPlatformAdmin(ctx.user.id, ctx.user.email))) redirect("/app/hoje");
  return ctx;
}

type AdminSB = ReturnType<typeof createAdminClient>;
type BilledSub = SubAccessRow & { office_id: string; canceled_at?: string | null };
export type RevokedStatus = "expired" | "canceled";

/**
 * Regra única de corte por falta de período pago (usada pelo cron de cobrança e por requireOffice).
 * Recebe as assinaturas do escritório; devolve o novo status ou null se o acesso continua.
 *  - Só contam assinaturas que já cobraram: ativa/paga/em atraso, ou cancelada com período pago registrado.
 *  - Escritório sem assinatura cobrada e sem pagamento nunca feito (cortesia/admin) não é tocado.
 *  - Troca de plano feita pelo admin depois da última mudança de assinatura vale como cortesia.
 *  - Alguma assinatura ainda cobre hoje (subscriptionGrantsAccess: fim do período + tolerância + carência) → mantém.
 */
export function billingRevocation(
  subs: BilledSub[], opts: { everPaid: boolean; lastAdminChange: number }, now = Date.now(),
): RevokedStatus | null {
  const list = subs.filter((s) => ["active", "paid", "past_due"].includes(s.status) || (s.status === "canceled" && !!s.current_period_end));
  if (!list.length && !opts.everPaid) return null;
  const lastSub = list.length
    ? Math.max(...list.flatMap((s) => [s.created_at, s.updated_at, s.canceled_at].filter(Boolean).map((d) => Date.parse(d as string))))
    : 0;
  if (opts.lastAdminChange > lastSub) return null;
  if (list.some((s) => subscriptionGrantsAccess(s, now))) return null;
  return list.some((s) => s.status === "canceled") && !list.some((s) => s.status === "past_due") ? "canceled" : "expired";
}

/**
 * Aplica billingRevocation aos escritórios active/past_due informados e grava o novo status.
 * Se alguma consulta falhar, lança e não decide nada (uma falha não pode tirar acesso de cortesia).
 */
export async function revokeUnpaidOffices(sb: AdminSB, officeIds: string[], now = Date.now()) {
  const revoked: { id: string; status: RevokedStatus }[] = [];
  for (let i = 0; i < officeIds.length; i += 100) {
    const ids = officeIds.slice(i, i + 100);
    const [offs, subs, overrides, paidPays] = await Promise.all([
      sb.from("offices").select("id, status").in("id", ids).in("status", ["active", "past_due"]),
      sb.from("subscriptions").select("office_id, status, payment_method, current_period_end, created_at, updated_at, canceled_at").in("office_id", ids),
      sb.from("activity_log").select("office_id, created_at").in("office_id", ids).eq("action", "admin.office.plan_changed"),
      sb.from("payments").select("office_id").in("office_id", ids).in("status", ["paid", "refunded", "chargedback"]),
    ]);
    const err = offs.error ?? subs.error ?? overrides.error ?? paidPays.error;
    if (err) throw new Error(`revokeUnpaidOffices: ${err.message}`);
    const byOffice = new Map<string, BilledSub[]>();
    for (const s of (subs.data ?? []) as BilledSub[]) byOffice.set(s.office_id, [...(byOffice.get(s.office_id) ?? []), s]);
    const everPaid = new Set(((paidPays.data ?? []) as { office_id: string | null }[]).map((p) => p.office_id));
    const lastAdmin = new Map<string, number>();
    for (const a of (overrides.data ?? []) as { office_id: string; created_at: string }[]) {
      lastAdmin.set(a.office_id, Math.max(lastAdmin.get(a.office_id) ?? 0, Date.parse(a.created_at)));
    }
    for (const o of (offs.data ?? []) as { id: string; status: string }[]) {
      const next = billingRevocation(byOffice.get(o.id) ?? [], { everPaid: everPaid.has(o.id), lastAdminChange: lastAdmin.get(o.id) ?? 0 }, now);
      if (!next) continue;
      const { error } = await sb.from("offices").update({ status: next }).eq("id", o.id).in("status", ["active", "past_due"]);
      if (error) console.error("revokeUnpaidOffices: update", o.id, error.message);
      else revoked.push({ id: o.id, status: next });
    }
  }
  return revoked;
}

/**
 * Checagem na hora (por requisição, com cache) para escritório active/past_due: devolve o novo status se o
 * período pago + carência já acabou (e grava, para o RLS/office_has_access do banco valer igual), ou null.
 * Caminho rápido: uma consulta às assinaturas; só se nenhuma cobrir hoje roda a regra completa.
 * Falha de consulta mantém o acesso (o cron diário confere de novo).
 */
const paidAccessStatus = cache(async (officeId: string): Promise<RevokedStatus | null> => {
  try {
    const admin = createAdminClient();
    const now = Date.now();
    const { data, error } = await admin.from("subscriptions")
      .select("status, payment_method, current_period_end, created_at, updated_at").eq("office_id", officeId);
    if (error) return null;
    if (((data ?? []) as SubAccessRow[]).some((s) => subscriptionGrantsAccess(s, now))) return null;
    const r = await revokeUnpaidOffices(admin, [officeId], now);
    return r[0]?.status ?? null;
  } catch {
    return null;
  }
});

/** Fim do teste com cartão na hora (por requisição, com cache). True se o escritório virou "active". Falha → false. */
const settleTrialNow = cache(async (officeId: string): Promise<boolean> => {
  try {
    const { settleEndedTrials } = await import("@/lib/cobranca");
    return (await settleEndedTrials(createAdminClient(), [officeId])).includes(officeId);
  } catch {
    return false;
  }
});

/**
 * Acesso de escrita pelo status do escritório (mesma regra de office_has_access no banco).
 * `past_due` mantém o acesso só durante a carência. Quem rebaixa para expired/canceled quando nenhuma
 * assinatura cobre mais o dia (billingRevocation) é requireOffice, na hora, e o cron de cobrança, diariamente.
 */
export function officeHasAccess(o: { status: string; trial_ends_at: string | null }) {
  return o.status === "active" || o.status === "past_due" || (o.status === "trialing" && !!o.trial_ends_at && new Date(o.trial_ends_at) > new Date());
}

export async function logActivity(officeId: string | null, userId: string | null, action: string, entity?: string, entityId?: string, meta: Record<string, unknown> = {}) {
  await createAdminClient().from("activity_log").insert({ office_id: officeId, user_id: userId, action, entity, entity_id: entityId, meta });
}
