"use server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { validarDocumento, onlyDigits, formatDoc, normalizeDoc, isValidCPF, normalizeBusca, maskPhone } from "@/lib/doc";
import { can } from "@/lib/permissions";
import { ESTADOS_CIVIS, UFS, type Qualificacao } from "@/app/app/(shell)/clientes/qualificacao";
import { TELEFONE_ERRO, telefoneValido, caminhoDocumentoValido, DOC_BUCKET, lerBloqueios, type CanalLgpd } from "@/app/app/(shell)/clientes/regras";
import { createAdminClient } from "@/lib/supabase/server";

/*
 * Clientes (versão nova): canal preferido (item 75) e CPF/CNPJ sem duplicidade no escritório (item 76).
 * Substitui createClientAction/updateClientAction de actions.ts nas telas de Clientes.
 */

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

const CANAIS = ["ligacao", "whatsapp", "email", "nenhum"] as const;

const txt = (max: number, rotulo: string) => z.string().max(max, `${rotulo}: no máximo ${max} caracteres.`).optional();
const clientSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome (mínimo 2 letras).").max(160, "Nome muito longo."),
  document: z.string().max(30, "Documento muito longo.").optional(),
  email: z.string().trim().max(200, "E-mail muito longo.").email("E-mail inválido.").optional().or(z.literal("")),
  phone: z.string().max(30, "Telefone muito longo.").optional(),
  notes: z.string().max(2000, "Observações muito longas (máx. 2.000 caracteres).").optional(),
  preferred_channel: z.enum(CANAIS).optional().or(z.literal("")),
  // Qualificação (item PF/PJ): só vale se o formulário mandar "qualificacao=1"
  qualificacao: z.literal("1").optional(),
  tipo_pessoa: z.enum(["pf", "pj"]).optional().or(z.literal("")),
  rg: txt(30, "RG"),
  estado_civil: z.enum(ESTADOS_CIVIS.map(([k]) => k) as [string, ...string[]]).optional().or(z.literal("")),
  profissao: txt(120, "Profissão"),
  nacionalidade: txt(60, "Nacionalidade"),
  cep: txt(12, "CEP"),
  logradouro: txt(200, "Endereço"),
  endereco_numero: txt(20, "Número"),
  complemento: txt(120, "Complemento"),
  bairro: txt(120, "Bairro"),
  cidade: txt(120, "Cidade"),
  uf: z.enum(UFS).optional().or(z.literal("")),
  razao_social: txt(200, "Razão social"),
  nome_fantasia: txt(200, "Nome fantasia"),
  representante_nome: txt(160, "Representante"),
  representante_cpf: txt(20, "CPF do representante"),
  representante_cargo: txt(80, "Cargo do representante"),
});

type ClientData = {
  name: string; document: string | null; email: string | null; phone: string | null; notes: string | null;
  preferred_channel: (typeof CANAIS)[number] | null;
};

function parseClientForm(form: FormData): { ok: true; data: ClientData; qualif: Qualificacao | null } | Fail {
  const raw = Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
  const p = clientSchema.safeParse(raw);
  if (!p.success) {
    const issue = p.error.issues[0];
    return fail(issue?.message || "Confira os dados do cliente.", issue?.path?.[0] != null ? String(issue.path[0]) : undefined);
  }
  const doc = validarDocumento(p.data.document);
  if (!doc.ok) return fail(doc.error, "document");
  let qualif: Qualificacao | null = null;
  if (p.data.qualificacao === "1") {
    const t = (s?: string) => String(s ?? "").replace(/\s+/g, " ").trim() || null;
    const tipo = p.data.tipo_pessoa || (doc.tipo === "cnpj" ? "pj" : doc.tipo === "cpf" ? "pf" : null);
    if (tipo === "pf" && doc.tipo === "cnpj") return fail("Para pessoa física, informe um CPF.", "document");
    if (tipo === "pj" && doc.tipo === "cpf") return fail("Para pessoa jurídica, informe um CNPJ.", "document");
    const cep = onlyDigits(p.data.cep);
    if (cep && cep.length !== 8) return fail("CEP precisa de 8 números.", "cep");
    const repCpf = onlyDigits(p.data.representante_cpf);
    if (repCpf && !isValidCPF(repCpf)) return fail("CPF do representante inválido.", "representante_cpf");
    const pf = tipo !== "pj", pj = tipo === "pj";
    qualif = {
      tipo_pessoa: tipo,
      rg: pf ? t(p.data.rg) : null,
      estado_civil: pf ? p.data.estado_civil || null : null,
      profissao: pf ? t(p.data.profissao) : null,
      nacionalidade: pf ? t(p.data.nacionalidade) : null,
      cep: cep || null,
      logradouro: t(p.data.logradouro), endereco_numero: t(p.data.endereco_numero), complemento: t(p.data.complemento),
      bairro: t(p.data.bairro), cidade: t(p.data.cidade), uf: p.data.uf || null,
      razao_social: pj ? t(p.data.razao_social) : null,
      nome_fantasia: pj ? t(p.data.nome_fantasia) : null,
      representante_nome: pj ? t(p.data.representante_nome) : null,
      representante_cpf: pj ? repCpf || null : null,
      representante_cargo: pj ? t(p.data.representante_cargo) : null,
    };
  }
  // Telefone vai para o banco só com dígitos (mesma regra de actions.ts; a tela aplica a máscara).
  const phone = onlyDigits(p.data.phone) || null;
  if (phone && !telefoneValido(phone)) return fail(TELEFONE_ERRO, "phone");
  const canal = p.data.preferred_channel || null;
  if (canal === "whatsapp" && !phone) return fail("Para WhatsApp, informe o celular.", "phone");
  if (canal === "ligacao" && !phone) return fail("Para ligação, informe o telefone.", "phone");
  const email = p.data.email?.trim().toLowerCase() || null;
  if (canal === "email" && !email) return fail("Para e-mail, informe o endereço.", "email");
  return {
    ok: true,
    data: { name: p.data.name, document: doc.valor, email, phone, notes: p.data.notes?.trim() || null, preferred_channel: canal },
    qualif,
  };
}

/** Já existe outro cliente do escritório com o mesmo CPF/CNPJ? Devolve o nome. */
async function duplicado(ctx: Ctx, document: string | null, exceptId?: string): Promise<string | null> {
  if (!document) return null;
  // Registros antigos podem ter sido gravados com máscara (ex.: 529.982.247-25). Até a migração
  // normalizar a coluna, compara pelas duas formas: só caracteres (como gravamos hoje) e mascarada.
  const formas = [...new Set([normalizeDoc(document), formatDoc(normalizeDoc(document))].filter(Boolean))];
  let q = ctx.supabase.from("clients").select("id, name").eq("office_id", ctx.office.id).in("document", formas);
  if (exceptId) q = q.neq("id", exceptId);
  const { data } = await q.limit(1);
  const row = (data ?? [])[0] as { id: string; name: string } | undefined;
  return row ? row.name : null;
}

/** Mensagem de duplicado. Sem cliente.ver, não revela o nome do outro cliente. */
async function dupMsg(ctx: Ctx, doc: string, nome: string) {
  return (await can(ctx, "cliente.ver"))
    ? `Já existe um cliente com o documento ${formatDoc(doc)}: ${nome}.`
    : `Já existe um cliente com o documento ${formatDoc(doc)}.`;
}

/** Coluna inexistente (migração pendente): PostgREST PGRST204 ou Postgres 42703. */
const colunaFaltando = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === "PGRST204" || e.code === "42703" || /column .* does not exist|could not find the .* column/i.test(e.message ?? ""));

/**
 * Grava. Tenta com a qualificação (20261208000500_1) e o canal preferido; se as colunas ainda não existirem
 * (migração pendente), grava sem a qualificação e, por fim, só com os campos básicos.
 * Devolve qualifSalva=false quando a qualificação não pôde ser gravada.
 */
async function gravar(ctx: Ctx, data: ClientData, qualif: Qualificacao | null, id?: string) {
  const sem = { name: data.name, document: data.document, email: data.email, phone: data.phone, notes: data.notes };
  const tentativas: Record<string, unknown>[] = qualif ? [{ ...data, ...qualif }, data, sem] : [data, sem];
  let qualifSalva = !qualif;
  // Erro de coluna na 1ª tentativa (com qualificação) desce para a próxima; outros erros param ali.
  const proxima = (e: { code?: string; message?: string } | null, i: number) =>
    !!e && e.code !== "23505" && i < tentativas.length - 1 && (!qualif || i > 0 || colunaFaltando(e));
  if (id) {
    let r = await ctx.supabase.from("clients").update(tentativas[0]).eq("id", id).eq("office_id", ctx.office.id);
    let i = 0;
    while (proxima(r.error, i)) {
      i++;
      r = await ctx.supabase.from("clients").update(tentativas[i]).eq("id", id).eq("office_id", ctx.office.id);
    }
    if (!r.error && i === 0) qualifSalva = true;
    return { id, error: r.error, qualifSalva };
  }
  const row = { office_id: ctx.office.id, created_by: ctx.user.id };
  let r = await ctx.supabase.from("clients").insert({ ...tentativas[0], ...row }).select("id").single();
  let i = 0;
  while (proxima(r.error, i)) {
    i++;
    r = await ctx.supabase.from("clients").insert({ ...tentativas[i], ...row }).select("id").single();
  }
  if (!r.error && i === 0) qualifSalva = true;
  return { id: (r.data as { id: string } | null)?.id, error: r.error, qualifSalva };
}

const AVISO_QUALIF = "Salvo, mas os dados de qualificação (RG, endereço, PF/PJ) só ficam guardados depois da atualização do banco.";
const AVISO_VIGIAR = "Salvo, mas a vigilância do nome no DJEN só fica disponível depois da atualização do banco.";

/**
 * "Vigiar o nome no DJEN" (clients.vigiar_nome, migração 20261208000700_1). Só age se o formulário mostrou o
 * interruptor (vigiar_nome_campo=1). Coluna ausente: não grava e devolve o aviso. Nunca derruba o salvamento.
 */
async function gravarVigiar(ctx: Ctx, id: string, form: FormData, novo: boolean): Promise<string | null> {
  if (form.get("vigiar_nome_campo") !== "1") return null;
  const vigiar = form.get("vigiar_nome") === "on";
  if (novo && !vigiar) return null; // o padrão do banco já é "não vigiar"
  const { data, error } = await ctx.supabase.from("clients").update({ vigiar_nome: vigiar })
    .eq("id", id).eq("office_id", ctx.office.id).neq("vigiar_nome", vigiar).select("id");
  if (error) return colunaFaltando(error) || error.code === "42P01" ? (vigiar ? AVISO_VIGIAR : null) : "Salvo, mas não foi possível gravar a vigilância do nome no DJEN.";
  if (data?.length) await logActivity(ctx.office.id, ctx.user.id, vigiar ? "client.name_watch_on" : "client.name_watch_off", "client", id);
  return null;
}

export async function createClientV2(form: FormData): Promise<{ ok: true; id: string; aviso?: string } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "cliente.editar"))) return fail("Sua função não cadastra clientes. Peça a um(a) sócio(a).");
  const p = parseClientForm(form);
  if (!p.ok) return p;
  const dup = await duplicado(ctx, p.data.document);
  if (dup) return fail(await dupMsg(ctx, p.data.document!, dup), "document");
  const { id, error, qualifSalva } = await gravar(ctx, p.data, p.qualif);
  if (error?.code === "23505") return fail("Já existe um cliente com este CPF/CNPJ.", "document");
  if (error || !id) return fail("Não foi possível salvar.");
  await logActivity(ctx.office.id, ctx.user.id, "client.created", "client", id, p.qualif?.tipo_pessoa ? { tipo: p.qualif.tipo_pessoa } : {});
  const avisoVigiar = await gravarVigiar(ctx, id, form, true);
  revalidatePath("/app/clientes");
  const aviso = !qualifSalva ? AVISO_QUALIF : avisoVigiar;
  return aviso ? { ok: true, id, aviso } : { ok: true, id };
}

export async function updateClientV2(id: string, form: FormData): Promise<{ ok: true; aviso?: string } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "cliente.editar"))) return fail("Sua função não edita clientes. Peça a um(a) sócio(a).");
  if (!uuid.safeParse(id).success) return fail("Cliente não encontrado.");
  const { data: atual } = await ctx.supabase.from("clients").select("id").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  if (!atual) return fail("Cliente não encontrado.");
  const p = parseClientForm(form);
  if (!p.ok) return p;
  const dup = await duplicado(ctx, p.data.document, id);
  if (dup) return fail(await dupMsg(ctx, p.data.document!, dup), "document");
  const { error, qualifSalva } = await gravar(ctx, p.data, p.qualif, id);
  if (error?.code === "23505") return fail("Já existe um cliente com este CPF/CNPJ.", "document");
  if (error) return fail("Não foi possível salvar.");
  await logActivity(ctx.office.id, ctx.user.id, "client.updated", "client", id);
  const avisoVigiar = await gravarVigiar(ctx, id, form, false);
  revalidatePath("/app/clientes");
  revalidatePath(`/app/clientes/${id}`);
  revalidatePath("/app/publicacoes/possiveis");
  const aviso = !qualifSalva ? AVISO_QUALIF : avisoVigiar;
  return aviso ? { ok: true, aviso } : { ok: true };
}

/* =====================================================================
 * Ficha do cliente em abas (paridade): anotações internas, privacidade (LGPD),
 * documentos, juntar cadastros e excluir com limpeza dos arquivos.
 * Migração: supabase/migrations/20261210000600_1_paridade_clientes.sql
 * ===================================================================== */

type DbErr = { code?: string; message?: string; hint?: string } | null;
const tabelaFaltando = (e: DbErr) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /relation .* does not exist|could not find the table/i.test(e.message ?? ""));
const funcaoFaltando = (e: DbErr) => !!e && (e.code === "PGRST202" || e.code === "42883" || /could not find the function/i.test(e.message ?? ""));
const AVISO_BANCO = "Este recurso fica disponível depois da atualização do banco.";
const isSocio = (ctx: Ctx) => ctx.role === "owner" || ctx.role === "admin";
const pode = async (ctx: Ctx, perm: Parameters<typeof can>[1]) => isSocio(ctx) || (await can(ctx, perm));

async function clienteDoEscritorio(ctx: Ctx, id: string) {
  if (!uuid.safeParse(id).success) return null;
  const { data } = await ctx.supabase.from("clients").select("id, name").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  return (data as { id: string; name: string } | null) ?? null;
}
function revalidarFicha(id: string) {
  revalidatePath(`/app/clientes/${id}`);
  revalidatePath("/app/clientes");
}

/** Nova anotação interna (só a equipe vê; fica fora da exportação do titular). */
export async function addClientNoteV2(clientId: string, body: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "cliente.editar"))) return fail("Sua função não edita clientes. Peça a um(a) sócio(a).");
  const texto = String(body ?? "").replace(/\r\n/g, "\n").trim();
  if (!texto) return fail("Escreva a anotação.", "body");
  if (texto.length > 4000) return fail("Anotação muito longa (máx. 4.000 caracteres).", "body");
  if (!(await clienteDoEscritorio(ctx, clientId))) return fail("Cliente não encontrado.");
  const profile = (ctx.profile ?? null) as { full_name?: string | null } | null;
  const autor = (profile?.full_name || ctx.user.email || "").slice(0, 200) || null;
  const { data, error } = await ctx.supabase.from("client_notes")
    .insert({ office_id: ctx.office.id, client_id: clientId, body: texto, author_name: autor, created_by: ctx.user.id }).select("id").single();
  if (error) return fail(tabelaFaltando(error) ? AVISO_BANCO : "Não foi possível salvar a anotação.");
  await logActivity(ctx.office.id, ctx.user.id, "client.note_added", "client", clientId, { note: (data as { id: string }).id });
  revalidarFicha(clientId);
  return { ok: true };
}

/** Apaga uma anotação (quem escreveu, ou quem tem "Remover anotação de outra pessoa"; a RLS confere de novo). */
export async function deleteClientNoteV2(noteId: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "cliente.editar")) && !(await pode(ctx, "anotacao.remover_outros"))) return fail("Sua função não edita clientes. Peça a um(a) sócio(a).");
  if (!uuid.safeParse(noteId).success) return fail("Anotação não encontrada.");
  const { data, error } = await ctx.supabase.from("client_notes").delete().eq("id", noteId).eq("office_id", ctx.office.id).select("id, client_id");
  if (error) return fail(tabelaFaltando(error) ? AVISO_BANCO : "Não foi possível apagar a anotação.");
  const row = (data ?? [])[0] as { id: string; client_id: string } | undefined;
  if (!row) return fail("Só quem escreveu a anotação (ou quem pode remover anotações de outras pessoas) consegue apagá-la.");
  await logActivity(ctx.office.id, ctx.user.id, "client.note_deleted", "client", row.client_id, { note: row.id });
  revalidarFicha(row.client_id);
  return { ok: true };
}

const CANAIS_BLOQUEAVEIS: CanalLgpd[] = ["whatsapp", "email", "ligacao"];

/**
 * Bloqueia (ou libera) um canal a pedido do titular, com data, motivo e quem registrou.
 * Bloquear o canal preferido limpa a preferência.
 */
export async function setChannelBlockV2(clientId: string, canal: string, bloquear: boolean, motivo = ""): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "cliente.consentimento"))) return fail("Sua função não registra autorização de contato. Peça a um(a) sócio(a).");
  if (!CANAIS_BLOQUEAVEIS.includes(canal as CanalLgpd)) return fail("Canal inválido.");
  if (!uuid.safeParse(clientId).success) return fail("Cliente não encontrado.");
  const { data: atual, error: e1 } = await ctx.supabase.from("clients").select("id, preferred_channel, canais_bloqueados")
    .eq("id", clientId).eq("office_id", ctx.office.id).maybeSingle();
  if (e1) return fail(colunaFaltando(e1) ? AVISO_BANCO : "Não foi possível ler o cliente.");
  if (!atual) return fail("Cliente não encontrado.");
  const a = atual as { preferred_channel: string | null; canais_bloqueados: unknown };
  const mapa = lerBloqueios(a.canais_bloqueados);
  const c = canal as CanalLgpd;
  if (bloquear) mapa[c] = { em: new Date().toISOString(), motivo: String(motivo ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || null, por: ctx.user.id };
  else delete mapa[c];
  const patch: Record<string, unknown> = { canais_bloqueados: mapa };
  if (bloquear && a.preferred_channel === c) patch.preferred_channel = null;
  const { error } = await ctx.supabase.from("clients").update(patch).eq("id", clientId).eq("office_id", ctx.office.id);
  if (error) return fail(colunaFaltando(error) ? AVISO_BANCO : "Não foi possível gravar.");
  await logActivity(ctx.office.id, ctx.user.id, bloquear ? "client.channel_blocked" : "client.channel_unblocked", "client", clientId, { canal: c });
  revalidarFicha(clientId);
  return { ok: true };
}

/** Apaga arquivos de documentos do Storage (só caminhos legítimos do escritório). Nunca derruba a ação. */
async function apagarArquivos(officeId: string, paths: unknown[]) {
  const ok = paths.filter((p): p is string => caminhoDocumentoValido(officeId, p));
  if (!ok.length) return;
  try { await createAdminClient().storage.from(DOC_BUCKET).remove(ok); } catch { /* arquivo órfão não impede a ação */ }
}

/**
 * Anonimiza o titular (LGPD): apaga nome, documento, contato, qualificação, anotações e documentos.
 * Recusado enquanto houver processo ligado ao cliente. Irreversível: exige "Anonimizar um cliente".
 */
export async function anonymizeClientV2(clientId: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "cliente.anonimizar"))) return fail("Sua função não permite anonimizar clientes. Peça a um(a) sócio(a).");
  if (!(await clienteDoEscritorio(ctx, clientId))) return fail("Cliente não encontrado.");
  const { data, error } = await ctx.supabase.rpc("anonymize_client", { p_office: ctx.office.id, p_client: clientId });
  if (error) {
    if (funcaoFaltando(error)) return fail(AVISO_BANCO);
    if (error.hint === "processo" || /processo ligado/i.test(error.message ?? "")) return fail("Este cliente tem processo ligado. Os dados servem à defesa e não podem ser anonimizados enquanto o processo estiver ligado.");
    if (error.code === "42501") return fail("Sua função não permite anonimizar clientes. Peça a um(a) sócio(a).");
    return fail("Não foi possível anonimizar agora.");
  }
  const paths = ((data as { paths?: unknown[] } | null)?.paths ?? []) as unknown[];
  await apagarArquivos(ctx.office.id, paths);
  await logActivity(ctx.office.id, ctx.user.id, "client.anonymized", "client", clientId, { documentos: paths.length });
  revalidatePath("/app", "layout");
  return { ok: true };
}

export type ClienteParaJuntar = { id: string; name: string; sub: string | null };

/** Busca o outro cadastro para juntar (mesmo escritório, sem o próprio). Sem "Ver clientes": lista vazia. */
export async function searchClientsForMergeV2(q: string, exceptId: string): Promise<ClienteParaJuntar[]> {
  const ctx = await requireOffice();
  if (!(await can(ctx, "cliente.ver"))) return [];
  const term = String(q ?? "").trim().slice(0, 60);
  const digits = onlyDigits(term);
  const letters = term.replace(/[\d\s().\-/+]/g, "");
  const needle = digits.length >= 3 && !letters.length ? digits : normalizeBusca(term).replace(/[%_,()\\]/g, " ").replace(/\s+/g, " ").trim();
  const base = () => {
    let b = ctx.supabase.from("clients").select("id, name, document, phone, email").eq("office_id", ctx.office.id);
    if (uuid.safeParse(exceptId).success) b = b.neq("id", exceptId);
    return b;
  };
  let r = needle.length >= 2 ? await base().ilike("search_text", `%${needle}%`).order("name").limit(12) : await base().order("name").limit(12);
  if (r.error && needle.length >= 2) r = await base().ilike("name", `%${term.replace(/[%_,()\\]/g, " ")}%`).order("name").limit(12);
  return ((r.data ?? []) as { id: string; name: string; document: string | null; phone: string | null; email: string | null }[]).map((c) => ({
    id: c.id, name: c.name,
    sub: [c.document ? formatDoc(c.document) : "", c.phone ? maskPhone(c.phone) : "", c.email ?? ""].filter(Boolean).join(" · ") || null,
  }));
}

/**
 * Junta dois cadastros: `absorbId` é absorvido por `keepId` (processos, lançamentos, agenda, tarefas, anotações e
 * documentos passam para `keepId`; campos vazios são completados) e sai da lista. Exige "Juntar clientes duplicados".
 */
export async function mergeClientsV2(keepId: string, absorbId: string): Promise<{ ok: true; nome: string } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "cliente.juntar"))) return fail("Sua função não junta cadastros de clientes. Peça a um(a) sócio(a).");
  if (keepId === absorbId) return fail("Escolha outro cadastro.");
  const [k, a] = await Promise.all([clienteDoEscritorio(ctx, keepId), clienteDoEscritorio(ctx, absorbId)]);
  if (!k || !a) return fail("Cliente não encontrado.");
  const { data, error } = await ctx.supabase.rpc("merge_clients", { p_office: ctx.office.id, p_keep: keepId, p_absorb: absorbId });
  if (error) {
    if (funcaoFaltando(error)) return fail(AVISO_BANCO);
    if (error.code === "42501") return fail("Sua função não junta cadastros de clientes. Peça a um(a) sócio(a).");
    return fail("Não foi possível juntar os cadastros agora.");
  }
  const d = (data ?? {}) as { movidos?: number; descartados?: number };
  await logActivity(ctx.office.id, ctx.user.id, "client.merged", "client", keepId, { absorvido: absorbId, nome_absorvido: a.name, movidos: d.movidos ?? 0, descartados: d.descartados ?? 0 });
  revalidatePath("/app", "layout");
  return { ok: true, nome: a.name };
}

/** Apaga um documento do cliente (o próprio com "Enviar documentos"; de outra pessoa com "Remover documento de outra pessoa"). */
export async function deleteClientDocumentV2(docId: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  const [enviar, gerirOutros] = await Promise.all([pode(ctx, "documento.enviar"), pode(ctx, "documento.gerir_outros")]);
  if (!enviar && !gerirOutros) return fail("Sua função não mexe em documentos. Peça a um(a) sócio(a).");
  if (!uuid.safeParse(docId).success) return fail("Documento não encontrado.");
  // Lê pela sessão (RLS: membro com "Ver clientes"), confere a regra aqui e apaga pelo servidor, como o envio.
  // (A função padrão no banco, perm_preset, pode não ter "documento.enviar" ainda; a regra do app vale.)
  const { data: achado, error: e1 } = await ctx.supabase.from("client_documents").select("id, client_id, path, name, created_by")
    .eq("id", docId).eq("office_id", ctx.office.id).maybeSingle();
  if (e1) return fail(tabelaFaltando(e1) ? AVISO_BANCO : "Não foi possível apagar o documento.");
  const row = achado as { id: string; client_id: string; path: string; name: string; created_by: string | null } | null;
  if (!row) return fail("Documento não encontrado.");
  if (!gerirOutros && !(enviar && row.created_by === ctx.user.id)) return fail("Só quem enviou o documento (ou quem pode remover documentos de outras pessoas) consegue apagá-lo.");
  const { error } = await createAdminClient().from("client_documents").delete().eq("id", row.id).eq("office_id", ctx.office.id);
  if (error) return fail("Não foi possível apagar o documento.");
  await apagarArquivos(ctx.office.id, [row.path]);
  await logActivity(ctx.office.id, ctx.user.id, "client.document_deleted", "client", row.client_id, { documento: row.id, nome: row.name });
  revalidarFicha(row.client_id);
  return { ok: true };
}

/**
 * Exclui o cliente (mesma regra de deleteClientAction em actions.ts) e apaga do Storage os documentos dele.
 * Com processos ou lançamentos ligados, pede confirmação (precisaConfirmar) e depois os deixa sem cliente.
 */
export async function deleteClientV2(id: string, desvincular = false): Promise<{ ok: true } | (Fail & { precisaConfirmar?: boolean })> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await pode(ctx, "cliente.excluir"))) return fail("Sua função não exclui clientes.");
  if (!(await clienteDoEscritorio(ctx, id))) return fail("Cliente não encontrado.");
  const [procs, fins] = await Promise.all([
    ctx.supabase.from("processes").select("id", { count: "exact", head: true }).eq("office_id", ctx.office.id).eq("client_id", id),
    ctx.supabase.from("financial_entries").select("id", { count: "exact", head: true }).eq("office_id", ctx.office.id).eq("client_id", id),
  ]);
  if (procs.error || fins.error) return fail("Não foi possível conferir os vínculos do cliente.");
  const processos = procs.count ?? 0, lancamentos = fins.count ?? 0;
  if ((processos || lancamentos) && !desvincular) {
    const partes = [processos ? `${processos} processo${processos > 1 ? "s" : ""}` : "", lancamentos ? `${lancamentos} lançamento${lancamentos > 1 ? "s" : ""}` : ""].filter(Boolean).join(" e ");
    return { ok: false, error: `Este cliente tem ${partes}. Confirme para excluir e deixar esses itens sem cliente.`, precisaConfirmar: true };
  }
  const docs = await ctx.supabase.from("client_documents").select("path").eq("office_id", ctx.office.id).eq("client_id", id).limit(5000);
  const paths = docs.error ? [] : ((docs.data ?? []) as { path: string }[]).map((d) => d.path);
  const { error } = await ctx.supabase.from("clients").delete().eq("id", id).eq("office_id", ctx.office.id);
  if (error) return fail("Não foi possível excluir.");
  await apagarArquivos(ctx.office.id, paths);
  await logActivity(ctx.office.id, ctx.user.id, "client.deleted", "client", id, { processos, lancamentos, documentos: paths.length });
  revalidatePath("/app", "layout");
  return { ok: true };
}
