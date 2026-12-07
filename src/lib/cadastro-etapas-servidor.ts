import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/server";
import {
  cartaoSatisfeito, etapaDoCadastro, podeSelar, precisaAssinaturas, precisaRegistro, type Etapa, type EstadoCadastro,
} from "@/lib/cadastro-etapas";

/**
 * Lado do servidor do cadastro em etapas (regras puras em cadastro-etapas.ts).
 * O "concluído" gravado em offices.onboarding leva um selo (HMAC com segredo do servidor): o dono do escritório
 * consegue editar esse JSON (e offices.created_at) pela API do banco, mas não consegue forjar o selo nem gravar ou
 * apagar o histórico (activity_log). Sem selo válido, a etapa é deduzida dos registros do servidor no histórico e dos
 * fatos (status, fim do teste, assinatura no cartão), que o cliente não altera (trigger protect_office_columns).
 */

type Admin = ReturnType<typeof createAdminClient>;

export type OfficeCadastro = {
  id: string;
  status: string;
  trial_ends_at: string | null;
  created_at?: string | null;
  onboarding?: Record<string, unknown> | null;
};

/**
 * Chave do HMAC: segredo próprio (CADASTRO_SELO_SECRET) ou derivada de um segredo que já existe no servidor.
 * Trocar o segredo não tranca ninguém: o selo antigo deixa de valer, o servidor confere o histórico
 * ("office.created") e grava o selo novo (ver etapaDoEscritorio).
 */
function chave(): Buffer | null {
  const s = process.env.CADASTRO_SELO_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.CRON_SECRET;
  if (!s) return null;
  return createHmac("sha256", s).update("advogando:cadastro-etapas:v1").digest();
}

/** Selo do "cadastro concluído" deste escritório (null sem segredo configurado). */
export function seloConcluido(officeId: string): string | null {
  const k = chave();
  if (!k) return null;
  return createHmac("sha256", k).update(`concluido:${officeId}`).digest("base64url");
}

export function seloValido(officeId: string, selo: unknown): boolean {
  if (typeof selo !== "string" || selo.length > 100) return false;
  const esperado = seloConcluido(officeId);
  if (!esperado) return false;
  const a = Buffer.from(selo);
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Assinatura no cartão que conta como etapa do cartão cumprida. "pending"/"future" (tentativa de cobrança ainda
 * não paga, ex.: 3DS abandonado) NÃO contam: a pessoa fica na etapa do cartão até o pagamento ser confirmado.
 */
const STATUS_CARTAO_VIVO = ["trialing", "active", "paid", "past_due"];

/** Existe registro do servidor com esta ação no histórico do escritório? Lança se a consulta falhar. */
async function temRegistro(admin: Admin, officeId: string, action: string): Promise<boolean> {
  const { data, error } = await admin.from("activity_log").select("id").eq("office_id", officeId).eq("action", action).limit(1);
  if (error) throw new Error(`activity_log: ${error.message}`);
  return !!data?.length;
}

/**
 * Etapa do cadastro para este escritório e papel. Selo válido: nenhuma consulta. Sem selo: consulta o histórico
 * (registros do servidor) e, para o titular, as assinaturas quando o status não resolve. Cadastro concluído
 * confirmado pelo histórico ganha o selo (as próximas visitas não consultam de novo).
 * Falha na consulta do histórico lança (página de erro, tenta de novo): nunca libera o painel nem reabre o cadastro
 * de quem já concluiu por engano. Falha na consulta das assinaturas deixa a pessoa no cartão.
 */
export async function etapaDoEscritorio(office: OfficeCadastro, papel: string | null, sb?: Admin): Promise<Etapa> {
  const ob = (office.onboarding ?? {}) as Record<string, unknown>;
  const estado: EstadoCadastro = {
    temEscritorio: true,
    papel,
    etapaGravada: ob.etapa,
    concluidoSelado: ob.etapa === "concluido" && seloValido(office.id, ob.selo),
    criadoEm: office.created_at ?? null,
    status: office.status,
    trialEndsAt: office.trial_ends_at,
    cartaoVivo: false,
  };
  if (!precisaRegistro(estado)) return etapaDoCadastro(estado);
  const admin = sb ?? createAdminClient();

  const [concluido, rascunho] = await Promise.all([
    temRegistro(admin, office.id, "office.created"),
    temRegistro(admin, office.id, "office.draft_created"),
  ]);
  estado.registroConcluido = concluido;
  estado.registroRascunho = rascunho;

  if (precisaAssinaturas(estado)) {
    const { data, error } = await admin.from("subscriptions").select("id")
      .eq("office_id", office.id).eq("payment_method", "credit_card").in("status", STATUS_CARTAO_VIVO).limit(1);
    estado.cartaoVivo = !error && !!data?.length;
  }
  // Concluído confirmado pelo histórico (cadastro antigo, ou selo que deixou de valer): grava o selo.
  if (podeSelar(estado) && seloConcluido(office.id)) await marcarConcluido(office.id, {}, admin, { manterData: true }).catch(() => {});
  return etapaDoCadastro(estado);
}

/** O escritório já concluiu o cadastro (para quem não é o titular: convite, troca de escritório)? */
export async function escritorioPronto(office: OfficeCadastro, sb?: Admin): Promise<boolean> {
  return (await etapaDoEscritorio(office, "member", sb)) === "concluido";
}

/** O cartão (ou a cortesia/assinatura) já foi resolvido para este escritório? Mesma regra da etapa. */
export async function cartaoResolvido(office: OfficeCadastro, sb?: Admin): Promise<boolean> {
  if (cartaoSatisfeito({ status: office.status, trialEndsAt: office.trial_ends_at, cartaoVivo: false })) return true;
  const { data, error } = await (sb ?? createAdminClient()).from("subscriptions").select("id")
    .eq("office_id", office.id).eq("payment_method", "credit_card").in("status", STATUS_CARTAO_VIVO).limit(1);
  return !error && !!data?.length;
}

/**
 * Grava campos em offices.onboarding sem perder os outros (lê e regrava). Lança se o banco falhar.
 * Nunca desfaz um "concluído" (etapa e selo) já gravado por outro pedido ao mesmo tempo.
 */
export async function gravarOnboarding(officeId: string, campos: Record<string, unknown>, sb?: Admin) {
  const admin = sb ?? createAdminClient();
  const { data, error } = await admin.from("offices").select("onboarding").eq("id", officeId).maybeSingle();
  if (error) throw new Error(`offices: ${error.message}`);
  const ob = ((data?.onboarding ?? {}) as Record<string, unknown>);
  const novo: Record<string, unknown> = { ...ob, ...campos };
  if (ob.etapa === "concluido" && campos.etapa !== "concluido") {
    novo.etapa = ob.etapa;
    if ("selo" in ob) novo.selo = ob.selo;
  }
  const { error: upErr } = await admin.from("offices").update({ onboarding: novo }).eq("id", officeId);
  if (upErr) throw new Error(`offices: ${upErr.message}`);
}

/** Marca o cadastro como concluído, com o selo do servidor. Lança se o banco falhar ou faltar o segredo. */
export async function marcarConcluido(officeId: string, extra: Record<string, unknown> = {}, sb?: Admin, opts: { manterData?: boolean } = {}) {
  const selo = seloConcluido(officeId);
  if (!selo) throw new Error("cadastro: segredo do servidor ausente (CADASTRO_SELO_SECRET ou SUPABASE_SERVICE_ROLE_KEY)");
  await gravarOnboarding(officeId, {
    ...extra, etapa: "concluido", selo, ...(opts.manterData ? {} : { concluido_em: new Date().toISOString() }),
  }, sb);
}
