import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { syncDjen, processAiQueue } from "@/lib/sync";
import { buscaSemCartaoDevida, testeReservadoSemCartao, SEM_CARTAO_DIAS, type EscritorioCaptura, type OabCaptura } from "@/lib/djen-acesso";

/**
 * Busca do DJEN para quem concluiu o cadastro e ainda não cadastrou o cartão (teste grátis reservado).
 * A regra está em src/lib/djen-acesso.ts:
 *  - busca inicial única, logo após o onboarding (últimos dias da OAB, até 10);
 *  - depois, no máximo 1 busca a cada 20 h, por até 3 dias desde o cadastro;
 *  - a busca diária continua só para quem tem teste (com cartão) ou assinatura ativos.
 * Limites de custo: só escritórios que ganharam o teste (OAB e e-mail nunca usados, trial_registry), a
 * mesma trava de volume do DJEN de syncDjen (throttle, divisão de períodos, escape de dia gigante) e
 * teto de OABs e de tempo por rodada do cron.
 */

/** Teto de OABs sem cartão buscadas por rodada do cron (o resto fica para a rodada seguinte). */
const MAX_OABS_POR_RODADA = 20;

/**
 * Busca inicial após o cadastro (chamar em after() no fim do onboarding). Idempotente: só roda para OAB
 * ativa cuja carga inicial ainda não terminou, de escritório com teste reservado. Nunca lança.
 */
export async function buscaInicialAposCadastro(officeId: string, opts?: { budgetMs?: number }) {
  const inicio = Date.now();
  try {
    const sb = createAdminClient();
    const { data: office } = await sb.from("offices").select("status, trial_ends_at").eq("id", officeId).maybeSingle();
    if (!office || !testeReservadoSemCartao(office as EscritorioCaptura)) return { skipped: "sem-teste" as const };
    const { data: cfg } = await sb.from("site_settings").select("value").eq("key", "djen").maybeSingle();
    if ((cfg?.value as { enabled?: boolean } | null)?.enabled === false) return { skipped: "djen-desligado" as const };

    const { data: oabs } = await sb.from("oabs").select("id, first_backfill_done")
      .eq("office_id", officeId).eq("active", true).eq("first_backfill_done", false)
      .order("created_at", { ascending: true }).limit(3);
    let created = 0;
    const orcamento = opts?.budgetMs ?? 180_000;
    for (const o of (oabs ?? []) as { id: string }[]) {
      const resta = orcamento - (Date.now() - inicio);
      if (resta < 20_000) break;
      const r = await syncDjen("onboarding", { oabId: o.id, semCartao: true, budgetMs: resta });
      if (!("skipped" in r)) created += r.created;
    }
    // Resumos por IA das publicações trazidas (a fila geral; o cron da IA também passa de 5 em 5 min, o dia todo).
    const restaIa = 270_000 - (Date.now() - inicio);
    if (created > 0 && restaIa > 30_000) await processAiQueue(30, { budgetMs: Math.min(restaIa - 15_000, 90_000) });
    return { created };
  } catch (e) {
    console.error("djen: busca inicial", (e as Error)?.message);
    return { error: true as const };
  }
}

type LinhaSemCartao = OabCaptura & { id: string; offices: unknown };

/**
 * Rodada do cron: OABs de escritórios sem cartão dentro dos 3 dias que estão "vencidas" (busca inicial
 * incompleta, ou 20 h desde a última). Nunca lança.
 */
export async function buscasSemCartao(opts: { budgetMs: number }) {
  const inicio = Date.now();
  try {
    const sb = createAdminClient();
    const { data: cfg } = await sb.from("site_settings").select("value").eq("key", "djen").maybeSingle();
    if ((cfg?.value as { enabled?: boolean } | null)?.enabled === false) return { oabs: 0, skipped: true };

    const desde = new Date(Date.now() - SEM_CARTAO_DIAS * 86_400_000).toISOString();
    const { data, error } = await sb.from("oabs")
      .select("id, created_at, last_synced_at, last_sync_ok_at, first_backfill_done, offices!inner(status, trial_ends_at, created_at)")
      .eq("active", true)
      .eq("offices.status", "trialing").is("offices.trial_ends_at", null).gte("offices.created_at", desde)
      .order("last_synced_at", { ascending: true, nullsFirst: true })
      .limit(200);
    if (error) return { oabs: 0, error: error.message.slice(0, 200) };

    const now = Date.now();
    const devidas = ((data ?? []) as LinhaSemCartao[])
      .filter((x) => buscaSemCartaoDevida(x.offices as EscritorioCaptura, x, now))
      .slice(0, MAX_OABS_POR_RODADA);
    let feitas = 0, created = 0;
    for (const x of devidas) {
      const resta = opts.budgetMs - (Date.now() - inicio);
      if (resta < 15_000) break;
      const r = await syncDjen("cron", { oabId: x.id, semCartao: true, budgetMs: resta });
      feitas++;
      if (!("skipped" in r)) {
        created += r.created;
        if (r.pending > 0) break; // tempo ou limite do DJEN acabou: o resto fica para a próxima rodada
      }
    }
    return { oabs: feitas, devidas: devidas.length, created };
  } catch (e) {
    console.error("djen: buscas sem cartão", (e as Error)?.message);
    return { oabs: 0, error: "falha" };
  }
}
