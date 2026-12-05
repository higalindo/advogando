"use server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { confirmDeadline, createProcessAndConfirmDeadline } from "../actions";

/*
 * Confirmação em lote dos prazos sugeridos (Hoje). Cada item exige "Conferi" marcado.
 * Reusa a confirmação de um prazo (confirmDeadline / createProcessAndConfirmDeadline em actions.ts):
 * mesmas checagens (prazo.confirmar, modo leitura, escritório, status "sugerido") e um registro em
 * activity_log por prazo; aqui fica também um registro do lote. Nunca lança.
 */

type Fail = { ok: false; error: string };
export type LoteResultado = { ok: true; confirmados: string[]; falhas: { id: string; error: string }[] } | Fail;

const MAX = 30;
const schema = z.array(z.object({ id: z.string().uuid(), conferi: z.literal(true) })).min(1).max(MAX);

export async function confirmarPrazosEmLote(itens: { id: string; conferi: boolean }[]): Promise<LoteResultado> {
  const p = schema.safeParse(itens);
  if (!p.success) {
    return { ok: false, error: Array.isArray(itens) && itens.length > MAX ? `Confirme no máximo ${MAX} prazos por vez.` : "Marque \"Conferi\" em cada prazo antes de confirmar." };
  }
  const ctx = await requireOffice();
  if (!officeHasAccess(ctx.office)) return { ok: false, error: ctx.preview ? PREVIEW_BLOCKED_MSG : "Seu escritório está em modo leitura. Assine um plano para continuar editando." };
  const socio = ctx.role === "owner" || ctx.role === "admin";
  if (!socio && !(await can(ctx, "prazo.confirmar"))) return { ok: false, error: "Sua função não confirma prazos." };

  const ids = [...new Set(p.data.map((i) => i.id))];
  const { data: rows, error } = await ctx.supabase.from("deadlines").select("id, process_id, publication_id, status")
    .eq("office_id", ctx.office.id).in("id", ids);
  if (error) return { ok: false, error: "Não foi possível ler os prazos agora." };
  const byId = new Map(((rows ?? []) as { id: string; process_id: string | null; publication_id: string | null; status: string }[]).map((r) => [r.id, r]));

  const confirmados: string[] = [];
  const falhas: { id: string; error: string }[] = [];
  // Um por vez: cada confirmação cadastra processo, move a publicação e registra a atividade.
  for (const id of ids) {
    const d = byId.get(id);
    if (!d) { falhas.push({ id, error: "Prazo não encontrado." }); continue; }
    try {
      const r = d.process_id ? await confirmDeadline(id)
        : d.publication_id ? await createProcessAndConfirmDeadline(id)
        : { ok: false as const, error: "Sem processo: abra o prazo e ligue a um processo." };
      if (r.ok) confirmados.push(id);
      else falhas.push({ id, error: r.error });
    } catch {
      falhas.push({ id, error: "Não foi possível confirmar este prazo." });
    }
  }

  if (confirmados.length) {
    await logActivity(ctx.office.id, ctx.user.id, "deadline.confirmed_batch", "deadline", undefined, { ids: confirmados, conferidos: true, falhas: falhas.length });
  }
  return { ok: true, confirmados, falhas };
}
