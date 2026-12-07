"use server";
/**
 * Ações do módulo de Processos (cadastro com DJEN e cliente, lote, ficha, partes, IA).
 * Todas devolvem { ok:true, ... } | { ok:false, error, field? } e nunca lançam.
 * Toda consulta filtra office_id; ids vindos do navegador passam por belongs().
 */
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { syncProcessoPorNumero } from "@/lib/sync";
import { fetchDjenPage, cleanDjenText, isCancelada, RetryLater, type DjenItem } from "@/lib/djen";
import { aiChat, parseJsonLoose } from "@/lib/openrouter";
import { cnjDigits, isValidCNJ, maskCNJ, tribunalFromCNJ } from "@/lib/cnj";
import { validarDocumento, onlyDigits, formatDoc } from "@/lib/doc";
import { setOnboardingStep } from "@/lib/onboarding";
import { can, type Perm } from "@/lib/permissions";
import {
  AREA_KEYS, FASE_KEYS, POLO_KEYS, PAPEL_KEYS, AREAS, FASES, POLO_CURTO,
  parseValorBR, formatValorBR, poloDoDjen, poloDoPapel, nomeNorm, nomeExibicao, iaProcessoLigada, faseLabel,
  type Polo, type Origem, type Fase,
} from "@/app/app/(shell)/processos/dados";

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

/** Função da pessoa (Escritório → Equipe) permite? Mensagem pronta para a tela. */
const NEGADO = (oque: string): Fail => ({ ok: false, error: `Sua função não permite ${oque}. Fale com um(a) sócio(a).` });
async function pode(ctx: Ctx, ...perms: Perm[]) {
  for (const p of perms) if (await can(ctx, p)) return true;
  return false;
}

async function belongs(ctx: Ctx, table: "clients" | "processes" | "process_parties", id: string) {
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
  const ids = (pubs ?? []).map((p: { id: string }) => p.id);
  if (ids.length) {
    await ctx.supabase.from("deadlines").update({ process_id: processId }).eq("office_id", ctx.office.id).in("publication_id", ids);
    const { data: dls } = await ctx.supabase.from("deadlines").select("id").eq("office_id", ctx.office.id).in("publication_id", ids);
    const dlIds = (dls ?? []).map((d: { id: string }) => d.id);
    if (dlIds.length) await ctx.supabase.from("events").update({ process_id: processId }).eq("office_id", ctx.office.id).in("deadline_id", dlIds);
  }
}

/** Limite por janela (função atômica no banco). Falha do limitador não bloqueia o uso. */
async function permitido(bucket: string, max: number, windowSeconds: number) {
  const { data, error } = await createAdminClient().rpc("hit_rate_limit", { p_bucket: bucket, p_max: max, p_window_seconds: windowSeconds });
  if (error) return true;
  return data === true;
}

const iaDesligada = (ctx: Ctx) => !iaProcessoLigada(ctx.office);

const textoOuNull = (s: string | null | undefined) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t ? t : null;
};

const TRIBUNAL_RE = /^[A-Z0-9-]{2,20}$/;
const ORIGENS: Origem[] = ["manual", "djen", "ia"];
const CAMPOS_ORIGEM = ["tribunal", "classe", "orgao", "area", "fase", "valor_causa"] as const;

/** Área nova (ex.: "imobiliario") recusada pelo check antigo do banco: migração 20261208000500_1 ainda não aplicada. */
const AREA_PENDENTE = "Essa área fica disponível depois da atualização do banco. Escolha outra por enquanto.";
const areaPendente = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && e.code === "23514" && /area/i.test(e.message ?? "");

/** Fase nova ("instrucao"/"sentenca") recusada pelo check antigo: migração 20261210000400_1 ainda não aplicada. */
const FASE_PENDENTE = "Essa fase fica disponível depois da atualização do banco. Escolha outra por enquanto.";
const fasePendente = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && e.code === "23514" && /etapa/i.test(e.message ?? "");
/** Coluna nova ausente (migração 20261210000500_1 ainda não aplicada). */
const colunaAusente = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42703" || e.code === "PGRST204" || e.code === "42P01" || e.code === "PGRST205" || /column|does not exist|schema cache/i.test(e.message ?? ""));
const MIGRACAO_PENDENTE = "Essa função fica disponível depois da atualização do banco.";

function revalidarProcesso(id?: string) {
  revalidatePath("/app/processos");
  if (id) revalidatePath(`/app/processos/${id}`);
}

/* =====================================================================
 * Número CNJ: já cadastrado? (item 44)
 * ===================================================================== */

export async function checarNumeroProcesso(numero: string): Promise<
  { ok: true; existe: { id: string; numero_mask: string | null } | null; tribunal: string | null } | Fail
> {
  const ctx = await requireOffice();
  const d = cnjDigits(numero);
  if (!isValidCNJ(d)) return fail("Número CNJ inválido.", "numero");
  const { data } = await ctx.supabase.from("processes").select("id, numero_mask").eq("office_id", ctx.office.id).eq("numero", d).maybeSingle();
  return { ok: true, existe: data ? { id: String(data.id), numero_mask: (data.numero_mask as string | null) ?? null } : null, tribunal: tribunalFromCNJ(d) };
}

/* =====================================================================
 * Consultar o DJEN pelo número (item 45)
 * ===================================================================== */

export type ParteDjen = { nome: string; polo: Polo };
export type ConsultaDjen = {
  ok: true;
  encontrado: boolean;
  total: number;
  tribunal: string | null;
  orgao: string | null;
  classe: string | null;
  partes: ParteDjen[];
  advogados: { nome: string; oab: string }[];
  ultimas: { data: string; tipo: string | null; documento: string | null }[];
  existe: { id: string } | null;
};

/** Mais frequente entre os valores não vazios (empate: o mais recente, que vem primeiro). */
function maisFrequente(vals: (string | null | undefined)[]) {
  const cont = new Map<string, number>();
  let melhor: string | null = null, max = 0;
  for (const v of vals) {
    const t = textoOuNull(v);
    if (!t) continue;
    const n = (cont.get(t) ?? 0) + 1;
    cont.set(t, n);
    if (n > max) { max = n; melhor = t; }
  }
  return melhor;
}

function partesDosItens(items: DjenItem[]): ParteDjen[] {
  const seen = new Set<string>();
  const out: ParteDjen[] = [];
  for (const it of items) {
    for (const d of it.destinatarios ?? []) {
      const nome = textoOuNull(d?.nome);
      if (!nome || nome.length < 2) continue;
      const polo = poloDoDjen(d.polo);
      const k = `${polo}:${nomeNorm(nome)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ nome: nome.slice(0, 200), polo });
    }
  }
  const ordem: Record<Polo, number> = { ativo: 0, passivo: 1, terceiro: 2, outro: 3 };
  return out.sort((a, b) => ordem[a.polo] - ordem[b.polo]).slice(0, 40);
}

/**
 * Busca o processo no DJEN (sem data) e devolve tribunal, vara, classe e partes para pré-preencher o cadastro.
 * Não grava nada. Limite: 30 consultas por hora por escritório.
 */
export async function consultarDjenProcesso(numero: string): Promise<ConsultaDjen | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.criar", "processo.editar"))) return NEGADO("cadastrar ou editar processos");
  const d = cnjDigits(numero);
  if (!isValidCNJ(d)) return fail("Número CNJ inválido. Confira os 20 dígitos.", "numero");
  const { data: ex } = await ctx.supabase.from("processes").select("id").eq("office_id", ctx.office.id).eq("numero", d).maybeSingle();
  if (!(await permitido(`djen-consulta:${ctx.office.id}`, 30, 3600))) {
    return fail("Limite de 30 consultas por hora atingido. Cadastre só com o número: as publicações chegam pela captura.");
  }
  let items: DjenItem[] = [];
  let total = 0;
  try {
    const r = await fetchDjenPage({ numeroProcesso: d, pagina: 1, itensPorPagina: 100 }, { deadline: Date.now() + 25_000 });
    items = r.items;
    total = r.count;
  } catch (e) {
    if (e instanceof RetryLater) return fail("O DJEN pediu uma pausa. Tente de novo em 1 minuto ou cadastre só com o número.");
    console.error("consultarDjenProcesso", (e as Error).message);
    return fail("O DJEN não respondeu agora. Você pode cadastrar só com o número.");
  }
  const ativos = items.filter((i) => !isCancelada(i))
    .sort((a, b) => String(b.data_disponibilizacao).localeCompare(String(a.data_disponibilizacao)));
  const advSeen = new Set<string>();
  const advogados: { nome: string; oab: string }[] = [];
  for (const it of ativos) {
    for (const a of it.destinatarioadvogados ?? []) {
      const oab = `${String(a.advogado?.numero_oab ?? "").replace(/\D/g, "").replace(/^0+/, "")}/${String(a.advogado?.uf_oab ?? "").toUpperCase()}`;
      if (!a.advogado?.nome || advSeen.has(oab)) continue;
      advSeen.add(oab);
      advogados.push({ nome: a.advogado.nome.trim(), oab });
    }
  }
  return {
    ok: true,
    encontrado: ativos.length > 0,
    total,
    tribunal: textoOuNull(ativos[0]?.siglaTribunal)?.toUpperCase() ?? null,
    orgao: textoOuNull(ativos[0]?.nomeOrgao),
    classe: maisFrequente(ativos.map((i) => i.nomeClasse)),
    partes: partesDosItens(ativos),
    advogados: advogados.slice(0, 20),
    ultimas: ativos.slice(0, 5).map((i) => ({
      data: String(i.data_disponibilizacao).slice(0, 10),
      tipo: textoOuNull(i.tipoComunicacao),
      documento: textoOuNull(i.tipoDocumento),
    })),
    existe: ex ? { id: String(ex.id) } : null,
  };
}

/**
 * Ficha: consulta o DJEN pelo número e completa o processo já cadastrado.
 * Só preenche tribunal, classe e vara que estiverem vazios e inclui as partes que faltam (origem "djen").
 */
export async function completarDoDjen(processId: string): Promise<{ ok: true; encontrado: boolean; campos: string[]; partes: number } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  if (!uuid.safeParse(processId).success) return fail("Processo não encontrado.");
  const { data: proc } = await ctx.supabase.from("processes").select("id, numero, tribunal, classe, orgao, campos_origem")
    .eq("id", processId).eq("office_id", ctx.office.id).maybeSingle();
  if (!proc) return fail("Processo não encontrado.");
  const r = await consultarDjenProcesso(String(proc.numero));
  if (!r.ok) return r;
  if (!r.encontrado) return { ok: true, encontrado: false, campos: [], partes: 0 };

  const patch: Record<string, unknown> = {};
  const origem = { ...((proc.campos_origem as Record<string, string> | null) ?? {}) };
  const campos: string[] = [];
  if (!proc.tribunal && r.tribunal && TRIBUNAL_RE.test(r.tribunal)) { patch.tribunal = r.tribunal; origem.tribunal = "djen"; campos.push("tribunal"); }
  if (!proc.classe && r.classe) { patch.classe = r.classe.slice(0, 120); origem.classe = "djen"; campos.push("classe"); }
  if (!proc.orgao && r.orgao) { patch.orgao = r.orgao.slice(0, 200); origem.orgao = "djen"; campos.push("vara"); }
  if (campos.length) {
    patch.campos_origem = origem;
    // .is(col, null) em cada campo: não sobrescreve se alguém preencheu no meio tempo
    let u = ctx.supabase.from("processes").update(patch).eq("id", processId).eq("office_id", ctx.office.id);
    if ("tribunal" in patch) u = u.is("tribunal", null);
    if ("classe" in patch) u = u.is("classe", null);
    if ("orgao" in patch) u = u.is("orgao", null);
    const { error } = await u;
    if (error) return fail("Não foi possível gravar os dados do DJEN.");
  }
  let partes = 0;
  if (r.partes.length) {
    const { data, error } = await ctx.supabase.from("process_parties").upsert(
      r.partes.map((x) => ({ office_id: ctx.office.id, process_id: processId, nome: x.nome, polo: x.polo, origem: "djen", created_by: ctx.user.id })),
      { onConflict: "process_id,polo,nome_norm", ignoreDuplicates: true },
    ).select("id");
    if (error) console.error("completarDoDjen partes", error.message);
    partes = (data ?? []).length;
  }
  await logActivity(ctx.office.id, ctx.user.id, "process.djen_lookup", "process", processId, { campos, partes });
  revalidarProcesso(processId);
  return { ok: true, encontrado: true, campos, partes };
}

/* =====================================================================
 * Cadastro (itens 44, 45, 50, 72, 73)
 * ===================================================================== */

const parteSchema = z.object({
  nome: z.string().trim().min(2).max(200),
  polo: z.enum(POLO_KEYS),
  origem: z.enum(["manual", "djen", "ia"]).optional(),
});

const cadastroSchema = z.object({
  numero: z.string().min(15, "Informe os 20 dígitos do número CNJ.").max(30, "Número muito longo."),
  tribunal: z.string().max(20, "Tribunal: use a sigla (ex.: TJSP).").optional(),
  classe: z.string().max(120, "Classe muito longa (máx. 120).").optional(),
  orgao: z.string().max(200, "Vara/órgão muito longo (máx. 200).").optional(),
  area: z.enum(AREA_KEYS).optional().or(z.literal("")),
  fase: z.enum(FASE_KEYS).optional().or(z.literal("")),
  valor_causa: z.string().max(30).optional(),
  responsible_id: z.string().optional(),
  client_mode: z.enum(["depois", "existente", "novo", "parte"]).optional(),
  client_id: z.string().optional(),
  cliente_parte: z.string().max(10).optional(),
  novo_cliente_nome: z.string().max(160, "Nome muito longo.").optional(),
  novo_cliente_doc: z.string().max(30).optional(),
  novo_cliente_tel: z.string().max(30).optional(),
  polo: z.enum(POLO_KEYS).optional().or(z.literal("")),
  notes: z.string().max(4000, "Anotações muito longas (máx. 4.000).").optional(),
  partes_json: z.string().max(40_000).optional(),
  origem_json: z.string().max(2_000).optional(),
  buscar: z.string().optional(),
});

/**
 * Cadastra o processo à mão: número com DV, tribunal pelo J.TR, dados da consulta ao DJEN,
 * cliente existente/novo/uma das partes, partes do processo e 30 dias de publicações do DJEN.
 */
export async function cadastrarProcesso(form: FormData): Promise<{ ok: true; id: string; inseridas: number | null; buscou: boolean; clienteCriado: boolean } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.criar"))) return NEGADO("cadastrar processos");
  const raw: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string") raw[k] = v;
  const p = cadastroSchema.safeParse(raw);
  if (!p.success) {
    const issue = p.error.issues[0];
    return fail(issue?.message && !/^(Invalid|Expected|Required)/.test(issue.message) ? issue.message : "Confira os dados do processo.", issue?.path?.[0] != null ? String(issue.path[0]) : undefined);
  }
  const f = p.data;
  const numero = cnjDigits(f.numero);
  if (!isValidCNJ(numero)) return fail("Número CNJ inválido (dígito verificador não confere).", "numero");

  const tribunal = (f.tribunal ?? "").trim().toUpperCase() || tribunalFromCNJ(numero);
  if (tribunal && !TRIBUNAL_RE.test(tribunal)) return fail("Tribunal: use a sigla, sem espaços (ex.: TJSP, TRT2, TRF3).", "tribunal");
  const valor = parseValorBR(f.valor_causa);
  if (Number.isNaN(valor)) return fail("Valor da causa inválido. Use o formato 1.234,56.", "valor_causa");
  // "nenhum" = Sem responsável; vazio = quem está cadastrando
  const responsavel = f.responsible_id === "nenhum" ? null : f.responsible_id ? f.responsible_id : ctx.user.id;
  if (responsavel && responsavel !== ctx.user.id && !(await isMember(ctx, responsavel))) return fail("Responsável inválido.", "responsible_id");
  if (responsavel && responsavel !== ctx.user.id && !(await pode(ctx, "processo.responsavel_cadastro"))) return NEGADO("escolher outra pessoa como responsável");

  // Partes vindas do DJEN, da IA ou digitadas
  const partes: { nome: string; polo: Polo; origem: Origem }[] = [];
  if (f.partes_json) {
    let arr: unknown;
    try { arr = JSON.parse(f.partes_json); } catch { return fail("Lista de partes inválida.", "partes"); }
    const pp = z.array(parteSchema).max(60).safeParse(arr);
    if (!pp.success) return fail("Confira o nome e o polo das partes.", "partes");
    const seen = new Set<string>();
    for (const x of pp.data) {
      const k = `${x.polo}:${nomeNorm(x.nome)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      partes.push({ nome: x.nome.replace(/\s+/g, " ").trim(), polo: x.polo, origem: x.origem ?? "manual" });
    }
  }

  // Origem por campo (só chaves e valores conhecidos)
  const origem: Record<string, Origem> = {};
  if (f.origem_json) {
    try {
      const o = JSON.parse(f.origem_json) as Record<string, unknown>;
      for (const k of CAMPOS_ORIGEM) {
        const v = o?.[k];
        if (typeof v === "string" && (ORIGENS as string[]).includes(v)) origem[k] = v as Origem;
      }
    } catch { /* ignora: origem é informativa */ }
  }
  if (!f.tribunal?.trim() && tribunal) origem.tribunal = "manual"; // deduzido do número

  // Duplicidade antes de criar cliente (evita cliente órfão)
  const { data: dup } = await ctx.supabase.from("processes").select("id").eq("office_id", ctx.office.id).eq("numero", numero).maybeSingle();
  if (dup) return fail("Esse processo já está cadastrado.", "numero");

  // Cliente
  const modo = f.client_mode ?? (f.client_id ? "existente" : "depois");
  let clientId: string | null = null;
  let clienteCriado = false;
  let polo: Polo | null = f.polo ? f.polo : null;
  let nomeClienteNorm: string | null = null;
  if (modo === "existente") {
    if (!f.client_id || !uuid.safeParse(f.client_id).success) return fail("Escolha o cliente na lista.", "client_id");
    const { data: cli } = await ctx.supabase.from("clients").select("id, name").eq("id", f.client_id).eq("office_id", ctx.office.id).maybeSingle();
    if (!cli) return fail("Cliente inválido.", "client_id");
    clientId = f.client_id;
    nomeClienteNorm = nomeNorm(String(cli.name));
    // Cliente é uma das partes: o polo vem dela
    const igual = partes.find((x) => nomeNorm(x.nome) === nomeClienteNorm);
    if (!polo && igual && igual.polo !== "outro") polo = igual.polo;
  } else if (modo === "novo" || modo === "parte") {
    if (!(await pode(ctx, "cliente.editar"))) return fail("Sua função não permite cadastrar clientes. Escolha um cliente já cadastrado ou deixe para depois.", modo === "parte" ? "cliente_parte" : "novo_cliente_nome");
    let nome = "";
    let docIn = f.novo_cliente_doc;
    if (modo === "parte") {
      const idx = Number(f.cliente_parte);
      const parte = Number.isInteger(idx) ? partes[idx] : undefined;
      if (!parte) return fail("Escolha qual parte é o seu cliente.", "cliente_parte");
      nome = nomeExibicao(parte.nome);
      if (!polo && parte.polo !== "outro") polo = parte.polo;
      docIn = undefined;
    } else {
      nome = (f.novo_cliente_nome ?? "").replace(/\s+/g, " ").trim();
      if (nome.length < 2) return fail("Informe o nome do cliente (mínimo 2 letras).", "novo_cliente_nome");
    }
    const doc = validarDocumento(docIn);
    if (!doc.ok) return fail(doc.error, "novo_cliente_doc");
    if (doc.valor) {
      // Duplicado: compara normalizado e mascarado (registros antigos com máscara, até a migração normalizar).
      const { data: dupDoc } = await ctx.supabase.from("clients").select("id").eq("office_id", ctx.office.id)
        .in("document", [...new Set([doc.valor, formatDoc(doc.valor)])]).limit(1);
      if (dupDoc?.length) return fail("Já existe um cliente com esse CPF/CNPJ. Escolha-o em \"Cliente já cadastrado\".", "novo_cliente_doc");
    }
    // Telefone só com dígitos (mesma regra do cadastro de clientes)
    const tel = onlyDigits(f.novo_cliente_tel ?? "") || null;
    if (tel && (tel.length < 10 || tel.length > 13)) return fail("Telefone inválido. Use DDD + número.", "novo_cliente_tel");
    const ins = await ctx.supabase.from("clients")
      .insert({ office_id: ctx.office.id, name: nome.slice(0, 160), document: doc.valor, phone: tel, created_by: ctx.user.id })
      .select("id").single();
    if (ins.error || !ins.data) {
      return ins.error?.code === "23505"
        ? fail("Já existe um cliente com esse CPF/CNPJ. Escolha-o em \"Cliente já cadastrado\".", "novo_cliente_doc")
        : fail("Não foi possível cadastrar o cliente.", modo === "parte" ? "cliente_parte" : "novo_cliente_nome");
    }
    clientId = String(ins.data.id);
    clienteCriado = true;
    nomeClienteNorm = nomeNorm(nome);
    await logActivity(ctx.office.id, ctx.user.id, "client.created", "client", clientId, { from: "process_form" });
  }

  const { data: proc, error } = await ctx.supabase.from("processes").insert({
    office_id: ctx.office.id,
    numero,
    numero_mask: maskCNJ(numero),
    tribunal,
    classe: textoOuNull(f.classe),
    orgao: textoOuNull(f.orgao),
    area: f.area || null,
    // fase = etapa do Board (coluna not null com padrão "conhecimento")
    ...(f.fase ? { etapa: f.fase } : {}),
    valor_causa_cents: valor,
    client_id: clientId,
    polo,
    notes: f.notes?.trim() || null,
    responsible_id: responsavel,
    campos_origem: origem,
  }).select("id").single();
  if (error || !proc) {
    if (clienteCriado && clientId) await ctx.supabase.from("clients").delete().eq("id", clientId).eq("office_id", ctx.office.id);
    if (areaPendente(error)) return fail(AREA_PENDENTE, "area");
    if (fasePendente(error)) return fail(FASE_PENDENTE, "fase");
    return error?.code === "23505" ? fail("Esse processo já está cadastrado.", "numero") : fail("Não foi possível salvar o processo.");
  }
  const id = String(proc.id);

  if (partes.length) {
    const rows = partes.map((x) => ({
      office_id: ctx.office.id, process_id: id, nome: x.nome, polo: x.polo, origem: x.origem, created_by: ctx.user.id,
      client_id: clientId && ((modo === "parte" && partes[Number(f.cliente_parte)] === x) || (nomeClienteNorm && nomeNorm(x.nome) === nomeClienteNorm)) ? clientId : null,
    }));
    const { error: pe } = await ctx.supabase.from("process_parties").upsert(rows, { onConflict: "process_id,polo,nome_norm", ignoreDuplicates: true });
    if (pe) console.error("cadastrarProcesso partes", pe.message);
  }

  await linkProcess(ctx, id, numero);
  await setOnboardingStep(ctx.office.id, "processos");
  await logActivity(ctx.office.id, ctx.user.id, "process.created", "process", id, { from: "manual", partes: partes.length, cliente: modo });

  // 30 dias de publicações. Falha no DJEN não desfaz o cadastro.
  let inseridas: number | null = null;
  if (f.buscar !== "0") {
    try {
      const r = await syncProcessoPorNumero(ctx.office.id, numero, 30);
      if (r.ok) inseridas = r.inseridas;
      else if (r.error) console.error("syncProcessoPorNumero", r.error);
      if (r.ok && r.inseridas > 0) await linkProcess(ctx, id, numero);
    } catch (e) {
      console.error("syncProcessoPorNumero", (e as Error).message);
    }
  }

  revalidatePath("/app", "layout");
  // buscou=false: a pessoa desmarcou "Buscar publicações" (inseridas null não é falha do DJEN).
  return { ok: true, id, inseridas, buscou: f.buscar !== "0", clienteCriado };
}

/* =====================================================================
 * Ficha: editar dados (itens 72, 73; tribunal e classe editáveis)
 * ===================================================================== */

export type DadosProcesso = {
  status?: string;
  client_id?: string | null;
  polo?: string | null;
  notes?: string;
  tribunal?: string | null;
  classe?: string | null;
  orgao?: string | null;
  area?: string | null;
  fase?: string | null;
  /** "1.234,56" ou vazio */
  valor_causa?: string | null;
  responsible_id?: string | null;
  /** Nome curto (título do processo); vazio volta para "Autor x Réu" */
  nome_curto?: string | null;
};

const updSchema = z.object({
  nome_curto: z.string().max(120, "Nome curto muito longo (máx. 120).").nullable().optional(),
  status: z.enum(["ativo", "suspenso", "arquivado"]).optional(),
  client_id: z.string().uuid().nullable().optional(),
  polo: z.enum(POLO_KEYS).nullable().optional(),
  notes: z.string().max(4000, "Anotações muito longas (máx. 4.000).").optional(),
  tribunal: z.string().max(20, "Tribunal: use a sigla (ex.: TJSP).").nullable().optional(),
  classe: z.string().max(120, "Classe muito longa (máx. 120).").nullable().optional(),
  orgao: z.string().max(200, "Vara/órgão muito longo (máx. 200).").nullable().optional(),
  area: z.enum(AREA_KEYS).nullable().optional(),
  fase: z.enum(FASE_KEYS).nullable().optional(),
  valor_causa: z.string().max(30).nullable().optional(),
  responsible_id: z.string().uuid().nullable().optional(),
});

/** Atualiza os dados do processo. Campos omitidos ficam como estão; string vazia limpa o campo. */
export async function updateProcess(id: string, input: DadosProcesso): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  if (!(await belongs(ctx, "processes", id))) return fail("Processo não encontrado.");
  const limpo: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input ?? {})) limpo[k] = v === "" && k !== "notes" ? null : v;
  const p = updSchema.safeParse(limpo);
  if (!p.success) {
    const issue = p.error.issues[0];
    const field = issue?.path?.[0] != null ? String(issue.path[0]) : undefined;
    return fail(issue?.message && !/^(Invalid|Expected|Required)/.test(issue.message) ? issue.message : "Confira os dados.", field);
  }
  const d = p.data;
  const patch: Record<string, unknown> = {};
  if (d.status !== undefined) patch.status = d.status;
  if (d.notes !== undefined) patch.notes = d.notes.trim() || null;
  if (d.polo !== undefined) patch.polo = d.polo;
  // Trocar cliente ou responsável exige a permissão fina (o formulário reenvia o valor atual: só conta se mudar)
  type Vinculo = { client_id: string | null; responsible_id: string | null };
  let vinculo = null as Vinculo | null;
  if (d.client_id !== undefined || d.responsible_id !== undefined) {
    const { data: v } = await ctx.supabase.from("processes").select("client_id, responsible_id").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    vinculo = (v as Vinculo | null) ?? null;
  }
  if (d.client_id !== undefined) {
    if (d.client_id && !(await belongs(ctx, "clients", d.client_id))) return fail("Cliente inválido.", "client_id");
    if ((d.client_id ?? null) !== (vinculo?.client_id ?? null) && !(await pode(ctx, "processo.cliente"))) return NEGADO("ligar ou trocar o cliente do processo");
    patch.client_id = d.client_id;
  }
  if (d.responsible_id !== undefined) {
    if (d.responsible_id && !(await isMember(ctx, d.responsible_id))) return fail("Responsável inválido.", "responsible_id");
    if ((d.responsible_id ?? null) !== (vinculo?.responsible_id ?? null) && !(await pode(ctx, "processo.responsavel"))) return NEGADO("trocar o responsável do processo");
    patch.responsible_id = d.responsible_id;
  }
  if (d.tribunal !== undefined) {
    const t = d.tribunal ? d.tribunal.trim().toUpperCase() : null;
    if (t && !TRIBUNAL_RE.test(t)) return fail("Tribunal: use a sigla, sem espaços (ex.: TJSP, TRT2, TRF3).", "tribunal");
    patch.tribunal = t;
  }
  if (d.classe !== undefined) patch.classe = textoOuNull(d.classe);
  if (d.nome_curto !== undefined) patch.nome_curto = textoOuNull(d.nome_curto);
  if (d.orgao !== undefined) patch.orgao = textoOuNull(d.orgao);
  if (d.area !== undefined) patch.area = d.area;
  // fase = processes.etapa (not null): vazio não apaga, só troca por outra fase
  if (d.fase) patch.etapa = d.fase;
  if (d.valor_causa !== undefined) {
    const v = parseValorBR(d.valor_causa);
    if (Number.isNaN(v)) return fail("Valor da causa inválido. Use o formato 1.234,56.", "valor_causa");
    patch.valor_causa_cents = v;
  }
  if (!Object.keys(patch).length) return { ok: true };

  // Quem editou à mão vira a origem do campo (o sync nunca sobrescreve campo preenchido)
  const { data: atual } = await ctx.supabase.from("processes").select("campos_origem").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  const origem = { ...((atual?.campos_origem as Record<string, string> | null) ?? {}) };
  for (const k of CAMPOS_ORIGEM) {
    const col = k === "valor_causa" ? "valor_causa_cents" : k === "fase" ? "etapa" : k;
    if (col in patch) origem[k] = "manual";
  }
  patch.campos_origem = origem;

  const { error } = await ctx.supabase.from("processes").update(patch).eq("id", id).eq("office_id", ctx.office.id);
  if (error) {
    if (areaPendente(error)) return fail(AREA_PENDENTE, "area");
    if (fasePendente(error)) return fail(FASE_PENDENTE, "fase");
    if ("nome_curto" in patch && colunaAusente(error)) return fail(MIGRACAO_PENDENTE, "nome_curto");
    return fail("Não foi possível salvar.");
  }
  const campos = Object.keys(patch).filter((k) => k !== "campos_origem");
  await logActivity(ctx.office.id, ctx.user.id, "process.updated", "process", id, {
    campos, ...(patch.status ? { status: patch.status } : {}),
  });
  revalidarProcesso(id);
  return { ok: true };
}

/* =====================================================================
 * Partes do processo (itens 46 e 51)
 * ===================================================================== */

export async function addParteAction(processId: string, input: { nome: string; polo: string; documento?: string | null }): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  if (!(await belongs(ctx, "processes", processId))) return fail("Processo não encontrado.");
  const p = z.object({
    nome: z.string().trim().min(2, "Informe o nome (mínimo 2 letras).").max(200, "Nome muito longo."),
    polo: z.enum(POLO_KEYS, { errorMap: () => ({ message: "Escolha o polo." }) }),
    documento: z.string().max(30).nullable().optional(),
  }).safeParse(input);
  if (!p.success) {
    const issue = p.error.issues[0];
    return fail(issue?.message ?? "Confira os dados da parte.", issue?.path?.[0] != null ? String(issue.path[0]) : undefined);
  }
  const doc = validarDocumento(p.data.documento);
  if (!doc.ok) return fail(doc.error, "documento");
  const { error } = await ctx.supabase.from("process_parties").insert({
    office_id: ctx.office.id, process_id: processId, nome: p.data.nome.replace(/\s+/g, " "), polo: p.data.polo,
    documento: doc.valor, origem: "manual", created_by: ctx.user.id,
  });
  if (error) return fail(error.code === "23505" ? "Essa parte já está no processo." : "Não foi possível incluir a parte.", error.code === "23505" ? "nome" : undefined);
  await logActivity(ctx.office.id, ctx.user.id, "process.party_added", "process", processId, { polo: p.data.polo });
  revalidarProcesso(processId);
  return { ok: true };
}

export async function removeParteAction(partyId: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  if (!uuid.safeParse(partyId).success) return fail("Parte não encontrada.");
  const { data: pt } = await ctx.supabase.from("process_parties").select("id, process_id").eq("id", partyId).eq("office_id", ctx.office.id).maybeSingle();
  if (!pt) return fail("Parte não encontrada.");
  const { error } = await ctx.supabase.from("process_parties").delete().eq("id", partyId).eq("office_id", ctx.office.id);
  if (error) return fail("Não foi possível remover a parte.");
  await logActivity(ctx.office.id, ctx.user.id, "process.party_removed", "process", String(pt.process_id));
  revalidarProcesso(String(pt.process_id));
  return { ok: true };
}

/**
 * "É meu cliente": liga a parte ao cliente indicado ou, sem `clientId`, cadastra o cliente com o nome da parte.
 * O processo passa a ter esse cliente e o polo da parte.
 */
export async function definirClienteDaParte(partyId: string, clientId?: string | null): Promise<{ ok: true; clientId: string; criado: boolean } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  // Troca o cliente do processo: mesma regra de updateProcess.
  if (!(await pode(ctx, "processo.cliente"))) return NEGADO("ligar ou trocar o cliente do processo");
  if (!clientId && !(await pode(ctx, "cliente.editar"))) return NEGADO("cadastrar clientes");
  if (!uuid.safeParse(partyId).success) return fail("Parte não encontrada.");
  const { data: pt } = await ctx.supabase.from("process_parties").select("id, process_id, nome, polo, documento")
    .eq("id", partyId).eq("office_id", ctx.office.id).maybeSingle();
  if (!pt) return fail("Parte não encontrada.");
  let cid = clientId ?? null;
  let criado = false;
  if (cid) {
    if (!(await belongs(ctx, "clients", cid))) return fail("Cliente inválido.");
  } else {
    const doc = validarDocumento(pt.documento as string | null);
    const ins = await ctx.supabase.from("clients").insert({
      office_id: ctx.office.id, name: nomeExibicao(String(pt.nome)).slice(0, 160), document: doc.ok ? doc.valor : null, created_by: ctx.user.id,
    }).select("id").single();
    if (ins.error || !ins.data) {
      return fail(ins.error?.code === "23505" ? "Já existe cliente com esse CPF/CNPJ. Escolha-o na lista." : "Não foi possível cadastrar o cliente.");
    }
    cid = String(ins.data.id);
    criado = true;
    await logActivity(ctx.office.id, ctx.user.id, "client.created", "client", cid, { from: "process_party" });
  }
  const processId = String(pt.process_id);
  const polo = pt.polo === "outro" ? null : (pt.polo as string);
  const upd = await ctx.supabase.from("processes").update({ client_id: cid, ...(polo ? { polo } : {}) }).eq("id", processId).eq("office_id", ctx.office.id);
  if (upd.error) return fail("Não foi possível ligar o cliente ao processo.");
  await ctx.supabase.from("process_parties").update({ client_id: cid }).eq("id", partyId).eq("office_id", ctx.office.id);
  await logActivity(ctx.office.id, ctx.user.id, "process.client_from_party", "process", processId, { criado });
  revalidarProcesso(processId);
  revalidatePath("/app/clientes");
  return { ok: true, clientId: cid, criado };
}

/**
 * "Quem é o seu cliente?" com várias partes de uma vez: cada parte escolhida é ligada ao cliente já cadastrado
 * com o mesmo nome (clienteId) ou vira um cliente novo com o nome dela. O processo fica com o cliente da 1ª
 * escolhida (se ainda não tinha cliente) e o polo dela.
 */
export async function definirClientesDasPartes(processId: string, escolhas: { parteId: string; clienteId: string | null }[]): Promise<{ ok: true; criados: number; ligados: number } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  if (!(await pode(ctx, "processo.cliente"))) return NEGADO("ligar ou trocar o cliente do processo");
  const p = z.array(z.object({ parteId: z.string().uuid(), clienteId: z.string().uuid().nullable() })).min(1, "Escolha pelo menos uma parte.").max(20).safeParse(escolhas);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Escolha as partes.");
  if (!uuid.safeParse(processId).success) return fail("Processo não encontrado.");
  if (p.data.some((e) => !e.clienteId) && !(await pode(ctx, "cliente.editar"))) return NEGADO("cadastrar clientes");
  const { data: proc } = await ctx.supabase.from("processes").select("id, client_id").eq("id", processId).eq("office_id", ctx.office.id).maybeSingle();
  if (!proc) return fail("Processo não encontrado.");
  const ids = [...new Set(p.data.map((e) => e.parteId))];
  const { data: pts } = await ctx.supabase.from("process_parties").select("id, nome, polo, documento")
    .eq("office_id", ctx.office.id).eq("process_id", processId).in("id", ids);
  const partes = (pts ?? []) as { id: string; nome: string; polo: string; documento: string | null }[];
  if (partes.length !== ids.length) return fail("Uma das partes não é deste processo. Atualize a página.");
  for (const e of p.data) if (e.clienteId && !(await belongs(ctx, "clients", e.clienteId))) return fail("Cliente inválido.");

  let principal: { cid: string; polo: string } | null = null;
  let criados = 0, ligados = 0;
  for (const id of ids) {
    const e = p.data.find((x) => x.parteId === id)!;
    const pt = partes.find((x) => x.id === id)!;
    let cid = e.clienteId;
    if (!cid) {
      const doc = validarDocumento(pt.documento);
      const ins = await ctx.supabase.from("clients").insert({
        office_id: ctx.office.id, name: nomeExibicao(String(pt.nome)).slice(0, 160), document: doc.ok ? doc.valor : null, created_by: ctx.user.id,
      }).select("id").single();
      if (ins.error || !ins.data) {
        return fail(ins.error?.code === "23505" ? `Já existe cliente com o CPF/CNPJ de ${nomeExibicao(pt.nome)}. Ligue pelo cadastro do cliente.` : "Não foi possível cadastrar o cliente.");
      }
      cid = String(ins.data.id);
      criados++;
      await logActivity(ctx.office.id, ctx.user.id, "client.created", "client", cid, { from: "process_party" });
    } else ligados++;
    const up = await ctx.supabase.from("process_parties").update({ client_id: cid }).eq("id", id).eq("office_id", ctx.office.id);
    if (up.error) return fail("Não foi possível ligar o cliente à parte.");
    principal ??= { cid, polo: pt.polo };
  }
  if (principal && !proc.client_id) {
    const polo = principal.polo === "outro" ? null : principal.polo;
    const upd = await ctx.supabase.from("processes").update({ client_id: principal.cid, ...(polo ? { polo } : {}) }).eq("id", processId).eq("office_id", ctx.office.id);
    if (upd.error) return fail("Não foi possível ligar o cliente ao processo.");
  }
  await logActivity(ctx.office.id, ctx.user.id, "process.client_from_party", "process", processId, { criados, ligados, partes: ids.length });
  revalidarProcesso(processId);
  revalidatePath("/app/clientes");
  return { ok: true, criados, ligados };
}

/* =====================================================================
 * Publicações do DJEN para um processo (cadastro em lote e ficha)
 * ===================================================================== */

/** Traz 30 dias de publicações do processo no DJEN e liga ao processo. */
export async function buscarPublicacoesProcesso(processId: string): Promise<{ ok: true; inseridas: number } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.criar", "processo.editar"))) return NEGADO("buscar publicações de processos");
  if (!uuid.safeParse(processId).success) return fail("Processo não encontrado.");
  const { data: proc } = await ctx.supabase.from("processes").select("id, numero").eq("id", processId).eq("office_id", ctx.office.id).maybeSingle();
  if (!proc) return fail("Processo não encontrado.");
  if (!(await permitido(`djen-processo:${ctx.office.id}`, 300, 3600))) return fail("Muitas buscas nesta hora. As publicações continuam chegando pela captura.");
  const numero = String(proc.numero);
  try {
    const r = await syncProcessoPorNumero(ctx.office.id, numero, 30);
    if (!r.ok) return fail(r.error ?? "Não foi possível consultar o DJEN agora.");
    if (r.inseridas > 0) await linkProcess(ctx, processId, numero);
    revalidarProcesso(processId);
    return { ok: true, inseridas: r.inseridas };
  } catch (e) {
    console.error("buscarPublicacoesProcesso", (e as Error).message);
    return fail("Não foi possível consultar o DJEN agora.");
  }
}

/* =====================================================================
 * Cadastro em lote (item 47)
 * ===================================================================== */

const LOTE_MAX = 200;

/** Quais números da lista já estão cadastrados (para a prévia). */
export async function previewLote(numeros: string[]): Promise<{ ok: true; existentes: Record<string, string> } | Fail> {
  const ctx = await requireOffice();
  const p = z.array(z.string().max(30)).max(LOTE_MAX, `Até ${LOTE_MAX} números por vez.`).safeParse(numeros);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Lista inválida.");
  const validos = [...new Set(p.data.map(cnjDigits).filter(isValidCNJ))];
  const existentes: Record<string, string> = {};
  for (let i = 0; i < validos.length; i += 100) {
    const { data } = await ctx.supabase.from("processes").select("id, numero").eq("office_id", ctx.office.id).in("numero", validos.slice(i, i + 100));
    for (const x of data ?? []) existentes[String(x.numero)] = String(x.id);
  }
  return { ok: true, existentes };
}

export type LinhaLote = { clientId?: string | null; area?: string | null };

/**
 * Cadastra vários processos de uma vez. Cliente e área valem para todo o lote, e cada linha
 * pode ter os seus em `porLinha` (chave: número só com dígitos), que têm prioridade.
 * Não busca no DJEN aqui: a tela chama buscarPublicacoesProcesso um a um, com progresso.
 */
export async function cadastrarLote(input: {
  numeros: string[]; responsibleId?: string | null; clientId?: string | null; area?: string | null;
  porLinha?: Record<string, LinhaLote>;
}): Promise<
  { ok: true; criados: { id: string; numero: string }[]; jaExistiam: number; invalidos: number } | Fail
> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.criar"))) return NEGADO("cadastrar processos");
  const areaOpc = z.enum(AREA_KEYS).nullable().optional().or(z.literal(""));
  const p = z.object({
    numeros: z.array(z.string().max(30)).min(1, "Nenhum número selecionado.").max(LOTE_MAX, `Até ${LOTE_MAX} números por vez.`),
    responsibleId: z.string().uuid().nullable().optional(),
    clientId: z.string().uuid().nullable().optional(),
    area: areaOpc,
    porLinha: z.record(z.string().regex(/^\d{20}$/), z.object({
      clientId: z.string().uuid().nullable().optional().or(z.literal("")),
      area: areaOpc,
    })).optional(),
  }).safeParse(input);
  if (!p.success) {
    const m = p.error.issues[0]?.message ?? "";
    return fail(m && !/^(Invalid|Expected|Required)/.test(m) ? m : "Confira a lista.");
  }
  const resp = p.data.responsibleId || ctx.user.id;
  if (resp !== ctx.user.id && !(await isMember(ctx, resp))) return fail("Responsável inválido.", "responsible_id");
  if (resp !== ctx.user.id && !(await pode(ctx, "processo.responsavel_cadastro"))) return NEGADO("escolher outra pessoa como responsável");
  const porLinha = p.data.porLinha ?? {};
  if (Object.keys(porLinha).length > LOTE_MAX) return fail(`Até ${LOTE_MAX} números por vez.`);
  // Todos os clientes citados (do lote e das linhas) precisam ser do escritório
  const clientIds = [...new Set([p.data.clientId, ...Object.values(porLinha).map((l) => l.clientId)].filter((x): x is string => !!x))];
  if (clientIds.length) {
    const { data: cls } = await ctx.supabase.from("clients").select("id").eq("office_id", ctx.office.id).in("id", clientIds);
    if ((cls ?? []).length !== clientIds.length) return fail("Cliente inválido. Recarregue a página e tente de novo.", "client_id");
  }
  const clienteDe = (n: string) => {
    const l = porLinha[n];
    return l && l.clientId !== undefined ? l.clientId || null : p.data.clientId ?? null;
  };
  const areaDe = (n: string) => {
    const l = porLinha[n];
    return l && l.area !== undefined ? l.area || null : p.data.area || null;
  };

  const todos = p.data.numeros.map(cnjDigits);
  const validos = [...new Set(todos.filter(isValidCNJ))];
  const invalidos = todos.filter((n) => !isValidCNJ(n)).length;
  if (!validos.length) return fail("Nenhum número CNJ válido na lista.");

  const criados: { id: string; numero: string }[] = [];
  for (let i = 0; i < validos.length; i += 100) {
    const parte = validos.slice(i, i + 100);
    const { data, error } = await ctx.supabase.from("processes").upsert(parte.map((numero) => ({
      office_id: ctx.office.id, numero, numero_mask: maskCNJ(numero), tribunal: tribunalFromCNJ(numero),
      client_id: clienteDe(numero), area: areaDe(numero), responsible_id: resp,
      campos_origem: { tribunal: "manual" },
    })), { onConflict: "office_id,numero", ignoreDuplicates: true }).select("id, numero");
    if (error) {
      console.error("cadastrarLote", error.message);
      if (!criados.length && areaPendente(error)) return fail(AREA_PENDENTE);
      return criados.length
        ? { ok: true, criados, jaExistiam: validos.length - criados.length, invalidos }
        : fail("Não foi possível cadastrar os processos.");
    }
    for (const x of data ?? []) criados.push({ id: String(x.id), numero: String(x.numero) });
  }

  // Liga publicações já capturadas com esses números (só onde houver)
  const porNumero = new Map(criados.map((c) => [c.numero, c.id] as [string, string]));
  const comPub = new Set<string>();
  const nums = [...porNumero.keys()];
  for (let i = 0; i < nums.length; i += 50) {
    const parte = nums.slice(i, i + 50);
    const { data } = await ctx.supabase.from("publications").select("numero_processo").eq("office_id", ctx.office.id).in("numero_processo", parte).limit(1000);
    if ((data ?? []).length >= 1000) parte.forEach((n) => comPub.add(n));
    else for (const x of data ?? []) comPub.add(String(x.numero_processo));
  }
  for (const n of comPub) {
    const pid = porNumero.get(n);
    if (pid) await linkProcess(ctx, pid, n);
  }

  if (criados.length) await setOnboardingStep(ctx.office.id, "processos");
  await logActivity(ctx.office.id, ctx.user.id, "process.batch_created", "process", undefined, { criados: criados.length, invalidos });
  revalidatePath("/app", "layout");
  return { ok: true, criados, jaExistiam: validos.length - criados.length, invalidos };
}

/* =====================================================================
 * Completar com IA (item 102)
 * ===================================================================== */

export type CampoIA = "classe" | "area" | "fase" | "orgao" | "valor_causa" | "parte";
export type SugestaoIA = {
  campo: CampoIA;
  /** Texto, slug (área/fase), centavos em string (valor da causa) ou nome da parte */
  valor: string;
  /** Como mostrar o valor */
  rotulo: string;
  polo?: Polo;
  /** Trecho literal da publicação que justifica a sugestão */
  trecho: string;
  /** Data de disponibilização da publicação citada */
  data: string | null;
  publicacaoId: string | null;
  /**
   * true: o valor está escrito no trecho citado (classe, vara, parte, valor da causa).
   * false: dedução da IA a partir do trecho (área e fase são categorias nossas, não texto da publicação).
   */
  literal: boolean;
  /**
   * Valor que está hoje na ficha, já formatado para leitura ("Na ficha: X → Sugerido: Y").
   * null = campo vazio na ficha; ausente = não há ficha (processo ainda não cadastrado) ou cache antigo.
   */
  atual?: string | null;
};

/** Valores da ficha usados para comparar com as sugestões. */
type FichaIA = { classe: string | null; area: string | null; fase: string | null; orgao: string | null; valor: number | null };

/** Rótulo do valor atual do campo na ficha (null quando não informado; parte nova não tem valor atual). */
function rotuloNaFicha(campo: CampoIA, f: FichaIA): string | null {
  switch (campo) {
    case "classe": return f.classe?.trim() || null;
    case "orgao": return f.orgao?.trim() || null;
    case "area": return f.area ? (AREAS.find(([k]) => k === f.area)?.[1] ?? f.area) : null;
    case "fase": return f.fase ? (faseLabel(f.fase) ?? f.fase) : null;
    case "valor_causa": return typeof f.valor === "number" ? formatValorBR(f.valor) : null;
    default: return null;
  }
}

/** Ficha a partir da linha de `processes` (classe, area, etapa, orgao, valor_causa_cents). */
function fichaDoProcesso(p: Record<string, unknown>): FichaIA {
  return {
    classe: (p.classe as string | null) ?? null, area: (p.area as string | null) ?? null, fase: (p.etapa as string | null) ?? null,
    orgao: (p.orgao as string | null) ?? null, valor: typeof p.valor_causa_cents === "number" ? p.valor_causa_cents : null,
  };
}

/** Atualiza "Na ficha" de cada sugestão com o valor de agora (o cache pode ter sido gravado antes de uma edição). */
const comValorDaFicha = (lista: SugestaoIA[], f: FichaIA): SugestaoIA[] => lista.map((s) => ({ ...s, atual: rotuloNaFicha(s.campo, f) }));

type Fonte = { ref: string; id: string | null; data: string; texto: string; tribunal: string | null; classe: string | null; orgao: string | null };

const normTxt = (s: string) => s.normalize("NFC").replace(/[“”"]/g, "\"").replace(/\s+/g, " ").trim().toLowerCase();
/**
 * A citação precisa existir na publicação (anti-alucinação). Devolve só a parte conferida:
 * o trecho inteiro, se estiver no texto; senão, os primeiros 160 caracteres (o resto pode ter sido inventado).
 */
function citado(trecho: unknown, texto: string) {
  if (typeof trecho !== "string") return null;
  const t = normTxt(trecho);
  if (t.length < 6) return null;
  const alvo = normTxt(texto);
  const limpo = trecho.replace(/\s+/g, " ").trim();
  if (alvo.includes(t)) return limpo.slice(0, 300);
  if (t.length > 160 && alvo.includes(t.slice(0, 160))) return `${limpo.slice(0, 160)}…`;
  return null;
}

/** O valor sugerido está escrito no trecho conferido? (sem acento, minúsculas, espaços simples) */
function nomeNoTrecho(valor: string, trecho: string) {
  const v = nomeNorm(valor);
  return v.length >= 2 && nomeNorm(trecho).includes(v);
}

/** O valor da causa (centavos) aparece no trecho em algum formato usual (15.000,50 · 15000,50 · R$ 15.000). */
function valorNoTrecho(cents: number, trecho: string) {
  for (const m of trecho.matchAll(/\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?/g)) {
    if (parseValorBR(m[0]) === cents) return true;
  }
  return false;
}

const SYSTEM_IA = `Você ajuda advogados brasileiros a completar o cadastro de um processo a partir das publicações do DJEN.
Responda SOMENTE com JSON válido. Regras:
- Não invente. Cada sugestão precisa de "trecho": cópia LITERAL de uma frase curta da publicação indicada em "fonte" (ex.: "P1").
- Sem trecho literal que comprove, use null na sugestão.
- "area": uma destas chaves: ${AREAS.map(([k]) => k).join(", ")}.
- "fase": uma destas chaves: ${FASES.map(([k]) => k).join(", ")} (instrucao = produção de provas, perícia ou audiência de instrução; sentenca = sentença proferida, aguardando trânsito ou recurso; recursal = recurso pendente de julgamento; cumprimento = cumprimento de sentença ou execução; encerrado = arquivado ou baixado).
- "valor_causa": número em reais (ex.: 15000.50), só se o texto disser "valor da causa".
- "orgao": vara ou órgão julgador, como escrito no texto.
- "partes": pessoas e empresas que são PARTES (não advogados), com "polo": "ativo", "passivo" ou "terceiro".`;

/**
 * Lê as publicações do processo (cadastrado: `processId`; ainda não cadastrado: `numero`, consulta o DJEN)
 * e sugere classe, área, fase, vara, valor da causa e partes, cada um com o trecho citado e a data.
 * Nada é gravado aqui. Limite: 30 leituras por hora por escritório.
 */
export async function completarComIA(input: { processId?: string; numero?: string }): Promise<{ ok: true; sugestoes: SugestaoIA[]; lidas: number } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (iaDesligada(ctx)) return fail("A IA está desligada nas preferências do escritório.");
  if (!(await pode(ctx, "processo.criar", "processo.editar"))) return NEGADO("cadastrar ou editar processos");
  // As sugestões citam trechos das publicações: sem pub.ver, não lê.
  if (!(await pode(ctx, "pub.ver"))) return NEGADO("ver publicações");

  const fontes: Fonte[] = [];
  const atuais: { classe: string | null; area: string | null; fase: string | null; orgao: string | null; valor: number | null; partes: Set<string> } =
    { classe: null, area: null, fase: null, orgao: null, valor: null, partes: new Set() };

  if (input?.processId) {
    if (!uuid.safeParse(input.processId).success) return fail("Processo não encontrado.");
    const { data: proc } = await ctx.supabase.from("processes").select("id, classe, area, etapa, orgao, valor_causa_cents")
      .eq("id", input.processId).eq("office_id", ctx.office.id).maybeSingle();
    if (!proc) return fail("Processo não encontrado.");
    Object.assign(atuais, fichaDoProcesso(proc));
    const [{ data: pubs }, { data: pts }] = await Promise.all([
      ctx.supabase.from("publications").select("id, data_disponibilizacao, texto, tribunal, classe, orgao, ativo")
        .eq("office_id", ctx.office.id).eq("process_id", input.processId).order("data_disponibilizacao", { ascending: false }).limit(10),
      ctx.supabase.from("process_parties").select("nome, polo").eq("office_id", ctx.office.id).eq("process_id", input.processId).limit(200),
    ]);
    for (const x of (pts ?? []) as { nome: string; polo: string }[]) atuais.partes.add(`${x.polo}:${nomeNorm(x.nome)}`);
    for (const x of (pubs ?? []) as { id: string; data_disponibilizacao: string; texto: string | null; tribunal: string | null; classe: string | null; orgao: string | null; ativo?: boolean | null }[]) {
      if (x.ativo === false || !x.texto) continue;
      if (fontes.length >= 6) break;
      fontes.push({ ref: `P${fontes.length + 1}`, id: x.id, data: String(x.data_disponibilizacao).slice(0, 10), texto: x.texto, tribunal: x.tribunal, classe: x.classe, orgao: x.orgao });
    }
  } else if (input?.numero) {
    const d = cnjDigits(input.numero);
    if (!isValidCNJ(d)) return fail("Número CNJ inválido.", "numero");
    if (!(await permitido(`djen-consulta:${ctx.office.id}`, 30, 3600))) return fail("Limite de consultas ao DJEN nesta hora atingido. Tente mais tarde.");
    try {
      const r = await fetchDjenPage({ numeroProcesso: d, pagina: 1, itensPorPagina: 100 }, { deadline: Date.now() + 25_000 });
      const ativos = r.items.filter((i) => !isCancelada(i))
        .sort((a, b) => String(b.data_disponibilizacao).localeCompare(String(a.data_disponibilizacao)));
      for (const it of ativos.slice(0, 6)) {
        const texto = cleanDjenText(it.texto);
        if (!texto) continue;
        fontes.push({ ref: `P${fontes.length + 1}`, id: null, data: String(it.data_disponibilizacao).slice(0, 10), texto, tribunal: it.siglaTribunal ?? null, classe: it.nomeClasse ?? null, orgao: it.nomeOrgao ?? null });
      }
    } catch (e) {
      if (e instanceof RetryLater) return fail("O DJEN pediu uma pausa. Tente de novo em 1 minuto.");
      return fail("O DJEN não respondeu agora. Tente de novo mais tarde.");
    }
  } else {
    return fail("Informe o processo.");
  }

  if (!fontes.length) return fail("Ainda não há publicações deste processo para ler.");
  if (!(await permitido(`ia-processo:${ctx.office.id}`, 30, 3600))) return fail("Limite de 30 leituras com IA por hora atingido. Tente mais tarde.");

  // Até ~14 mil caracteres no total, as mais recentes primeiro
  let orc = 14_000;
  const blocos: string[] = [];
  for (const f of fontes) {
    if (orc <= 500) break;
    const t = f.texto.slice(0, Math.min(3_500, orc));
    orc -= t.length;
    blocos.push(`[${f.ref}] Disponibilizada em ${f.data} · ${f.tribunal ?? "-"} · ${f.orgao ?? "-"} · Classe: ${f.classe ?? "-"}\n"""\n${t}\n"""`);
  }
  const user = `${blocos.join("\n\n")}

Devolva o JSON:
{"classe":{"valor":string,"trecho":string,"fonte":"P1"}|null,
 "area":{"valor":string,"trecho":string,"fonte":"P1"}|null,
 "fase":{"valor":string,"trecho":string,"fonte":"P1"}|null,
 "orgao":{"valor":string,"trecho":string,"fonte":"P1"}|null,
 "valor_causa":{"valor":number,"trecho":string,"fonte":"P1"}|null,
 "partes":[{"nome":string,"polo":"ativo"|"passivo"|"terceiro","trecho":string,"fonte":"P1"}]}`;

  type Item = { valor?: unknown; trecho?: unknown; fonte?: unknown } | null | undefined;
  type Resp = { classe?: Item; area?: Item; fase?: Item; orgao?: Item; valor_causa?: Item; partes?: ({ nome?: unknown; polo?: unknown; trecho?: unknown; fonte?: unknown } | null)[] };
  let parsed: Resp | null = null;
  try {
    const { content } = await aiChat({
      feature: "completar_processo", officeId: ctx.office.id, userId: ctx.user.id, json: true, maxTokens: 1_200, temperature: 0.1,
      messages: [{ role: "system", content: SYSTEM_IA }, { role: "user", content: user }],
    });
    parsed = parseJsonLoose<Resp>(content);
  } catch (e) {
    console.error("completarComIA", (e as Error).message);
    return fail("A IA não respondeu agora. Tente de novo em instantes.");
  }
  if (!parsed) return fail("A IA devolveu uma resposta que não conseguimos ler. Tente de novo.");

  const fonteDe = (ref: unknown) => fontes.find((f) => f.ref === String(ref ?? "").trim().toUpperCase()) ?? null;
  /** Confere a citação na fonte indicada; se a IA errou a fonte, procura nas demais. */
  const conferir = (trecho: unknown, ref: unknown): { trecho: string; fonte: Fonte } | null => {
    const f = fonteDe(ref);
    if (f) { const t = citado(trecho, f.texto); if (t) return { trecho: t, fonte: f }; }
    for (const g of fontes) { const t = citado(trecho, g.texto); if (t) return { trecho: t, fonte: g }; }
    return null;
  };
  const sugestoes: SugestaoIA[] = [];
  /**
   * Só entra sugestão com trecho conferido na publicação. Classe, vara e parte precisam estar escritas
   * no próprio trecho; valor da causa, o número no trecho (a IA não pode citar um trecho real para
   * sustentar um valor que não está nele). Área e fase são dedução e vão marcadas como tal.
   */
  const push = (campo: CampoIA, valor: string, rotulo: string, it: Item, extra?: { polo?: Polo }) => {
    const c = conferir(it?.trecho, it?.fonte);
    if (!c) return;
    const deducao = campo === "area" || campo === "fase";
    const literal = !deducao && (campo === "valor_causa" ? valorNoTrecho(Number(valor), c.trecho) : nomeNoTrecho(valor, c.trecho));
    if (!deducao && !literal) return;
    sugestoes.push({
      campo, valor, rotulo, trecho: c.trecho, data: c.fonte.data, publicacaoId: c.fonte.id, literal, ...(extra ?? {}),
      // Só há "Na ficha" quando o processo já existe (no cadastro pelo número ainda não há ficha).
      ...(input.processId ? { atual: rotuloNaFicha(campo, atuais) } : {}),
    });
  };

  const str = (v: unknown, max: number) => (typeof v === "string" ? textoOuNull(v)?.slice(0, max) ?? null : null);
  const classe = str(parsed.classe?.valor, 120);
  if (classe && nomeNorm(classe) !== nomeNorm(atuais.classe)) push("classe", classe, classe, parsed.classe);
  const area = str(parsed.area?.valor, 30)?.toLowerCase() ?? null;
  const areaOk = AREAS.find(([k]) => k === area);
  if (areaOk && area !== atuais.area) push("area", areaOk[0], areaOk[1], parsed.area);
  const fase = str(parsed.fase?.valor, 30)?.toLowerCase() ?? null;
  const faseOk = FASES.find(([k]) => k === fase);
  if (faseOk && fase !== atuais.fase) push("fase", faseOk[0], faseOk[1], parsed.fase);
  const orgao = str(parsed.orgao?.valor, 200);
  if (orgao && nomeNorm(orgao) !== nomeNorm(atuais.orgao)) push("orgao", orgao, orgao, parsed.orgao);
  const vNum = Number(parsed.valor_causa?.valor);
  if (Number.isFinite(vNum) && vNum > 0 && vNum < 1e11) {
    const cents = Math.round(vNum * 100);
    if (cents !== atuais.valor) push("valor_causa", String(cents), formatValorBR(cents), parsed.valor_causa);
  }
  const vistos = new Set<string>();
  for (const pt of Array.isArray(parsed.partes) ? parsed.partes.slice(0, 30) : []) {
    const nome = str(pt?.nome, 200);
    const polo = (POLO_KEYS as readonly string[]).includes(String(pt?.polo)) ? (pt!.polo as Polo) : null;
    if (!nome || nome.length < 2 || !polo || polo === "outro") continue;
    const k = `${polo}:${nomeNorm(nome)}`;
    if (vistos.has(k) || atuais.partes.has(k)) continue;
    vistos.add(k);
    push("parte", nome, `${nomeExibicao(nome)} · ${POLO_CURTO[polo]}`, pt, { polo });
  }

  await logActivity(ctx.office.id, ctx.user.id, "process.ai_suggest", "process", input.processId, { lidas: fontes.length, sugestoes: sugestoes.length });
  return { ok: true, sugestoes, lidas: fontes.length };
}

/** Grava as sugestões escolhidas (origem "ia"). Valores são validados de novo aqui. */
export async function aplicarSugestoesIA(processId: string, escolhidas: { campo: CampoIA; valor: string; polo?: Polo }[]): Promise<{ ok: true; aplicadas: number } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  if (!(await belongs(ctx, "processes", processId))) return fail("Processo não encontrado.");
  const p = z.array(z.object({
    campo: z.enum(["classe", "area", "fase", "orgao", "valor_causa", "parte"]),
    valor: z.string().trim().min(1).max(200),
    polo: z.enum(POLO_KEYS).optional(),
  })).min(1, "Nenhuma sugestão escolhida.").max(40).safeParse(escolhidas);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Sugestões inválidas.");

  const patch: Record<string, unknown> = {};
  const origemNova: Record<string, Origem> = {};
  const partes: { nome: string; polo: Polo }[] = [];
  for (const s of p.data) {
    if (s.campo === "classe") { patch.classe = s.valor.slice(0, 120); origemNova.classe = "ia"; }
    else if (s.campo === "orgao") { patch.orgao = s.valor.slice(0, 200); origemNova.orgao = "ia"; }
    else if (s.campo === "area" && (AREA_KEYS as readonly string[]).includes(s.valor)) { patch.area = s.valor; origemNova.area = "ia"; }
    else if (s.campo === "fase" && (FASE_KEYS as readonly string[]).includes(s.valor)) { patch.etapa = s.valor; origemNova.fase = "ia"; }
    else if (s.campo === "valor_causa" && /^\d{1,13}$/.test(s.valor)) { patch.valor_causa_cents = Number(s.valor); origemNova.valor_causa = "ia"; }
    else if (s.campo === "parte" && s.polo && s.valor.length >= 2) partes.push({ nome: s.valor.replace(/\s+/g, " "), polo: s.polo });
  }
  let aplicadas = 0;
  if (Object.keys(patch).length) {
    const { data: atual } = await ctx.supabase.from("processes").select("campos_origem").eq("id", processId).eq("office_id", ctx.office.id).maybeSingle();
    patch.campos_origem = { ...((atual?.campos_origem as Record<string, string> | null) ?? {}), ...origemNova };
    const { error } = await ctx.supabase.from("processes").update(patch).eq("id", processId).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível gravar as sugestões.");
    aplicadas += Object.keys(origemNova).length;
  }
  if (partes.length) {
    const { data, error } = await ctx.supabase.from("process_parties").upsert(
      partes.map((x) => ({ office_id: ctx.office.id, process_id: processId, nome: x.nome, polo: x.polo, origem: "ia", created_by: ctx.user.id })),
      { onConflict: "process_id,polo,nome_norm", ignoreDuplicates: true },
    ).select("id");
    if (error) return fail(aplicadas ? "Os dados foram gravados, mas as partes não. Tente de novo." : "Não foi possível gravar as partes.");
    aplicadas += (data ?? []).length;
  }
  await tirarDoCacheDeSugestoes(ctx, processId, p.data.map((s) => `${s.campo}:${s.valor}`));
  await logActivity(ctx.office.id, ctx.user.id, "process.ai_applied", "process", processId, { campos: Object.keys(origemNova), partes: partes.length });
  revalidarProcesso(processId);
  return { ok: true, aplicadas };
}

/* =====================================================================
 * Leitura de andamentos do tribunal (DataJud): mostrada no cadastro
 * ===================================================================== */

export type LeituraTribunal = {
  ok: true;
  tribunal: string | null;
  /** lendo: o tribunal tem índice público e a última rodada leu; sem_indice: sem leitura automática;
   *  com_erro: a última tentativa falhou; aguardando: tem índice, mas ainda não houve rodada. */
  situacao: "lendo" | "sem_indice" | "com_erro" | "aguardando";
  ultimaLeitura: string | null;
};

/** Situação da leitura automática de andamentos (DataJud) do tribunal do número CNJ. Só leitura. */
export async function leituraDoTribunal(numero: string, tribunalDigitado?: string): Promise<LeituraTribunal | Fail> {
  const ctx = await requireOffice();
  const d = cnjDigits(numero);
  if (!isValidCNJ(d)) return fail("Número CNJ inválido.", "numero");
  const sigla = String(tribunalDigitado ?? "").trim().toUpperCase().slice(0, 20);
  const tribunal = (sigla && TRIBUNAL_RE.test(sigla) ? sigla : null) ?? tribunalFromCNJ(d);
  const { datajudAlias, datajudDisponivel } = await import("@/lib/datajud");
  if (!datajudDisponivel() || !datajudAlias(tribunal, d)) return { ok: true, tribunal, situacao: "sem_indice", ultimaLeitura: null };
  // tribunal_reads: legível por qualquer usuário autenticado (sem dado de escritório)
  const { data, error } = await ctx.supabase.from("tribunal_reads").select("last_ok_at, last_error_at")
    .eq("fonte", "datajud").eq("tribunal", tribunal ?? "").maybeSingle();
  if (error || !data) return { ok: true, tribunal, situacao: "aguardando", ultimaLeitura: null };
  const ok = (data.last_ok_at as string | null) ?? null;
  const erro = (data.last_error_at as string | null) ?? null;
  if (erro && (!ok || erro > ok)) return { ok: true, tribunal, situacao: "com_erro", ultimaLeitura: ok };
  return { ok: true, tribunal, situacao: ok ? "lendo" : "aguardando", ultimaLeitura: ok };
}

/* =====================================================================
 * Paridade: ações em lote, fase, exclusão, partes com papel, anotações,
 * resumo e sugestões da IA, documentos do processo
 * ===================================================================== */

const LOTE_SELECAO_MAX = 50;
const idsSchema = z.array(z.string().uuid()).min(1, "Marque pelo menos um processo.").max(LOTE_SELECAO_MAX, `Até ${LOTE_SELECAO_MAX} processos por vez.`);

/** Processos do escritório entre os ids pedidos (id, responsável e fase atuais). */
async function processosDoEscritorio(ctx: Ctx, ids: string[]) {
  const { data } = await ctx.supabase.from("processes").select("id, responsible_id, etapa, campos_origem").eq("office_id", ctx.office.id).in("id", ids);
  return (data ?? []) as { id: string; responsible_id: string | null; etapa: string; campos_origem: Record<string, string> | null }[];
}

/**
 * Lote: troca o responsável dos processos marcados. Com `levarTrabalho`, prazos abertos, compromissos futuros
 * e tarefas abertas de cada processo que estavam com o responsável anterior (ou sem ninguém) vão junto.
 * As publicações seguem o responsável do processo.
 */
export async function trocarResponsavelLote(input: { ids: string[]; responsavelId: string | null; levarTrabalho: boolean }): Promise<
  { ok: true; processos: number; prazos: number; compromissos: number; tarefas: number; falhas: number } | Fail
> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  if (!(await pode(ctx, "processo.responsavel"))) return NEGADO("trocar o responsável de processos");
  const p = z.object({ ids: idsSchema, responsavelId: z.string().uuid().nullable(), levarTrabalho: z.boolean() }).safeParse(input);
  if (!p.success) { const m = p.error.issues[0]?.message ?? ""; return fail(m && !/^(Invalid|Expected|Required)/.test(m) ? m : "Escolha o novo responsável."); }
  const novo = p.data.responsavelId;
  if (novo && !(await isMember(ctx, novo))) return fail("Responsável inválido.", "responsible_id");
  const procs = await processosDoEscritorio(ctx, [...new Set(p.data.ids)]);
  if (!procs.length) return fail("Processos não encontrados. Atualize a página.");
  const ids = procs.map((x) => x.id);
  const { error } = await ctx.supabase.from("processes").update({ responsible_id: novo }).eq("office_id", ctx.office.id).in("id", ids);
  if (error) return fail("Não foi possível trocar o responsável.");

  let prazos = 0, compromissos = 0, tarefas = 0, falhas = 0;
  if (p.data.levarTrabalho && novo) {
    const agora = new Date().toISOString();
    // Agrupa pelo responsável anterior: só sai da pessoa que estava (ou do que estava sem ninguém)
    const porAnterior = new Map<string, string[]>();
    for (const x of procs) {
      if (x.responsible_id === novo) continue;
      const k = x.responsible_id ?? "";
      porAnterior.set(k, [...(porAnterior.get(k) ?? []), x.id]);
    }
    for (const [anterior, grupo] of porAnterior) {
      const filtro = anterior ? `assigned_to.is.null,assigned_to.eq.${anterior}` : "assigned_to.is.null";
      const d = await ctx.supabase.from("deadlines").update({ assigned_to: novo }).eq("office_id", ctx.office.id).in("process_id", grupo)
        .in("status", ["sugerido", "confirmado"]).is("done_at", null).or(filtro).select("id");
      if (d.error) falhas++; else prazos += (d.data ?? []).length;
      const e = await ctx.supabase.from("events").update({ assigned_to: novo }).eq("office_id", ctx.office.id).in("process_id", grupo)
        .gte("starts_at", agora).or(filtro).select("id");
      if (e.error) falhas++; else compromissos += (e.data ?? []).length;
      const t = await ctx.supabase.from("tasks").update({ assigned_to: novo }).eq("office_id", ctx.office.id).in("process_id", grupo)
        .neq("col", "feito").is("archived_at", null).or(filtro).select("id");
      if (t.error) falhas++; else tarefas += (t.data ?? []).length;
    }
  }
  for (const id of ids) {
    await logActivity(ctx.office.id, ctx.user.id, "process.updated", "process", id, { campos: ["responsible_id"], lote: true, levar: p.data.levarTrabalho });
  }
  revalidatePath("/app", "layout");
  return { ok: true, processos: ids.length, prazos, compromissos, tarefas, falhas };
}

/** Lote: todos os processos marcados passam para a fase escolhida. */
export async function mudarFaseLote(input: { ids: string[]; fase: string }): Promise<{ ok: true; processos: number } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  const p = z.object({ ids: idsSchema, fase: z.enum(FASE_KEYS, { errorMap: () => ({ message: "Escolha a nova fase." }) }) }).safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Confira os dados.");
  const procs = await processosDoEscritorio(ctx, [...new Set(p.data.ids)]);
  if (!procs.length) return fail("Processos não encontrados. Atualize a página.");
  for (const x of procs.filter((y) => y.etapa !== p.data.fase)) {
    const origem = { ...(x.campos_origem ?? {}), fase: "manual" };
    const { error } = await ctx.supabase.from("processes").update({ etapa: p.data.fase, campos_origem: origem }).eq("id", x.id).eq("office_id", ctx.office.id);
    if (error) return fasePendente(error) ? fail(FASE_PENDENTE) : fail("Não foi possível mudar a fase de todos. Atualize e confira.");
    await logActivity(ctx.office.id, ctx.user.id, "process.etapa", "process", x.id, { from: x.etapa, to: p.data.fase, lote: true });
  }
  revalidatePath("/app", "layout");
  return { ok: true, processos: procs.length };
}

/** Ficha: muda a fase (trilha / "Mudar a fase"). */
export async function mudarFaseProcesso(id: string, fase: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  if (!(FASE_KEYS as readonly string[]).includes(fase)) return fail("Fase inválida.");
  if (!uuid.safeParse(id).success) return fail("Processo não encontrado.");
  const { data: cur } = await ctx.supabase.from("processes").select("etapa, campos_origem").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  if (!cur) return fail("Processo não encontrado.");
  if (cur.etapa === fase) return { ok: true };
  const origem = { ...((cur.campos_origem as Record<string, string> | null) ?? {}), fase: "manual" };
  const { error } = await ctx.supabase.from("processes").update({ etapa: fase, campos_origem: origem }).eq("id", id).eq("office_id", ctx.office.id);
  if (error) return fasePendente(error) ? fail(FASE_PENDENTE) : fail("Não foi possível mudar a fase.");
  await logActivity(ctx.office.id, ctx.user.id, "process.etapa", "process", id, { from: cur.etapa, to: fase });
  revalidarProcesso(id);
  revalidatePath("/app/board");
  return { ok: true };
}

/** Sugestão de fase da IA (processes.etapa_sugerida): aplicar ou manter a atual. */
export async function decidirFaseSugerida(id: string, aplicar: boolean): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  if (!uuid.safeParse(id).success) return fail("Processo não encontrado.");
  const { data: cur } = await ctx.supabase.from("processes").select("etapa, etapa_sugerida").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  if (!cur) return fail("Processo não encontrado.");
  const sug = cur.etapa_sugerida as string | null;
  if (!sug || !(FASE_KEYS as readonly string[]).includes(sug)) return fail("Não há sugestão de fase agora.");
  if (aplicar) {
    const r = await mudarFaseProcesso(id, sug);
    // Sugestão aplicada sai do banco (senão volta a aparecer quando a fase mudar de novo)
    if (r.ok) await ctx.supabase.from("processes").update({ etapa_sugerida: null }).eq("id", id).eq("office_id", ctx.office.id);
    return r;
  }
  // "Manter o meu": some até a IA sugerir outra fase
  const { error } = await ctx.supabase.from("processes").update({ etapa_ignorada: sug, etapa_sugerida: null }).eq("id", id).eq("office_id", ctx.office.id);
  if (error) return fail("Não foi possível guardar a escolha.");
  await logActivity(ctx.office.id, ctx.user.id, "process.etapa_mantida", "process", id, { sugerida: sug, atual: cur.etapa });
  revalidarProcesso(id);
  revalidatePath("/app/board");
  return { ok: true };
}

/**
 * Exclui o processo (permissão "processo.excluir"). Partes, anotações e documentos saem junto;
 * publicações, prazos, agenda, tarefas e lançamentos ficam, sem o vínculo.
 */
export async function excluirProcesso(id: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.excluir"))) return NEGADO("excluir processos");
  if (!uuid.safeParse(id).success) return fail("Processo não encontrado.");
  const { data: proc } = await ctx.supabase.from("processes").select("id, numero, numero_mask").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  if (!proc) return fail("Processo não encontrado.");
  // Caminhos dos arquivos antes da linha (a exclusão em cascata apagaria só os registros)
  const { data: docs, error: docsErr } = await ctx.supabase.from("process_documents").select("path").eq("office_id", ctx.office.id).eq("process_id", id).limit(1000);
  const paths = docsErr ? [] : ((docs ?? []) as { path: string }[]).map((d) => d.path);
  const { error, count } = await ctx.supabase.from("processes").delete({ count: "exact" }).eq("id", id).eq("office_id", ctx.office.id);
  if (error || !count) return fail("Não foi possível excluir o processo.");
  if (paths.length) await createAdminClient().storage.from(BUCKET_DOCS).remove(paths).catch(() => null);
  await logActivity(ctx.office.id, ctx.user.id, "process.deleted", "process", id, { numero: proc.numero_mask ?? proc.numero });
  revalidatePath("/app", "layout");
  return { ok: true };
}

/* ---------- Partes com papel processual (edição em lote) ---------- */

export type ParteEdicao = { id?: string | null; nome: string; papel: string; cliente: boolean };

type DbErr = { code?: string; message?: string } | null;

/**
 * "Salvar partes": grava nome, papel (o polo sai do papel) e "É nosso cliente" de todas as partes de uma vez;
 * inclui as novas e remove as que saíram da lista. Parte marcada como cliente fica ligada ao cliente do processo
 * (sem cliente no processo, cadastra o cliente com o nome da parte e liga ao processo).
 */
export async function salvarPartes(processId: string, lista: ParteEdicao[]): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  const p = z.array(z.object({
    id: z.string().uuid().nullable().optional(),
    nome: z.string().trim().min(2, "Informe o nome de cada parte (mínimo 2 letras).").max(200, "Nome muito longo."),
    papel: z.enum(PAPEL_KEYS, { errorMap: () => ({ message: "Escolha o papel de cada parte." }) }),
    cliente: z.boolean(),
  })).max(60, "Até 60 partes.").safeParse(lista);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Confira as partes.", "partes");
  if (!uuid.safeParse(processId).success) return fail("Processo não encontrado.");
  const { data: proc } = await ctx.supabase.from("processes").select("id, client_id, polo").eq("id", processId).eq("office_id", ctx.office.id).maybeSingle();
  if (!proc) return fail("Processo não encontrado.");
  const { data: atuaisRaw } = await ctx.supabase.from("process_parties").select("id, nome, polo, client_id").eq("office_id", ctx.office.id).eq("process_id", processId).limit(200);
  const atuais = (atuaisRaw ?? []) as { id: string; nome: string; polo: string; client_id: string | null }[];
  const vistos = new Set<string>();
  for (const x of p.data) {
    const k = `${poloDoPapel(x.papel)}:${nomeNorm(x.nome)}`;
    if (vistos.has(k)) return fail(`"${x.nome}" aparece duas vezes do mesmo lado.`, "partes");
    vistos.add(k);
    if (x.id && !atuais.some((a) => a.id === x.id)) return fail("Uma das partes não é deste processo. Atualize a página.", "partes");
  }

  // Cliente do processo: o atual ou, se alguém foi marcado e não há cliente, um novo com o nome da parte
  let clientId = (proc.client_id as string | null) ?? null;
  let poloCliente: string | null = (proc.polo as string | null) ?? null;
  const marcadas = p.data.filter((x) => x.cliente);
  if (marcadas.length && !clientId) {
    // Ligar o cliente ao processo pede "processo.cliente", como em updateProcess.
    if (!(await pode(ctx, "processo.cliente"))) return fail("Sua função não permite ligar o cliente ao processo. Desmarque \"É nosso cliente\" ou peça a quem pode.", "partes");
    if (!(await pode(ctx, "cliente.editar"))) return fail("Sua função não permite cadastrar clientes. Ligue um cliente ao processo em \"Editar dados\".", "partes");
    const ins = await ctx.supabase.from("clients").insert({ office_id: ctx.office.id, name: nomeExibicao(marcadas[0].nome).slice(0, 160), created_by: ctx.user.id }).select("id").single();
    if (ins.error || !ins.data) return fail("Não foi possível cadastrar o cliente.", "partes");
    clientId = String(ins.data.id);
    await logActivity(ctx.office.id, ctx.user.id, "client.created", "client", clientId, { from: "process_party" });
  }
  if (marcadas.length) { const pol = poloDoPapel(marcadas[0].papel); if (pol !== "outro") poloCliente = pol; }

  /** Grava com o papel; sem a coluna (migração pendente), grava sem ele. */
  const comPapel = async (row: Record<string, unknown>, papel: string, run: (r: Record<string, unknown>) => PromiseLike<{ error: DbErr }>) => {
    const r = await run({ ...row, papel });
    if (r.error && colunaAusente(r.error)) return run(row);
    return r;
  };
  // Remove as que saíram
  const ficam = new Set(p.data.map((x) => x.id).filter((x): x is string => !!x));
  const sair = atuais.filter((a) => !ficam.has(a.id)).map((a) => a.id);
  if (sair.length) {
    const { error } = await ctx.supabase.from("process_parties").delete().eq("office_id", ctx.office.id).in("id", sair);
    if (error) return fail("Não foi possível remover as partes que saíram.", "partes");
  }
  // Atualiza as que ficam
  for (const x of p.data) {
    if (!x.id) continue;
    const a = atuais.find((y) => y.id === x.id)!;
    const cid = x.cliente ? clientId : a.client_id === clientId ? null : a.client_id;
    const row = { nome: x.nome.replace(/\s+/g, " "), polo: poloDoPapel(x.papel), client_id: cid };
    const r = await comPapel(row, x.papel, (rw) => ctx.supabase.from("process_parties").update(rw).eq("id", x.id!).eq("office_id", ctx.office.id));
    if (r.error) return fail(r.error.code === "23505" ? `"${x.nome}" já está desse lado do processo.` : "Não foi possível salvar as partes.", "partes");
  }
  // Inclui as novas
  for (const x of p.data) {
    if (x.id) continue;
    const row = {
      office_id: ctx.office.id, process_id: processId, nome: x.nome.replace(/\s+/g, " "), polo: poloDoPapel(x.papel),
      origem: "manual", created_by: ctx.user.id, client_id: x.cliente ? clientId : null,
    };
    const r = await comPapel(row, x.papel, (rw) => ctx.supabase.from("process_parties").insert(rw));
    if (r.error) return fail(r.error.code === "23505" ? `"${x.nome}" já está desse lado do processo.` : "Não foi possível incluir as partes.", "partes");
  }
  if (clientId !== proc.client_id || poloCliente !== proc.polo) {
    await ctx.supabase.from("processes").update({ client_id: clientId, polo: poloCliente }).eq("id", processId).eq("office_id", ctx.office.id);
  }
  await logActivity(ctx.office.id, ctx.user.id, "process.parties_saved", "process", processId, { partes: p.data.length, removidas: sair.length });
  revalidarProcesso(processId);
  return { ok: true };
}

/* ---------- Anotações da equipe ---------- */

export async function anotarProcesso(processId: string, texto: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("anotar em processos");
  const body = String(texto ?? "").trim();
  if (!body) return fail("Escreva a anotação.", "texto");
  if (body.length > 4000) return fail("Anotação muito longa (máx. 4.000).", "texto");
  if (!(await belongs(ctx, "processes", processId))) return fail("Processo não encontrado.");
  const { error } = await ctx.supabase.from("process_notes").insert({ office_id: ctx.office.id, process_id: processId, body, created_by: ctx.user.id });
  if (error) return colunaAusente(error) ? fail(MIGRACAO_PENDENTE) : fail("Não foi possível salvar a anotação.");
  revalidarProcesso(processId);
  return { ok: true };
}

export async function apagarAnotacao(noteId: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!uuid.safeParse(noteId).success) return fail("Anotação não encontrada.");
  const { data: n } = await ctx.supabase.from("process_notes").select("id, process_id, created_by").eq("id", noteId).eq("office_id", ctx.office.id).maybeSingle();
  if (!n) return fail("Anotação não encontrada.");
  const socio = ctx.role === "owner" || ctx.role === "admin";
  if (n.created_by !== ctx.user.id && !socio) return fail("Só quem escreveu (ou um(a) sócio(a)) apaga a anotação.");
  const { error, count } = await ctx.supabase.from("process_notes").delete({ count: "exact" }).eq("id", noteId).eq("office_id", ctx.office.id);
  if (error || !count) return fail("Não foi possível apagar a anotação.");
  revalidarProcesso(String(n.process_id));
  return { ok: true };
}

/* ---------- Resumo do processo pela IA ---------- */

export type ItemResumo = { texto: string; pub: string | null; data: string | null };
export type ResumoIA = {
  titulo: string; linha: string; bullets: ItemResumo[]; mudou: ItemResumo[]; atencao: ItemResumo[];
  proximo: ItemResumo | null; base: number; ate: string | null;
};

const SYSTEM_RESUMO = `Você resume processos judiciais brasileiros para o advogado do caso, a partir das publicações do DJEN.
Responda SOMENTE com JSON válido. Seja factual e curto, em português claro. Não invente: cada item cita a publicação de onde saiu ("fonte": "P1", "P2"...).
Não dê conselho jurídico definitivo; "proximo" é uma sugestão de providência.`;

/**
 * Gera (ou refaz) o resumo do processo com a IA: título de uma linha, pontos principais, o que mudou,
 * pontos de atenção e próximo passo, cada item com a publicação de origem. Grava em processes.resumo_ia.
 * Limite: 30 leituras por hora por escritório (o mesmo do "Completar com IA").
 */
export async function gerarResumoIA(processId: string): Promise<{ ok: true; resumo: ResumoIA } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (iaDesligada(ctx)) return fail("A IA está desligada nas preferências do escritório.");
  if (!(await pode(ctx, "pub.ver"))) return NEGADO("ver publicações");
  // O resumo é gravado no processo: sem "processo.editar" a gravação seria recusada depois de gastar a IA.
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("atualizar o resumo do processo");
  if (!uuid.safeParse(processId).success) return fail("Processo não encontrado.");
  const { data: proc, error: pe } = await ctx.supabase.from("processes").select("id, classe, orgao, tribunal, etapa, ia_desligada")
    .eq("id", processId).eq("office_id", ctx.office.id).maybeSingle();
  if (pe && colunaAusente(pe)) return fail(MIGRACAO_PENDENTE);
  if (!proc) return fail("Processo não encontrado.");
  if (proc.ia_desligada) return fail("A IA está desligada neste processo.");
  const { data: pubsRaw } = await ctx.supabase.from("publications").select("id, data_disponibilizacao, texto, ativo")
    .eq("office_id", ctx.office.id).eq("process_id", processId).order("data_disponibilizacao", { ascending: false }).limit(12);
  const pubs = ((pubsRaw ?? []) as { id: string; data_disponibilizacao: string; texto: string | null; ativo?: boolean | null }[])
    .filter((x) => x.ativo !== false && x.texto).slice(0, 8);
  if (!pubs.length) return fail("Ainda não há publicações deste processo para resumir.");
  if (!(await permitido(`ia-processo:${ctx.office.id}`, 30, 3600))) return fail("Limite de 30 leituras com IA por hora atingido. Tente mais tarde.");

  let orc = 14_000;
  const fontes = pubs.map((x, i) => ({ ref: `P${i + 1}`, id: x.id, data: String(x.data_disponibilizacao).slice(0, 10), texto: String(x.texto) }));
  const blocos: string[] = [];
  for (const f of fontes) {
    if (orc <= 500) break;
    const t = f.texto.slice(0, Math.min(3_000, orc));
    orc -= t.length;
    blocos.push(`[${f.ref}] Disponibilizada em ${f.data}\n"""\n${t}\n"""`);
  }
  const user = `Processo: ${proc.classe ?? "classe não informada"} · ${proc.orgao ?? proc.tribunal ?? ""} · fase atual: ${faseLabel(proc.etapa as string) ?? "-"}.
Publicações (mais recente primeiro):

${blocos.join("\n\n")}

Devolva o JSON:
{"titulo": string (até 90 caracteres, a situação atual),
 "linha": string (até 140 caracteres, para a lista de processos),
 "bullets": [{"texto": string, "fonte": "P1"}] (2 a 4 itens: em poucas palavras),
 "mudou": [{"texto": string, "fonte": "P1"}] (o que mudou na publicação mais recente),
 "atencao": [{"texto": string, "fonte": "P1"}] (prazos, riscos, pedidos do juízo),
 "proximo": {"texto": string, "fonte": "P1"} | null}`;
  type It = { texto?: unknown; fonte?: unknown } | null | undefined;
  type Resp = { titulo?: unknown; linha?: unknown; bullets?: It[]; mudou?: It[]; atencao?: It[]; proximo?: It };
  let parsed: Resp | null = null;
  try {
    const { content } = await aiChat({
      feature: "resumo_processo", officeId: ctx.office.id, userId: ctx.user.id, json: true, maxTokens: 1_200, temperature: 0.2,
      messages: [{ role: "system", content: SYSTEM_RESUMO }, { role: "user", content: user }],
    });
    parsed = parseJsonLoose<Resp>(content);
  } catch (e) {
    console.error("gerarResumoIA", (e as Error).message);
    return fail("A IA não respondeu agora. Tente de novo em instantes.");
  }
  if (!parsed) return fail("A IA devolveu uma resposta que não conseguimos ler. Tente de novo.");
  const txt = (v: unknown, max: number) => (typeof v === "string" ? textoOuNull(v)?.slice(0, max) ?? null : null);
  const item = (it: It): ItemResumo | null => {
    const t = txt(it?.texto, 400);
    if (!t) return null;
    const f = fontes.find((x) => x.ref === String(it?.fonte ?? "").trim().toUpperCase()) ?? null;
    return { texto: t, pub: f?.id ?? null, data: f?.data ?? null };
  };
  const lista = (v: unknown, max: number) => (Array.isArray(v) ? v.map((x) => item(x as It)).filter((x): x is ItemResumo => !!x).slice(0, max) : []);
  const resumo: ResumoIA = {
    titulo: txt(parsed.titulo, 120) ?? "Resumo do processo",
    linha: txt(parsed.linha, 160) ?? txt(parsed.titulo, 160) ?? "",
    bullets: lista(parsed.bullets, 5), mudou: lista(parsed.mudou, 5), atencao: lista(parsed.atencao, 6),
    proximo: item(parsed.proximo), base: fontes.length, ate: fontes[0]?.data ?? null,
  };
  const { error } = await ctx.supabase.from("processes").update({ resumo_ia: resumo, resumo_ia_em: new Date().toISOString(), resumo_conferido_em: null, resumo_conferido_por: null })
    .eq("id", processId).eq("office_id", ctx.office.id);
  if (error) return colunaAusente(error) ? fail(MIGRACAO_PENDENTE) : fail("Não foi possível guardar o resumo.");
  await logActivity(ctx.office.id, ctx.user.id, "process.ai_summary", "process", processId, { base: fontes.length });
  revalidarProcesso(processId);
  return { ok: true, resumo };
}

/** "Marcar como conferido" (ou desmarcar) o resumo da IA. */
export async function marcarResumoConferido(processId: string, conferido: boolean): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  if (!(await belongs(ctx, "processes", processId))) return fail("Processo não encontrado.");
  const { error } = await ctx.supabase.from("processes").update(conferido
    ? { resumo_conferido_em: new Date().toISOString(), resumo_conferido_por: ctx.user.id }
    : { resumo_conferido_em: null, resumo_conferido_por: null }).eq("id", processId).eq("office_id", ctx.office.id);
  if (error) return colunaAusente(error) ? fail(MIGRACAO_PENDENTE) : fail("Não foi possível marcar.");
  revalidarProcesso(processId);
  return { ok: true };
}

/** "Desligar a IA neste processo" (resumo e sugestões) ou religar. */
export async function alternarIAProcesso(processId: string, desligar: boolean): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  if (!(await belongs(ctx, "processes", processId))) return fail("Processo não encontrado.");
  const { error } = await ctx.supabase.from("processes").update({ ia_desligada: desligar }).eq("id", processId).eq("office_id", ctx.office.id);
  if (error) return colunaAusente(error) ? fail(MIGRACAO_PENDENTE) : fail("Não foi possível salvar.");
  await logActivity(ctx.office.id, ctx.user.id, desligar ? "process.ai_off" : "process.ai_on", "process", processId);
  revalidarProcesso(processId);
  return { ok: true };
}

/* ---------- Sugestões de campos sempre visíveis (cache) ---------- */

const chaveSugestao = (s: { campo: string; valor: string }) => `${s.campo}:${s.valor}`;

async function tirarDoCacheDeSugestoes(ctx: Ctx, processId: string, chaves: string[]) {
  const { data, error } = await ctx.supabase.from("processes").select("ia_sugestoes").eq("id", processId).eq("office_id", ctx.office.id).maybeSingle();
  if (error || !data || !Array.isArray(data.ia_sugestoes)) return;
  const resto = (data.ia_sugestoes as SugestaoIA[]).filter((s) => !chaves.includes(chaveSugestao(s)));
  await ctx.supabase.from("processes").update({ ia_sugestoes: resto }).eq("id", processId).eq("office_id", ctx.office.id);
}

/**
 * Card "Sugestões" da ficha: devolve as sugestões guardadas; relê com a IA quando ainda não leu
 * ou quando chegou publicação depois da última leitura (ou com `forcar`).
 */
export async function sugestoesDoProcesso(processId: string, forcar = false): Promise<{ ok: true; sugestoes: SugestaoIA[]; lidoEm: string | null } | Fail> {
  const ctx = await requireOffice();
  const vazio = { ok: true as const, sugestoes: [] as SugestaoIA[], lidoEm: null };
  if (iaDesligada(ctx)) return vazio;
  if (!uuid.safeParse(processId).success) return fail("Processo não encontrado.");
  const { data: proc, error } = await ctx.supabase.from("processes").select("id, ia_sugestoes, ia_sugestoes_em, ia_desligada, classe, area, etapa, orgao, valor_causa_cents")
    .eq("id", processId).eq("office_id", ctx.office.id).maybeSingle();
  if (error) return colunaAusente(error) ? vazio : fail("Não foi possível carregar as sugestões.");
  if (!proc || proc.ia_desligada) return vazio;
  // "Na ficha: X" sempre com o valor de agora, mesmo nas sugestões guardadas antes de uma edição.
  const guardadas = Array.isArray(proc.ia_sugestoes) ? comValorDaFicha(proc.ia_sugestoes as SugestaoIA[], fichaDoProcesso(proc)) : null;
  const em = (proc.ia_sugestoes_em as string | null) ?? null;
  const { data: ult } = await ctx.supabase.from("publications").select("created_at").eq("office_id", ctx.office.id).eq("process_id", processId)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  const novaPub = !!ult && (!em || String(ult.created_at) > em);
  if (guardadas && !novaPub && !forcar) return { ok: true, sugestoes: guardadas, lidoEm: em };
  if (!ult) return { ok: true, sugestoes: guardadas ?? [], lidoEm: em };
  // Só quem pode gravar dispara uma leitura nova (custa IA); os demais veem o que já foi lido.
  if (!officeHasAccess(ctx.office) || !(await pode(ctx, "processo.editar"))) return { ok: true, sugestoes: guardadas ?? [], lidoEm: em };
  const r = await completarComIA({ processId });
  if (!r.ok) return guardadas ? { ok: true, sugestoes: guardadas, lidoEm: em } : r;
  const agora = new Date().toISOString();
  await ctx.supabase.from("processes").update({ ia_sugestoes: r.sugestoes, ia_sugestoes_em: agora }).eq("id", processId).eq("office_id", ctx.office.id);
  return { ok: true, sugestoes: r.sugestoes, lidoEm: agora };
}

/** "Manter o meu": a sugestão sai do card (até uma nova leitura trazer outra). */
export async function descartarSugestaoIA(processId: string, s: { campo: string; valor: string }): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("editar processos");
  if (!(await belongs(ctx, "processes", processId))) return fail("Processo não encontrado.");
  await tirarDoCacheDeSugestoes(ctx, processId, [chaveSugestao(s)]);
  return { ok: true };
}

/* ---------- Documentos do processo ---------- */

const BUCKET_DOCS = "processos-documentos";
const DOC_MAX = 30 * 1024 * 1024;
const COTA_ESCRITORIO = 5 * 1024 * 1024 * 1024;
const TIPOS_DOC: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", heic: "image/heic", webp: "image/webp",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain", csv: "text/csv",
};
const nomeArquivo = (s: unknown) => String(s ?? "").replace(/[^\p{L}\p{N}._ ()-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 180);

/**
 * Bytes usados pelo escritório. office_storage_bytes (migração de clientes) já soma documentos de clientes
 * e de processos; sem ela, conta só os de processos (não somar os dois: contaria os de processos duas vezes).
 */
async function bytesUsados(ctx: Ctx) {
  const total = await ctx.supabase.rpc("office_storage_bytes", { p_office: ctx.office.id });
  if (!total.error) return Number(total.data) || 0;
  const proc = await ctx.supabase.rpc("process_storage_bytes", { p_office: ctx.office.id });
  return Number(proc.data) || 0;
}

/** Passo 1 do envio: confere tipo, tamanho e cota e devolve a URL assinada para o navegador enviar direto ao Storage. */
export async function prepararEnvioDocumento(processId: string, arq: { nome: string; tamanho: number }): Promise<{ ok: true; path: string; token: string; contentType: string } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("enviar documentos");
  if (!(await pode(ctx, "documento.enviar"))) return NEGADO("enviar documentos");
  if (!(await belongs(ctx, "processes", processId))) return fail("Processo não encontrado.");
  const tamanho = Number(arq?.tamanho);
  if (!Number.isFinite(tamanho) || tamanho <= 0) return fail("Escolha um arquivo.");
  if (tamanho > DOC_MAX) return fail("Arquivo maior que 30 MB.");
  const ext = String(arq?.nome ?? "").split(".").pop()?.toLowerCase() ?? "";
  const mime = TIPOS_DOC[ext];
  if (!mime) return fail("Envie PDF, imagem (JPG, PNG, HEIC), Word, Excel ou texto.");
  if ((await bytesUsados(ctx)) + tamanho > COTA_ESCRITORIO) return fail("O escritório chegou aos 5 GB de documentos. Apague arquivos antigos para enviar novos.");
  if (!(await permitido(`proc-doc:${ctx.user.id}`, 120, 3600))) return fail("Muitos envios nesta hora. Tente mais tarde.");
  const path = `${ctx.office.id}/${processId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext === "jpeg" ? "jpg" : ext}`;
  const { data, error } = await createAdminClient().storage.from(BUCKET_DOCS).createSignedUploadUrl(path);
  if (error || !data?.token) return fail("Não foi possível preparar o envio.");
  return { ok: true, path, token: data.token, contentType: mime };
}

/** Passo 2: confere que o arquivo chegou (tamanho real) e registra o documento no processo. */
export async function confirmarDocumento(processId: string, arq: { path: string; nome: string }): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "processo.editar"))) return NEGADO("enviar documentos");
  if (!(await pode(ctx, "documento.enviar"))) return NEGADO("enviar documentos");
  if (!(await belongs(ctx, "processes", processId))) return fail("Processo não encontrado.");
  const path = String(arq?.path ?? "");
  const prefixo = `${ctx.office.id}/${processId}/`;
  const arquivo = path.startsWith(prefixo) ? path.slice(prefixo.length) : "";
  if (!/^\d{13}-[a-z0-9]{1,8}\.[a-z]{3,4}$/.test(arquivo)) return fail("Arquivo inválido.");
  const admin = createAdminClient();
  const { data: lista, error } = await admin.storage.from(BUCKET_DOCS).list(`${ctx.office.id}/${processId}`, { search: arquivo, limit: 5 });
  const obj = (lista ?? []).find((o) => o.name === arquivo);
  if (error || !obj) return fail("O arquivo não chegou. Tente de novo.");
  const meta = (obj.metadata ?? {}) as { size?: number; mimetype?: string };
  const size = Number(meta.size) || 0;
  if (size <= 0 || size > DOC_MAX) {
    await admin.storage.from(BUCKET_DOCS).remove([path]).catch(() => null);
    return fail("Arquivo vazio ou maior que 30 MB.");
  }
  const ext = arquivo.split(".").pop() ?? "";
  const nome = nomeArquivo(arq?.nome) || `documento.${ext}`;
  const { error: insErr } = await admin.from("process_documents").insert({
    office_id: ctx.office.id, process_id: processId, path, name: nome, mime: TIPOS_DOC[ext] ?? (meta.mimetype ?? "application/octet-stream"),
    size_bytes: size, created_by: ctx.user.id,
  });
  if (insErr) {
    await admin.storage.from(BUCKET_DOCS).remove([path]).catch(() => null);
    return colunaAusente(insErr) ? fail(MIGRACAO_PENDENTE) : fail("Não foi possível registrar o documento.");
  }
  await logActivity(ctx.office.id, ctx.user.id, "process.document_added", "process", processId, { size });
  revalidarProcesso(processId);
  return { ok: true };
}

/** Apaga um documento do processo (o próprio com "Enviar documentos"; de outra pessoa com "Remover documento de outra pessoa"). */
export async function apagarDocumento(docId: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  const [enviar, gerirOutros] = await Promise.all([pode(ctx, "documento.enviar"), pode(ctx, "documento.gerir_outros")]);
  if (!enviar && !gerirOutros) return NEGADO("apagar documentos");
  if (!uuid.safeParse(docId).success) return fail("Documento não encontrado.");
  const { data: d } = await ctx.supabase.from("process_documents").select("id, process_id, path, created_by").eq("id", docId).eq("office_id", ctx.office.id).maybeSingle();
  if (!d) return fail("Documento não encontrado.");
  // Confere a autoria antes de apagar a linha e o arquivo (o arquivo sai pelo servidor, sem RLS).
  if (!gerirOutros && !(enviar && d.created_by === ctx.user.id)) return fail("Só quem enviou o documento (ou quem pode remover documentos de outras pessoas) consegue apagá-lo.");
  const { error, count } = await createAdminClient().from("process_documents").delete({ count: "exact" }).eq("id", docId).eq("office_id", ctx.office.id);
  if (error || !count) return fail("Não foi possível apagar o documento.");
  await createAdminClient().storage.from(BUCKET_DOCS).remove([String(d.path)]).catch(() => null);
  await logActivity(ctx.office.id, ctx.user.id, "process.document_removed", "process", String(d.process_id));
  revalidarProcesso(String(d.process_id));
  return { ok: true };
}
