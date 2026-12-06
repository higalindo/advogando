import "server-only";
import type { createAdminClient } from "@/lib/supabase/server";

/**
 * Trava por escritório para as operações que criam, trocam ou cancelam a assinatura no cartão (checkout, 3DS,
 * reativar, trocar para o anual, cancelar, fim do teste por OAB, cortesia do admin). Duas operações ao mesmo tempo
 * (duas abas, clique duplo, admin dando cortesia enquanto o escritório reativa) poderiam criar assinaturas em dobro
 * ou cancelar a que acabou de nascer.
 *
 * Mesmo padrão da trava do cadastro (src/app/api/onboarding/route.ts): uma linha em trial_registry com a chave
 * "lock:cobranca:<officeId>" (a chave primária garante a exclusão mútua, sem migração nova). office_id fica null:
 * as consultas do teste grátis leem só chaves específicas (email:, doc:, oab:, card:), nunca "lock:%".
 * O dono da trava é identificado pelo created_at exato lido na aquisição: liberar nunca apaga a trava de outro.
 * Trava esquecida (processo derrubado) vence em 6 minutos: mais que o maxDuration de /api/checkout (300 s), para não
 * vencer com a operação ainda viva (cada chamada à Stripe pode levar até 30 s).
 */

type SB = ReturnType<typeof createAdminClient>;

export const TRAVA_COBRANCA_MS = 6 * 60_000;
export const TRAVA_OCUPADA_MSG = "Já existe uma operação de pagamento em andamento neste escritório. Aguarde alguns instantes e tente de novo.";

export type TravaCobranca = { key: string; createdAt: string };

const chave = (officeId: string) => `lock:cobranca:${officeId}`;

/** Tenta pegar a trava do escritório. Null = ocupada (ou o banco não respondeu: falha fechada). */
export async function adquirirTravaCobranca(sb: SB, officeId: string): Promise<TravaCobranca | null> {
  const key = chave(officeId);
  for (let i = 0; i < 2; i++) {
    const { data, error } = await sb.from("trial_registry")
      .upsert([{ key, office_id: null }], { onConflict: "key", ignoreDuplicates: true }).select("key, created_at");
    if (error) { console.error("trava de cobrança: adquirir", officeId, error.message); return null; }
    const minha = ((data ?? []) as { key: string; created_at: string }[])[0];
    if (minha?.created_at) return { key, createdAt: minha.created_at };
    // Já existe: vale se tem menos de 6 minutos; mais velha é de uma operação que morreu no meio → sai e tenta de novo.
    const { data: atual, error: lerErr } = await sb.from("trial_registry").select("created_at").eq("key", key).maybeSingle();
    if (lerErr) { console.error("trava de cobrança: ler", officeId, lerErr.message); return null; }
    if (!atual) continue; // liberada entre as duas consultas
    if (Date.now() - Date.parse(atual.created_at as string) < TRAVA_COBRANCA_MS) return null;
    await sb.from("trial_registry").delete().eq("key", key).eq("created_at", atual.created_at as string);
  }
  return null;
}

/** Libera a trava, só se ainda for esta (mesma chave e mesmo created_at). Nunca lança. */
export async function liberarTravaCobranca(sb: SB, t: TravaCobranca | null) {
  if (!t) return;
  try {
    const { error } = await sb.from("trial_registry").delete().eq("key", t.key).eq("created_at", t.createdAt);
    if (error) console.error("trava de cobrança: liberar", t.key, error.message);
  } catch (e) {
    console.error("trava de cobrança: liberar", t.key, (e as Error).message);
  }
}

/**
 * Roda fn com a trava do escritório. Ocupada: devolve ocupado() sem rodar nada. Libera sempre (finally).
 */
export async function comTravaCobranca<T>(sb: SB, officeId: string, ocupado: () => T, fn: () => Promise<T>): Promise<T> {
  const t = await adquirirTravaCobranca(sb, officeId);
  if (!t) return ocupado();
  try {
    return await fn();
  } finally {
    await liberarTravaCobranca(sb, t);
  }
}
