"use server";
/**
 * Audiências sugeridas (item 3.1): "Confirmar na agenda", "Descartar" e "Desfazer".
 * Confirmar cria o compromisso de verdade (events, tipo audiência) — só a partir daí valem os lembretes normais.
 * Quem pode: quem cria ou edita compromissos ("agenda.editar"). Todas devolvem { ok } e nunca lançam.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { isISODate } from "@/app/app/(shell)/agenda/prazo-manual";
import { inicioDoCompromisso, isModalidade, MODALIDADE_ROTULO, tituloDoCompromisso } from "@/lib/audiencia-sugerida";

type Fail = { ok: false; error: string; field?: string };
const fail = (error: string, field?: string): Fail => (field ? { ok: false, error, field } : { ok: false, error });
type Ctx = Awaited<ReturnType<typeof requireOffice>>;

function rethrowNext(e: unknown) {
  const digest = (e as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
}

const semTabela = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42P01" || e.code === "PGRST205" || /relation .* does not exist|could not find the table/i.test(e.message ?? ""));
const missingColumn = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === "PGRST204" || e.code === "42703" || /column .* does not exist|Could not find the .* column/i.test(e.message ?? ""));

const SEM_TABELA = "As audiências sugeridas ainda não estão disponíveis. Atualize o banco (migração 20261215000100_1).";

/** Contexto com escritório ativo e a permissão de mexer na agenda. */
async function contexto(): Promise<{ ok: true; ctx: Ctx } | Fail> {
  const ctx = await requireOffice();
  if (ctx.preview) return fail(PREVIEW_BLOCKED_MSG);
  if (!officeHasAccess(ctx.office)) return fail("Seu escritório está em modo leitura. Assine um plano para continuar editando.");
  const socio = ctx.role === "owner" || ctx.role === "admin";
  if (!socio && !(await can(ctx, "agenda.editar"))) return fail("Sua função não permite criar compromissos. Peça a um(a) sócio(a) para ajustar em Escritório → Equipe.");
  return { ok: true, ctx };
}

function revalidar() {
  revalidatePath("/app/agenda");
  revalidatePath("/app/hoje");
  revalidatePath("/app/publicacoes", "layout");
}

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const confirmarSchema = z.object({
  titulo: z.string().trim().min(2, "Dê um título (mínimo 2 letras).").max(200, "Título muito longo.").optional().or(z.literal("")),
  data: z.string().refine(isISODate, "Informe a data."),
  hora: z.string().regex(HM, "Hora inválida.").optional().or(z.literal("")),
  modalidade: z.string().optional().or(z.literal("")),
  link: z.string().trim().max(500, "Link muito longo.").refine((s) => !s || /^https?:\/\/\S+$/i.test(s), "O link precisa começar com http:// ou https://.").optional(),
  local: z.string().trim().max(300, "Local muito longo.").optional(),
  process_id: z.string().uuid("Processo inválido.").optional().or(z.literal("")),
});
export type ConfirmarAudienciaInput = z.input<typeof confirmarSchema>;

type Linha = {
  id: string; status: string; publication_id: string; process_id: string | null; data: string; hora: string | null;
  tipo: string; modalidade: string | null; link: string | null; local: string | null; partes: string[] | null; trecho: string | null;
};

/**
 * Confirma a audiência sugerida: cria o compromisso (tipo audiência, já confirmado) e marca a sugestão.
 * A pessoa pode ajustar data, hora, modalidade, link e local antes. Audiência precisa de processo:
 * usa o da sugestão, o da publicação ou o escolhido no diálogo; sem nenhum, pede para cadastrar.
 */
export async function confirmarAudienciaSugeridaAction(id: string, input: ConfirmarAudienciaInput): Promise<{ ok: true; eventId: string } | Fail> {
  try {
    if (!z.string().uuid().safeParse(id).success) return fail("Sugestão inválida.");
    const c = await contexto();
    if (!c.ok) return c;
    const { ctx } = c;
    const p = confirmarSchema.safeParse(input ?? {});
    if (!p.success) {
      const issue = p.error.issues[0];
      return fail(issue?.message ?? "Confira os dados da audiência.", issue?.path?.[0] ? String(issue.path[0]) : undefined);
    }
    const d = p.data;
    const sb = ctx.supabase;

    const { data: s, error } = await sb.from("audiencias_sugeridas")
      .select("id, status, publication_id, process_id, data, hora, tipo, modalidade, link, local, partes, trecho")
      .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (error) return fail(semTabela(error) ? SEM_TABELA : "Não foi possível abrir a sugestão.");
    const sug = s as Linha | null;
    if (!sug) return fail("Sugestão não encontrada.");
    if (sug.status === "confirmada") return fail("Esta audiência já foi confirmada na agenda.");

    // ---------- Processo ----------
    const { data: pub } = await sb.from("publications").select("id, process_id, numero_processo_mask")
      .eq("id", sug.publication_id).eq("office_id", ctx.office.id).maybeSingle();
    let processId = d.process_id || sug.process_id || (pub?.process_id as string | null) || null;
    if (processId) {
      const { data: proc } = await sb.from("processes").select("id").eq("id", processId).eq("office_id", ctx.office.id).maybeSingle();
      if (!proc) processId = null;
    }
    if (!processId) {
      return fail("Audiência precisa de um processo. Cadastre o processo desta publicação (ou vincule-o) e confirme de novo.", "process_id");
    }

    // ---------- Reserva a sugestão (evita duas confirmações ao mesmo tempo) ----------
    const agora = new Date().toISOString();
    const reserva = await sb.from("audiencias_sugeridas")
      .update({ status: "confirmada", decidido_por: ctx.user.id, decidido_em: agora, process_id: processId })
      .eq("id", id).eq("office_id", ctx.office.id).in("status", ["sugerida", "descartada"]).select("id");
    if (reserva.error) return fail(semTabela(reserva.error) ? SEM_TABELA : "Não foi possível confirmar agora.");
    if (!reserva.data?.length) return fail("Esta audiência já foi confirmada na agenda.");
    const desfazer = () => sb.from("audiencias_sugeridas")
      .update({ status: sug.status, decidido_por: null, decidido_em: null, process_id: sug.process_id })
      .eq("id", id).eq("office_id", ctx.office.id);

    // ---------- Compromisso ----------
    const hora = d.hora || null;
    const modalidade = d.modalidade && isModalidade(d.modalidade) ? d.modalidade : (isModalidade(sug.modalidade) ? sug.modalidade : null);
    const titulo = (d.titulo || "").trim() || tituloDoCompromisso(sug.tipo, (pub?.numero_processo_mask as string | null) ?? null);
    const partes = (sug.partes ?? []).filter(Boolean).slice(0, 6);
    const descricao = [
      "Audiência lida numa publicação e confirmada na agenda.",
      modalidade ? `Modalidade: ${MODALIDADE_ROTULO[modalidade]}.` : null,
      partes.length ? `Partes: ${partes.join("; ")}.` : null,
      sug.trecho ? `Trecho: "${sug.trecho}"` : null,
    ].filter(Boolean).join("\n").slice(0, 2000);
    const linkFinal = d.link !== undefined ? d.link || null : sug.link;
    const localFinal = d.local !== undefined ? d.local || null : sug.local;
    const base = {
      office_id: ctx.office.id, title: titulo, kind: "audiencia", description: descricao, all_day: !hora,
      starts_at: inicioDoCompromisso(d.data, hora), ends_at: null, process_id: processId,
      assigned_to: ctx.user.id, created_by: ctx.user.id, provisional: false,
    };
    const extras = { location: localFinal, link: linkFinal };
    let ins = await sb.from("events").insert({ ...base, ...extras }).select("id").single();
    if (missingColumn(ins.error)) {
      // Banco sem local/link (ou sem provisional): grava o essencial e põe local/link na descrição
      const { provisional: _p, ...semProv } = base;
      void _p;
      const desc = [descricao, localFinal ? `Local: ${localFinal}` : null, linkFinal ? `Link: ${linkFinal}` : null].filter(Boolean).join("\n").slice(0, 2000);
      ins = await sb.from("events").insert({ ...semProv, description: desc }).select("id").single();
    }
    if (ins.error || !ins.data) {
      await desfazer();
      console.error("[audiencias-sugeridas] confirmar", ins.error?.code, ins.error?.message?.slice(0, 120));
      return fail(ins.error?.code === "42501" ? "Sua função não permite criar compromissos." : "Não foi possível criar o compromisso.");
    }
    const eventId = String(ins.data.id);
    const vinc = await sb.from("audiencias_sugeridas").update({ event_id: eventId, data: d.data, hora })
      .eq("id", id).eq("office_id", ctx.office.id);
    if (vinc.error) console.error("[audiencias-sugeridas] vincular", vinc.error.code);

    await logActivity(ctx.office.id, ctx.user.id, "audiencia.confirmada", "event", eventId, { sugestao: id, publicacao: sug.publication_id });
    revalidar();
    return { ok: true, eventId };
  } catch (e) {
    rethrowNext(e);
    console.error("[audiencias-sugeridas] confirmar", (e as Error).message);
    return fail("Não foi possível confirmar agora.");
  }
}

/** Descarta a sugestão (não é audiência, já está na agenda, foi cancelada…). Pode ser desfeito. */
export async function descartarAudienciaSugeridaAction(id: string): Promise<{ ok: true } | Fail> {
  return decidir(id, "descartada", ["sugerida"], "audiencia.descartada");
}

/** Volta a sugestão descartada para "sugerida". */
export async function restaurarAudienciaSugeridaAction(id: string): Promise<{ ok: true } | Fail> {
  return decidir(id, "sugerida", ["descartada"], "audiencia.restaurada");
}

async function decidir(id: string, para: "sugerida" | "descartada", de: string[], acao: string): Promise<{ ok: true } | Fail> {
  try {
    if (!z.string().uuid().safeParse(id).success) return fail("Sugestão inválida.");
    const c = await contexto();
    if (!c.ok) return c;
    const { ctx } = c;
    const r = await ctx.supabase.from("audiencias_sugeridas")
      .update(para === "descartada" ? { status: para, decidido_por: ctx.user.id, decidido_em: new Date().toISOString() } : { status: para, decidido_por: null, decidido_em: null })
      .eq("id", id).eq("office_id", ctx.office.id).in("status", de).select("id");
    if (r.error) return fail(semTabela(r.error) ? SEM_TABELA : "Não foi possível salvar.");
    if (!r.data?.length) return fail("Esta sugestão já foi decidida. Atualize a página.");
    await logActivity(ctx.office.id, ctx.user.id, acao, "audiencia_sugerida", id, {});
    revalidar();
    return { ok: true };
  } catch (e) {
    rethrowNext(e);
    console.error("[audiencias-sugeridas] decidir", (e as Error).message);
    return fail("Não foi possível salvar.");
  }
}
