"use server";
/**
 * Ações da caixa de Publicações: lida / não lida / sem providência / descartada (com Desfazer),
 * categoria, recálculo com "para quem corre", conferência no tribunal com autor e hora,
 * tarefa a partir da publicação e cadastro do processo com formulário completo.
 * Todas devolvem { ok } e nunca lançam.
 */
import { isRito } from "@/lib/prazos-legais";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { calcularPrazo, ehJuizado, fromISO, regraDobro, toISO } from "@/lib/prazos";
import { META_DIAS_PADRAO } from "@/lib/meta-interna";
import { holidaysFor } from "@/lib/sync";
import { maskCNJ } from "@/lib/cnj";
import { setOnboardingStep } from "@/lib/onboarding";
import { MOTOR_VERSAO, isDobroMotivo, normalizarDobro, type DobroMotivo } from "@/app/app/(shell)/publicacoes/_lib/dobro";
import { isCategoria, type Categoria } from "@/app/app/(shell)/publicacoes/_lib/categorias";
import { confirmDeadline } from "../actions";
import { createTaskV2 } from "./board";
import { can, type Perm } from "@/lib/permissions";
import { AREA_KEYS } from "@/app/app/(shell)/processos/dados";
import { colunaAutoAusente } from "@/lib/prazos-modo";

type Fail = { ok: false; error: string; field?: string };
type R = { ok: true } | Fail;
const fail = (error: string, field?: string): Fail => (field ? { ok: false, error, field } : { ok: false, error });
const uuid = z.string().uuid();

const BLOCKED: Fail = { ok: false, error: "Seu escritório está em modo leitura. Assine um plano para continuar editando." };
const bloqueio = (ctx: { preview?: unknown }): Fail => (ctx.preview ? { ok: false, error: PREVIEW_BLOCKED_MSG } : BLOCKED);
async function ctxWithAccess() {
  const ctx = await requireOffice();
  return { ...ctx, blocked: !officeHasAccess(ctx.office) };
}
type Ctx = Awaited<ReturnType<typeof requireOffice>>;

const isSocio = (ctx: Ctx) => ctx.role === "owner" || ctx.role === "admin";

/** Permissão da função (src/lib/permissions.ts); sócio sempre pode. */
async function pode(ctx: Ctx, perm: Perm) {
  return isSocio(ctx) || (await can(ctx, perm));
}
const SEM_PERMISSAO = "Sua função não permite isso. Peça a um(a) sócio(a).";
/** pub.ver vale também nas ações: quem não vê publicações não mexe nelas. */
const SEM_VER = "Sua função não permite ver publicações. Peça acesso a um(a) sócio(a).";

function metaDias(ctx: Ctx) {
  const n = (ctx.office as unknown as { meta_dias?: number | null }).meta_dias;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 10 ? n : META_DIAS_PADRAO;
}

/** redirect()/notFound() do Next lançam erros com digest "NEXT_...": não podem ser engolidos. */
function rethrowNext(e: unknown) {
  const digest = (e as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
}

/** Executa a ação devolvendo { ok:false } em vez de lançar. */
async function safe<T>(nome: string, fn: () => Promise<T | Fail>): Promise<T | Fail> {
  try {
    return await fn();
  } catch (e) {
    rethrowNext(e);
    console.error(`publicacoes.${nome}`, (e as Error)?.message);
    return fail("Algo deu errado. Tente de novo em instantes.");
  }
}

/** Coluna inexistente (migração ainda não aplicada). */
const missingColumn = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42703" || e.code === "PGRST204" || /column .* does not exist|could not find .* column/i.test(e.message ?? ""));

const isISODate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && toISO(fromISO(s)) === s;

async function belongs(ctx: Ctx, table: "clients" | "publications" | "processes" | "deadlines", id: string) {
  if (!uuid.safeParse(id).success) return false;
  const { data } = await ctx.supabase.from(table).select("id").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  return !!data;
}
async function isMember(ctx: Ctx, userId: string) {
  if (!uuid.safeParse(userId).success) return false;
  const { data } = await ctx.supabase.from("office_members").select("user_id").eq("office_id", ctx.office.id).eq("user_id", userId).maybeSingle();
  return !!data;
}

/** Liga ao processo todas as publicações/prazos/eventos do escritório com o mesmo número. */
async function linkProcess(ctx: Ctx, processId: string, numero: string) {
  const { data: pubs } = await ctx.supabase.from("publications").update({ process_id: processId })
    .eq("office_id", ctx.office.id).eq("numero_processo", numero).select("id");
  const ids = (pubs ?? []).map((p) => p.id);
  if (ids.length) {
    await ctx.supabase.from("deadlines").update({ process_id: processId }).eq("office_id", ctx.office.id).in("publication_id", ids);
    const { data: dls } = await ctx.supabase.from("deadlines").select("id").eq("office_id", ctx.office.id).in("publication_id", ids);
    const dlIds = (dls ?? []).map((d) => d.id);
    if (dlIds.length) await ctx.supabase.from("events").update({ process_id: processId }).eq("office_id", ctx.office.id).in("deadline_id", dlIds);
  }
}

/**
 * Descarta só os prazos "sugeridos" (a confirmar) das publicações e tira os eventos provisórios deles
 * da Agenda. Prazo agendado automaticamente (confirmado, com lembretes; src/lib/prazos-modo.ts) NÃO é
 * tocado: ele só sai por descarte explícito com motivo (Descartar na tela Hoje). Mesma regra de
 * descartarPendentesDaPublicacao em ../actions. Devolve os ids (para o Desfazer).
 */
async function descartarPendentes(ctx: Ctx, publicationIds: string[]): Promise<string[]> {
  if (!publicationIds.length) return [];
  const { data: sug } = await ctx.supabase.from("deadlines").update({ status: "descartado" })
    .eq("office_id", ctx.office.id).in("publication_id", publicationIds).eq("status", "sugerido").select("id");
  const ids = (sug ?? []).map((d) => String(d.id));
  // prazo descartado não pode continuar na Agenda
  if (ids.length) await ctx.supabase.from("events").delete().in("deadline_id", ids).eq("office_id", ctx.office.id);
  return ids;
}

/* ---------- Situação da publicação ---------- */

export type PubStatus = "nova" | "lida" | "arquivada" | "descartada";
const STATUS: PubStatus[] = ["nova", "lida", "arquivada", "descartada"];
const LOG: Record<PubStatus, string> = { nova: "publication.unread", lida: "publication.read", arquivada: "publication.dismissed", descartada: "publication.discarded" };

/**
 * Muda a situação da publicação. "arquivada" (lida, sem providência) e "descartada" descartam os
 * prazos ainda a confirmar e tiram os eventos provisórios da Agenda — devolvidos para o Desfazer.
 */
/** Motivo do descarte: texto livre, até 500 caracteres (vazio = sem motivo). */
function motivoDescarte(v: unknown): string | null {
  const t = typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 500) : "";
  return t || null;
}

export async function marcarPublicacao(id: string, para: PubStatus, motivo?: string | null): Promise<{ ok: true; anterior: PubStatus; prazosDescartados: string[] } | Fail> {
  return safe("marcarPublicacao", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await pode(ctx, "pub.ver"))) return fail(SEM_VER);
    if (!(await pode(ctx, "pub.triar"))) return fail(SEM_PERMISSAO);
    if (!uuid.safeParse(id).success || !STATUS.includes(para)) return fail("Publicação não encontrada.");
    const { data: cur } = await ctx.supabase.from("publications").select("id, status").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!cur) return fail("Publicação não encontrada.");
    const anterior = (STATUS.includes(cur.status as PubStatus) ? cur.status : "nova") as PubStatus;
    // Devolver uma descartada à caixa é decisão (permissão fina "pub.decidir"; sócios sempre podem)
    if (anterior === "descartada" && para !== "descartada" && !(await pode(ctx, "pub.decidir"))) {
      return fail("Sua função não permite reabrir uma publicação descartada. Fale com um(a) sócio(a).");
    }
    const lida = para !== "nova";
    const base = { status: para, read_at: lida ? new Date().toISOString() : null, read_by: lida ? ctx.user.id : null };
    // Motivo do descarte (coluna da migração 20261210000200_1; autor e hora vêm do gatilho). Sem a coluna, descarta sem motivo.
    const razao = para === "descartada" ? motivoDescarte(motivo) : null;
    let { error } = await ctx.supabase.from("publications").update(razao ? { ...base, discard_reason: razao } : base)
      .eq("id", id).eq("office_id", ctx.office.id);
    if (error && razao && missingColumn(error)) {
      ({ error } = await ctx.supabase.from("publications").update(base).eq("id", id).eq("office_id", ctx.office.id));
    }
    if (error) return fail(para === "descartada" ? "Não foi possível descartar agora. Tente de novo mais tarde." : "Não foi possível marcar.");
    let prazosDescartados: string[] = [];
    if (para === "arquivada" || para === "descartada") prazosDescartados = await descartarPendentes(ctx, [id]);
    await logActivity(ctx.office.id, ctx.user.id, LOG[para], "publication", id, { de: anterior, prazos_descartados: prazosDescartados.length, ...(razao ? { motivo: razao } : {}) });
    revalidatePath("/app", "layout");
    return { ok: true as const, anterior, prazosDescartados };
  });
}

/**
 * Lida ou não lida sem mudar a situação (marca à parte, em read_at). Em "Para ler" e "Lidas" a marca
 * acompanha a situação (nova/lida), então usa marcarPublicacao; em "Sem providência" e "Descartadas" só muda read_at.
 */
export async function definirLeitura(id: string, lida: boolean): Promise<{ ok: true; anterior: boolean } | Fail> {
  return safe("definirLeitura", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await pode(ctx, "pub.ver"))) return fail(SEM_VER);
    if (!(await pode(ctx, "pub.triar"))) return fail(SEM_PERMISSAO);
    if (!uuid.safeParse(id).success || typeof lida !== "boolean") return fail("Publicação não encontrada.");
    const { data: cur } = await ctx.supabase.from("publications").select("id, status, read_at").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!cur) return fail("Publicação não encontrada.");
    const anterior = cur.read_at != null;
    const st = String(cur.status);
    const upd = st === "nova" || st === "lida"
      ? { status: lida ? "lida" : "nova", read_at: lida ? new Date().toISOString() : null, read_by: lida ? ctx.user.id : null }
      : { read_at: lida ? new Date().toISOString() : null, read_by: lida ? ctx.user.id : null };
    const { error } = await ctx.supabase.from("publications").update(upd).eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível marcar.");
    await logActivity(ctx.office.id, ctx.user.id, lida ? "publication.read" : "publication.unread", "publication", id, { situacao: st });
    revalidatePath("/app", "layout");
    return { ok: true as const, anterior };
  });
}

/** Desfaz `marcarPublicacao`: volta a situação anterior e reabre os prazos que ela descartou (com o evento provisório). */
export async function desfazerMarcacao(id: string, anterior: PubStatus, prazos: string[] = []): Promise<R> {
  return safe("desfazerMarcacao", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await pode(ctx, "pub.ver"))) return fail(SEM_VER);
    if (!(await pode(ctx, "pub.triar"))) return fail(SEM_PERMISSAO);
    if (!uuid.safeParse(id).success || !STATUS.includes(anterior)) return fail("Não foi possível desfazer.");
    // Tirar de "descartada" é reabrir (pub.decidir), salvo desfazer o próprio descarte logo depois.
    // "*": discarded_by/discarded_at vêm da migração 20261210000200_1; sem elas, só com pub.decidir.
    const { data: cur } = await ctx.supabase.from("publications").select("*").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!cur) return fail("Não foi possível desfazer.");
    const atual = String(cur.status);
    if (atual === "descartada" && anterior !== "descartada" && !(await pode(ctx, "pub.decidir"))) {
      const c = cur as { discarded_by?: unknown; discarded_at?: unknown };
      const em = typeof c.discarded_at === "string" ? Date.parse(c.discarded_at) : NaN;
      const proprioRecente = c.discarded_by === ctx.user.id && Number.isFinite(em) && Date.now() - em < 10 * 60 * 1000;
      if (!proprioRecente) return fail("Sua função não permite reabrir uma publicação descartada. Fale com um(a) sócio(a).");
    }
    const lida = anterior !== "nova";
    // .eq("status", atual): se alguém mudou a situação nesse meio-tempo, não desfaz por cima
    const { data: upd, error } = await ctx.supabase.from("publications")
      .update({ status: anterior, ...(lida ? {} : { read_at: null, read_by: null }) })
      .eq("id", id).eq("office_id", ctx.office.id).eq("status", atual).select("id");
    if (error || !upd?.length) return fail("Não foi possível desfazer.");
    // A marcação só descarta "sugeridos", então o Desfazer só reabre como "sugerido" (com evento provisório).
    // Prazo agendado automaticamente (auto_agendado = true) nunca é reaberto aqui: se foi descartado, foi pelo
    // Descartar da tela Hoje, com motivo. Sem a coluna (migração 20261217000100_1 pendente), não há automáticos.
    let ids = (Array.isArray(prazos) ? prazos : []).filter((p) => uuid.safeParse(p).success).slice(0, 20);
    if (ids.length) {
      const ra = await ctx.supabase.from("deadlines").select("id")
        .in("id", ids).eq("office_id", ctx.office.id).eq("auto_agendado", true);
      if (ra.error && !colunaAutoAusente(ra.error)) {
        // Sem saber quais são automáticos, não reabre nenhum (a situação da publicação já voltou).
        console.error("publicacoes.desfazerMarcacao", ra.error.message);
        ids = [];
      } else {
        const autos = new Set((ra.error ? [] : ra.data ?? []).map((d) => String(d.id)));
        ids = ids.filter((d) => !autos.has(d));
      }
    }
    if (ids.length) {
      const { data: reabertos } = await ctx.supabase.from("deadlines").update({ status: "sugerido" })
        .in("id", ids).eq("publication_id", id).eq("office_id", ctx.office.id).eq("status", "descartado")
        .select("id, title, data_fim, process_id");
      const evs = (reabertos ?? []).filter((d) => d.data_fim).map((d) => ({
        office_id: ctx.office.id, title: `Prazo: ${d.title}`, kind: "prazo", starts_at: `${String(d.data_fim).slice(0, 10)}T12:00:00-03:00`,
        all_day: true, provisional: true, deadline_id: d.id, process_id: d.process_id, created_by: ctx.user.id,
      }));
      if (evs.length) await ctx.supabase.from("events").insert(evs);
    }
    await logActivity(ctx.office.id, ctx.user.id, "publication.undo", "publication", id, { para: anterior, prazos_reabertos: ids.length });
    revalidatePath("/app", "layout");
    return { ok: true as const };
  });
}

/** Muda a categoria (Leia e decida, Só ciência…). `null` limpa. */
export async function definirCategoria(id: string, categoria: Categoria | null): Promise<R> {
  return safe("definirCategoria", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await pode(ctx, "pub.ver"))) return fail(SEM_VER);
    if (!uuid.safeParse(id).success) return fail("Publicação não encontrada.");
    if (categoria !== null && !isCategoria(categoria)) return fail("Categoria inválida.", "categoria");
    if (!(await pode(ctx, "pub.triar"))) return fail(SEM_PERMISSAO);
    const { data: upd, error } = await ctx.supabase.from("publications").update({ categoria })
      .eq("id", id).eq("office_id", ctx.office.id).select("id");
    // 23514: categoria nova (sentença, despacho…) antes da migração 20261208000300_1 ampliar o check
    if (error) return fail(missingColumn(error) ? "Categorias ainda não estão disponíveis. Tente mais tarde."
      : error.code === "23514" ? "Esta categoria ainda não está disponível. Escolha outra por enquanto." : "Não foi possível salvar.");
    if (!upd?.length) return fail("Publicação não encontrada.");
    await logActivity(ctx.office.id, ctx.user.id, "publication.categoria", "publication", id, { categoria });
    revalidatePath("/app/publicacoes", "layout");
    return { ok: true as const };
  });
}

/* ---------- Prazo ---------- */

/**
 * Recalcula o prazo com nº de dias, contagem e "para quem corre" (item 35).
 * `dobro: null` mantém o em_dobro atual (prazo marcado em dobro sem motivo).
 * A data sai sempre do motor determinístico (calcularPrazo). Mudou a data → desfaz o "conferido no tribunal".
 */
export async function recalcularPrazo(id: string, input: { dias: number; contagem: "uteis" | "corridos"; dobro: DobroMotivo | null }): Promise<{ ok: true; dataFim: string } | Fail> {
  return safe("recalcularPrazo", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await pode(ctx, "pub.ver"))) return fail(SEM_VER);
    if (!uuid.safeParse(id).success) return fail("Prazo não encontrado.");
    const p = z.object({
      dias: z.number().int().min(1).max(365),
      contagem: z.enum(["uteis", "corridos"]),
      dobro: z.string().nullable(),
    }).safeParse(input);
    if (!p.success) return fail("Informe de 1 a 365 dias e a forma de contagem.", "dias");
    if (p.data.dobro !== null && !isDobroMotivo(p.data.dobro)) return fail("Escolha para quem o prazo corre.", "dobro");
    const dobro = p.data.dobro as DobroMotivo | null;

    const { data: d } = await ctx.supabase.from("deadlines")
      .select("id, status, data_fim, em_dobro, explanation, publications(data_disponibilizacao, tribunal, classe, orgao)")
      .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (!d) return fail("Prazo não encontrado.");
    const status = String(d.status);
    if (status === "cancelado") return fail("Este prazo foi cancelado no DJEN e não pode ser recalculado.");
    if (status === "descartado") return fail("Este prazo foi descartado. Não dá para recalcular.");
    if (status === "cumprido") return fail("Este prazo já foi cumprido. Reabra a tarefa antes de recalcular.");
    if (status !== "sugerido" && status !== "confirmado") return fail("Este prazo não pode ser recalculado.");
    // Prazo confirmado: só quem ajusta a contagem. Prazo a confirmar: quem ajusta ou quem faz a triagem
    // (pub.triar). Quem só vê publicações (Financeiro, Secretaria) não move a data fatal.
    const podeAjustar = await pode(ctx, "prazo.ajustar");
    if (status === "confirmado" && !podeAjustar) return fail("Sua função não altera prazo já confirmado.");
    if (status === "sugerido" && !podeAjustar && !(await pode(ctx, "pub.triar"))) return fail("Sua função não ajusta a contagem do prazo.");
    const pub = d.publications as unknown as { data_disponibilizacao: string; tribunal: string | null; classe: string | null; orgao: string | null } | null;
    if (!pub?.data_disponibilizacao) return fail("Prazo sem publicação de origem. Ajuste a data pela Agenda.");

    const exp = (d.explanation && typeof d.explanation === "object" && !Array.isArray(d.explanation) ? d.explanation : {}) as Record<string, unknown>;
    // Mesma regra do sync: processo eletrônico (DJEN) e exceção dos Juizados
    // Rito e réu preso gravados pela leitura (sync): o dobro do penal/ECA/CLT e a suspensão do CPP 798-A seguem valendo
    const rito = isRito(exp.rito) ? exp.rito : undefined;
    const regra = dobro ? regraDobro(dobro, { autosEletronicos: true, juizado: ehJuizado(pub.classe, pub.orgao), rito }) : null;
    const emDobro = regra ? regra.emDobro : !!d.em_dobro;
    const calc = calcularPrazo({
      dataDisponibilizacao: String(pub.data_disponibilizacao).slice(0, 10), dias: p.data.dias, contagem: p.data.contagem,
      emDobro, holidays: await holidaysFor(pub.tribunal), metaDiasUteis: metaDias(ctx), reuPreso: exp.reu_preso === true,
    });
    const mudouData = String(d.data_fim ?? "").slice(0, 10) !== calc.dataFim;
    const motivo = dobro ?? normalizarDobro(exp.dobro_motivo) ?? null;
    const base = {
      prazo_dias: p.data.dias, contagem: p.data.contagem, em_dobro: emDobro,
      data_inicio: calc.dataInicio, data_fim: calc.dataFim, meta_interna: calc.metaInterna,
      explanation: {
        ...exp, steps: calc.steps, resumo: calc.resumo, avisos: regra?.aviso ? [regra.aviso, ...calc.avisos] : calc.avisos,
        trecho: typeof exp.trecho === "string" ? exp.trecho : null,
        publicacao: calc.dataPublicacao, versao: MOTOR_VERSAO, calculado_em: new Date().toISOString(),
        dobro_motivo: motivo, dobro_fundamento: regra ? regra.fundamento : (exp.dobro_fundamento ?? null),
        tribunal: pub.tribunal ?? null, meta_dias: metaDias(ctx),
      },
      ...(mudouData ? { conferido_tribunal: false } : {}),
    };
    // conferido_tribunal = false: o gatilho da migração limpa também quem conferiu e quando
    let res = await ctx.supabase.from("deadlines").update({ ...base, ...(dobro ? { dobro_motivo: dobro } : {}) })
      .eq("id", id).eq("office_id", ctx.office.id).in("status", ["sugerido", "confirmado"]).select("id");
    if (res.error && missingColumn(res.error)) {
      res = await ctx.supabase.from("deadlines").update(base).eq("id", id).eq("office_id", ctx.office.id).in("status", ["sugerido", "confirmado"]).select("id");
    }
    if (res.error) return fail("Não foi possível recalcular.");
    if (!res.data?.length) return fail("O prazo mudou de situação enquanto você editava. Atualize a página.");
    await ctx.supabase.from("events").update({ starts_at: `${calc.dataFim}T12:00:00-03:00` }).eq("deadline_id", id).eq("office_id", ctx.office.id);
    await ctx.supabase.from("tasks").update({ due_date: calc.dataFim }).eq("deadline_id", id).eq("office_id", ctx.office.id).neq("col", "feito");
    await logActivity(ctx.office.id, ctx.user.id, "deadline.recalculated", "deadline", id, { dias: p.data.dias, contagem: p.data.contagem, dobro: motivo, em_dobro: emDobro, de: d.data_fim ?? null, para: calc.dataFim });
    revalidatePath("/app", "layout");
    return { ok: true as const, dataFim: calc.dataFim };
  });
}

/**
 * "Conferi no sistema do tribunal". Quem e quando ficam em conferido_tribunal_por/_em,
 * preenchidos pelo gatilho do banco com o usuário logado (migração 20261206000003).
 */
export async function marcarConferido(id: string, value: boolean): Promise<{ ok: true; em: string | null } | Fail> {
  return safe("marcarConferido", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await pode(ctx, "pub.ver"))) return fail(SEM_VER);
    if (!(await pode(ctx, "pub.decidir"))) return fail("Sua função não permite marcar a conferência no tribunal. Fale com um(a) sócio(a).");
    if (!uuid.safeParse(id).success) return fail("Prazo não encontrado.");
    const { data: upd, error } = await ctx.supabase.from("deadlines").update({ conferido_tribunal: !!value })
      .eq("id", id).eq("office_id", ctx.office.id).in("status", ["sugerido", "confirmado"]).select("id");
    if (error) return fail("Não foi possível salvar.");
    if (!upd?.length) return fail("Prazo não encontrado ou já encerrado.");
    let em: string | null = null;
    if (value) {
      const r = await ctx.supabase.from("deadlines").select("conferido_tribunal_em").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
      em = !r.error && typeof r.data?.conferido_tribunal_em === "string" ? r.data.conferido_tribunal_em : new Date().toISOString();
    }
    await logActivity(ctx.office.id, ctx.user.id, value ? "deadline.conferido" : "deadline.conferido_desfeito", "deadline", id);
    revalidatePath("/app", "layout");
    return { ok: true as const, em };
  });
}

/**
 * Segunda conferência no tribunal (por outra pessoa). Quem marca precisa de "prazo.confirmar" e não pode ser
 * quem confirmou o prazo nem quem fez a 1ª conferência. Autor e hora: gatilho do banco (20261208000300_1),
 * que também desfaz a 2ª conferência quando a 1ª cai ou a data fatal muda.
 */
export async function marcarSegundaConferencia(id: string, value: boolean): Promise<{ ok: true; em: string | null } | Fail> {
  return safe("marcarSegundaConferencia", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await pode(ctx, "pub.ver"))) return fail(SEM_VER);
    if (!uuid.safeParse(id).success || typeof value !== "boolean") return fail("Prazo não encontrado.");
    if (!(await pode(ctx, "prazo.confirmar"))) return fail("Sua função não confere prazos. Quem tem a permissão \"Confirmar prazo\" faz a segunda conferência.");
    const { data: d, error: e1 } = await ctx.supabase.from("deadlines")
      .select("id, status, confirmed_by, conferido_tribunal, conferido_tribunal_por, segunda_conferencia_por")
      .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    if (e1) return fail(missingColumn(e1) ? "A segunda conferência ainda não está disponível. Tente mais tarde." : "Não foi possível salvar.");
    if (!d) return fail("Prazo não encontrado.");
    if (d.status !== "sugerido" && d.status !== "confirmado") return fail("Este prazo já foi encerrado.");
    if (value) {
      if (!d.conferido_tribunal) return fail("Falta a primeira conferência no tribunal.");
      if (d.confirmed_by === ctx.user.id || d.conferido_tribunal_por === ctx.user.id) return fail("A segunda conferência precisa ser de outra pessoa da equipe.");
      if (d.segunda_conferencia_por) {
        if (d.segunda_conferencia_por !== ctx.user.id) return fail("Outra pessoa já fez a segunda conferência. Atualize a página.");
        return { ok: true as const, em: null };
      }
    } else if (d.segunda_conferencia_por && d.segunda_conferencia_por !== ctx.user.id && !isSocio(ctx)) {
      return fail("Só quem fez a segunda conferência (ou um(a) sócio(a)) pode desfazê-la.");
    }
    const { data: upd, error } = await ctx.supabase.from("deadlines")
      .update(value ? { segunda_conferencia_por: ctx.user.id } : { segunda_conferencia_por: null, segunda_conferencia_em: null })
      .eq("id", id).eq("office_id", ctx.office.id).in("status", ["sugerido", "confirmado"]).select("segunda_conferencia_em");
    if (error) {
      if (missingColumn(error)) return fail("A segunda conferência ainda não está disponível. Tente mais tarde.");
      if (error.code === "23514" || error.code === "42501") return fail(error.message.slice(0, 200));
      return fail("Não foi possível salvar.");
    }
    if (!upd?.length) return fail("Prazo não encontrado ou já encerrado.");
    const em = value ? ((upd[0] as { segunda_conferencia_em?: string | null }).segunda_conferencia_em ?? new Date().toISOString()) : null;
    await logActivity(ctx.office.id, ctx.user.id, value ? "deadline.segunda_conferencia" : "deadline.segunda_conferencia_desfeita", "deadline", id);
    revalidatePath("/app", "layout");
    return { ok: true as const, em };
  });
}

/* ---------- Ações em lote na caixa ---------- */

const LOTE_MAX = 100;

/**
 * Muda a situação de várias publicações de uma vez (lida, não lida, sem providência, descartada).
 * Lida/não lida em arquivada ou descartada mexe só na marca de leitura: a publicação não volta à caixa.
 * Mesmas regras de `marcarPublicacao`: sem providência e descartada tiram da Agenda os prazos ainda a confirmar.
 * Devolve quantas mudaram. Um registro no histórico por lote, com os ids.
 */
export async function marcarPublicacoesEmLote(ids: string[], para: PubStatus, motivo?: string | null): Promise<{ ok: true; alteradas: number; prazosDescartados: number; descartadasMantidas: number } | Fail> {
  return safe("marcarPublicacoesEmLote", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await pode(ctx, "pub.ver"))) return fail(SEM_VER);
    if (!(await pode(ctx, "pub.triar"))) return fail(SEM_PERMISSAO);
    const p = z.object({
      ids: z.array(uuid).min(1, "Selecione ao menos uma publicação.").max(LOTE_MAX, `Selecione até ${LOTE_MAX} publicações por vez.`),
      para: z.enum(["nova", "lida", "arquivada", "descartada"]),
    }).safeParse({ ids: Array.isArray(ids) ? [...new Set(ids)] : ids, para });
    if (!p.success) return fail(p.error.issues[0]?.message ?? "Seleção inválida.");
    const lista = p.data.ids;
    // Lida/não lida só troca a situação de quem está na caixa; fora dela muda só a marca de leitura (como definirLeitura)
    const soLeitura = para === "lida" || para === "nova";
    // Tirar de "descartada" é reabrir (pub.decidir, como em marcarPublicacao): sem ela, as descartadas ficam como estão
    const semDecidir = para === "arquivada" && !(await pode(ctx, "pub.decidir"));
    let descartadasMantidas = 0;
    if (semDecidir) {
      const { data: desc } = await ctx.supabase.from("publications").select("id")
        .eq("office_id", ctx.office.id).in("id", lista).eq("status", "descartada");
      descartadasMantidas = (desc ?? []).length;
      if (descartadasMantidas && descartadasMantidas === lista.length) {
        return fail("Sua função não permite reabrir publicações descartadas. Fale com um(a) sócio(a).");
      }
    }
    const lida = para !== "nova";
    // Só as que mudam de situação (o resto já está como pedido)
    const base = { status: para, read_at: lida ? new Date().toISOString() : null, read_by: lida ? ctx.user.id : null };
    const razao = para === "descartada" ? motivoDescarte(motivo) : null;
    const upd1 = (row: Record<string, unknown>) => {
      let q = ctx.supabase.from("publications").update(row)
        .eq("office_id", ctx.office.id).in("id", lista).neq("status", para);
      if (soLeitura) q = q.in("status", ["nova", "lida"]);
      if (semDecidir) q = q.neq("status", "descartada");
      return q.select("id");
    };
    let { data: upd, error } = await upd1(razao ? { ...base, discard_reason: razao } : base);
    if (error && razao && missingColumn(error)) ({ data: upd, error } = await upd1(base));
    if (error) return fail("Não foi possível alterar as publicações agora.");
    const alteradas = (upd ?? []).map((r) => String(r.id));
    if (soLeitura) {
      const q2 = ctx.supabase.from("publications").update({ read_at: base.read_at, read_by: base.read_by })
        .eq("office_id", ctx.office.id).in("id", lista).in("status", ["arquivada", "descartada"]);
      const { data: marcadas } = await (lida ? q2.is("read_at", null) : q2.not("read_at", "is", null)).select("id");
      alteradas.push(...(marcadas ?? []).map((r) => String(r.id)));
    }
    let prazosDescartados = 0;
    if ((para === "arquivada" || para === "descartada") && alteradas.length) {
      prazosDescartados = (await descartarPendentes(ctx, alteradas)).length;
    }
    await logActivity(ctx.office.id, ctx.user.id, `${LOG[para]}.lote`, "publication", undefined, {
      para, pedidas: lista.length, alteradas: alteradas.length, prazos_descartados: prazosDescartados, ids: alteradas, ...(descartadasMantidas ? { descartadas_mantidas: descartadasMantidas } : {}), ...(razao ? { motivo: razao } : {}),
    });
    revalidatePath("/app", "layout");
    return { ok: true as const, alteradas: alteradas.length, prazosDescartados, descartadasMantidas };
  });
}

/* ---------- Tarefa a partir da publicação ---------- */

export type TarefaPubInput = {
  title: string;
  due_date?: string | null;
  assigned_to?: string | null;
  /** Tipo do Board (peca, diligencia, …); vazio = sem tipo */
  tipo?: string | null;
  description?: string | null;
  /** "alta" liga a prioridade alta; o resto fica normal */
  priority?: string | null;
  labels?: string[];
  new_labels?: string[];
  apoio_id?: string | null;
  /** Apoio: até 5 pessoas (Board, coluna apoio_ids). Quando vem, vale no lugar de apoio_id. */
  apoio_ids?: string[];
  requested_by?: string | null;
  checklist?: string | null;
  recorrencia?: string | null;
  /** Ligada a: processo e cliente (opcionais). `undefined` = o processo da publicação. */
  process_id?: string | null;
  client_id?: string | null;
  /** Ligada a: a publicação (chip removível). Padrão: sim. */
  vincular_publicacao?: boolean;
};

/**
 * Nova tarefa a partir da publicação (ou do processo, na gaveta). Usa a mesma validação do Board (createTaskV2:
 * tipo, detalhes, prioridade, etiquetas, apoio, quem pediu, checklist e repetição) e liga a tarefa à publicação
 * (tasks.publication_id, migração 20261210000200_1; sem a coluna, fica só o link nos detalhes).
 * `pubId` vazio: tarefa só do processo (gaveta do processo).
 */
export async function criarTarefaDaPublicacao(pubId: string | null, input: TarefaPubInput): Promise<{ ok: true; id: string } | Fail> {
  return safe("criarTarefaDaPublicacao", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await pode(ctx, "pub.ver"))) return fail(SEM_VER);
    if (pubId && !uuid.safeParse(pubId).success) return fail("Publicação não encontrada.");
    if (!(await pode(ctx, "tarefa.editar"))) return fail(SEM_PERMISSAO);
    const title = String(input?.title ?? "").trim();
    if (title.length < 2) return fail("Diga o que precisa ser feito.", "title");
    if (title.length > 200) return fail("Título muito longo (até 200 letras).", "title");
    const due = String(input?.due_date ?? "").trim();
    if (due && !isISODate(due)) return fail("Data inválida.", "due_date");
    const who = input?.assigned_to && (await isMember(ctx, input.assigned_to)) ? input.assigned_to : ctx.user.id;

    let pub: { id: string; process_id: string | null; numero_processo_mask: string | null } | null = null;
    if (pubId) {
      const { data } = await ctx.supabase.from("publications").select("id, process_id, numero_processo_mask")
        .eq("id", pubId).eq("office_id", ctx.office.id).maybeSingle();
      if (!data) return fail("Publicação não encontrada.");
      pub = { id: String(data.id), process_id: (data.process_id as string | null) ?? null, numero_processo_mask: (data.numero_processo_mask as string | null) ?? null };
    }
    const vincular = !!pub && input?.vincular_publicacao !== false;
    const processId = input?.process_id === undefined ? (pub?.process_id ?? "") : String(input.process_id ?? "");
    if (processId && !(await belongs(ctx, "processes", processId))) return fail("Processo inválido.", "process_id");
    const clientId = String(input?.client_id ?? "");
    if (clientId && !(await belongs(ctx, "clients", clientId))) return fail("Cliente inválido.", "client_id");

    let detalhes = String(input?.description ?? "").trim();
    if (detalhes.length > 4000) return fail("Detalhes com até 4.000 caracteres.", "description");
    if (vincular && pub) {
      const ref = `Publicação${pub.numero_processo_mask ? ` do processo ${pub.numero_processo_mask}` : ""}: /app/publicacoes/${pub.id}`;
      if (detalhes.length + ref.length + 2 <= 4000) detalhes = detalhes ? `${detalhes}\n\n${ref}` : ref;
    }

    const fd = new FormData();
    const put = (k: string, v: unknown) => { const t = typeof v === "string" ? v.trim() : ""; if (t) fd.set(k, t); };
    put("title", title); put("due_date", due); put("assigned_to", who); put("description", detalhes);
    put("tipo", input?.tipo ?? ""); put("priority", input?.priority === "alta" ? "alta" : "normal");
    const apoios = (Array.isArray(input?.apoio_ids) ? input.apoio_ids : [])
      .filter((x): x is string => typeof x === "string" && uuid.safeParse(x).success).slice(0, 10);
    if (apoios.length) for (const a of apoios) fd.append("apoio_ids", a);
    else put("apoio_id", input?.apoio_id ?? "");
    put("requested_by", input?.requested_by || ctx.user.id);
    put("checklist", input?.checklist ?? ""); put("recorrencia", input?.recorrencia ?? "");
    put("process_id", processId); put("client_id", clientId);
    for (const l of (Array.isArray(input?.labels) ? input.labels : []).slice(0, 10)) if (typeof l === "string" && uuid.safeParse(l).success) fd.append("labels", l);
    for (const n of (Array.isArray(input?.new_labels) ? input.new_labels : []).slice(0, 10)) if (typeof n === "string" && n.trim()) fd.append("new_label", n.trim().slice(0, 30));

    const r = await createTaskV2(fd);
    if (!r.ok) return r;
    if (vincular && pub) {
      const { error } = await ctx.supabase.from("tasks").update({ publication_id: pub.id }).eq("id", r.id).eq("office_id", ctx.office.id);
      if (error && !missingColumn(error)) console.error("publicacoes.tarefa.publication_id", error.message);
      await logActivity(ctx.office.id, ctx.user.id, "task.from_publication", "task", r.id, { publication_id: pub.id });
    }
    revalidatePath("/app/board");
    return { ok: true as const, id: r.id };
  });
}

export type OpcoesTarefa = {
  processos: { id: string; nome: string }[];
  clientes: { id: string; nome: string }[];
  etiquetas: { id: string; nome: string; cor: string }[];
  modelos: { id: string; nome: string; passos: string[] }[];
};

/** Listas do formulário de tarefa (carregadas só quando o formulário abre). Nunca lança: em erro, listas vazias. */
export async function opcoesTarefa(): Promise<{ ok: true; opcoes: OpcoesTarefa } | Fail> {
  return safe("opcoesTarefa", async () => {
    const ctx = await requireOffice();
    if (!(await pode(ctx, "pub.ver"))) return fail(SEM_VER);
    const sb = ctx.supabase, office = ctx.office.id;
    const verCliente = await pode(ctx, "cliente.ver");
    const [pr, cl, lb, md] = await Promise.all([
      sb.from("processes").select("id, numero_mask, numero, clients(name)").eq("office_id", office).order("created_at", { ascending: false }).limit(500),
      verCliente ? sb.from("clients").select("id, name").eq("office_id", office).order("name").limit(1000) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
      sb.from("task_labels").select("id, name, color, archived_at").eq("office_id", office).order("name").limit(500),
      sb.from("checklist_templates").select("id, name, steps, archived_at").eq("office_id", office).order("name").limit(200),
    ]);
    const processos = ((pr.data ?? []) as unknown as { id: string; numero_mask: string | null; numero: string | null; clients: { name?: string | null } | null }[])
      .map((p) => ({ id: String(p.id), nome: `${p.numero_mask ?? p.numero ?? "Processo"}${verCliente && p.clients?.name ? ` · ${p.clients.name}` : ""}` }));
    const clientes = ((cl.data ?? []) as { id: string; name: string }[]).map((c) => ({ id: String(c.id), nome: String(c.name) }));
    const etiquetas = ((lb.data ?? []) as { id: string; name: string; color: string | null; archived_at: string | null }[])
      .filter((l) => !l.archived_at).map((l) => ({ id: String(l.id), nome: String(l.name), cor: String(l.color ?? "slate") }));
    const modelos = ((md.data ?? []) as { id: string; name: string; steps: unknown; archived_at: string | null }[])
      .filter((m) => !m.archived_at).map((m) => ({ id: String(m.id), nome: String(m.name), passos: Array.isArray(m.steps) ? (m.steps as unknown[]).map(String) : [] }));
    return { ok: true as const, opcoes: { processos, clientes, etiquetas, modelos } };
  });
}


/* ---------- Cadastro do processo pela publicação (item 94) ---------- */

/**
 * Cadastra o processo da publicação com o formulário completo (tribunal, classe, órgão, área,
 * cliente existente ou novo, polo, responsável, observações). Se já existir processo com o número,
 * só liga as publicações a ele. Com `confirmar=1` e `deadline_id`, confirma o prazo na mesma ação (só sócio).
 */
export async function cadastrarProcessoDaPublicacao(pubId: string, form: FormData): Promise<{ ok: true; processId: string; jaExistia: boolean; confirmado: boolean; aviso?: string } | Fail> {
  return safe("cadastrarProcessoDaPublicacao", async () => {
    const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
    if (!(await pode(ctx, "pub.ver"))) return fail(SEM_VER);
    if (!uuid.safeParse(pubId).success) return fail("Publicação não encontrada.");
    if (!(await pode(ctx, "processo.criar"))) return fail(SEM_PERMISSAO);
    const g = (k: string) => { const v = form.get(k); return typeof v === "string" ? v.trim() : ""; };
    const p = z.object({
      tribunal: z.string().max(20, "Sigla muito longa."),
      classe: z.string().max(120, "Classe muito longa."),
      orgao: z.string().max(200, "Órgão muito longo."),
      // Só as chaves de processos/dados.ts AREAS (processes_area_check); vazio = escolher depois.
      area: z.string().refine((a) => a === "" || (AREA_KEYS as readonly string[]).includes(a), { message: "Escolha uma área da lista." }),
      client_id: z.string(),
      client_name: z.string().max(160, "Nome muito longo."),
      polo: z.enum(["", "ativo", "passivo", "terceiro"], { errorMap: () => ({ message: "Escolha o polo." }) }),
      responsible_id: z.string(),
      notes: z.string().max(4000, "Observações muito longas."),
      deadline_id: z.string(),
      confirmar: z.string(),
    }).safeParse({
      tribunal: g("tribunal"), classe: g("classe"), orgao: g("orgao"), area: g("area"), client_id: g("client_id"),
      client_name: g("client_name"), polo: g("polo"), responsible_id: g("responsible_id"), notes: g("notes"),
      deadline_id: g("deadline_id"), confirmar: g("confirmar"),
    });
    if (!p.success) {
      const i = p.error.issues[0];
      return fail(i?.message ?? "Confira os dados.", i?.path?.[0] != null ? String(i.path[0]) : undefined);
    }
    const v = p.data;
    if (v.tribunal && !/^[A-Za-z0-9-]{2,20}$/.test(v.tribunal)) return fail("Use a sigla do tribunal (ex.: TJSP).", "tribunal");

    const { data: pub } = await ctx.supabase.from("publications").select("numero_processo, numero_processo_mask, tribunal, classe, orgao")
      .eq("id", pubId).eq("office_id", ctx.office.id).maybeSingle();
    if (!pub) return fail("Publicação não encontrada.");
    const numero = String(pub.numero_processo ?? "").replace(/\D/g, "");
    if (!numero) return fail("Publicação sem número de processo.");

    // Já cadastrado (por outra pessoa, ou em outra aba): só liga.
    const { data: existente } = await ctx.supabase.from("processes").select("id").eq("office_id", ctx.office.id).eq("numero", numero).maybeSingle();
    let processId: string;
    let jaExistia = false;
    if (existente) {
      processId = String(existente.id);
      jaExistia = true;
    } else {
      // Cliente: existente (do escritório) ou novo, só com o nome
      let clientId: string | null = null;
      if (v.client_id) {
        if (!(await belongs(ctx, "clients", v.client_id))) return fail("Cliente inválido.", "client_id");
        clientId = v.client_id;
      } else if (v.client_name) {
        if (v.client_name.length < 2) return fail("Informe o nome do cliente (mínimo 2 letras).", "client_name");
        if (!(await pode(ctx, "cliente.editar"))) return fail("Sua função não cadastra clientes. Escolha um cliente existente ou deixe para depois.", "client_name");
        const { data: c, error: cErr } = await ctx.supabase.from("clients").insert({ office_id: ctx.office.id, name: v.client_name, created_by: ctx.user.id }).select("id").single();
        if (cErr || !c) return fail("Não foi possível cadastrar o cliente.", "client_name");
        clientId = String(c.id);
        await logActivity(ctx.office.id, ctx.user.id, "client.created", "client", clientId, { from: "publication" });
      }
      const responsible = v.responsible_id && (await isMember(ctx, v.responsible_id)) ? v.responsible_id : ctx.user.id;
      const row = {
        office_id: ctx.office.id, numero, numero_mask: pub.numero_processo_mask || maskCNJ(numero),
        tribunal: (v.tribunal || pub.tribunal || "").toUpperCase() || null,
        classe: v.classe || pub.classe || null, orgao: v.orgao || pub.orgao || null,
        client_id: clientId, polo: v.polo || null, notes: v.notes || null, responsible_id: responsible,
      };
      let ins = await ctx.supabase.from("processes").insert({ ...row, area: v.area || null }).select("id").single();
      // Sem a coluna area, ou área nova ("imobiliario") recusada pelo check antigo (migração 20261208000500_1 pendente): cadastra sem a área.
      if (ins.error && (missingColumn(ins.error) || (ins.error.code === "23514" && /area/i.test(ins.error.message ?? "")))) {
        ins = await ctx.supabase.from("processes").insert(row).select("id").single();
      }
      if (ins.error?.code === "23505") {
        const { data: again } = await ctx.supabase.from("processes").select("id").eq("office_id", ctx.office.id).eq("numero", numero).maybeSingle();
        if (!again) return fail("Não foi possível cadastrar o processo.");
        processId = String(again.id);
        jaExistia = true;
      } else if (ins.error || !ins.data) {
        return fail("Não foi possível cadastrar o processo.");
      } else {
        processId = String(ins.data.id);
        await logActivity(ctx.office.id, ctx.user.id, "process.created", "process", processId, { from: "publication", publication_id: pubId });
        await setOnboardingStep(ctx.office.id, "processos");
      }
    }
    await linkProcess(ctx, processId, numero);

    let confirmado = false;
    let aviso: string | undefined;
    if (v.confirmar === "1" && v.deadline_id) {
      if (!(await pode(ctx, "prazo.confirmar"))) aviso = "Processo cadastrado. Sua função não confirma prazos: o prazo fica aguardando confirmação de quem tem essa permissão.";
      else if (!(await belongs(ctx, "deadlines", v.deadline_id))) aviso = "Processo cadastrado, mas o prazo não foi encontrado.";
      else {
        const who = v.responsible_id && (await isMember(ctx, v.responsible_id)) ? v.responsible_id : undefined;
        const r = await confirmDeadline(v.deadline_id, who);
        if (r.ok) confirmado = true;
        else aviso = `Processo cadastrado, mas o prazo não foi confirmado: ${r.error}`;
      }
    }
    revalidatePath("/app", "layout");
    return { ok: true as const, processId, jaExistia, confirmado, ...(aviso ? { aviso } : {}) };
  });
}
