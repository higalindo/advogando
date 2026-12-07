import { numeroOab } from "@/lib/oab-formato";
import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { planOabLimit } from "@/lib/plans";
import { alertarAdmins } from "@/lib/alerta-plataforma";
import { escritorioComCaptura, horarioDeConferirSaude, oabAtrasada, oabsDentroDoLimite, SAUDE_HORAS_SEM_BUSCA, type EscritorioCaptura } from "@/lib/djen-acesso";

/**
 * Saúde da captura do DJEN e limpeza/retenção de dados técnicos. Usado por /api/cron/saude.
 */

/** Retenção (dias). Mantenha em sincronia com a política de privacidade (src/app/(marketing)/privacidade/page.tsx). */
export const RETENCAO = {
  /** Conversas do chat do site (rpc purge_chat_sessions, pela última atualização). */
  chatDias: 180,
  /** Contadores de limite de tentativas (as janelas usadas vão até 1 dia). */
  rateLimitsDias: 30,
  /** Eventos de webhook (idempotência; a Stripe reenvia por até 3 dias). */
  webhookDias: 90,
  /** Histórico das rodadas de captura do DJEN. */
  djenRunsDias: 90,
} as const;

type OabSaude = {
  id: string; office_id: string; uf: string; number: string; created_at: string | null;
  last_synced_at: string | null; last_sync_ok_at: string | null; last_sync_error: string | null; first_backfill_done: boolean;
  offices: unknown;
};

/**
 * Confere se alguma OAB ativa de escritório com acesso está sem busca bem-sucedida há mais de 6 h
 * (dias úteis, 9h–23h de Brasília). Avisa os admins (1 alerta a cada 6 h). Nunca lança.
 */
export async function conferirSaudeDjen(now = Date.now()) {
  if (!horarioDeConferirSaude(now)) return { conferido: false as const, motivo: "fora-do-horario" };
  const sb = createAdminClient();
  const { data: cfg } = await sb.from("site_settings").select("value").eq("key", "djen").maybeSingle();
  if ((cfg?.value as { enabled?: boolean } | null)?.enabled === false) return { conferido: false as const, motivo: "djen-desligado" };

  const oabs: OabSaude[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from("oabs")
      .select("id, office_id, uf, number, created_at, last_synced_at, last_sync_ok_at, last_sync_error, first_backfill_done, offices!inner(status, trial_ends_at, plan, extra_oabs)")
      .eq("active", true).order("id").range(from, from + 999);
    if (error) throw new Error(`saúde: leitura das OABs: ${error.message.slice(0, 200)}`);
    oabs.push(...((data ?? []) as OabSaude[]));
    if (!data || data.length < 1000) break;
  }

  // Só as OABs que a captura de hora em hora busca: escritório com acesso e dentro do limite do plano.
  const porEscritorio = new Map<string, OabSaude[]>();
  for (const o of oabs) {
    if (!escritorioComCaptura(o.offices as EscritorioCaptura, now)) continue;
    porEscritorio.set(o.office_id, [...(porEscritorio.get(o.office_id) ?? []), o]);
  }
  const capturadas = [...porEscritorio.values()].flatMap((lista) => {
    const f = lista[0].offices as { plan?: string | null; extra_oabs?: number | null };
    return oabsDentroDoLimite(lista, planOabLimit(f.plan ?? "", f.extra_oabs ?? 0));
  });
  const atrasadas = capturadas.filter((o) => oabAtrasada(o, now));
  if (!atrasadas.length) return { conferido: true as const, oabs: capturadas.length, atrasadas: 0 };

  // Uma linha por OAB (UF + número), mesmo que esteja em mais de um escritório.
  const unicas = new Map<string, OabSaude>();
  for (const o of atrasadas) unicas.set(`${o.uf}:${o.number}`, o);
  const linhas = [...unicas.values()].slice(0, 15).map((o) => {
    const ultima = o.last_sync_ok_at ?? o.last_synced_at;
    return `- ${o.uf} ${numeroOab(o.number)}: última busca ok ${ultima ? new Date(ultima).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "nunca"}${o.last_sync_error ? ` · erro: ${o.last_sync_error.slice(0, 160)}` : ""}`;
  });
  const n = unicas.size;
  const alerta = await alertarAdmins(
    "djen:atraso",
    `${n} OAB${n === 1 ? "" : "s"} sem busca no DJEN há mais de ${SAUDE_HORAS_SEM_BUSCA} h`,
    `${n} de ${capturadas.length} OABs ativas estão sem busca bem-sucedida há mais de ${SAUDE_HORAS_SEM_BUSCA} h (dia útil).\n${linhas.join("\n")}${n > 15 ? `\n… e mais ${n - 15}.` : ""}\nConfira /admin e os logs do cron /api/cron/djen.`,
  );
  return { conferido: true as const, oabs: capturadas.length, atrasadas: n, alerta };
}

/** Apaga dados técnicos antigos e o chat do site (retenção). Cada etapa é independente; nunca lança. */
export async function limparDadosAntigos(now = Date.now()) {
  const sb = createAdminClient();
  const antes = (dias: number) => new Date(now - dias * 86_400_000).toISOString();
  const res: Record<string, number | string> = {};

  try {
    const { data, error } = await sb.rpc("purge_chat_sessions", { p_dias: RETENCAO.chatDias });
    res.chat = error ? `erro: ${error.message.slice(0, 120)}` : Number(data ?? 0);
  } catch (e) { res.chat = `erro: ${(e as Error).message.slice(0, 120)}`; }

  const apagar = async (chave: string, tabela: string, coluna: string, dias: number, extra?: (q: any) => any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      let q = sb.from(tabela).delete({ count: "exact" }).lt(coluna, antes(dias));
      if (extra) q = extra(q);
      const { count, error } = await q;
      res[chave] = error ? `erro: ${error.message.slice(0, 120)}` : Number(count ?? 0);
    } catch (e) { res[chave] = `erro: ${(e as Error).message.slice(0, 120)}`; }
  };
  await apagar("rate_limits", "rate_limits", "window_start", RETENCAO.rateLimitsDias);
  // Só eventos já processados: um evento travado sem processed_at fica para conferência.
  await apagar("webhook_events", "webhook_events", "created_at", RETENCAO.webhookDias, (q) => q.not("processed_at", "is", null));
  await apagar("djen_sync_runs", "djen_sync_runs", "started_at", RETENCAO.djenRunsDias);

  const falhas = Object.entries(res).filter(([, v]) => typeof v === "string");
  if (falhas.length) {
    await alertarAdmins("limpeza", "Limpeza diária com falha", falhas.map(([k, v]) => `${k}: ${v}`).join("\n"));
  }
  return res;
}
