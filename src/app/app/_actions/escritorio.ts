"use server";
/**
 * Ações do Escritório: equipe, funções e acessos, convites, OAB da pessoa, IA, preferências,
 * nome e cidade, importação (desfazer) e começar do zero.
 * Todas devolvem { ok:true, ... } | { ok:false, error, field? } e nunca lançam.
 */
import { revalidatePath } from "next/cache";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { sha256 } from "@/lib/security";
import { appUrl } from "@/lib/site";
import { caminhoDeRetorno } from "@/lib/cadastro";
import { validarOab } from "@/lib/oab";
import { decidirInclusaoOab, encerrarTesteECobrarAgora, reservarTesteOab, liberarTesteOab, OAB_CORRIDA_MSG } from "@/lib/teste-oab";
import { onlyDigits } from "@/lib/doc";
import { UFS } from "@/lib/plans";
import { syncOabNowAction } from "@/app/app/actions";
import { setOnboardingStep } from "@/lib/onboarding";
import { recusaPausarOab } from "@/lib/oab-permanencia-servidor";
import { iniciarCarteiraDaOabIncluida } from "@/lib/carteira-oab";
import { sendPush } from "@/lib/push";
import {
  can, forgetPerms, funcaoPadrao, funcoesDoEscritorio, isPerm, ADMIN_ONLY_PERMS, OWNER_ONLY_PERMS, defaultFunctionKey, resolvePerms,
  type Perm, type CustomRoleRow, type FuncaoEfetiva,
} from "@/lib/permissions";
import { AREAS, DOC_STORAGE, EXPORT_PEDIDOS_DIA, EXPORT_VALIDADE_DIAS, type Area } from "@/app/app/(shell)/escritorio/lib";
import { consultaPublica, type ConsultaPublica } from "@/app/app/(shell)/escritorio/consulta-publica";

type Fail = { ok: false; error: string; field?: string };
type R = { ok: true } | Fail;
const fail = (error: string, field?: string): Fail => (field ? { ok: false, error, field } : { ok: false, error });
const uuid = z.string().uuid();

const BLOCKED: Fail = { ok: false, error: "Seu escritório está em modo leitura. Assine um plano para continuar editando." };
/** Bloqueio de escrita: modo leitura do plano ou "ver como função" (nada é salvo na visualização). */
const bloqueio = (ctx: { preview?: unknown }): Fail => (ctx.preview ? { ok: false, error: PREVIEW_BLOCKED_MSG } : BLOCKED);
async function ctxWithAccess() {
  const ctx = await requireOffice();
  return { ...ctx, blocked: !officeHasAccess(ctx.office) };
}
type Ctx = Awaited<ReturnType<typeof requireOffice>>;

const NEGADO = (o: string) => fail(`Sua função não permite ${o}. Fale com um(a) sócio(a).`);
/** Quem pode concordar com a cobrança na hora (fim do teste): sócio que gerencia o plano, como no /api/checkout. */
async function podeCobrarPlano(ctx: Ctx) {
  return (ctx.role === "owner" || ctx.role === "admin") && (await can(ctx, "plano.gerenciar"));
}
const isAdminRole = (ctx: Ctx) => ctx.role === "owner" || ctx.role === "admin";

async function belongsOab(ctx: Ctx, id: string) {
  if (!uuid.safeParse(id).success) return false;
  const { data } = await ctx.supabase.from("oabs").select("id").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  return !!data;
}

type MemberRow = { user_id: string; role: "owner" | "admin" | "member"; function_key: string | null; profiles: { full_name: string | null; email: string } | null };

/** Vínculo de uma pessoa com o escritório atual (com nome). */
async function memberOf(ctx: Ctx, userId: string): Promise<MemberRow | null> {
  if (!uuid.safeParse(userId).success) return null;
  // colunas como string (não literal) para as duas consultas terem o mesmo tipo
  const full: string = "user_id, role, function_key, profiles(full_name, email)";
  const basic: string = "user_id, role, profiles(full_name, email)";
  let r = await ctx.supabase.from("office_members").select(full).eq("office_id", ctx.office.id).eq("user_id", userId).maybeSingle();
  if (r.error) r = await ctx.supabase.from("office_members").select(basic).eq("office_id", ctx.office.id).eq("user_id", userId).maybeSingle();
  if (!r.data) return null;
  const d = r.data as unknown as MemberRow;
  return { ...d, function_key: d.function_key ?? null };
}
const nomeDe = (m: MemberRow | null) => m?.profiles?.full_name || m?.profiles?.email || "pessoa";

async function funcoes(ctx: Ctx): Promise<FuncaoEfetiva[]> {
  const { data, error } = await ctx.supabase.from("office_roles").select("key, name, description, base_role, perms").eq("office_id", ctx.office.id);
  return funcoesDoEscritorio(error ? [] : ((data ?? []) as CustomRoleRow[]));
}

function revalidateEscritorio() {
  revalidatePath("/app/escritorio");
}

/**
 * Mantém office_members.can_finance (RLS do financeiro, migração 20261206000001) igual à permissão
 * efetiva "fin.ver" de cada pessoa. `userIds` vazio = todos os membros. Nunca lança.
 */
async function syncCanFinance(ctx: Ctx, userIds?: string[]) {
  try {
    const admin = createAdminClient();
    const oid = ctx.office.id;
    let q = admin.from("office_members").select("user_id, role, function_key").eq("office_id", oid);
    if (userIds?.length) q = q.in("user_id", userIds);
    const [{ data: ms, error }, lista, { data: excs }] = await Promise.all([
      q, funcoes(ctx),
      admin.from("member_permissions").select("user_id, perm, allowed").eq("office_id", oid).eq("perm", "fin.ver"),
    ]);
    if (error || !ms) return;
    for (const m of ms as { user_id: string; role: "owner" | "admin" | "member"; function_key: string | null }[]) {
      if (m.role === "owner") continue;
      const fk = m.function_key || defaultFunctionKey(m.role);
      const fn = lista.find((f) => f.key === fk);
      const eff = resolvePerms({
        role: m.role, functionPerms: fn ? fn.perms : null,
        exceptions: ((excs ?? []) as { user_id: string; perm: string; allowed: boolean }[]).filter((e) => e.user_id === m.user_id),
      });
      await admin.from("office_members").update({ can_finance: eff.has("fin.ver") }).eq("office_id", oid).eq("user_id", m.user_id);
    }
  } catch (e) {
    console.error("syncCanFinance", (e as Error).message);
  }
}

/* ======================================================================
 * Cabeçalho: nome e cidade (item 130)
 * ==================================================================== */

export async function updateOfficeProfile(input: { name: string; city: string }): Promise<R> {
  const ctx = await requireOffice();
  if (ctx.preview) return fail(PREVIEW_BLOCKED_MSG);
  if (!(await can(ctx, "preferencias.editar"))) return NEGADO("alterar os dados do escritório");
  const p = z.object({
    name: z.string().trim().min(2, "Informe o nome (mínimo 2 letras).").max(120, "Nome muito longo (máx. 120)."),
    city: z.string().trim().max(80, "Cidade muito longa (máx. 80)."),
  }).safeParse({ name: String(input?.name ?? ""), city: String(input?.city ?? "") });
  if (!p.success) {
    const i = p.error.issues[0];
    return fail(i?.message ?? "Confira os dados.", i?.path?.[0] != null ? String(i.path[0]) : undefined);
  }
  // cidade vazia apaga (antes o campo vazio era ignorado e não dava para remover a cidade).
  // Service role após conferir a permissão: a RLS de offices só deixa sócio gravar, e a função pode ter sido dada a outra pessoa.
  const { error } = await createAdminClient().from("offices").update({ name: p.data.name, city: p.data.city || null }).eq("id", ctx.office.id);
  if (error) return fail("Não foi possível salvar.");
  await logActivity(ctx.office.id, ctx.user.id, "office.profile", "office", ctx.office.id, { name: p.data.name, city: p.data.city || null });
  revalidatePath("/app", "layout");
  return { ok: true };
}

/* ======================================================================
 * Equipe: função, acessos, OAB, revogar (itens 53 e 113)
 * ==================================================================== */

export async function changeMemberFunction(userId: string, functionKey: string): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "equipe.gerenciar"))) return NEGADO("mudar a função de alguém");
  if (userId === ctx.user.id) return fail("Você não pode mudar a própria função. Peça a outro sócio.");
  const m = await memberOf(ctx, userId);
  if (!m) return fail("Pessoa não encontrada na equipe.");
  if (m.role === "owner") return fail("A função do titular não muda.");
  const f = (await funcoes(ctx)).find((x) => x.key === functionKey);
  if (!f) return fail("Função não encontrada.", "function_key");
  if ((f.base === "admin" || m.role === "admin") && !isAdminRole(ctx)) return fail("Só sócios mudam a função de sócios ou promovem a sócio.");
  const role = f.base === "admin" ? "admin" : "member";
  const admin = createAdminClient();
  const { error } = await admin.from("office_members").update({ role, function_key: f.key }).eq("office_id", ctx.office.id).eq("user_id", userId);
  if (error) return fail("Não foi possível mudar a função.");
  // exceções de permissões exclusivas de sócio deixam de valer para quem deixou de ser sócio
  if (role === "member") await admin.from("member_permissions").delete().eq("office_id", ctx.office.id).eq("user_id", userId).in("perm", ADMIN_ONLY_PERMS);
  await logActivity(ctx.office.id, ctx.user.id, "member.function", "member", userId, { nome: nomeDe(m), de: m.function_key ?? defaultFunctionKey(m.role), para: f.key });
  await syncCanFinance(ctx, [userId]);
  forgetPerms(ctx);
  revalidateEscritorio();
  return { ok: true };
}

/**
 * Ajustar acessos: exceções por pessoa sobre a função.
 * overrides[perm] = true (permitir), false (bloquear) ou null (seguir a função).
 */
export async function setMemberPermissions(userId: string, overrides: Record<string, boolean | null>): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "equipe.gerenciar"))) return NEGADO("ajustar acessos");
  if (userId === ctx.user.id) return fail("Você não pode ajustar os próprios acessos.");
  const m = await memberOf(ctx, userId);
  if (!m) return fail("Pessoa não encontrada na equipe.");
  if (m.role === "owner") return fail("O titular sempre tem todos os acessos.");
  if (m.role === "admin") return fail("Sócios têm todos os acessos. Para limitar, mude a função da pessoa.");
  // Daqui em diante m.role é "member".
  const entries = Object.entries(overrides ?? {});
  if (entries.length > 80) return fail("Ajustes demais de uma vez.");
  const set: { perm: Perm; allowed: boolean }[] = [];
  const clear: Perm[] = [];
  for (const [k, v] of entries) {
    if (!isPerm(k)) return fail("Permissão desconhecida.");
    if (OWNER_ONLY_PERMS.includes(k)) { if (v === true) return fail("Começar do zero é só do titular."); clear.push(k); continue; }
    if (v === true && ADMIN_ONLY_PERMS.includes(k)) return fail("Essa permissão só vale para quem tem função de sócio.");
    if (v === null) clear.push(k);
    else if (typeof v === "boolean") set.push({ perm: k, allowed: v });
    else return fail("Valor inválido.");
  }
  const admin = createAdminClient();
  if (clear.length) {
    const { error } = await admin.from("member_permissions").delete().eq("office_id", ctx.office.id).eq("user_id", userId).in("perm", clear);
    if (error) return fail("Não foi possível salvar os acessos.");
  }
  if (set.length) {
    const now = new Date().toISOString();
    const { error } = await admin.from("member_permissions").upsert(
      set.map((s) => ({ office_id: ctx.office.id, user_id: userId, perm: s.perm, allowed: s.allowed, updated_by: ctx.user.id, updated_at: now })),
      { onConflict: "office_id,user_id,perm" },
    );
    if (error) return fail("Não foi possível salvar os acessos.");
  }
  await logActivity(ctx.office.id, ctx.user.id, "member.permissions", "member", userId, { nome: nomeDe(m), permitir: set.filter((s) => s.allowed).map((s) => s.perm), bloquear: set.filter((s) => !s.allowed).map((s) => s.perm), padrao: clear });
  await syncCanFinance(ctx, [userId]);
  forgetPerms(ctx);
  revalidateEscritorio();
  return { ok: true };
}

const oabSchema = z.object({
  uf: z.union([z.enum(UFS), z.literal("")]),
  // aceita como está na carteira ("123.456", "012345", "12345-A"): pontos, traços e zeros à esquerda não importam
  number: z.string().trim().max(14).regex(/^[0-9A-Za-z.\-\/ ]*$/, "Use só números e letras."),
});
/** "012.345-a" → "12345A" (mesmo formato do DJEN e das OABs monitoradas). */
const normOab = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/^0+(?=\d)/, "");

/**
 * Editar a OAB da pessoa (vazio apaga). Liga à pessoa a OAB monitorada de mesmo número, se houver e estiver livre.
 * Se a OAB ainda não é monitorada, passa a ser (dentro do limite do plano): as publicações dela chegam na caixa.
 * Ligar e incluir na captura exige oab.gerenciar; sem ela, só salva a OAB da pessoa e devolve um aviso.
 */
export async function setMemberOab(userId: string, input: { uf: string; number: string }): Promise<{ ok: true; aviso?: string } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  const self = userId === ctx.user.id;
  if (!self && !(await can(ctx, "equipe.gerenciar"))) return NEGADO("editar a OAB de outra pessoa");
  const m = await memberOf(ctx, userId);
  if (!m) return fail("Pessoa não encontrada na equipe.");
  const p = oabSchema.safeParse({ uf: String(input?.uf ?? "").toUpperCase(), number: String(input?.number ?? "") });
  if (!p.success) return fail(p.error.issues[0]?.message ?? "OAB inválida.", "number");
  const uf = p.data.uf || null, number = normOab(p.data.number).slice(0, 10) || null;
  if (!!uf !== !!number) return fail("Informe UF e número, ou deixe os dois em branco.", uf ? "number" : "uf");
  const admin = createAdminClient();
  const { error } = await admin.from("office_members").update({ oab_uf: uf, oab_number: number }).eq("office_id", ctx.office.id).eq("user_id", userId);
  if (error) return fail("Não foi possível salvar a OAB.");
  let aviso: string | undefined;
  if (uf && number) {
    const { data: monit } = await admin.from("oabs").select("id, number, owner_id").eq("office_id", ctx.office.id).eq("uf", uf);
    const mesma = (monit ?? []).find((o) => normOab(String(o.number)) === number);
    // Ligar a OAB monitorada à pessoa ou incluir uma nova na captura exige oab.gerenciar (como em Captura).
    const podeOab = await can(ctx, "oab.gerenciar");
    if (!podeOab) {
      if (!mesma || !mesma.owner_id) aviso = "OAB salva. Peça a quem gerencia OABs para incluí-la em Captura.";
    } else if (mesma && !mesma.owner_id) await admin.from("oabs").update({ owner_id: userId }).eq("id", mesma.id).eq("office_id", ctx.office.id);
    else if (!mesma) {
      // Ainda não monitorada: confere a inscrição e inclui na captura (o gatilho do banco barra acima do limite do plano).
      const check = await validarOab(uf, number);
      if (!check.ok) {
        aviso = `OAB salva, mas não deu para incluir na busca do DJEN: ${check.message}`;
      } else {
        const digitos = check.numero ?? onlyDigits(number).replace(/^0+/, "");
        const sufixo = /([A-Z])$/.exec(number)?.[1] ?? "";
        const base = { office_id: ctx.office.id, uf, number: `${digitos}${sufixo}`, holder_name: check.holderName, verified: check.verified, verified_source: check.source };
        // OAB que já teve o teste grátis em outra conta, com o escritório em teste: não entra sozinha na captura.
        // Quem gerencia o plano inclui em Captura, concordando com a cobrança na hora.
        const decisao = await decidirInclusaoOab(admin, ctx.office, uf, digitos, { confirmou: false, podeCobrar: false }).catch(() => null);
        if (!decisao) {
          aviso = "OAB salva, mas não deu para incluir na busca do DJEN agora. Inclua em Captura.";
        } else if (decisao.tipo !== "livre") {
          aviso = "OAB salva. Ela já teve o teste grátis em outra conta: para buscar as publicações dela, um(a) sócio(a) que gerencia o plano precisa incluí-la em Escritório › Captura (o teste deste escritório termina e a mensalidade é cobrada na hora).";
        } else {
        const res = decisao.reservar ? await reservarTesteOab(admin, uf, digitos, ctx.office.id).catch(() => null) : { r: "ok" as const, inserida: false };
        let ins = res?.r === "ok"
          ? await admin.from("oabs").insert({ ...base, owner_id: userId })
          : { error: { message: res ? OAB_CORRIDA_MSG : "falha ao conferir o teste" } };
        if (ins.error && /owner_id/.test(ins.error.message)) ins = await admin.from("oabs").insert(base);
        if (ins.error && res?.r === "ok" && res.inserida) await liberarTesteOab(admin, uf, digitos, ctx.office.id);
        if (ins.error) {
          aviso = ins.error.message.includes("Limite")
            ? "OAB salva. O plano chegou ao limite de OABs monitoradas: troque de plano ou pause outra OAB para buscar as publicações desta."
            : "OAB salva, mas não deu para incluir na busca do DJEN agora. Inclua em Captura.";
        } else {
          await setOnboardingStep(ctx.office.id, "oab");
          await logActivity(ctx.office.id, ctx.user.id, "oab.added", "oab", `${uf}${base.number}`, { owner_id: userId, origem: "oab_da_pessoa" });
        }
        }
      }
    }
  }
  await logActivity(ctx.office.id, ctx.user.id, "member.oab", "member", userId, { nome: nomeDe(m), oab: uf && number ? `${uf} ${number}` : null });
  revalidatePath("/app", "layout");
  return aviso ? { ok: true, aviso } : { ok: true };
}

/**
 * Revogar acesso. Travas: não revoga a si mesmo nem o titular; sócio só é revogado por sócio.
 * As tarefas e prazos em aberto da pessoa passam para `transferTo` (ou ficam sem responsável).
 */
export async function revokeMember(userId: string, transferTo?: string | null): Promise<{ ok: true; transferidos: number } | Fail> {
  const ctx = await requireOffice(); // revogar acesso funciona mesmo em modo leitura
  if (ctx.preview) return fail(PREVIEW_BLOCKED_MSG);
  if (!(await can(ctx, "equipe.gerenciar"))) return NEGADO("revogar acessos");
  if (userId === ctx.user.id) return fail("Você não pode revogar o próprio acesso.");
  const m = await memberOf(ctx, userId);
  if (!m) return fail("Pessoa não encontrada na equipe.");
  if (m.role === "owner") return fail("O titular não pode ser revogado.");
  if (m.role === "admin" && !isAdminRole(ctx)) return fail("Só sócios revogam outro sócio.");
  let destino: string | null = null;
  if (transferTo) {
    if (transferTo === userId) return fail("Escolha outra pessoa para receber as tarefas.", "transferTo");
    if (!(await memberOf(ctx, transferTo))) return fail("Quem vai receber as tarefas não está na equipe.", "transferTo");
    destino = transferTo;
  }
  const admin = createAdminClient();
  const oid = ctx.office.id;
  const [t, d, e, pr] = await Promise.all([
    admin.from("tasks").update({ assigned_to: destino }).eq("office_id", oid).eq("assigned_to", userId).neq("col", "feito").select("id"),
    admin.from("deadlines").update({ assigned_to: destino }).eq("office_id", oid).eq("assigned_to", userId).in("status", ["sugerido", "confirmado"]).select("id"),
    admin.from("events").update({ assigned_to: destino }).eq("office_id", oid).eq("assigned_to", userId).gte("starts_at", new Date().toISOString()).select("id"),
    admin.from("processes").update({ responsible_id: destino }).eq("office_id", oid).eq("responsible_id", userId).select("id"),
  ]);
  await admin.from("oabs").update({ owner_id: destino }).eq("office_id", oid).eq("owner_id", userId);
  // Apoio nas tarefas abertas (coluna do Board, 20261206000005; sem ela, o erro é ignorado).
  const apoio = await admin.from("tasks").update({ apoio_id: destino }).eq("office_id", oid).eq("apoio_id", userId).neq("col", "feito");
  if (apoio.error && !/apoio_id/.test(apoio.error.message)) console.error("revokeMember apoio", apoio.error.message);
  await admin.from("member_permissions").delete().eq("office_id", oid).eq("user_id", userId);
  const { error } = await admin.from("office_members").delete().eq("office_id", oid).eq("user_id", userId).neq("role", "owner");
  if (error) return fail("Não foi possível revogar o acesso.");
  const transferidos = (t.data?.length ?? 0) + (d.data?.length ?? 0) + (e.data?.length ?? 0) + (pr.data?.length ?? 0);
  await logActivity(oid, ctx.user.id, "member.revoked", "member", userId, { nome: nomeDe(m), transferido_para: destino, transferidos });
  revalidatePath("/app", "layout");
  return { ok: true, transferidos };
}

/* ======================================================================
 * Funções do escritório (item 113)
 * ==================================================================== */

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28);

/**
 * Salva uma função. Sem `key`: cria nova (a partir do modelo `fromKey`). Com chave de função padrão: grava o ajuste.
 */
export async function saveFunction(input: { key?: string | null; fromKey?: string | null; name: string; description?: string; perms: string[]; novo?: boolean }): Promise<{ ok: true; key: string } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "funcoes.editar"))) return NEGADO("editar funções");
  // função nova: até 40 letras; funções existentes podem manter nomes de até 60 (limite do banco)
  const maxNome = input?.key ? 60 : 40;
  const p = z.object({
    name: z.string().trim().min(2, "Dê um nome à função (mínimo 2 letras).").max(maxNome, `Nome muito longo (máx. ${maxNome}).`),
    description: z.string().trim().max(240, "Descrição muito longa (máx. 240).").optional(),
    perms: z.array(z.string()).max(80),
  }).safeParse({ name: input?.name ?? "", description: input?.description ?? "", perms: input?.perms ?? [] });
  if (!p.success) { const i = p.error.issues[0]; return fail(i?.message ?? "Confira a função.", i?.path?.[0] != null ? String(i.path[0]) : undefined); }
  const perms = [...new Set(p.data.perms.filter(isPerm).filter((x) => !OWNER_ONLY_PERMS.includes(x)))];
  const lista = await funcoes(ctx);
  let key = input?.key ? String(input.key) : "";
  let base: "admin" | "member";
  if (key) {
    const atual = lista.find((f) => f.key === key);
    if (!atual) return fail("Função não encontrada.");
    base = atual.base;
  } else {
    const modelo = lista.find((f) => f.key === (input?.fromKey ?? "advogado")) ?? lista.find((f) => f.key === "advogado")!;
    base = modelo.base;
    if (lista.some((f) => f.name.trim().toLowerCase() === p.data.name.toLowerCase())) return fail("Já existe uma função com esse nome.", "name");
    key = `${slug(p.data.name) || "funcao"}-${randomBytes(3).toString("hex")}`;
  }
  if (base === "admin" && !isAdminRole(ctx)) return fail("Só sócios editam funções de sócio.");
  const finalPerms = base === "admin" ? perms : perms.filter((x) => !ADMIN_ONLY_PERMS.includes(x));
  const { error } = await createAdminClient().from("office_roles").upsert({
    office_id: ctx.office.id, key, name: p.data.name, description: p.data.description || null, base_role: base,
    perms: finalPerms, created_by: ctx.user.id, updated_at: new Date().toISOString(),
  }, { onConflict: "office_id,key" });
  if (error) return fail("Não foi possível salvar a função.");
  await logActivity(ctx.office.id, ctx.user.id, "role.saved", "role", key, { nome: p.data.name, permissoes: finalPerms.length });
  await syncCanFinance(ctx);
  forgetPerms(ctx);
  revalidateEscritorio();
  return { ok: true, key };
}

/**
 * Função padrão: "Restaurar o padrão" (apaga o ajuste).
 * Função criada pelo escritório: exclui; quem estava nela passa para `moveTo` (padrão: Advogado(a)).
 */
export async function deleteFunction(key: string, moveTo?: string | null): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "funcoes.editar"))) return NEGADO("editar funções");
  const lista = await funcoes(ctx);
  const f = lista.find((x) => x.key === key);
  if (!f) return fail("Função não encontrada.");
  if (f.base === "admin" && !isAdminRole(ctx)) return fail("Só sócios mexem em funções de sócio.");
  const admin = createAdminClient();
  if (!funcaoPadrao(key)) {
    const destino = lista.find((x) => x.key === (moveTo || "advogado") && x.key !== key) ?? lista.find((x) => x.key === "advogado")!;
    if (destino.base === "admin" && !isAdminRole(ctx)) return fail("Escolha uma função que não seja de sócio.");
    const { error: mErr } = await admin.from("office_members").update({ function_key: destino.key, role: destino.base === "admin" ? "admin" : "member" })
      .eq("office_id", ctx.office.id).eq("function_key", key).neq("role", "owner");
    if (mErr) return fail("Não foi possível mover as pessoas desta função.");
  }
  const { error } = await admin.from("office_roles").delete().eq("office_id", ctx.office.id).eq("key", key);
  if (error) return fail("Não foi possível concluir.");
  await logActivity(ctx.office.id, ctx.user.id, "role.deleted", "role", key, { nome: f.name, restaurada: !!funcaoPadrao(key) });
  await syncCanFinance(ctx);
  forgetPerms(ctx);
  revalidateEscritorio();
  return { ok: true };
}

/* ======================================================================
 * Convites (item 104)
 * ==================================================================== */

const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email("E-mail inválido.").max(200),
  full_name: z.string().trim().min(2, "Informe o nome da pessoa.").max(120, "Nome muito longo."),
  function_key: z.string().trim().min(2).max(60),
  oab_uf: z.union([z.enum(UFS), z.literal("")]).optional(),
  oab_number: z.string().trim().max(14).regex(/^[0-9A-Za-z.\-\/ ]*$/, "OAB: use só números e letras.").optional(),
});

/**
 * Como o convite chegou à pessoa (a tela sempre mostra "Copiar link do convite"):
 *  - "enviado": e-mail do convite aceito pelo Supabase Auth OU, se a pessoa já tem conta, aviso no app (e push);
 *  - "falhou": o e-mail não saiu (SMTP do Supabase não configurado, limite de envio etc.): mande o link.
 * A resposta NÃO diferencia "tem conta" de "não tem": senão o convite viraria um jeito de descobrir quem tem
 * conta no Advogando (o cadastro e o login respondem de forma neutra de propósito).
 */
export type EntregaConvite = "enviado" | "falhou";

async function avisarSeTemConta(email: string, officeId: string, officeName: string, link: string): Promise<"email" | "app" | "falhou"> {
  const admin = createAdminClient();
  const { data: existing } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
  if (!existing) {
    // O link do e-mail passa pelo /auth/callback (confirma o convite, pede a senha) e volta ao convite.
    try {
      const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: appUrl(caminhoDeRetorno(new URL(link).pathname, undefined, "email")) });
      if (error) { console.error("convite e-mail", error.message); return "falhou"; }
      return "email";
    } catch (e) {
      console.error("convite e-mail", (e as Error).message);
      return "falhou";
    }
  }
  try {
    const title = `Convite para ${officeName}`;
    const body = "Você foi convidado para a equipe. Toque para aceitar.";
    await admin.from("notifications").insert({ user_id: existing.id, office_id: officeId, title, body, link: link.replace(/^https?:\/\/[^/]+/, "") });
    await sendPush([String(existing.id)], { title, body, url: link });
  } catch (e) {
    console.error("convite aviso", (e as Error).message);
  }
  return "app";
}

export async function inviteMember(form: FormData): Promise<{ ok: true; link: string; entrega: EntregaConvite } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "equipe.convidar"))) return NEGADO("convidar pessoas");
  const p = inviteSchema.safeParse({
    email: String(form.get("email") ?? ""), full_name: String(form.get("full_name") ?? ""), function_key: String(form.get("function_key") ?? ""),
    oab_uf: String(form.get("oab_uf") ?? "").toUpperCase(), oab_number: String(form.get("oab_number") ?? ""),
  });
  if (!p.success) { const i = p.error.issues[0]; return fail(i?.message ?? "Confira o convite.", i?.path?.[0] != null ? String(i.path[0]) : undefined); }
  const f = (await funcoes(ctx)).find((x) => x.key === p.data.function_key);
  if (!f) return fail("Escolha a função.", "function_key");
  if (f.base === "admin" && !isAdminRole(ctx)) return fail("Só sócios convidam outro sócio.", "function_key");
  const uf = p.data.oab_uf || null, num = normOab(p.data.oab_number ?? "").slice(0, 10) || null;
  if (!!uf !== !!num) return fail("Informe UF e número da OAB, ou deixe os dois em branco.", uf ? "oab_number" : "oab_uf");

  const admin = createAdminClient();
  const email = p.data.email;
  // já é da equipe?
  const { data: prof } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
  if (prof) {
    const { data: jaMembro } = await admin.from("office_members").select("user_id").eq("office_id", ctx.office.id).eq("user_id", prof.id).maybeSingle();
    if (jaMembro) return fail("Essa pessoa já faz parte da equipe.", "email");
  }
  const { count: hoje } = await admin.from("office_invites").select("id", { count: "exact", head: true })
    .eq("office_id", ctx.office.id).gte("created_at", new Date(Date.now() - 86_400_000).toISOString());
  if ((hoje ?? 0) >= 30) return fail("Limite de 30 convites por dia atingido. Tente amanhã.");

  // convite anterior pendente para o mesmo e-mail deixa de valer
  await admin.from("office_invites").update({ revoked_at: new Date().toISOString() })
    .eq("office_id", ctx.office.id).eq("email", email).is("accepted_at", null).is("revoked_at", null);

  const token = randomBytes(24).toString("base64url");
  const row = {
    office_id: ctx.office.id, email, role: f.base === "admin" ? "admin" : "member", token_hash: sha256(token), invited_by: ctx.user.id,
    full_name: p.data.full_name || null, function_key: f.key, oab_uf: uf, oab_number: num, last_sent_at: new Date().toISOString(),
  };
  const ins = await admin.from("office_invites").insert(row);
  if (ins.error) { // migração ainda não aplicada: grava só o básico
    const basic = await admin.from("office_invites").insert({ office_id: row.office_id, email, role: row.role, token_hash: row.token_hash, invited_by: row.invited_by });
    if (basic.error) return fail("Não foi possível criar o convite.");
  }
  const link = appUrl(`/convite/${token}`);
  const entrega: EntregaConvite = (await avisarSeTemConta(email, ctx.office.id, ctx.office.name, link)) === "falhou" ? "falhou" : "enviado";
  await setOnboardingStep(ctx.office.id, "equipe");
  await logActivity(ctx.office.id, ctx.user.id, "member.invited", "invite", email, { role: row.role, function_key: f.key });
  revalidateEscritorio();
  return { ok: true, link, entrega };
}

/** Gera um novo link (o anterior deixa de valer) e renova a validade por 7 dias. */
export async function resendInvite(inviteId: string): Promise<{ ok: true; link: string; entrega: EntregaConvite } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "equipe.convidar"))) return NEGADO("convidar pessoas");
  if (!uuid.safeParse(inviteId).success) return fail("Convite não encontrado.");
  const admin = createAdminClient();
  const { data: inv } = await admin.from("office_invites").select("id, email, role, function_key, accepted_at, revoked_at")
    .eq("id", inviteId).eq("office_id", ctx.office.id).maybeSingle();
  if (!inv || inv.accepted_at || inv.revoked_at) return fail("Este convite não está mais pendente.");
  if (inv.role === "admin" && !isAdminRole(ctx)) return fail("Só sócios reenviam convite de sócio.");
  const token = randomBytes(24).toString("base64url");
  const { error } = await admin.from("office_invites").update({
    token_hash: sha256(token), expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(), last_sent_at: new Date().toISOString(),
  }).eq("id", inviteId).eq("office_id", ctx.office.id);
  if (error) return fail("Não foi possível gerar o novo link.");
  const link = appUrl(`/convite/${token}`);
  const entrega: EntregaConvite = (await avisarSeTemConta(String(inv.email), ctx.office.id, ctx.office.name, link)) === "falhou" ? "falhou" : "enviado";
  await logActivity(ctx.office.id, ctx.user.id, "member.invite_resent", "invite", String(inv.email), { function_key: inv.function_key ?? null });
  revalidateEscritorio();
  return { ok: true, link, entrega };
}

export async function revokeInvite(inviteId: string): Promise<R> {
  const ctx = await requireOffice();
  if (ctx.preview) return fail(PREVIEW_BLOCKED_MSG);
  if (!(await can(ctx, "equipe.convidar"))) return NEGADO("cancelar convites");
  if (!uuid.safeParse(inviteId).success) return fail("Convite não encontrado.");
  const admin = createAdminClient();
  const { data: inv } = await admin.from("office_invites").select("id, email, role").eq("id", inviteId).eq("office_id", ctx.office.id).is("accepted_at", null).maybeSingle();
  if (!inv) return fail("Este convite não está mais pendente.");
  if (inv.role === "admin" && !isAdminRole(ctx)) return fail("Só sócios cancelam convite de sócio.");
  const upd = await admin.from("office_invites").update({ revoked_at: new Date().toISOString() }).eq("id", inviteId).eq("office_id", ctx.office.id);
  if (upd.error) {
    const del = await admin.from("office_invites").delete().eq("id", inviteId).eq("office_id", ctx.office.id); // sem a coluna nova
    if (del.error) return fail("Não foi possível cancelar.");
  }
  await logActivity(ctx.office.id, ctx.user.id, "member.invite_revoked", "invite", String(inv.email));
  revalidateEscritorio();
  return { ok: true };
}

/* ======================================================================
 * OABs: incluir com dono e atribuir pessoa (item 52)
 * ==================================================================== */

/**
 * Pré-conferência da tela Captura: a OAB já teve o teste grátis em outra conta e o escritório está em teste?
 * "confirmar": a pessoa precisa concordar com o fim do teste e a cobrança na hora (caixa no formulário).
 * "sem-permissao": só um(a) sócio(a) que gerencia o plano pode incluir esta OAB agora.
 */
export async function conferirTesteOab(input: { uf: string; numero: string }): Promise<{ ok: true; tipo: "livre" | "confirmar" | "sem-permissao"; mensagem?: string } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "oab.gerenciar"))) return NEGADO("incluir OABs");
  const uf = String(input?.uf ?? "").toUpperCase();
  if (!(UFS as readonly string[]).includes(uf)) return fail("Escolha a UF.");
  const numero = onlyDigits(String(input?.numero ?? "")).replace(/^0+/, "").slice(0, 7);
  if (!numero) return fail("Informe o número.");
  try {
    const d = await decidirInclusaoOab(createAdminClient(), ctx.office, uf, numero, { confirmou: false, podeCobrar: await podeCobrarPlano(ctx) });
    return d.tipo === "confirmar" || d.tipo === "sem-permissao" ? { ok: true, tipo: d.tipo, mensagem: d.mensagem } : { ok: true, tipo: "livre" };
  } catch {
    return fail("Não foi possível conferir agora. Tente de novo.");
  }
}

export async function addOabWithOwner(form: FormData): Promise<{ ok: true; aviso?: string } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "oab.gerenciar"))) return NEGADO("incluir OABs");
  const p = z.object({
    uf: z.enum(UFS, { errorMap: () => ({ message: "Escolha a UF." }) }),
    // aceita pontuação ("123.456", "12345-A"); a normalização vem abaixo
    number: z.string().trim().min(1, "Informe o número.").max(14, "Número muito longo.").regex(/^[0-9A-Za-z.\-\/ ]+$/,"Número da OAB inválido."),
    owner_id: z.string().optional(),
  }).safeParse({ uf: String(form.get("uf") ?? ""), number: String(form.get("number") ?? ""), owner_id: String(form.get("owner_id") ?? "") });
  if (!p.success) { const i = p.error.issues[0]; return fail(i?.message ?? "OAB inválida.", i?.path?.[0] != null ? String(i.path[0]) : undefined); }
  const ownerId = p.data.owner_id || null;
  if (ownerId && !(await memberOf(ctx, ownerId))) return fail("Escolha uma pessoa da equipe.", "owner_id");
  const check = await validarOab(p.data.uf, p.data.number);
  if (!check.ok) return fail(check.message, "number");
  // Mesmo formato de addOabAction: só dígitos, sem zeros à esquerda (é o que o DJEN pesquisa), mais a letra de suplementar se houver.
  const digitos = check.numero ?? onlyDigits(p.data.number).replace(/^0+/, "");
  if (!digitos) return fail("Número da OAB inválido.", "number");
  const sufixo = /([A-Z])$/.exec(p.data.number.toUpperCase().replace(/[^0-9A-Z]/g, ""))?.[1] ?? "";
  const number = `${digitos}${sufixo}`;
  const admin = createAdminClient();
  const { data: existentes } = await admin.from("oabs").select("number").eq("office_id", ctx.office.id).eq("uf", p.data.uf).limit(200);
  if ((existentes ?? []).some((o) => onlyDigits(String(o.number)).replace(/^0+/, "") === digitos)) return fail("Essa OAB já está cadastrada.", "number");
  // Teste grátis por OAB: a que já teve o teste em outra conta só entra num escritório em teste com a
  // concordância de quem gerencia o plano (o teste termina e a mensalidade é cobrada na hora).
  let decisao: Awaited<ReturnType<typeof decidirInclusaoOab>>;
  try {
    decisao = await decidirInclusaoOab(admin, ctx.office, p.data.uf, digitos, { confirmou: String(form.get("confirmar_cobranca") ?? "") === "1", podeCobrar: await podeCobrarPlano(ctx) });
  } catch {
    return fail("Não foi possível conferir o teste grátis desta OAB agora. Tente de novo.");
  }
  if (decisao.tipo === "confirmar" || decisao.tipo === "sem-permissao") return fail(decisao.mensagem, "number");
  // Teste correndo: a OAB fica registrada com este escritório ANTES de entrar (corrida com outra conta → pergunta de novo).
  let reservou = false;
  if (decisao.tipo === "livre" && decisao.reservar) {
    const r = await reservarTesteOab(admin, p.data.uf, digitos, ctx.office.id).catch(() => null);
    if (!r) return fail("Não foi possível conferir o teste grátis desta OAB agora. Tente de novo.");
    if (r.r === "outro") return fail(OAB_CORRIDA_MSG, "number");
    reservou = r.inserida;
  }
  const base = { office_id: ctx.office.id, uf: p.data.uf, number, holder_name: check.holderName, verified: check.verified, verified_source: check.source };
  let { error } = await admin.from("oabs").insert({ ...base, owner_id: ownerId });
  if (error && /owner_id/.test(error.message)) ({ error } = await admin.from("oabs").insert(base));
  if (error && reservou) await liberarTesteOab(admin, p.data.uf, digitos, ctx.office.id);
  if (error) {
    if (error.message.includes("Limite")) return fail(error.message, "number");
    if (error.code === "23505") return fail("Essa OAB já está cadastrada.", "number");
    console.error("addOabWithOwner", error.message);
    return fail("Não foi possível incluir a OAB. Tente de novo.");
  }
  let aviso: string | undefined;
  if (decisao.tipo === "cobrar") {
    const r = await encerrarTesteECobrarAgora(admin, ctx.office.id);
    if (!r.ok) {
      // Nada mudou no teste: a OAB sai de novo, para não ficar no escritório sem a cobrança combinada.
      await admin.from("oabs").delete().eq("office_id", ctx.office.id).eq("uf", p.data.uf).eq("number", number);
      return fail(r.error);
    }
    aviso = r.mensagem;
    await logActivity(ctx.office.id, ctx.user.id, "trial.ended_by_oab", "office", ctx.office.id, { oab: `${p.data.uf}${number}`, modo: r.modo });
  }
  if (ownerId) await admin.from("office_members").update({ oab_uf: p.data.uf, oab_number: base.number }).eq("office_id", ctx.office.id).eq("user_id", ownerId).is("oab_number", null);
  await setOnboardingStep(ctx.office.id, "oab");
  await logActivity(ctx.office.id, ctx.user.id, "oab.added", "oab", `${p.data.uf}${base.number}`, { owner_id: ownerId });
  // Carteira pela OAB (90 dias do DJEN): a lista é montada em segundo plano e a pessoa escolhe o que importar.
  const avisoCarteira = await iniciarCarteiraDaOabIncluida(ctx.office.id, p.data.uf, base.number, ctx.user.id);
  if (avisoCarteira) aviso = aviso ? `${aviso} ${avisoCarteira}` : avisoCarteira;
  revalidateEscritorio();
  if (decisao.tipo === "cobrar") revalidatePath("/app", "layout");
  return aviso ? { ok: true, aviso } : { ok: true };
}

export async function setOabOwner(oabId: string, userId: string | null): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "oab.gerenciar"))) return NEGADO("atribuir OABs");
  if (!(await belongsOab(ctx, oabId))) return fail("OAB não encontrada.");
  const owner = userId || null;
  if (owner && !(await memberOf(ctx, owner))) return fail("Escolha uma pessoa da equipe.");
  const { error } = await createAdminClient().from("oabs").update({ owner_id: owner }).eq("id", oabId).eq("office_id", ctx.office.id);
  if (error) return fail("Não foi possível salvar.");
  await logActivity(ctx.office.id, ctx.user.id, "oab.owner", "oab", oabId, { owner_id: owner });
  revalidateEscritorio();
  return { ok: true };
}

/**
 * Pausar/reativar OAB pela permissão "oab.gerenciar" (substitui toggleOab de actions.ts nesta tela:
 * aquela só aceita sócio e grava pelo cliente do usuário). O gatilho de limite do plano continua valendo.
 */
export async function setOabActive(oabId: string, active: boolean): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "oab.gerenciar"))) return NEGADO("pausar ou reativar OABs");
  if (!(await belongsOab(ctx, oabId))) return fail("OAB não encontrada.");
  // Regra de permanência: cada OAB fica pelo menos 1 mês depois de incluída ou reativada (src/lib/oab-permanencia.ts).
  if (!active) { const recusa = await recusaPausarOab(ctx.office.id, oabId); if (recusa) return fail(recusa); }
  const { data: upd, error } = await createAdminClient().from("oabs").update({ active: !!active }).eq("id", oabId).eq("office_id", ctx.office.id).select("id");
  if (error) return fail(error.message.includes("Limite") ? error.message : "Não foi possível alterar.");
  if (!upd?.length) return fail("OAB não encontrada.");
  await logActivity(ctx.office.id, ctx.user.id, active ? "oab.reactivated" : "oab.paused", "oab", oabId);
  revalidatePath("/app", "layout");
  return { ok: true };
}

/** "Buscar agora" com a permissão "captura.buscar" (todas as funções padrão têm). O limite de 1 por dia fica em syncOabNowAction. */
export async function buscarPublicacoesAgora(oabId?: string): Promise<{ ok: true; novas: number } | Fail> {
  const ctx = await requireOffice();
  if (ctx.preview) return fail(PREVIEW_BLOCKED_MSG);
  if (!(await can(ctx, "captura.buscar"))) return NEGADO("buscar publicações agora");
  if (oabId !== undefined && !(await belongsOab(ctx, String(oabId)))) return fail("OAB não encontrada.");
  return syncOabNowAction(oabId);
}

/* ======================================================================
 * IA (item 79) e preferências estruturadas (item 80)
 * ==================================================================== */

export async function updateAiSettings(input: { resumo_publicacao: boolean; resumo_processo: boolean }): Promise<R> {
  const ctx = await requireOffice();
  if (ctx.preview) return fail(PREVIEW_BLOCKED_MSG);
  if (!(await can(ctx, "ia.configurar"))) return NEGADO("mudar a IA");
  const p = z.object({ resumo_publicacao: z.boolean(), resumo_processo: z.boolean() }).safeParse(input);
  if (!p.success) return fail("Valores inválidos.");
  // espelho legado lido pela fila de IA (onboarding.ai_disabled)
  const onboarding = { ...((ctx.office.onboarding ?? {}) as Record<string, unknown>), ai_disabled: !p.data.resumo_publicacao };
  const admin = createAdminClient(); // permissão conferida acima; a RLS de offices só deixa sócio gravar
  let { error } = await admin.from("offices").update({ ai_settings: p.data, onboarding }).eq("id", ctx.office.id);
  if (error && /ai_settings/.test(error.message)) ({ error } = await admin.from("offices").update({ onboarding }).eq("id", ctx.office.id));
  if (error) return fail("Não foi possível salvar.");
  await logActivity(ctx.office.id, ctx.user.id, "office.ai", "office", ctx.office.id, p.data);
  revalidateEscritorio();
  return { ok: true };
}

/**
 * Preferências do escritório por bloco (offices.settings[bloco]). Blocos conhecidos validados aqui;
 * o Board guarda a configuração dele em board_settings (tela do Board).
 */
const SETTINGS_BLOCKS = {
  // Lembretes do escritório: horário do resumo da manhã (hora cheia, Brasília). Gravado em Escritório › Preferências;
  // lido pelo cron /api/cron/lembretes (horaDoResumo em src/lib/lembretes.ts) e pela tela de Avisos.
  avisos: z.object({ resumo_hora: z.number().int().min(5, "De 5h a 11h.").max(11, "De 5h a 11h.") }),
} as const;
type SettingsBlock = keyof typeof SETTINGS_BLOCKS;

export async function updateOfficeSettingsBlock(block: string, values: unknown): Promise<R> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "preferencias.editar"))) return NEGADO("alterar preferências do escritório");
  if (!Object.prototype.hasOwnProperty.call(SETTINGS_BLOCKS, block)) return fail("Bloco desconhecido.");
  const schema = SETTINGS_BLOCKS[block as SettingsBlock];
  const p = schema.safeParse(values);
  if (!p.success) { const i = p.error.issues[0]; return fail(i?.message ?? "Valores inválidos.", i?.path?.[0] != null ? String(i.path[0]) : undefined); }
  const admin = createAdminClient(); // permissão conferida acima
  const { data: cur, error: rErr } = await admin.from("offices").select("settings").eq("id", ctx.office.id).maybeSingle();
  if (rErr) return fail("Preferências indisponíveis: atualização do banco pendente.");
  const settings = { ...((cur?.settings ?? {}) as Record<string, unknown>), [block]: p.data };
  const { error } = await admin.from("offices").update({ settings }).eq("id", ctx.office.id);
  if (error) return fail("Não foi possível salvar.");
  await logActivity(ctx.office.id, ctx.user.id, "office.settings", "office", ctx.office.id, { [block]: p.data });
  revalidatePath("/app", "layout");
  return { ok: true };
}

/**
 * Preferências pessoais (profiles.prefs): densidade (mesmos valores do setDensity do shell) e atalhos de uma letra.
 * Grava as duas de uma vez, lendo o valor atual do banco, para não sobrescrever as outras chaves (dicas, visita).
 */
export async function updateProfilePrefs(input: { densidade?: "conforto" | "compacta"; atalhos?: boolean; barra_inferior?: boolean }): Promise<R> {
  const ctx = await requireOffice();
  if (ctx.preview) return fail(PREVIEW_BLOCKED_MSG);
  const p = z.object({ densidade: z.enum(["conforto", "compacta"]).optional(), atalhos: z.boolean().optional(), barra_inferior: z.boolean().optional() }).safeParse(input ?? {});
  if (!p.success) return fail("Valores inválidos.");
  const { data: cur, error: rErr } = await ctx.supabase.from("profiles").select("prefs").eq("id", ctx.user.id).maybeSingle();
  if (rErr) return fail("Preferências indisponíveis: atualização do banco pendente.");
  const prefs = { ...((cur?.prefs ?? {}) as Record<string, unknown>), ...Object.fromEntries(Object.entries(p.data).filter(([, v]) => v !== undefined)) };
  const { error } = await ctx.supabase.from("profiles").update({ prefs }).eq("id", ctx.user.id);
  if (error) return fail("Não foi possível salvar.");
  revalidatePath("/app", "layout");
  return { ok: true };
}

/* ======================================================================
 * Importação: desfazer (item 115)
 * ==================================================================== */

export async function undoImport(batchId: string): Promise<{ ok: true; apagados: number } | Fail> {
  const ctx = await ctxWithAccess(); if (ctx.blocked) return bloqueio(ctx);
  if (!(await can(ctx, "importacao.desfazer"))) return NEGADO("desfazer importações");
  if (!uuid.safeParse(batchId).success) return fail("Importação não encontrada.");
  const admin = createAdminClient();
  const { data: b } = await admin.from("import_batches").select("id, kind, file_name, created_at, undone_at").eq("id", batchId).eq("office_id", ctx.office.id).maybeSingle();
  if (!b) return fail("Importação não encontrada.");
  if (b.undone_at) return fail("Esta importação já foi desfeita.");
  if (Date.now() - new Date(b.created_at).getTime() > 7 * 86_400_000) return fail("Só dá para desfazer nos primeiros 7 dias.");
  // marca antes para evitar desfazer duas vezes em cliques simultâneos
  const { data: claimed } = await admin.from("import_batches").update({ undone_at: new Date().toISOString(), undone_by: ctx.user.id })
    .eq("id", batchId).eq("office_id", ctx.office.id).is("undone_at", null).select("id");
  if (!claimed?.length) return fail("Esta importação já foi desfeita.");
  const procs = await admin.from("processes").delete().eq("office_id", ctx.office.id).eq("import_batch_id", batchId).select("id");
  const clis = await admin.from("clients").delete().eq("office_id", ctx.office.id).eq("import_batch_id", batchId).select("id");
  if (procs.error || clis.error) {
    await admin.from("import_batches").update({ undone_at: null, undone_by: null }).eq("id", batchId).eq("office_id", ctx.office.id);
    return fail("Não foi possível desfazer. Nada foi apagado ou só parte; tente de novo.");
  }
  const apagados = (procs.data?.length ?? 0) + (clis.data?.length ?? 0);
  await logActivity(ctx.office.id, ctx.user.id, "import.undone", "import", batchId, { kind: b.kind, arquivo: b.file_name, criados: apagados });
  revalidatePath("/app", "layout");
  return { ok: true, apagados };
}

/* ======================================================================
 * Começar do zero (item 133)
 * ==================================================================== */

export async function resetOfficeAreas(input: { areas: string[]; confirmacao: string; buscarDeNovo: boolean }): Promise<{ ok: true; apagados: Record<string, number> } | Fail> {
  const ctx = await requireOffice();
  if (ctx.preview) return fail(PREVIEW_BLOCKED_MSG);
  if (ctx.role !== "owner") return fail("Só o titular pode apagar dados do escritório.");
  const areas = [...new Set((input?.areas ?? []).filter((a): a is Area => (AREAS as string[]).includes(a)))];
  if (!areas.length) return fail("Escolha ao menos uma área.", "areas");
  const esperado = ctx.office.name.trim().toLowerCase();
  if (String(input?.confirmacao ?? "").trim().toLowerCase() !== esperado) return fail("Digite o nome do escritório exatamente como aparece para confirmar.", "confirmacao");
  // Arquivos no Storage: anota os caminhos antes (as linhas somem com a RPC) e remove depois que ela der certo.
  // Documentos de processo também saem quando os processos saem (a linha cai em cascata); idem para clientes.
  const admin = createAdminClient();
  const tabelasDocs = DOC_STORAGE.filter((d) => areas.includes("documentos")
    || (d.table === "process_documents" && areas.includes("processos")) || (d.table === "client_documents" && areas.includes("clientes")));
  const arquivos: { bucket: string; paths: string[] }[] = [];
  for (const d of tabelasDocs) {
    const { data: rows, error: e } = await admin.from(d.table).select("path").eq("office_id", ctx.office.id).limit(20_000);
    if (!e && rows?.length) arquivos.push({ bucket: d.bucket, paths: (rows as { path: string }[]).map((r) => r.path).filter((p) => p.startsWith(`${ctx.office.id}/`)) });
  }
  const { data, error } = await ctx.supabase.rpc("reset_office_areas", { p_office: ctx.office.id, p_areas: areas, p_refetch: !!input?.buscarDeNovo });
  if (error) return fail(error.code === "42501" ? "Só o titular pode apagar dados do escritório." : "Não foi possível apagar. Nada foi alterado.");
  for (const a of arquivos) {
    for (let i = 0; i < a.paths.length; i += 500) {
      const { error: e } = await admin.storage.from(a.bucket).remove(a.paths.slice(i, i + 500));
      if (e) { console.error("resetOfficeAreas storage", a.bucket, e.message); break; }
    }
  }
  const apagados = (data ?? {}) as Record<string, number>;
  revalidatePath("/app", "layout");
  return { ok: true, apagados };
}

/* ======================================================================
 * Exportar: pedido com validade e cota por dia
 * ==================================================================== */


/**
 * "Gerar arquivo": registra o pedido (na trilha, ação export.requested) e libera o link de download até a validade.
 * O pacote é montado na hora do download pela rota /api/export, com as permissões de quem baixa.
 */
export async function pedirExportacao(input: { documentos: boolean }): Promise<{ ok: true; ate: string; restam: number } | Fail> {
  const ctx = await requireOffice();
  if (ctx.preview) return fail(PREVIEW_BLOCKED_MSG);
  if (!(await can(ctx, "dados.exportar"))) return NEGADO("exportar os dados");
  const admin = createAdminClient();
  const inicioDia = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date())}T00:00:00-03:00`).toISOString();
  const { count, error } = await admin.from("activity_log").select("id", { count: "exact", head: true })
    .eq("office_id", ctx.office.id).eq("action", "export.requested").gte("created_at", inicioDia);
  if (error) return fail("Não foi possível registrar o pedido agora.");
  const feitos = count ?? 0;
  if (feitos >= EXPORT_PEDIDOS_DIA) return fail(`Hoje já foram feitos ${EXPORT_PEDIDOS_DIA} pedidos. Amanhã dá para pedir de novo; o último arquivo continua valendo até a data dele.`);
  const socio = ctx.role === "owner" || ctx.role === "admin";
  const ate = new Date(Date.now() + EXPORT_VALIDADE_DIAS * 86_400_000).toISOString();
  await logActivity(ctx.office.id, ctx.user.id, "export.requested", "office", ctx.office.id, { documentos: socio && !!input?.documentos, ate });
  revalidateEscritorio();
  return { ok: true, ate, restam: Math.max(0, EXPORT_PEDIDOS_DIA - feitos - 1) };
}

/* ======================================================================
 * Captura: consulta pública dos tribunais (carrega depois da página)
 * ==================================================================== */

export async function carregarConsultaPublica(): Promise<{ ok: true; dados: ConsultaPublica } | Fail> {
  const ctx = await requireOffice();
  try {
    return { ok: true, dados: await consultaPublica(ctx) };
  } catch (e) {
    console.error("carregarConsultaPublica", (e as Error).message);
    return fail("Não foi possível ler a situação dos tribunais agora.");
  }
}
