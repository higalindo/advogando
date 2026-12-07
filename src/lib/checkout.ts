import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { createAdminClient } from "@/lib/supabase/server";
import { requireOffice } from "@/lib/auth";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { can } from "@/lib/permissions";
import { sameOrigin } from "@/lib/security";
import { isStripeConfigured, StripeError } from "@/lib/stripe";
import { PLAN_CODES, parsePlan, type PlanCode } from "@/lib/plans";
import { isValidCPF, isValidCNPJ } from "@/lib/doc";
import { trialKeys } from "@/lib/oab";
import { oabTrialKeys } from "@/lib/oab-chaves";

/** Partes comuns das rotas de checkout (cartão na Stripe, formulário embutido na nossa página). */

type SB = ReturnType<typeof createAdminClient>;
export type CheckoutCtx = Awaited<ReturnType<typeof requireOffice>>;

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status });

export const planoSchema = {
  // Aceita os códigos antigos (mesa, sala, andar, sede) de links e telas abertas antes da troca de nomes.
  plan: z.preprocess((v) => parsePlan(v) ?? v, z.enum(PLAN_CODES as [PlanCode, ...PlanCode[]], { errorMap: () => ({ message: "Escolha um plano válido." }) })),
  extraOabs: z.number({ invalid_type_error: "Informe a quantidade de OABs adicionais." })
    .int("Informe um número inteiro de OABs adicionais.").min(0, "OABs adicionais não podem ser negativas.").max(90, "No máximo 90 OABs adicionais.").default(0),
  /** monthly: cobrado todo mês; annual: 10 mensalidades de uma vez por 12 meses (2 meses grátis). */
  cycle: z.enum(["monthly", "annual"], { errorMap: () => ({ message: "Escolha mensal ou anual." }) }).optional().default("monthly"),
  /** true: começa o teste grátis com o cartão (1ª cobrança no fim do teste). */
  trial: z.boolean().optional().default(false),
  document: z.string({ required_error: "Informe o CPF ou CNPJ do titular do cartão.", invalid_type_error: "Informe o CPF ou CNPJ do titular do cartão." })
    .refine((d) => (/^\d{11}$/.test(d) ? isValidCPF(d) : /^\d{14}$/.test(d) ? isValidCNPJ(d) : false), "CPF ou CNPJ inválido. Confira os números."),
};

/**
 * Origem, sessão, modo de visualização, permissão (sócio que gerencia o plano) e Stripe configurada.
 * Devolve o contexto ou a resposta de erro.
 * Também serve à etapa do cartão do cadastro (/app/onboarding): por isso abre o escritório mesmo com o cadastro
 * incompleto (requireOffice com `cadastro`). O resto do app continua barrado até o cadastro terminar.
 */
export async function abrirCheckout(): Promise<{ ctx: CheckoutCtx } | { res: NextResponse }> {
  if (!(await sameOrigin())) return { res: json({ error: "Origem inválida." }, 403) };
  const ctx = await requireOffice({ cadastro: true });
  if (ctx.preview) return { res: json({ error: PREVIEW_BLOCKED_MSG }, 403) };
  if ((ctx.role !== "owner" && ctx.role !== "admin") || !(await can(ctx, "plano.gerenciar"))) {
    return { res: json({ error: "Só sócios que gerenciam o plano podem assinar ou trocar de plano." }, 403) };
  }
  if (!isStripeConfigured()) return { res: json({ error: "Pagamento ainda não configurado. Fale com o suporte." }, 503) };
  return { ctx };
}

/** Mensagem para o usuário conforme a falha da Stripe (não culpa os dados quando o problema é nosso ou da rede). */
export function falhaStripe(e: unknown) {
  const st = e instanceof StripeError ? e.status : typeof e === "number" ? e : -1;
  if (st === 401 || st === 403) return json({ error: "Pagamento ainda não configurado. Fale com o suporte." }, 503);
  if (st === 400 || st === 402) return json({ error: "O pagamento não foi aceito. Confira os dados do cartão ou use outro cartão." }, 400);
  return json({ error: "O sistema de pagamento não respondeu agora. Tente de novo em alguns minutos. Nada foi cobrado." }, 502);
}

/** O escritório pode começar (ou trocar o cartão de) um teste grátis: em teste e ainda não terminado. */
export function testeDisponivel(office: { status: string; trial_ends_at: string | null }, now = Date.now()) {
  const fim = office.trial_ends_at ? Date.parse(office.trial_ends_at) : NaN;
  return office.status === "trialing" && (!Number.isFinite(fim) || fim > now);
}

/** Chaves do teste grátis do escritório: CPF/CNPJ do titular e as OABs cadastradas. */
export async function chavesDoTeste(sb: SB, officeId: string, email: string, document: string) {
  const doc = trialKeys({ email, documento: document }).claim.filter((k) => k.startsWith("doc:"));
  const { data, error } = await sb.from("oabs").select("uf, number").eq("office_id", officeId).limit(200);
  if (error) throw new Error(`oabs: ${error.message}`);
  const oabs = ((data ?? []) as { uf: string; number: string }[])
    .map((o) => ({ nome: `OAB/${o.uf} ${o.number}`, k: oabTrialKeys(o.uf, o.number) }))
    .filter((o): o is { nome: string; k: { claim: string; check: string[] } } => !!o.k);
  return { doc, oabs };
}

/** Chaves já usadas por OUTRO escritório. Lança se a consulta falhar. */
export async function usadasEmOutro(sb: SB, keys: string[], officeId: string) {
  if (!keys.length) return [] as string[];
  const { data, error } = await sb.from("trial_registry").select("key, office_id").in("key", keys);
  if (error) throw new Error(`trial_registry: ${error.message}`);
  return ((data ?? []) as { key: string; office_id: string | null }[]).filter((r) => r.office_id !== officeId).map((r) => r.key);
}

/** Motivo pelo qual o teste não pode começar (CPF/CNPJ ou OAB já testados em outra conta), ou null. */
export async function motivoSemTeste(sb: SB, officeId: string, ch: Awaited<ReturnType<typeof chavesDoTeste>>) {
  if ((await usadasEmOutro(sb, ch.doc, officeId)).length) return "Este CPF/CNPJ já teve um teste grátis.";
  for (const o of ch.oabs) {
    if ((await usadasEmOutro(sb, o.k.check, officeId)).length) return `A ${o.nome} já teve o teste grátis em outra conta (cada OAB tem um teste só).`;
  }
  return null;
}

/**
 * Registra as chaves do teste para este escritório (inserção atômica e conferência depois, contra corrida).
 * Devolve as chaves que ESTA chamada inseriu (para desfazer se o teste não começar) ou o motivo da recusa.
 */
export async function reservarChaves(sb: SB, officeId: string, claim: string[], check: string[]): Promise<{ ok: true; inseridas: string[] } | { ok: false }> {
  if (!claim.length) return { ok: true, inseridas: [] };
  const { data, error } = await sb.from("trial_registry")
    .upsert(claim.map((key) => ({ key, office_id: officeId })), { onConflict: "key", ignoreDuplicates: true }).select("key");
  if (error) throw new Error(`trial_registry: ${error.message}`);
  const inseridas = ((data ?? []) as { key: string }[]).map((r) => r.key);
  if ((await usadasEmOutro(sb, [...new Set([...claim, ...check])], officeId)).length) {
    await liberarChaves(sb, officeId, inseridas);
    return { ok: false };
  }
  return { ok: true, inseridas };
}

export async function liberarChaves(sb: SB, officeId: string, keys: string[]) {
  if (!keys.length) return;
  const { error } = await sb.from("trial_registry").delete().in("key", keys).eq("office_id", officeId);
  if (error) console.error("checkout: liberar chaves do teste", error.message);
}
