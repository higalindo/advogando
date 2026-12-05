"use server";
import { revalidatePath } from "next/cache";
import { logActivity, officeHasAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { hojeBR } from "@/lib/sync";
import { normalizeBusca, onlyDigits } from "@/lib/doc";
import { asciiPix, normalizePixKey, type PixKeyType } from "@/lib/pix";
import { finContext, type FinPerms } from "@/components/app/financeiro/guard";
import { BUCKET_COMPROVANTES, caminhoValido } from "@/components/app/financeiro/comprovante-path";
import { gerarParcelas, CONTRACT_COLS, type ContractRow } from "@/components/app/financeiro/contracts";
import {
  CANAL_CONTATO, CATEGORIA_DESPESA, METODO, QUEM_PAGOU, TIPO_CONTRATO, TIPO_LEVANTAMENTO, TIPO_RECEITA,
  addDaysISO, addMonthsISO, brl, parseMoney, parsePct,
} from "@/components/app/financeiro/money";

/* =====================================================================
 * Financeiro: títulos, pagamentos, contratos, despesas por processo, levantamentos,
 * cobrança e configurações. Todas as ações devolvem { ok } e nunca lançam.
 * Toda consulta filtra office_id; ids vindos do cliente passam por belongs().
 * ===================================================================== */

type Fail = { ok: false; error: string; field?: string };
type R = { ok: true } | Fail;
const fail = (error: string, field?: string): Fail => (field ? { ok: false, error, field } : { ok: false, error });

const BLOCKED: Fail = { ok: false, error: "Seu escritório está em modo leitura. Assine um plano para continuar editando." };
/** Bloqueio de escrita: modo leitura do plano ou "ver como função" (nada é salvo na visualização). */
const bloqueio = (ctx: { preview?: unknown }): Fail => (ctx.preview ? { ok: false, error: PREVIEW_BLOCKED_MSG } : BLOCKED);
const NO_ACCESS: Fail = { ok: false, error: "Você não tem acesso ao financeiro. Peça a um sócio." };
const SO_SOCIO: Fail = { ok: false, error: "Só sócios podem mudar isso." };
const ERRO = "Não foi possível salvar. Tente de novo.";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isISO = (s: string) => ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

type Ctx = Awaited<ReturnType<typeof finContext>> & { blocked: boolean };

async function ctxFin(): Promise<Ctx> {
  const ctx = await finContext();
  return { ...ctx, blocked: !officeHasAccess(ctx.office) };
}

const SEM_PERM: Record<keyof FinPerms, Fail> = {
  lancar: { ok: false, error: "Sua função não permite lançar no financeiro. Peça a um sócio." },
  baixar: { ok: false, error: "Sua função não permite registrar pagamentos. Peça a um sócio." },
  excluir: { ok: false, error: "Sua função não permite excluir no financeiro. Peça a um sócio." },
};

/** Contexto para escrita: acesso ao financeiro, permissão da função e escritório fora do modo leitura. */
async function gate(perm: keyof FinPerms): Promise<{ ok: true; ctx: Ctx } | Fail> {
  const ctx = await ctxFin();
  if (!ctx.canFinance) return NO_ACCESS;
  if (!ctx.fin[perm]) return SEM_PERM[perm];
  if (ctx.blocked) return bloqueio(ctx);
  return { ok: true, ctx };
}

type FinTable = "clients" | "processes" | "financial_entries" | "fin_payments" | "fin_contracts" | "fin_expenses" | "fin_levantamentos" | "office_members";

/** Garante que o id pertence ao escritório atual. */
async function belongs(ctx: Ctx, table: Exclude<FinTable, "office_members">, id: string | null | undefined) {
  if (!id || !UUID.test(id)) return false;
  const { data } = await ctx.supabase.from(table).select("id").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  return !!data;
}

const txt = (form: FormData, k: string) => String(form.get(k) ?? "").trim();
const opt = (form: FormData, k: string) => txt(form, k) || null;
/** Valor opcional: vazio ou zero → 0; inválido → null. */
const moneyOrZero = (form: FormData, k: string): number | null => {
  const s = txt(form, k);
  if (!s || /^[R$\s0.,]*$/.test(s)) return 0;
  return parseMoney(s);
};

function reval(processId?: string | null) {
  revalidatePath("/app/financeiro", "layout");
  revalidatePath("/app/clientes", "layout");
  if (processId) revalidatePath(`/app/processos/${processId}`);
}

async function log(ctx: Ctx, action: string, entity: string, id: string, meta: Record<string, unknown> = {}) {
  try { await logActivity(ctx.office.id, ctx.user.id, action, entity, id, meta); } catch { /* auditoria não derruba a ação */ }
}

/** Cliente do processo (para herdar no lançamento), já conferindo que o processo é do escritório. */
async function processInfo(ctx: Ctx, processId: string | null): Promise<{ ok: true; clientId: string | null } | Fail> {
  if (!processId) return { ok: true, clientId: null };
  if (!UUID.test(processId)) return fail("Processo inválido.", "process_id");
  const { data } = await ctx.supabase.from("processes").select("id, client_id").eq("id", processId).eq("office_id", ctx.office.id).maybeSingle();
  if (!data) return fail("Processo inválido.", "process_id");
  return { ok: true, clientId: (data as { client_id: string | null }).client_id };
}

/** Cliente escolhido diferente do cliente do processo. */
const PCT_FAIXA = "Percentual deve ficar entre 0,01 e 100 (até 2 casas decimais).";
const CLIENTE_DIFERENTE: Fail = { ok: false, error: "Este processo é de outro cliente. Escolha o cliente do processo ou deixe o campo em branco.", field: "client_id" };

/* ---------------------------------------------------------------------
 * Títulos (A receber / A pagar)
 * ------------------------------------------------------------------- */

type EntryFields = {
  description: string; amount_cents: number; due_date: string | null; category: string | null; tipo: string | null;
  client_id: string | null; process_id: string | null; notes: string | null;
};

async function parseEntry(ctx: Ctx, form: FormData, kind: "receita" | "despesa"): Promise<{ ok: true; data: EntryFields } | Fail> {
  const description = txt(form, "description");
  if (description.length < 2) return fail("Descreva o lançamento.", "description");
  if (description.length > 200) return fail("Descrição longa demais (máx. 200).", "description");
  const amount = parseMoney(form.get("amount"));
  if (!amount) return fail("Informe um valor maior que zero.", "amount");
  const due = txt(form, "due_date");
  if (due && !isISO(due)) return fail("Data inválida.", "due_date");
  const category = opt(form, "category");
  if (category && category.length > 60) return fail("Categoria longa demais.", "category");
  const tipo = kind === "receita" ? (opt(form, "tipo") ?? "honorario") : null;
  if (tipo && !(tipo in TIPO_RECEITA)) return fail("Tipo inválido.", "tipo");
  const notes = opt(form, "notes");
  if (notes && notes.length > 1000) return fail("Observação longa demais.", "notes");

  const processId = opt(form, "process_id");
  const pi = await processInfo(ctx, processId);
  if (!pi.ok) return pi;
  let clientId = opt(form, "client_id");
  if (clientId && !(await belongs(ctx, "clients", clientId))) return fail("Cliente inválido.", "client_id");
  if (clientId && pi.clientId && clientId !== pi.clientId) return CLIENTE_DIFERENTE;
  if (!clientId && pi.clientId) clientId = pi.clientId;
  return { ok: true, data: { description, amount_cents: amount, due_date: due || null, category, tipo, client_id: clientId, process_id: processId, notes } };
}

/**
 * Novo lançamento avulso. Campos: kind, description, amount, due_date, category, tipo, client_id, process_id, notes,
 * repetir (1–24 meses), ja_pago ("on") + paid_on + method.
 */
export async function createEntryAction(form: FormData): Promise<{ ok: true; id: string } | Fail> {
  const g = await gate("lancar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    const kind = txt(form, "kind") === "despesa" ? "despesa" : "receita";
    const p = await parseEntry(ctx, form, kind);
    if (!p.ok) return p;
    const repetir = Math.trunc(Number(txt(form, "repetir") || "1"));
    if (!Number.isFinite(repetir) || repetir < 1 || repetir > 24) return fail("Repetir: de 1 a 24 meses.", "repetir");
    if (repetir > 1 && !p.data.due_date) return fail("Para repetir, informe o vencimento.", "due_date");

    const jaPago = form.get("ja_pago") === "on";
    const hoje = hojeBR();
    const paidOn = txt(form, "paid_on") || hoje;
    const method = txt(form, "method") || "pix";
    if (jaPago) {
      if (!ctx.fin.baixar) return SEM_PERM.baixar;
      if (!isISO(paidOn) || paidOn > hoje) return fail("Data do pagamento inválida (não pode ser futura).", "paid_on");
      if (!(method in METODO) || method === "retencao") return fail("Forma de pagamento inválida.", "method");
    }

    const rows = Array.from({ length: repetir }, (_, i) => ({
      office_id: ctx.office.id, kind, ...p.data,
      description: repetir > 1 ? `${p.data.description} (${i + 1}/${repetir})` : p.data.description,
      due_date: p.data.due_date ? addMonthsISO(p.data.due_date, i) : null,
      created_by: ctx.user.id,
    }));
    const { data, error } = await ctx.supabase.from("financial_entries").insert(rows).select("id");
    if (error || !data?.length) return fail(ERRO);
    const id = String((data as { id: string }[])[0].id);

    if (jaPago) {
      const { error: pe } = await ctx.supabase.from("fin_payments").insert({
        office_id: ctx.office.id, entry_id: id, amount_cents: p.data.amount_cents, paid_on: paidOn, method, created_by: ctx.user.id,
      });
      if (pe) return fail("Lançamento salvo, mas o pagamento não foi registrado. Registre pela lista.");
    }
    await log(ctx, "fin.entry.created", "financial_entry", id, { kind, amount_cents: p.data.amount_cents, repetir });
    reval(p.data.process_id);
    return { ok: true, id };
  } catch {
    return fail(ERRO);
  }
}

type EntryState = { id: string; kind: string; status: string; amount_cents: number; paid_cents: number; open_cents: number; levantamento_id: string | null; process_id: string | null; description: string };
async function getEntry(ctx: Ctx, id: string): Promise<EntryState | null> {
  if (!UUID.test(id)) return null;
  const { data } = await ctx.supabase.from("financial_entries")
    .select("id, kind, status, amount_cents, paid_cents, open_cents, levantamento_id, process_id, description")
    .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  return (data as EntryState | null) ?? null;
}

/** Edita um título. O valor não pode ficar abaixo do que já foi pago. */
export async function updateEntryAction(id: string, form: FormData): Promise<R> {
  const g = await gate("lancar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    const cur = await getEntry(ctx, id);
    if (!cur) return fail("Lançamento não encontrado.");
    if (cur.levantamento_id) return fail("Este honorário veio de um levantamento. Altere pelo levantamento.");
    if (cur.status === "cancelado") return fail("Reabra o título antes de editar.");
    const p = await parseEntry(ctx, form, cur.kind === "despesa" ? "despesa" : "receita");
    if (!p.ok) return p;
    if (p.data.amount_cents < cur.paid_cents) return fail(`O valor não pode ser menor que o já pago (${brl(cur.paid_cents)}).`, "amount");
    const { error } = await ctx.supabase.from("financial_entries").update(p.data).eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail(ERRO);
    await log(ctx, "fin.entry.updated", "financial_entry", id, { amount_cents: p.data.amount_cents, before: cur.amount_cents });
    reval(p.data.process_id ?? cur.process_id);
    return { ok: true };
  } catch {
    return fail(ERRO);
  }
}

/** Exclui um título sem pagamentos. Com pagamentos: desfaça-os ou cancele o título. */
export async function deleteEntryAction(id: string): Promise<R> {
  const g = await gate("excluir"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    const cur = await getEntry(ctx, id);
    if (!cur) return fail("Lançamento não encontrado.");
    if (cur.levantamento_id) return fail("Este honorário veio de um levantamento. Exclua o levantamento.");
    const { count } = await ctx.supabase.from("fin_payments").select("id", { count: "exact", head: true }).eq("office_id", ctx.office.id).eq("entry_id", id);
    if ((count ?? 0) > 0) return fail("Há pagamentos registrados. Desfaça-os antes ou cancele o título.");
    const { error } = await ctx.supabase.from("financial_entries").delete().eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível excluir.");
    await log(ctx, "fin.entry.deleted", "financial_entry", id, { description: cur.description, amount_cents: cur.amount_cents });
    reval(cur.process_id);
    return { ok: true };
  } catch {
    return fail("Não foi possível excluir.");
  }
}

/** Cancela o saldo do título (fica no histórico como "Cancelado"). */
export async function cancelEntryAction(id: string, reason?: string): Promise<R> {
  const g = await gate("lancar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    const cur = await getEntry(ctx, id);
    if (!cur) return fail("Lançamento não encontrado.");
    if (cur.status === "pago") return fail("Título já pago. Desfaça o pagamento se precisar.");
    if (cur.status === "cancelado") return { ok: true };
    const { error } = await ctx.supabase.from("financial_entries")
      .update({ canceled_at: new Date().toISOString(), cancel_reason: (reason ?? "").trim().slice(0, 200) || null })
      .eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail(ERRO);
    await log(ctx, "fin.entry.canceled", "financial_entry", id, { reason: reason ?? null });
    reval(cur.process_id);
    return { ok: true };
  } catch {
    return fail(ERRO);
  }
}

/** Desfaz o cancelamento. */
export async function reopenEntryAction(id: string): Promise<R> {
  const g = await gate("lancar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    const cur = await getEntry(ctx, id);
    if (!cur) return fail("Lançamento não encontrado.");
    const { error } = await ctx.supabase.from("financial_entries").update({ canceled_at: null, cancel_reason: null }).eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail(ERRO);
    await log(ctx, "fin.entry.reopened", "financial_entry", id);
    reval(cur.process_id);
    return { ok: true };
  } catch {
    return fail(ERRO);
  }
}

/* ---------------------------------------------------------------------
 * Pagamentos (baixa total ou parcial) e desfazer
 * ------------------------------------------------------------------- */

/** Registra pagamento (total ou parcial). Campos: amount, paid_on (≤ hoje), method, notes. */
export async function registerPaymentAction(entryId: string, form: FormData): Promise<{ ok: true; paymentId: string } | Fail> {
  const g = await gate("baixar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    const cur = await getEntry(ctx, entryId);
    if (!cur) return fail("Lançamento não encontrado.");
    if (cur.status === "cancelado") return fail("Título cancelado. Reabra antes de registrar pagamento.");
    if (cur.status === "pago" || cur.open_cents <= 0) return fail("Este título já está quitado.");
    const amount = parseMoney(form.get("amount"));
    if (!amount) return fail("Informe o valor pago.", "amount");
    if (amount > cur.open_cents) return fail(`Maior que o saldo em aberto (${brl(cur.open_cents)}).`, "amount");
    const hoje = hojeBR();
    const paidOn = txt(form, "paid_on") || hoje;
    if (!isISO(paidOn)) return fail("Data inválida.", "paid_on");
    if (paidOn > hoje) return fail("A data do pagamento não pode ser futura.", "paid_on");
    const method = txt(form, "method") || "pix";
    if (!(method in METODO) || method === "retencao") return fail("Forma de pagamento inválida.", "method");
    const notes = opt(form, "notes");
    if (notes && notes.length > 300) return fail("Observação longa demais.", "notes");

    const { data, error } = await ctx.supabase.from("fin_payments").insert({
      office_id: ctx.office.id, entry_id: entryId, amount_cents: amount, paid_on: paidOn, method, notes, created_by: ctx.user.id,
    }).select("id").single();
    if (error || !data) return fail(ERRO);
    const paymentId = String((data as { id: string }).id);
    await log(ctx, "fin.payment.created", "financial_entry", entryId, { payment_id: paymentId, amount_cents: amount, method, parcial: amount < cur.open_cents });
    reval(cur.process_id);
    return { ok: true, paymentId };
  } catch {
    return fail(ERRO);
  }
}

/** Desfaz um pagamento (o título volta a ficar em aberto ou parcial). */
export async function undoPaymentAction(paymentId: string): Promise<R> {
  const g = await gate("baixar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    if (!UUID.test(paymentId)) return fail("Pagamento não encontrado.");
    const { data } = await ctx.supabase.from("fin_payments").select("id, entry_id, amount_cents, levantamento_id, financial_entries(process_id)")
      .eq("id", paymentId).eq("office_id", ctx.office.id).maybeSingle();
    const pay = data as { id: string; entry_id: string; amount_cents: number; levantamento_id: string | null; financial_entries: { process_id: string | null } | null } | null;
    if (!pay) return fail("Pagamento não encontrado.");
    if (pay.levantamento_id) return fail("Este valor foi retido num levantamento. Exclua o levantamento para desfazer.");
    const { error } = await ctx.supabase.from("fin_payments").delete().eq("id", paymentId).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível desfazer.");
    await log(ctx, "fin.payment.undone", "financial_entry", pay.entry_id, { payment_id: paymentId, amount_cents: pay.amount_cents });
    reval(pay.financial_entries?.process_id ?? null);
    return { ok: true };
  } catch {
    return fail("Não foi possível desfazer.");
  }
}

/* ---------------------------------------------------------------------
 * Cobrança: registro de contato
 * ------------------------------------------------------------------- */

/** Registra que o cliente foi cobrado (canal + nota opcional). */
export async function logContactAction(entryId: string, channel: string, note?: string): Promise<R> {
  const g = await gate("lancar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    if (!(channel in CANAL_CONTATO)) return fail("Canal inválido.");
    const cur = await getEntry(ctx, entryId);
    if (!cur) return fail("Lançamento não encontrado.");
    const n = (note ?? "").trim().slice(0, 500) || null;
    const now = new Date().toISOString();
    const { error } = await ctx.supabase.from("fin_contacts").insert({ office_id: ctx.office.id, entry_id: entryId, channel, note: n, contacted_at: now, created_by: ctx.user.id });
    if (error) return fail(ERRO);
    await ctx.supabase.from("financial_entries").update({ last_contact_at: now }).eq("id", entryId).eq("office_id", ctx.office.id);
    await log(ctx, "fin.charge.contact", "financial_entry", entryId, { channel });
    reval(cur.process_id);
    return { ok: true };
  } catch {
    return fail(ERRO);
  }
}

/* ---------------------------------------------------------------------
 * Contratos de honorários
 * ------------------------------------------------------------------- */

/**
 * Novo contrato. Campos: kind (fixo|parcelado|mensal|exito), description, client_id, process_id,
 * total, installments (2–60), monthly, first_due, due_day (1–28), end_date, success_pct, notes.
 */
export async function createContractAction(form: FormData): Promise<{ ok: true; id: string; criadas: number } | Fail> {
  const g = await gate("lancar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    const kind = txt(form, "kind");
    if (!(kind in TIPO_CONTRATO)) return fail("Escolha o tipo de contrato.", "kind");
    const description = txt(form, "description");
    if (description.length < 2 || description.length > 200) return fail("Descreva o contrato (até 200 caracteres).", "description");
    const processId = opt(form, "process_id");
    const pi = await processInfo(ctx, processId);
    if (!pi.ok) return pi;
    let clientId = opt(form, "client_id");
    if (clientId && !(await belongs(ctx, "clients", clientId))) return fail("Cliente inválido.", "client_id");
    if (clientId && pi.clientId && clientId !== pi.clientId) return CLIENTE_DIFERENTE;
    if (!clientId) clientId = pi.clientId;
    if (!clientId && kind !== "exito") return fail("Escolha o cliente.", "client_id");
    const notes = opt(form, "notes");

    const row: Record<string, unknown> = {
      office_id: ctx.office.id, kind, description, client_id: clientId, process_id: processId, notes: notes?.slice(0, 1000) ?? null, created_by: ctx.user.id,
    };
    const first = txt(form, "first_due");
    const dueDayRaw = txt(form, "due_day");
    const dueDay = dueDayRaw ? Math.trunc(Number(dueDayRaw)) : null;
    if (dueDay != null && (!Number.isFinite(dueDay) || dueDay < 1 || dueDay > 28)) return fail("Dia do vencimento: de 1 a 28.", "due_day");

    if (kind === "exito") {
      if (!processId) return fail("Contrato de êxito precisa do processo.", "process_id");
      const pctRaw = txt(form, "success_pct");
      if (!pctRaw) return fail("Informe o percentual (ex.: 20 ou 20,5).", "success_pct");
      const pct = parsePct(pctRaw);
      if (!pct) return fail(PCT_FAIXA, "success_pct");
      row.success_pct = pct;
    } else {
      if (!isISO(first)) return fail("Informe o primeiro vencimento.", "first_due");
      row.first_due = first;
      row.due_day = dueDay;
      if (kind === "fixo" || kind === "parcelado") {
        const total = parseMoney(form.get("total"));
        if (!total) return fail("Informe o valor total.", "total");
        row.total_cents = total;
        if (kind === "parcelado") {
          const n = Math.trunc(Number(txt(form, "installments")));
          if (!Number.isFinite(n) || n < 2 || n > 60) return fail("Parcelas: de 2 a 60.", "installments");
          if (total < n) return fail("Valor pequeno demais para tantas parcelas.", "total");
          row.installments = n;
        } else row.installments = 1;
      } else {
        const monthly = parseMoney(form.get("monthly"));
        if (!monthly) return fail("Informe o valor mensal.", "monthly");
        row.monthly_cents = monthly;
        const end = txt(form, "end_date");
        if (end) {
          if (!isISO(end)) return fail("Data final inválida.", "end_date");
          if (end < first) return fail("A data final é anterior ao primeiro vencimento.", "end_date");
          row.end_date = end;
        }
      }
    }

    const { data, error } = await ctx.supabase.from("fin_contracts").insert(row).select(CONTRACT_COLS).single();
    if (error || !data) return fail(ERRO);
    const c = data as ContractRow;
    const gen = await gerarParcelas(ctx.supabase, c, hojeBR());
    if (!gen.ok) {
      await ctx.supabase.from("financial_entries").delete().eq("contract_id", c.id).eq("office_id", ctx.office.id);
      await ctx.supabase.from("fin_contracts").delete().eq("id", c.id).eq("office_id", ctx.office.id);
      return fail("Não foi possível gerar as parcelas. Nada foi salvo.");
    }
    await log(ctx, "fin.contract.created", "fin_contract", c.id, { kind, criadas: gen.criadas });
    reval(processId);
    return { ok: true, id: c.id, criadas: gen.criadas };
  } catch {
    return fail(ERRO);
  }
}

const CANCEL_CONTRATO = "Contrato cancelado";

/** Ativa, encerra ou cancela o contrato. Cancelar cancela as parcelas sem pagamento; reativar as reabre. */
export async function setContractStatusAction(id: string, status: "ativo" | "encerrado" | "cancelado"): Promise<R> {
  const g = await gate("lancar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    if (!["ativo", "encerrado", "cancelado"].includes(status)) return fail("Situação inválida.");
    if (!UUID.test(id)) return fail("Contrato não encontrado.");
    const { data } = await ctx.supabase.from("fin_contracts").select(CONTRACT_COLS).eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    const c = data as ContractRow | null;
    if (!c) return fail("Contrato não encontrado.");
    const { error } = await ctx.supabase.from("fin_contracts").update({ status }).eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail(ERRO);
    if (status === "cancelado") {
      await ctx.supabase.from("financial_entries").update({ canceled_at: new Date().toISOString(), cancel_reason: CANCEL_CONTRATO })
        .eq("office_id", ctx.office.id).eq("contract_id", id).eq("status", "aberto");
    } else if (status === "ativo") {
      if (c.status === "cancelado") {
        await ctx.supabase.from("financial_entries").update({ canceled_at: null, cancel_reason: null })
          .eq("office_id", ctx.office.id).eq("contract_id", id).eq("cancel_reason", CANCEL_CONTRATO);
      }
      await gerarParcelas(ctx.supabase, { ...c, status: "ativo" }, hojeBR());
    }
    await log(ctx, "fin.contract.status", "fin_contract", id, { from: c.status, to: status });
    reval(c.process_id);
    return { ok: true };
  } catch {
    return fail(ERRO);
  }
}

/** Exclui o contrato e as parcelas, se nenhuma tiver pagamento. */
export async function deleteContractAction(id: string): Promise<R> {
  const g = await gate("excluir"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    if (!(await belongs(ctx, "fin_contracts", id))) return fail("Contrato não encontrado.");
    const { count } = await ctx.supabase.from("financial_entries").select("id", { count: "exact", head: true })
      .eq("office_id", ctx.office.id).eq("contract_id", id).gt("paid_cents", 0);
    if ((count ?? 0) > 0) return fail("Há parcelas com pagamento. Cancele o contrato em vez de excluir.");
    const { data: proc } = await ctx.supabase.from("fin_contracts").select("process_id").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    await ctx.supabase.from("financial_entries").delete().eq("office_id", ctx.office.id).eq("contract_id", id);
    const { error } = await ctx.supabase.from("fin_contracts").delete().eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível excluir.");
    await log(ctx, "fin.contract.deleted", "fin_contract", id);
    reval((proc as { process_id: string | null } | null)?.process_id ?? null);
    return { ok: true };
  } catch {
    return fail("Não foi possível excluir.");
  }
}

/* ---------------------------------------------------------------------
 * Despesas por processo
 * ------------------------------------------------------------------- */

/**
 * Nova despesa do processo. Campos: process_id, description, category, amount, spent_on, paid_by,
 * reimbursable ("on"), reimburse_due. O comprovante é enviado depois para /api/financeiro/comprovante.
 */
export async function createExpenseAction(form: FormData): Promise<{ ok: true; id: string } | Fail> {
  const g = await gate("lancar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    const processId = opt(form, "process_id");
    if (!processId) return fail("Escolha o processo.", "process_id");
    const pi = await processInfo(ctx, processId);
    if (!pi.ok) return pi;
    const description = txt(form, "description");
    if (description.length < 2 || description.length > 200) return fail("Descreva a despesa.", "description");
    const category = txt(form, "category") || "custas";
    if (!(category in CATEGORIA_DESPESA)) return fail("Categoria inválida.", "category");
    const amount = parseMoney(form.get("amount"));
    if (!amount) return fail("Informe o valor.", "amount");
    const hoje = hojeBR();
    const spentOn = txt(form, "spent_on") || hoje;
    if (!isISO(spentOn)) return fail("Data inválida.", "spent_on");
    const paidBy = txt(form, "paid_by") || "escritorio";
    if (!(paidBy in QUEM_PAGOU)) return fail("Quem pagou?", "paid_by");
    const reimbursable = paidBy !== "cliente" && form.get("reimbursable") === "on";
    const due = txt(form, "reimburse_due") || addDaysISO(hoje, 10);
    if (reimbursable && !isISO(due)) return fail("Vencimento do reembolso inválido.", "reimburse_due");

    const { data, error } = await ctx.supabase.from("fin_expenses").insert({
      office_id: ctx.office.id, process_id: processId, client_id: pi.clientId, description, category, amount_cents: amount,
      spent_on: spentOn, paid_by: paidBy, paid_by_user: paidBy === "advogado" ? ctx.user.id : null, reimbursable, created_by: ctx.user.id,
    }).select("id").single();
    if (error || !data) return fail(ERRO);
    const id = String((data as { id: string }).id);

    if (reimbursable) {
      const { error: e2 } = await ctx.supabase.from("financial_entries").insert({
        office_id: ctx.office.id, kind: "receita", tipo: "reembolso", description: `Reembolso: ${description}`.slice(0, 200),
        amount_cents: amount, due_date: due, client_id: pi.clientId, process_id: processId, expense_id: id, created_by: ctx.user.id,
      });
      if (e2) {
        await ctx.supabase.from("fin_expenses").delete().eq("id", id).eq("office_id", ctx.office.id);
        return fail("Não foi possível criar o reembolso. Nada foi salvo.");
      }
    }
    await log(ctx, "fin.expense.created", "fin_expense", id, { amount_cents: amount, reimbursable, process_id: processId });
    reval(processId);
    return { ok: true, id };
  } catch {
    return fail(ERRO);
  }
}

/** Apaga todos os arquivos da despesa no bucket (o atual e envios que não chegaram a ser confirmados). */
async function removerComprovantes(officeId: string, expenseId: string, atual: string | null) {
  try {
    if (!UUID.test(officeId) || !UUID.test(expenseId)) return;
    const bucket = createAdminClient().storage.from(BUCKET_COMPROVANTES);
    const prefix = `${officeId}/${expenseId}`;
    const { data } = await bucket.list(prefix, { limit: 100 });
    // Só arquivos da pasta desta despesa, com nome no padrão gerado pelo servidor.
    const paths = ((data ?? []) as { name: string }[]).map((f) => `${prefix}/${f.name}`).filter((p) => caminhoValido(officeId, expenseId, p));
    // receipt_path vem do banco e pode ter sido adulterado: só apaga se for um caminho legítimo desta despesa.
    if (atual && !paths.includes(atual)) {
      if (caminhoValido(officeId, expenseId, atual)) paths.push(atual);
      else console.warn("[financeiro] receipt_path fora do padrão ignorado", { office: officeId, expense: expenseId });
    }
    if (paths.length) await bucket.remove(paths);
  } catch {
    /* arquivo órfão não derruba a exclusão */
  }
}

/** Exclui a despesa, o reembolso ainda não pago e o comprovante. */
export async function deleteExpenseAction(id: string): Promise<R> {
  const g = await gate("excluir"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    if (!UUID.test(id)) return fail("Despesa não encontrada.");
    const { data } = await ctx.supabase.from("fin_expenses").select("id, process_id, receipt_path").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    const exp = data as { id: string; process_id: string | null; receipt_path: string | null } | null;
    if (!exp) return fail("Despesa não encontrada.");
    const { count } = await ctx.supabase.from("financial_entries").select("id", { count: "exact", head: true })
      .eq("office_id", ctx.office.id).eq("expense_id", id).gt("paid_cents", 0);
    if ((count ?? 0) > 0) return fail("O reembolso já tem pagamento. Desfaça o pagamento antes.");
    await ctx.supabase.from("financial_entries").delete().eq("office_id", ctx.office.id).eq("expense_id", id);
    const { error } = await ctx.supabase.from("fin_expenses").delete().eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível excluir.");
    await removerComprovantes(ctx.office.id, id, exp.receipt_path);
    await log(ctx, "fin.expense.deleted", "fin_expense", id);
    reval(exp.process_id);
    return { ok: true };
  } catch {
    return fail("Não foi possível excluir.");
  }
}

/* ---------------------------------------------------------------------
 * Levantamentos e repasse
 * ------------------------------------------------------------------- */

/**
 * Novo levantamento. Campos: process_id, kind, received_on, gross, fee (R$) ou fee_pct (%),
 * reembolso_ids (vários: reembolsos em aberto do processo a reter), outras_despesas, notes.
 * Gera o honorário (título de êxito já quitado por retenção) e quita os reembolsos retidos.
 */
export async function createLevantamentoAction(form: FormData): Promise<{ ok: true; id: string } | Fail> {
  const g = await gate("baixar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    const processId = opt(form, "process_id");
    if (!processId) return fail("Escolha o processo.", "process_id");
    const pi = await processInfo(ctx, processId);
    if (!pi.ok) return pi;
    const kind = txt(form, "kind") || "alvara";
    if (!(kind in TIPO_LEVANTAMENTO)) return fail("Tipo inválido.", "kind");
    const hoje = hojeBR();
    const receivedOn = txt(form, "received_on") || hoje;
    if (!isISO(receivedOn) || receivedOn > hoje) return fail("Data do levantamento inválida (não pode ser futura).", "received_on");
    const gross = parseMoney(form.get("gross"));
    if (!gross) return fail("Informe o valor levantado.", "gross");
    let fee = moneyOrZero(form, "fee");
    if (fee === null) return fail("Honorário inválido.", "fee");
    if (!fee && txt(form, "fee_pct")) {
      const pct = parsePct(form.get("fee_pct"));
      if (!pct) return fail(PCT_FAIXA, "fee_pct");
      fee = Math.round((gross * pct) / 100);
    }
    const outras = moneyOrZero(form, "outras_despesas");
    if (outras === null) return fail("Valor de despesas inválido.", "outras_despesas");

    const ids = [...new Set(form.getAll("reembolso_ids").map(String).filter((s) => UUID.test(s)))].slice(0, 100);
    let reembolsos: { id: string; open_cents: number }[] = [];
    if (ids.length) {
      const { data } = await ctx.supabase.from("financial_entries").select("id, open_cents")
        .eq("office_id", ctx.office.id).eq("process_id", processId).eq("tipo", "reembolso").in("id", ids).gt("open_cents", 0);
      reembolsos = (data ?? []) as { id: string; open_cents: number }[];
      if (reembolsos.length !== ids.length) return fail("Algum reembolso escolhido não está mais em aberto. Recarregue a página.");
    }
    const retidos = reembolsos.reduce((s, r) => s + r.open_cents, 0);
    const expenses = retidos + outras;
    if (fee + expenses > gross) return fail(`Honorário + despesas (${brl(fee + expenses)}) passam do valor levantado.`, "fee");
    const notes = opt(form, "notes");

    const { data, error } = await ctx.supabase.from("fin_levantamentos").insert({
      office_id: ctx.office.id, process_id: processId, client_id: pi.clientId, kind, received_on: receivedOn,
      gross_cents: gross, fee_cents: fee, expenses_cents: expenses, notes: notes?.slice(0, 1000) ?? null, created_by: ctx.user.id,
    }).select("id").single();
    if (error || !data) return fail(ERRO);
    const id = String((data as { id: string }).id);
    const undo = async (msg: string): Promise<Fail> => {
      await ctx.supabase.from("fin_levantamentos").delete().eq("id", id).eq("office_id", ctx.office.id); // cascata limpa título e baixas
      return fail(msg);
    };

    if (fee > 0) {
      const { data: fe, error: e1 } = await ctx.supabase.from("financial_entries").insert({
        office_id: ctx.office.id, kind: "receita", tipo: "exito", description: `Honorários — ${TIPO_LEVANTAMENTO[kind]}`,
        amount_cents: fee, due_date: receivedOn, client_id: pi.clientId, process_id: processId, levantamento_id: id, created_by: ctx.user.id,
      }).select("id").single();
      if (e1 || !fe) return undo("Não foi possível lançar o honorário. Nada foi salvo.");
      const { error: e2 } = await ctx.supabase.from("fin_payments").insert({
        office_id: ctx.office.id, entry_id: (fe as { id: string }).id, amount_cents: fee, paid_on: receivedOn, method: "retencao",
        levantamento_id: id, notes: "Retido no levantamento", created_by: ctx.user.id,
      });
      if (e2) return undo("Não foi possível baixar o honorário. Nada foi salvo.");
    }
    if (reembolsos.length) {
      const { error: e3 } = await ctx.supabase.from("fin_payments").insert(reembolsos.map((r) => ({
        office_id: ctx.office.id, entry_id: r.id, amount_cents: r.open_cents, paid_on: receivedOn, method: "retencao",
        levantamento_id: id, notes: "Retido no levantamento", created_by: ctx.user.id,
      })));
      if (e3) return undo("Não foi possível reter os reembolsos. Nada foi salvo.");
    }
    await log(ctx, "fin.levantamento.created", "fin_levantamento", id, { gross_cents: gross, fee_cents: fee, expenses_cents: expenses });
    reval(processId);
    return { ok: true, id };
  } catch {
    return fail(ERRO);
  }
}

export type LevantamentoCtx = { pct: number | null; contrato: string | null; reembolsos: { id: string; description: string; open_cents: number; due_date: string | null }[] };

/** Para o formulário de levantamento: % de êxito do contrato ativo do processo e reembolsos em aberto. */
export async function levantamentoContextAction(processId: string): Promise<LevantamentoCtx> {
  const vazio: LevantamentoCtx = { pct: null, contrato: null, reembolsos: [] };
  try {
    const ctx = await ctxFin();
    if (!ctx.canFinance || !UUID.test(processId)) return vazio;
    const [{ data: cs }, { data: rs }] = await Promise.all([
      ctx.supabase.from("fin_contracts").select("description, success_pct").eq("office_id", ctx.office.id).eq("process_id", processId)
        .eq("kind", "exito").eq("status", "ativo").order("created_at", { ascending: false }).limit(1),
      ctx.supabase.from("financial_entries").select("id, description, open_cents, due_date").eq("office_id", ctx.office.id).eq("process_id", processId)
        .eq("tipo", "reembolso").gt("open_cents", 0).order("due_date", { ascending: true }).limit(100),
    ]);
    const c = ((cs ?? []) as { description: string; success_pct: number | string | null }[])[0];
    return {
      pct: c?.success_pct != null ? Number(c.success_pct) : null,
      contrato: c?.description ?? null,
      reembolsos: (rs ?? []) as LevantamentoCtx["reembolsos"],
    };
  } catch {
    return vazio;
  }
}

/** Marca o repasse ao cliente como feito (com data e forma) ou desfaz. */
export async function setRepasseAction(id: string, input: { done: boolean; date?: string; method?: string }): Promise<R> {
  const g = await gate("baixar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    if (!(await belongs(ctx, "fin_levantamentos", id))) return fail("Levantamento não encontrado.");
    const hoje = hojeBR();
    let patch: Record<string, unknown>;
    let meta: Record<string, unknown>;
    if (input.done) {
      const d = input.date || hoje;
      if (!isISO(d) || d > hoje) return fail("Data do repasse inválida.");
      const m = input.method || "pix";
      if (!(m in METODO) || m === "retencao") return fail("Forma inválida.");
      patch = { transfer_status: "repassado", transferred_on: d, transfer_method: m };
      meta = patch;
    } else {
      // Desfazer: guarda o que foi desfeito (data e forma) na trilha e marca quando/quem desfez no levantamento.
      const { data: atual } = await ctx.supabase.from("fin_levantamentos").select("transfer_status, transferred_on, transfer_method")
        .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
      const a = atual as { transfer_status: string; transferred_on: string | null; transfer_method: string | null } | null;
      if (a?.transfer_status !== "repassado") return fail("Este repasse já está em aberto.");
      patch = { transfer_status: "a_repassar", transferred_on: null, transfer_method: null };
      meta = { ...patch, desfeito_repasse_de: a.transferred_on, desfeita_forma: a.transfer_method };
    }
    const undone = input.done ? {} : { transfer_undone_at: new Date().toISOString(), transfer_undone_by: ctx.user.id };
    // Ao desfazer, o UPDATE só pega a linha se ela ainda está "repassado" (dois cliques ou duas abas: só um desfaz).
    const gravar = (p: Record<string, unknown>) => {
      let q = ctx.supabase.from("fin_levantamentos").update(p).eq("id", id).eq("office_id", ctx.office.id);
      if (!input.done) q = q.eq("transfer_status", "repassado");
      return q.select("process_id").maybeSingle();
    };
    let { data, error } = await gravar({ ...patch, ...undone });
    // Sem as colunas de "desfeito" (migração 20261208000600_1 pendente): grava só o estado; o histórico fica na trilha.
    if (error && !input.done && /transfer_undone|column|schema cache/i.test(error.message)) {
      ({ data, error } = await gravar(patch));
    }
    if (error) return fail(ERRO);
    if (!data) return fail(input.done ? "Levantamento não encontrado." : "Este repasse já está em aberto.");
    await log(ctx, input.done ? "fin.repasse.done" : "fin.repasse.undone", "fin_levantamento", id, meta);
    reval((data as { process_id: string | null } | null)?.process_id ?? null);
    return { ok: true };
  } catch {
    return fail(ERRO);
  }
}

/** Exclui o levantamento: some o honorário gerado e os reembolsos retidos voltam a ficar em aberto. */
export async function deleteLevantamentoAction(id: string): Promise<R> {
  const g = await gate("excluir"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    if (!UUID.test(id)) return fail("Levantamento não encontrado.");
    const { data } = await ctx.supabase.from("fin_levantamentos").select("id, process_id, gross_cents").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
    const lev = data as { id: string; process_id: string | null; gross_cents: number } | null;
    if (!lev) return fail("Levantamento não encontrado.");
    // Baixas primeiro (reabre os reembolsos pelo trigger), depois o levantamento (cascata no título de honorário)
    await ctx.supabase.from("fin_payments").delete().eq("office_id", ctx.office.id).eq("levantamento_id", id);
    await ctx.supabase.from("financial_entries").delete().eq("office_id", ctx.office.id).eq("levantamento_id", id);
    const { error } = await ctx.supabase.from("fin_levantamentos").delete().eq("id", id).eq("office_id", ctx.office.id);
    if (error) return fail("Não foi possível excluir.");
    await log(ctx, "fin.levantamento.deleted", "fin_levantamento", id, { gross_cents: lev.gross_cents });
    reval(lev.process_id);
    return { ok: true };
  } catch {
    return fail("Não foi possível excluir.");
  }
}

/* ---------------------------------------------------------------------
 * Configurações (só sócios) e acesso ao financeiro
 * ------------------------------------------------------------------- */

/**
 * Salva configurações. Campos: pix_key, pix_key_type, pix_name, pix_city, receipt_header, receipt_signature,
 * charge_message, reminders_enabled ("on"), remind_before_days, remind_on_due ("on"), remind_after_days ("1, 7, 15").
 */
export async function saveFinSettingsAction(form: FormData): Promise<R> {
  const g = await gate("lancar"); if (!g.ok) return g;
  const ctx = g.ctx;
  if (!ctx.isSocio) return SO_SOCIO;
  try {
    const rawKey = txt(form, "pix_key");
    const rawType = txt(form, "pix_key_type") as PixKeyType | "";
    let pixKey: string | null = null, pixType: PixKeyType | null = null;
    if (rawKey) {
      const k = normalizePixKey(rawKey, rawType || null);
      if (!k.ok) return fail(k.error, "pix_key");
      pixKey = k.key; pixType = k.type;
    }
    const pixName = asciiPix(txt(form, "pix_name") || ctx.office.name, 25) || null;
    const pixCity = asciiPix(txt(form, "pix_city") || ctx.office.city || "", 15) || null;
    if (pixKey && !pixCity) return fail("Informe a cidade (vai no Pix).", "pix_city");
    const header = opt(form, "receipt_header");
    if (header && header.length > 500) return fail("Cabeçalho longo demais (máx. 500).", "receipt_header");
    const signature = opt(form, "receipt_signature");
    if (signature && signature.length > 200) return fail("Assinatura longa demais (máx. 200).", "receipt_signature");
    const message = opt(form, "charge_message");
    if (message && message.length > 1000) return fail("Mensagem longa demais (máx. 1000).", "charge_message");
    const before = Math.trunc(Number(txt(form, "remind_before_days") || "3"));
    if (!Number.isFinite(before) || before < 0 || before > 30) return fail("Antes do vencimento: de 0 a 30 dias.", "remind_before_days");
    const afterRaw = txt(form, "remind_after_days");
    const after = [...new Set(afterRaw.split(/[^\d]+/).filter(Boolean).map(Number))].filter((n) => n >= 1 && n <= 120).sort((a, b) => a - b).slice(0, 6);
    if (afterRaw && !after.length) return fail("Depois do vencimento: dias entre 1 e 120, separados por vírgula.", "remind_after_days");

    const { error } = await ctx.supabase.from("fin_settings").upsert({
      office_id: ctx.office.id, pix_key: pixKey, pix_key_type: pixType, pix_name: pixName, pix_city: pixCity,
      receipt_header: header, receipt_signature: signature, charge_message: message,
      reminders_enabled: form.get("reminders_enabled") === "on", remind_before_days: before,
      remind_on_due: form.get("remind_on_due") === "on", remind_after_days: after,
      updated_by: ctx.user.id, updated_at: new Date().toISOString(),
    }, { onConflict: "office_id" });
    if (error) return fail(ERRO);
    await log(ctx, "fin.settings.updated", "office", ctx.office.id, { pix: !!pixKey, reminders: form.get("reminders_enabled") === "on" });
    revalidatePath("/app/financeiro", "layout");
    return { ok: true };
  } catch {
    return fail(ERRO);
  }
}

/** Liga/desliga o acesso de um membro ao financeiro (titular e sócios sempre acessam). */
export async function setMemberFinanceAction(userId: string, value: boolean): Promise<R> {
  const ctx = await ctxFin();
  if (!ctx.isSocio) return SO_SOCIO;
  if (ctx.blocked) return bloqueio(ctx);
  try {
    if (!UUID.test(userId)) return fail("Pessoa não encontrada.");
    const { data } = await ctx.supabase.from("office_members").select("user_id, role").eq("office_id", ctx.office.id).eq("user_id", userId).maybeSingle();
    const m = data as { user_id: string; role: string } | null;
    if (!m) return fail("Pessoa não encontrada.");
    if (m.role !== "member") return fail("Titular e sócios sempre acessam o financeiro.");
    const { error } = await createAdminClient().from("office_members").update({ can_finance: !!value }).eq("office_id", ctx.office.id).eq("user_id", userId);
    if (error) return fail(ERRO);
    await log(ctx, value ? "fin.access.granted" : "fin.access.revoked", "office_member", userId);
    revalidatePath("/app", "layout");
    return { ok: true };
  } catch {
    return fail(ERRO);
  }
}

/* ---------------------------------------------------------------------
 * Busca para os campos de cliente e processo (combobox)
 * ------------------------------------------------------------------- */

export type FinOption = { id: string; label: string; sub?: string | null; clientId?: string | null; clientName?: string | null };

/** Busca clientes ou processos do escritório (até 12). Sem acesso ao financeiro: lista vazia. */
export async function searchFinTargets(kind: "clients" | "processes", q: string): Promise<FinOption[]> {
  try {
    const ctx = await ctxFin();
    if (!ctx.canFinance) return [];
    const term = String(q ?? "").replace(/[%_,()*\\"]/g, " ").trim().slice(0, 60);
    if (kind === "clients") {
      let query = ctx.supabase.from("clients").select("id, name, document").eq("office_id", ctx.office.id).order("name").limit(12);
      if (term) {
        const needle = normalizeBusca(term).replace(/[%_,()*\\"]/g, " ").trim();
        query = query.ilike("search_text", `%${needle}%`);
      }
      let { data, error } = await query;
      if (error && term) {
        ({ data, error } = await ctx.supabase.from("clients").select("id, name, document").eq("office_id", ctx.office.id).ilike("name", `%${term}%`).order("name").limit(12));
      }
      return ((data ?? []) as { id: string; name: string; document: string | null }[]).map((c) => ({ id: c.id, label: c.name, sub: c.document }));
    }
    const base = () => ctx.supabase.from("processes").select("id, numero_mask, numero, classe, client_id, clients(name)").eq("office_id", ctx.office.id)
      .order("created_at", { ascending: false }).limit(12);
    const digits = onlyDigits(term);
    let data: unknown[] | null = null;
    if (!term) data = (await base()).data;
    else if (digits.length >= 4) data = (await base().ilike("numero", `%${digits}%`)).data;
    else {
      // search_text (migração de processos) junta número, classe, órgão e nome do cliente; sem ela, busca por classe/número
      const needle = normalizeBusca(term).replace(/[%_,()*\\"]/g, " ").trim();
      const r = await base().ilike("search_text", `%${needle}%`);
      data = r.error ? (await base().or(`classe.ilike.%${term}%,numero_mask.ilike.%${term}%`)).data : r.data;
    }
    return ((data ?? []) as { id: string; numero_mask: string | null; numero: string; classe: string | null; client_id: string | null; clients: { name: string } | { name: string }[] | null }[]).map((p) => {
      const cl = Array.isArray(p.clients) ? p.clients[0] : p.clients;
      return { id: p.id, label: p.numero_mask ?? p.numero, sub: [p.classe, cl?.name].filter(Boolean).join(" · ") || null, clientId: p.client_id, clientName: cl?.name ?? null };
    });
  } catch {
    return [];
  }
}
