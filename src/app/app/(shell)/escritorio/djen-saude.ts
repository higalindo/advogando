import "server-only";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * Saúde da leitura do DJEN como fonte nacional (não por escritório): olha as últimas rodadas da busca automática
 * (djen_sync_runs, gravada por src/lib/sync.ts para todas as OABs do sistema).
 *  - ok: a última rodada terminou no horário esperado e sem erro geral;
 *  - instavel: a última rodada teve erro em parte das OABs;
 *  - fora: a última rodada falhou em todas as OABs (o DJEN não respondeu);
 *  - atrasado: nenhuma rodada terminou desde o último horário previsto (com folga).
 * Usado na parte Captura e no aviso de Hoje e Publicações (DjenAviso). Nunca lança.
 */

export type EstadoDjen = "ok" | "instavel" | "fora" | "atrasado" | "sem_dados";
export type SaudeDjen = { estado: EstadoDjen; conferidoEm: string | null; ultimaOkEm: string | null };

const BRT = 3 * 3_600_000;
const slot = (brt: Date) => { const d = brt.getUTCDay(), h = brt.getUTCHours(); return d === 0 || d === 6 ? h === 9 : h >= 6 && h <= 20; };

/** Último horário de busca automática previsto antes de `agora` (mesma agenda do vercel.json). */
export function ultimoHorarioPrevisto(agora = new Date()): Date {
  const c = new Date(agora.getTime() - BRT);
  c.setUTCMinutes(0, 0, 0);
  for (let i = 0; i < 24 * 8 && !slot(c); i++) c.setUTCHours(c.getUTCHours() - 1);
  return new Date(c.getTime() + BRT);
}

const FOLGA_MS = 75 * 60_000; // a rodada pode levar alguns minutos; uma hora e pouco de folga antes de chamar de atraso

let cache: { em: number; v: SaudeDjen } | null = null;

export async function saudeDjen(): Promise<SaudeDjen> {
  if (cache && Date.now() - cache.em < 60_000) return cache.v;
  try {
    const { data, error } = await createAdminClient().from("djen_sync_runs")
      .select("started_at, finished_at, oabs_checked, errors").not("finished_at", "is", null)
      // só rodadas de todas as OABs (automática ou pelo admin): "Buscar agora" de um escritório não diz nada sobre a fonte
      .in("trigger", ["cron", "admin"])
      .order("started_at", { ascending: false }).limit(30);
    if (error || !data?.length) return { estado: "sem_dados", conferidoEm: null, ultimaOkEm: null };
    type Run = { started_at: string; finished_at: string; oabs_checked: number; errors: unknown };
    const runs = data as Run[];
    const erros = (r: Run) => (Array.isArray(r.errors) ? r.errors.length : 0);
    // erro geral da rodada (não deu nem para listar as OABs): { oab: "*" }
    const geral = (r: Run) => Array.isArray(r.errors) && r.errors.some((x) => (x as { oab?: string } | null)?.oab === "*");
    const ultima = runs[0];
    const ok = runs.find((r) => erros(r) === 0 && r.oabs_checked > 0) ?? null;
    const previsto = ultimoHorarioPrevisto();
    let estado: EstadoDjen = "ok";
    if (Date.parse(ultima.finished_at) < previsto.getTime() - FOLGA_MS) estado = "atrasado";
    else if (geral(ultima) || (ultima.oabs_checked > 0 && erros(ultima) >= ultima.oabs_checked)) estado = "fora";
    else if (erros(ultima) > 0) estado = "instavel";
    const v = { estado, conferidoEm: ultima.finished_at, ultimaOkEm: ok?.finished_at ?? null };
    cache = { em: Date.now(), v };
    return v;
  } catch {
    return { estado: "sem_dados", conferidoEm: null, ultimaOkEm: null };
  }
}

export const horaBR = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).replace(":00", "h").replace(":", "h") : null;
