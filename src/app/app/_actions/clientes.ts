"use server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { validarDocumento, onlyDigits, formatDoc, normalizeDoc, isValidCPF } from "@/lib/doc";
import { can } from "@/lib/permissions";
import { ESTADOS_CIVIS, UFS, type Qualificacao } from "@/app/app/(shell)/clientes/qualificacao";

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
  if (phone && (phone.length < 8 || phone.length > 13)) return fail("Telefone inválido. Use DDD + número.", "phone");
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
  if (!(await can(ctx, "cliente.editar"))) return fail("Sua função não cadastra clientes. Peça a um sócio.");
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
  if (!(await can(ctx, "cliente.editar"))) return fail("Sua função não edita clientes. Peça a um sócio.");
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
