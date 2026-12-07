"use server";
/**
 * Ações de "Trazer a carteira pela OAB" (Processos › Trazer pela OAB).
 * Montar a lista (segundo plano), continuar uma lista parada, descartar e importar os processos marcados.
 * Exigem "processo.criar". Todas devolvem { ok:true, ... } | { ok:false, error } e nunca lançam.
 * Nada é importado sem a confirmação da pessoa: a lista é só sugestão.
 */
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { can } from "@/lib/permissions";
import { isValidCNJ, maskCNJ, tribunalFromCNJ } from "@/lib/cnj";
import { setOnboardingStep } from "@/lib/onboarding";
import { avancarCarteira, criarListaCarteira, carteiraSemTabela, CARTEIRA_MIGRACAO } from "@/lib/carteira-oab";
import { poloDoCandidato, type ParteCarteira } from "@/lib/carteira-regras";
import type { Polo } from "@/lib/djen-regras";

type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });
const uuid = z.string().uuid();
const NEGADO = fail("Sua função não permite cadastrar processos. Fale com um(a) sócio(a).");
const BLOCKED = fail("Seu escritório está em modo leitura. Assine um plano para continuar editando.");

async function ctxComAcesso() {
  const ctx = await requireOffice();
  const bloqueado = ctx.preview ? fail(PREVIEW_BLOCKED_MSG) : !officeHasAccess(ctx.office) ? BLOCKED : null;
  return { ctx, bloqueado };
}

/** Tempo do primeiro trecho, logo depois da ação (o cron /api/cron/carteira continua o resto). */
const ORCAMENTO_AFTER_MS = 90_000;

async function permitido(bucket: string, max: number, janelaS: number) {
  const { data, error } = await createAdminClient().rpc("hit_rate_limit", { p_bucket: bucket, p_max: max, p_window_seconds: janelaS });
  if (error) return true; // limitador fora do ar não bloqueia (o teto por OAB continua valendo)
  return data === true;
}

/** Começa a lista da OAB e já processa o primeiro trecho em segundo plano. */
export async function montarCarteira(oabId: string): Promise<{ ok: true; jobId: string } | Fail> {
  const { ctx, bloqueado } = await ctxComAcesso();
  if (bloqueado) return bloqueado;
  if (!(await can(ctx, "processo.criar"))) return NEGADO;
  if (!uuid.safeParse(oabId).success) return fail("Escolha uma OAB.");
  if (!(await permitido(`carteira:${ctx.office.id}`, 6, 3600))) return fail("Muitas listas pedidas nesta hora. Tente de novo mais tarde.");
  const r = await criarListaCarteira({ officeId: ctx.office.id, oabId, userId: ctx.user.id, origem: "manual" });
  if (!r.ok) return r.jobId ? { ok: true, jobId: r.jobId } : fail(r.motivo);
  after(() => avancarCarteira(r.jobId, { budgetMs: ORCAMENTO_AFTER_MS }));
  await logActivity(ctx.office.id, ctx.user.id, "carteira.montar", "oab", oabId, { job: r.jobId });
  revalidatePath("/app/processos/carteira");
  return { ok: true, jobId: r.jobId };
}

/** Lista do escritório (com o filtro de escritório) ou null. */
async function jobDoEscritorio(officeId: string, jobId: string) {
  if (!uuid.safeParse(jobId).success) return null;
  const { data, error } = await createAdminClient().from("carteira_jobs")
    .select("id, status, lease_ate, oab_id, oab_uf, oab_numero").eq("id", jobId).eq("office_id", officeId).maybeSingle();
  if (error) return null;
  return data as { id: string; status: string; lease_ate: string | null; oab_id: string | null; oab_uf: string; oab_numero: string } | null;
}

/** Lista parada (sem ninguém processando): continua agora, em segundo plano. */
export async function continuarCarteira(jobId: string): Promise<{ ok: true } | Fail> {
  const { ctx, bloqueado } = await ctxComAcesso();
  if (bloqueado) return bloqueado;
  if (!(await can(ctx, "processo.criar"))) return NEGADO;
  const job = await jobDoEscritorio(ctx.office.id, jobId);
  if (!job) return fail("Lista não encontrada.");
  if (job.status !== "montando") return { ok: true };
  if (job.lease_ate && Date.parse(job.lease_ate) > Date.now()) return { ok: true }; // já está andando
  if (!(await permitido(`carteira-continuar:${ctx.office.id}`, 10, 3600))) return fail("Aguarde: a lista continua sozinha em alguns minutos.");
  after(() => avancarCarteira(job.id, { budgetMs: ORCAMENTO_AFTER_MS }));
  return { ok: true };
}

/** Descarta a lista (para de montar, se estiver montando). Os processos já importados continuam. */
export async function descartarCarteira(jobId: string): Promise<{ ok: true } | Fail> {
  const { ctx, bloqueado } = await ctxComAcesso();
  if (bloqueado) return bloqueado;
  if (!(await can(ctx, "processo.criar"))) return NEGADO;
  const job = await jobDoEscritorio(ctx.office.id, jobId);
  if (!job) return fail("Lista não encontrada.");
  const { error } = await createAdminClient().from("carteira_jobs")
    .update({ status: "cancelada", lease_ate: null, updated_at: new Date().toISOString() })
    .eq("id", job.id).eq("office_id", ctx.office.id).in("status", ["montando", "pronta", "erro"]);
  if (error) return fail("Não foi possível descartar agora.");
  await logActivity(ctx.office.id, ctx.user.id, "carteira.descartar", "oab", job.oab_id ?? undefined, { job: job.id });
  revalidatePath("/app/processos/carteira");
  return { ok: true };
}

const IMPORTAR_MAX = 100;

type ItemImportar = {
  id: string; numero: string; numero_mask: string | null; tribunal: string | null; classe: string | null; orgao: string | null;
  assunto: string | null; partes: ParteCarteira[] | null; polos: string[] | null; status: string; process_id: string | null;
};

/**
 * Importa os processos marcados (até 100 por chamada: a tela manda em partes e mostra o progresso).
 * Não duplica: número já cadastrado no escritório só é ligado à lista ("já estava cadastrado").
 * Cria o processo com tribunal, classe e órgão (origem DJEN), as partes das publicações e o polo do escritório
 * quando inequívoco, e liga as publicações já capturadas com o mesmo número.
 */
export async function importarCarteira(input: { jobId: string; itemIds: string[] }): Promise<
  { ok: true; criados: number; jaExistiam: number; restantes: number } | Fail
> {
  const { ctx, bloqueado } = await ctxComAcesso();
  if (bloqueado) return bloqueado;
  if (!(await can(ctx, "processo.criar"))) return NEGADO;
  const p = z.object({
    jobId: z.string().uuid(),
    itemIds: z.array(z.string().uuid()).min(1, "Marque pelo menos um processo.").max(IMPORTAR_MAX, `Até ${IMPORTAR_MAX} processos por vez.`),
  }).safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Seleção inválida.");
  const job = await jobDoEscritorio(ctx.office.id, p.data.jobId);
  if (!job) return fail("Lista não encontrada.");
  if (job.status !== "pronta" && job.status !== "concluida") return fail("A lista ainda não está pronta.");

  const admin = createAdminClient();
  const { data: itensRaw, error: eItens } = await admin.from("carteira_itens")
    .select("id, numero, numero_mask, tribunal, classe, orgao, assunto, partes, polos, status, process_id")
    .eq("job_id", job.id).eq("office_id", ctx.office.id).in("id", [...new Set(p.data.itemIds)]);
  if (eItens) return fail(carteiraSemTabela(eItens) ? CARTEIRA_MIGRACAO : "Não foi possível ler a lista.");
  const itens = ((itensRaw ?? []) as ItemImportar[]).filter((i) => i.status === "pendente" && isValidCNJ(i.numero));

  // Responsável: a pessoa dona da OAB (se quem importa pode escolher outro responsável) ou quem importa.
  let responsavel = ctx.user.id;
  if (job.oab_id) {
    const { data: oab } = await admin.from("oabs").select("owner_id").eq("id", job.oab_id).eq("office_id", ctx.office.id).maybeSingle();
    const dono = (oab as { owner_id?: string | null } | null)?.owner_id ?? null;
    if (dono && dono !== ctx.user.id && (await can(ctx, "processo.responsavel_cadastro"))) {
      const { data: m } = await admin.from("office_members").select("user_id").eq("office_id", ctx.office.id).eq("user_id", dono).maybeSingle();
      if (m) responsavel = dono;
    }
  }

  // Já cadastrados: não duplica, só liga a linha da lista ao processo existente
  const numeros = itens.map((i) => i.numero);
  const existentes = new Map<string, string>();
  for (let i = 0; i < numeros.length; i += 100) {
    const { data } = await admin.from("processes").select("id, numero").eq("office_id", ctx.office.id).in("numero", numeros.slice(i, i + 100));
    for (const x of (data ?? []) as { id: string; numero: string }[]) existentes.set(x.numero, x.id);
  }
  const novos = itens.filter((i) => !existentes.has(i.numero));

  const criados = new Map<string, string>();
  if (novos.length) {
    const { data, error } = await admin.from("processes").upsert(novos.map((i) => ({
      office_id: ctx.office.id, numero: i.numero, numero_mask: i.numero_mask || maskCNJ(i.numero),
      tribunal: i.tribunal || tribunalFromCNJ(i.numero), classe: i.classe, orgao: i.orgao, responsible_id: responsavel,
      campos_origem: { tribunal: "djen", ...(i.classe ? { classe: "djen" } : {}), ...(i.orgao ? { orgao: "djen" } : {}) },
    })), { onConflict: "office_id,numero", ignoreDuplicates: true }).select("id, numero");
    if (error) {
      console.error("importarCarteira", error.message);
      return fail("Não foi possível importar agora. Tente de novo.");
    }
    for (const x of (data ?? []) as { id: string; numero: string }[]) criados.set(x.numero, x.id);
    // Corrida (outra pessoa cadastrou no meio): pega o id do que já existe
    const faltam = novos.filter((i) => !criados.has(i.numero)).map((i) => i.numero);
    if (faltam.length) {
      const { data: ex } = await admin.from("processes").select("id, numero").eq("office_id", ctx.office.id).in("numero", faltam);
      for (const x of (ex ?? []) as { id: string; numero: string }[]) existentes.set(x.numero, x.id);
    }
  }

  // Complementos de cada processo criado: partes, polo do escritório e publicações já capturadas
  for (const it of novos) {
    const pid = criados.get(it.numero);
    if (!pid) continue;
    try {
      const partes = (Array.isArray(it.partes) ? it.partes : []).slice(0, 30)
        .filter((x) => x?.nome && x.nome.length >= 2)
        .map((x) => ({ office_id: ctx.office.id, process_id: pid, nome: x.nome.slice(0, 200), polo: x.polo, origem: "djen" }));
      if (partes.length) {
        const { error } = await admin.from("process_parties").upsert(partes, { onConflict: "process_id,polo,nome_norm", ignoreDuplicates: true });
        if (error && !/does not exist|could not find/i.test(error.message)) console.error("importarCarteira: partes", error.message);
      }
      const polo = poloDoCandidato({ polos: (it.polos ?? []).filter((x): x is Polo => x === "ativo" || x === "passivo" || x === "terceiro") });
      if (polo) {
        const { data: up } = await admin.from("processes").update({ polo }).eq("id", pid).eq("office_id", ctx.office.id).is("polo", null).select("id");
        if (up?.length) await admin.from("processes").update({ polo_origem: "djen" }).eq("id", pid).eq("office_id", ctx.office.id);
      }
      // Publicações já capturadas com o mesmo número (e os prazos e eventos delas)
      const { data: pubs } = await admin.from("publications").update({ process_id: pid })
        .eq("office_id", ctx.office.id).eq("numero_processo", it.numero).is("process_id", null).select("id");
      const pubIds = ((pubs ?? []) as { id: string }[]).map((x) => x.id);
      if (pubIds.length) {
        await admin.from("deadlines").update({ process_id: pid }).eq("office_id", ctx.office.id).in("publication_id", pubIds).is("process_id", null);
      }
    } catch (e) {
      console.error("importarCarteira: complementos", (e as Error).message);
    }
  }

  // Marca as linhas da lista
  const agora = new Date().toISOString();
  for (const it of itens) {
    const pid = criados.get(it.numero) ?? existentes.get(it.numero) ?? null;
    if (!pid) continue;
    await admin.from("carteira_itens").update({ status: "importado", process_id: pid, updated_at: agora }).eq("id", it.id).eq("job_id", job.id);
  }
  const { count: restantes } = await admin.from("carteira_itens").select("id", { count: "exact", head: true })
    .eq("job_id", job.id).eq("status", "pendente");
  await admin.from("carteira_jobs").update({
    importado_em: agora, updated_at: agora, ...(restantes === 0 ? { status: "concluida" } : {}),
  }).eq("id", job.id).eq("office_id", ctx.office.id);

  const nCriados = criados.size;
  const jaExistiam = itens.length - nCriados;
  if (nCriados) await setOnboardingStep(ctx.office.id, "processos");
  await logActivity(ctx.office.id, ctx.user.id, "process.carteira_importada", "process", undefined, {
    job: job.id, oab: `${job.oab_uf}${job.oab_numero}`, criados: nCriados, ja_existiam: jaExistiam,
  });
  revalidatePath("/app", "layout");
  return { ok: true, criados: nCriados, jaExistiam, restantes: restantes ?? 0 };
}

/** Deixa de fora / volta a considerar processos da lista (não apaga nada). */
export async function ignorarItensCarteira(input: { jobId: string; itemIds: string[]; ignorar: boolean }): Promise<{ ok: true } | Fail> {
  const { ctx, bloqueado } = await ctxComAcesso();
  if (bloqueado) return bloqueado;
  if (!(await can(ctx, "processo.criar"))) return NEGADO;
  const p = z.object({ jobId: z.string().uuid(), itemIds: z.array(z.string().uuid()).min(1).max(500), ignorar: z.boolean() }).safeParse(input);
  if (!p.success) return fail("Seleção inválida.");
  const job = await jobDoEscritorio(ctx.office.id, p.data.jobId);
  if (!job) return fail("Lista não encontrada.");
  const { error } = await createAdminClient().from("carteira_itens")
    .update({ status: p.data.ignorar ? "ignorado" : "pendente", updated_at: new Date().toISOString() })
    .eq("job_id", job.id).eq("office_id", ctx.office.id).in("id", p.data.itemIds).in("status", p.data.ignorar ? ["pendente"] : ["ignorado"]);
  if (error) return fail("Não foi possível salvar agora.");
  revalidatePath("/app/processos/carteira");
  return { ok: true };
}
