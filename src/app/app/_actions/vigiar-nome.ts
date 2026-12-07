"use server";
/**
 * Vigiar o nome do cliente no DJEN (clients.vigiar_nome): a busca semanal por nome inclui o cliente
 * mesmo que ele já tenha processo. Permissão: cliente.editar. Devolve { ok } e nunca lança.
 */
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { faltaMigracao } from "@/lib/djen-monitor";

type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });
const schema = z.object({ clientId: z.string().uuid(), vigiar: z.boolean() });

function rethrowNext(e: unknown) {
  const digest = (e as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
}

/** Liga ou desliga a vigilância do nome de um cliente do escritório. */
export async function definirVigiarNome(clientId: string, vigiar: boolean): Promise<{ ok: true } | Fail> {
  try {
    const parsed = schema.safeParse({ clientId, vigiar });
    if (!parsed.success) return fail("Cliente não encontrado.");
    const ctx = await requireOffice();
    if (!officeHasAccess(ctx.office)) return fail(ctx.preview ? PREVIEW_BLOCKED_MSG : "Seu escritório está em modo leitura. Assine um plano para continuar editando.");
    const pode = ctx.role === "owner" || ctx.role === "admin" || (await can(ctx, "cliente.editar"));
    if (!pode) return fail("Sua função não permite isso. Peça a um(a) sócio(a).");

    const { data, error } = await ctx.supabase.from("clients")
      .update({ vigiar_nome: parsed.data.vigiar })
      .eq("id", parsed.data.clientId).eq("office_id", ctx.office.id).select("id, name");
    if (error) return fail(faltaMigracao(error) ? "Recurso ainda não ativado neste ambiente." : "Não foi possível salvar.");
    if (!data?.length) return fail("Cliente não encontrado.");
    await logActivity(ctx.office.id, ctx.user.id, parsed.data.vigiar ? "client.name_watch_on" : "client.name_watch_off",
      "client", parsed.data.clientId, { nome: (data[0] as { name: string }).name });
    revalidatePath("/app/publicacoes/possiveis");
    revalidatePath(`/app/clientes/${parsed.data.clientId}`);
    return { ok: true };
  } catch (e) {
    rethrowNext(e);
    console.error("vigiarNome", (e as Error)?.message);
    return fail("Algo deu errado. Tente de novo em instantes.");
  }
}

/** Versão para formulário (select com o cliente). */
export async function vigiarNomeForm(fd: FormData): Promise<{ ok: true } | Fail> {
  const id = String(fd.get("client_id") ?? "");
  if (!id) return fail("Escolha um cliente.");
  return definirVigiarNome(id, true);
}
