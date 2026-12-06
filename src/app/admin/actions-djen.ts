"use server";
import { revalidatePath } from "next/cache";
import { logActivity } from "@/lib/auth";
import { adminGuard, SEM_PERMISSAO } from "./guard";

/** Confere admin da plataforma no servidor; devolve o ctx ou null. */
async function requireAdmin() {
  const g = await adminGuard();
  return g ? g.ctx : null;
}

type Fail = { ok: false; error: string };

/** Registro de atividade é melhor esforço (igual a actions.ts): falha no log não vira "o lote falhou" depois do trabalho feito. */
async function log(...args: Parameters<typeof logActivity>) {
  try { await logActivity(...args); } catch { /* sem log, a ação já foi feita */ }
}

export type LoteTextos = { ok: true; verificadas: number; pelo_original: number; reparadas: number; restantes: number } | Fail;

/**
 * Repara um lote de textos gravados por versões antigas (entidades HTML, CSS no início).
 * Tenta o HTML original no DJEN; sem ele, decodifica o texto gravado. Chame até `restantes = 0`.
 */
export async function repararTextosLote(): Promise<LoteTextos> {
  const ctx = await requireAdmin();
  if (!ctx) return { ok: false, error: SEM_PERMISSAO };
  try {
    const { limparTextosAntigos } = await import("@/lib/sync");
    const r = await limparTextosAntigos(100, { budgetMs: 40_000 });
    if (r.restantes < 0) return { ok: false, error: "Não foi possível ler as publicações agora." };
    if (r.verificadas > 0) {
      await log(null, ctx.user.id, "admin.djen.textos_reparados", "publications", undefined,
        { verificadas: r.verificadas, pelo_original: r.pelo_original, reparadas: r.reparadas });
    }
    return { ok: true, verificadas: r.verificadas, pelo_original: r.pelo_original, reparadas: r.reparadas, restantes: r.restantes };
  } catch {
    return { ok: false, error: "O lote falhou. Tente de novo em 1 minuto." };
  }
}

/** Dá categoria a até 1.000 publicações lidas que ficaram sem (prazo ligado, regras do tipo ou leitura gravada). */
export async function classificarSemCategoriaLote(): Promise<{ ok: true } | Fail> {
  const ctx = await requireAdmin();
  if (!ctx) return { ok: false, error: SEM_PERMISSAO };
  try {
    const { classificarSemCategoria } = await import("@/lib/sync");
    const r = await classificarSemCategoria(1000);
    if (r.restantes < 0) return { ok: false, error: "Não foi possível ler as publicações agora." };
    await log(null, ctx.user.id, "admin.djen.categorias", "publications", undefined, { classificadas: r.classificadas, restantes: r.restantes });
    revalidatePath("/admin/djen");
    return { ok: true };
  } catch {
    return { ok: false, error: "A classificação falhou. Tente de novo." };
  }
}

/** Roda a rechecagem de cancelamentos agora (continua de onde parou; `forcar` recomeça o dia). */
export async function rodarRechecagem(forcar = false): Promise<{ ok: true } | Fail> {
  const ctx = await requireAdmin();
  if (!ctx) return { ok: false, error: SEM_PERMISSAO };
  try {
    const { rechecarCancelamentos } = await import("@/lib/sync");
    const r = await rechecarCancelamentos({ budgetMs: 200_000, forcar: forcar === true });
    if ("error" in r && r.error) return { ok: false, error: r.error };
    await log(null, ctx.user.id, "admin.djen.rechecagem", "site_settings", "djen_recheck", { forcar: forcar === true });
    revalidatePath("/admin/djen");
    return { ok: true };
  } catch {
    return { ok: false, error: "A rechecagem falhou. Tente de novo mais tarde." };
  }
}

/** Lê andamentos no DataJud agora (mesma regra do cron). */
export async function rodarAndamentos(): Promise<{ ok: true } | Fail> {
  const ctx = await requireAdmin();
  if (!ctx) return { ok: false, error: SEM_PERMISSAO };
  try {
    const { syncAndamentos } = await import("@/lib/sync");
    const r = await syncAndamentos({ budgetMs: 200_000 });
    if (r.skipped) return { ok: false, error: r.motivo };
    if ("error" in r && r.error) return { ok: false, error: r.error };
    if ("parada" in r && r.parada) return { ok: false, error: r.parada };
    await log(null, ctx.user.id, "admin.datajud.rodada", "processes", undefined, { processos: r.processos, novos: r.novos });
    revalidatePath("/admin/djen");
    return { ok: true };
  } catch {
    return { ok: false, error: "A leitura de andamentos falhou. Tente de novo mais tarde." };
  }
}
