"use server";
/**
 * Ações de Escritório › Regras da caixa (feature 2.2): criar, editar, ligar/desligar, mudar a ordem,
 * excluir, testar (últimos 30 dias) e aplicar às publicações "Para ler".
 * Permissão "caixa.regras" (sócios por padrão). Todas devolvem { ok } e nunca lançam.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { can } from "@/lib/permissions";
import {
  LIMITE_REGRAS, TAM_NOME, lerAcoes, lerCondicoes, validarRegra, semCondicao,
  type AcoesRegra, type CondicoesRegra,
} from "@/lib/regras-caixa";
import {
  aplicarRegrasAsPendentes, semMigracao, testarCondicoes, type ResumoAplicacao, type ResultadoTeste,
} from "@/lib/regras-caixa-servidor";

type Fail = { ok: false; error: string; field?: string };
type R = { ok: true } | Fail;
const fail = (error: string, field?: string): Fail => (field ? { ok: false, error, field } : { ok: false, error });
const uuid = z.string().uuid();

const BLOCKED: Fail = { ok: false, error: "Seu escritório está em modo leitura. Assine um plano para continuar editando." };
const bloqueio = (ctx: { preview?: unknown }): Fail => (ctx.preview ? { ok: false, error: PREVIEW_BLOCKED_MSG } : BLOCKED);
const SEM_PERMISSAO = "Sua função não permite mexer nas regras da caixa. Fale com um(a) sócio(a).";
const SEM_TABELA = "As regras da caixa ainda não estão disponíveis neste escritório. Tente de novo mais tarde.";
type Ctx = Awaited<ReturnType<typeof requireOffice>>;

function rethrowNext(e: unknown) {
  const digest = (e as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
}
async function safe<T>(nome: string, fn: () => Promise<T | Fail>): Promise<T | Fail> {
  try {
    return await fn();
  } catch (e) {
    rethrowNext(e);
    console.error(`regras-caixa.${nome}`, (e as Error)?.message?.slice(0, 160));
    return fail("Algo deu errado. Tente de novo em instantes.");
  }
}

/** Sessão com a permissão de regras; `escrever` também exige escritório liberado e fora do "ver como função". */
async function ctxRegras(escrever: boolean): Promise<Ctx | Fail> {
  const ctx = await requireOffice();
  if (escrever && (ctx.preview || !officeHasAccess(ctx.office))) return bloqueio(ctx);
  if (!(await can(ctx, "caixa.regras"))) return fail(SEM_PERMISSAO);
  return ctx;
}
const ehFalha = (x: unknown): x is Fail => !!x && typeof x === "object" && (x as Fail).ok === false;

/** Mantém só os ids que são deste escritório (OABs, clientes, processos, responsável). */
async function limparReferencias(ctx: Ctx, c: CondicoesRegra, a: AcoesRegra): Promise<{ condicoes: CondicoesRegra; acoes: AcoesRegra; responsavelInvalido: boolean }> {
  const sb = ctx.supabase;
  const oid = ctx.office.id;
  const ids = async (tabela: "oabs" | "clients" | "processes", lista: string[]) => {
    if (!lista.length) return [];
    const { data } = await sb.from(tabela).select("id").eq("office_id", oid).in("id", lista);
    const ok = new Set(((data ?? []) as { id: string }[]).map((r) => String(r.id).toLowerCase()));
    return lista.filter((x) => ok.has(x));
  };
  const [oabs, clientes, processos, membro] = await Promise.all([
    ids("oabs", c.oabs), ids("clients", c.clientes), ids("processes", c.processos),
    a.responsavel
      ? sb.from("office_members").select("user_id").eq("office_id", oid).eq("user_id", a.responsavel).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const responsavelInvalido = !!a.responsavel && !membro.data;
  return {
    condicoes: { ...c, oabs, clientes, processos },
    acoes: { ...a, responsavel: responsavelInvalido ? null : a.responsavel },
    responsavelInvalido,
  };
}

export type RegraInput = {
  id?: string | null;
  nome: string;
  ativa: boolean;
  condicoes: unknown;
  acoes: unknown;
  /** A pessoa marcou "Entendo que vão direto para Sem providência". Exigido sempre que a ação estiver ligada. */
  confirmouSemProvidencia?: boolean;
};

/** Cria ou altera uma regra. */
export async function salvarRegraCaixa(input: RegraInput): Promise<{ ok: true; id: string } | Fail> {
  return safe("salvar", async () => {
    const ctx = await ctxRegras(true); if (ehFalha(ctx)) return ctx;
    const id = input?.id ? String(input.id) : null;
    if (id && !uuid.safeParse(id).success) return fail("Regra não encontrada.");
    const nome = String(input?.nome ?? "").replace(/\s+/g, " ").trim().slice(0, TAM_NOME + 1);
    const limpo = await limparReferencias(ctx, lerCondicoes(input?.condicoes), lerAcoes(input?.acoes));
    if (limpo.responsavelInvalido) return fail("Essa pessoa não está mais na equipe. Escolha outra.", "acoes");
    const erro = validarRegra({ nome, condicoes: limpo.condicoes, acoes: limpo.acoes, confirmouSemProvidencia: input?.confirmouSemProvidencia === true });
    if (erro) return fail(erro.erro, erro.campo);

    const linha = {
      name: nome, active: input?.ativa !== false, conditions: limpo.condicoes, actions: limpo.acoes,
      dismiss_confirmed_at: limpo.acoes.sem_providencia ? new Date().toISOString() : null,
      dismiss_confirmed_by: limpo.acoes.sem_providencia ? ctx.user.id : null,
    };
    if (id) {
      const { data, error } = await ctx.supabase.from("inbox_rules").update(linha).eq("id", id).eq("office_id", ctx.office.id).select("id");
      if (error) return fail(semMigracao(error) ? SEM_TABELA : "Não foi possível salvar a regra.");
      if (!data?.length) return fail("Regra não encontrada.");
      await logActivity(ctx.office.id, ctx.user.id, "inbox_rule.updated", "inbox_rule", id, { nome, sem_providencia: limpo.acoes.sem_providencia });
      revalidatePath("/app/escritorio");
      return { ok: true as const, id };
    }
    const { data: atuais, error: eLer } = await ctx.supabase.from("inbox_rules").select("position").eq("office_id", ctx.office.id);
    if (eLer) return fail(semMigracao(eLer) ? SEM_TABELA : "Não foi possível salvar a regra.");
    if ((atuais ?? []).length >= LIMITE_REGRAS) return fail(`O escritório pode ter até ${LIMITE_REGRAS} regras. Exclua uma que não use mais.`);
    const posicao = Math.max(-1, ...((atuais ?? []) as { position: number }[]).map((r) => Number(r.position) || 0)) + 1;
    const { data: nova, error } = await ctx.supabase.from("inbox_rules")
      .insert({ ...linha, office_id: ctx.office.id, position: posicao, created_by: ctx.user.id }).select("id").single();
    if (error || !nova) return fail(error && semMigracao(error) ? SEM_TABELA : "Não foi possível criar a regra.");
    await logActivity(ctx.office.id, ctx.user.id, "inbox_rule.created", "inbox_rule", String(nova.id), {
      nome, sem_providencia: limpo.acoes.sem_providencia, sem_condicao: semCondicao(limpo.condicoes),
    });
    revalidatePath("/app/escritorio");
    return { ok: true as const, id: String(nova.id) };
  });
}

/** Liga ou desliga. Ligar uma regra de "Sem providência" não pede nova confirmação: ela já foi dada ao salvar. */
export async function alternarRegraCaixa(id: string, ativa: boolean): Promise<R> {
  return safe("alternar", async () => {
    const ctx = await ctxRegras(true); if (ehFalha(ctx)) return ctx;
    if (!uuid.safeParse(id).success || typeof ativa !== "boolean") return fail("Regra não encontrada.");
    const { data, error } = await ctx.supabase.from("inbox_rules").update({ active: ativa }).eq("id", id).eq("office_id", ctx.office.id).select("id, name");
    if (error) return fail(semMigracao(error) ? SEM_TABELA : "Não foi possível mudar a regra.");
    if (!data?.length) return fail("Regra não encontrada.");
    await logActivity(ctx.office.id, ctx.user.id, "inbox_rule.toggled", "inbox_rule", id, { ativa, nome: (data[0] as { name?: string }).name });
    revalidatePath("/app/escritorio");
    return { ok: true as const };
  });
}

/** Sobe (-1) ou desce (+1) a regra uma posição. Renumera 0..n para a ordem ficar limpa. */
export async function moverRegraCaixa(id: string, direcao: -1 | 1): Promise<R> {
  return safe("mover", async () => {
    const ctx = await ctxRegras(true); if (ehFalha(ctx)) return ctx;
    if (!uuid.safeParse(id).success || (direcao !== -1 && direcao !== 1)) return fail("Regra não encontrada.");
    const { data, error } = await ctx.supabase.from("inbox_rules").select("id, position, created_at").eq("office_id", ctx.office.id)
      .order("position", { ascending: true }).order("created_at", { ascending: true });
    if (error) return fail(semMigracao(error) ? SEM_TABELA : "Não foi possível mudar a ordem.");
    const lista = ((data ?? []) as { id: string; position: number }[]).map((r) => r.id);
    const i = lista.indexOf(id);
    if (i < 0) return fail("Regra não encontrada.");
    const j = i + direcao;
    if (j < 0 || j >= lista.length) return { ok: true as const };
    [lista[i], lista[j]] = [lista[j], lista[i]];
    const antes = new Map(((data ?? []) as { id: string; position: number }[]).map((r) => [r.id, Number(r.position)] as const));
    for (let k = 0; k < lista.length; k++) {
      if (antes.get(lista[k]) === k) continue;
      const { error: e } = await ctx.supabase.from("inbox_rules").update({ position: k }).eq("id", lista[k]).eq("office_id", ctx.office.id);
      if (e) return fail("Não foi possível mudar a ordem. Recarregue a página e tente de novo.");
    }
    await logActivity(ctx.office.id, ctx.user.id, "inbox_rule.reordered", "inbox_rule", id, { para: j + 1 });
    revalidatePath("/app/escritorio");
    return { ok: true as const };
  });
}

/** Exclui a regra. O histórico nas publicações fica (com o nome que a regra tinha). */
export async function excluirRegraCaixa(id: string): Promise<R> {
  return safe("excluir", async () => {
    const ctx = await ctxRegras(true); if (ehFalha(ctx)) return ctx;
    if (!uuid.safeParse(id).success) return fail("Regra não encontrada.");
    const { data, error } = await ctx.supabase.from("inbox_rules").delete().eq("id", id).eq("office_id", ctx.office.id).select("id, name");
    if (error) return fail(semMigracao(error) ? SEM_TABELA : "Não foi possível excluir a regra.");
    if (!data?.length) return fail("Regra não encontrada.");
    await logActivity(ctx.office.id, ctx.user.id, "inbox_rule.deleted", "inbox_rule", id, { nome: (data[0] as { name?: string }).name });
    revalidatePath("/app/escritorio");
    return { ok: true as const };
  });
}

const hojeBR = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

/** "Testar a regra": quantas publicações dos últimos 30 dias casariam com estas condições. Não grava nada. */
export async function testarRegraCaixa(condicoes: unknown): Promise<({ ok: true } & ResultadoTeste) | Fail> {
  return safe("testar", async () => {
    const ctx = await ctxRegras(false); if (ehFalha(ctx)) return ctx;
    if (!(await can(ctx, "pub.ver"))) return fail("Sua função não permite ver publicações. Peça acesso a um(a) sócio(a).");
    const c = lerCondicoes(condicoes);
    // O teste lê pelo cliente da sessão (RLS de quem testa)
    const r = await testarCondicoes(ctx.supabase as unknown as Parameters<typeof testarCondicoes>[0], ctx.office.id, c, hojeBR(), 30);
    return { ok: true as const, ...r };
  });
}

/** "Aplicar às pendentes": todas as regras ativas nas publicações "Para ler". */
export async function aplicarRegrasPendentes(): Promise<({ ok: true } & ResumoAplicacao & { limitado: boolean }) | Fail> {
  return safe("pendentes", async () => {
    const ctx = await ctxRegras(true); if (ehFalha(ctx)) return ctx;
    const r = await aplicarRegrasAsPendentes(createAdminClient(), ctx.office.id, ctx.user.id);
    if (r.indisponivel) return fail(SEM_TABELA);
    if (r.semRegras) return fail("Não há regra ligada para aplicar. Ligue ou crie uma regra antes.");
    revalidatePath("/app", "layout");
    return { ok: true as const, ...r };
  });
}
