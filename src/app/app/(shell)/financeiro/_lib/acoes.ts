"use server";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/server";
import { logActivity, officeHasAccess } from "@/lib/auth";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { hojeBR } from "@/lib/sync";
import { finContext, type FinPerms } from "@/components/app/financeiro/guard";
import { METODO, brl, parseMoney } from "@/components/app/financeiro/money";
import { JUROS_MES_MAX, MULTA_MAX, calcularEncargos, isIndice, lerPct, validarComposicao } from "./encargos";
import { lerRegra, validarRegra, type RegraDivisao } from "./divisao";
import { MIGRACAO_ENCARGOS, aplicarReajuste, encargosDoTitulo, lerConfigFinanceira, lerContratosConfig, sincronizarDivisao, type AdjustmentRow } from "./dados";

/* =====================================================================
 * Ações do financeiro: baixa com multa/juros/desconto, padrões do escritório (encargos e divisão),
 * configuração do contrato (encargos, reajuste anual, divisão) e reajustes pendentes.
 * Mesmo padrão de src/app/app/_actions/financeiro.ts: devolvem { ok } e nunca lançam; toda consulta filtra office_id.
 * ===================================================================== */

type Fail = { ok: false; error: string; field?: string };
type R = { ok: true } | Fail;
const fail = (error: string, field?: string): Fail => (field ? { ok: false, error, field } : { ok: false, error });

const ERRO = "Não foi possível salvar. Tente de novo.";
const SEM_MIGRACAO: Fail = { ok: false, error: `Recurso indisponível: falta aplicar a migração ${MIGRACAO_ENCARGOS} no banco. Avise o administrador.` };
const NO_ACCESS: Fail = { ok: false, error: "Você não tem acesso ao financeiro. Peça a um(a) sócio(a)." };
const SEM_PERM: Partial<Record<keyof FinPerms, Fail>> = {
  lancar: { ok: false, error: "Sua função não permite lançar no financeiro. Peça a um(a) sócio(a)." },
  baixar: { ok: false, error: "Sua função não permite registrar pagamentos. Peça a um(a) sócio(a)." },
  contratos: { ok: false, error: "Sua função não permite cuidar de contratos de honorários. Peça a um(a) sócio(a)." },
  configurar: { ok: false, error: "Sua função não permite configurar o financeiro. Peça a um(a) sócio(a)." },
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isISO = (s: string) => ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const txt = (form: FormData, k: string) => String(form.get(k) ?? "").trim();

type Ctx = Awaited<ReturnType<typeof finContext>>;

async function gate(...perms: (keyof FinPerms)[]): Promise<{ ok: true; ctx: Ctx } | Fail> {
  const ctx = await finContext();
  if (!ctx.canFinance) return NO_ACCESS;
  for (const p of perms) if (!ctx.fin[p]) return SEM_PERM[p] ?? NO_ACCESS;
  if (!officeHasAccess(ctx.office)) {
    return ctx.preview ? { ok: false, error: PREVIEW_BLOCKED_MSG } : { ok: false, error: "Seu escritório está em modo leitura. Assine um plano para continuar editando." };
  }
  return { ok: true, ctx };
}

async function log(ctx: Ctx, action: string, entity: string, id: string, meta: Record<string, unknown> = {}) {
  try { await logActivity(ctx.office.id, ctx.user.id, action, entity, id, meta); } catch { /* auditoria não derruba a ação */ }
}

function reval(processId?: string | null) {
  revalidatePath("/app/financeiro", "layout");
  revalidatePath("/app/clientes", "layout");
  if (processId) revalidatePath(`/app/processos/${processId}`);
}

/** Valor opcional em reais: vazio ou zero → 0; inválido → null. */
const centavos = (form: FormData, k: string): number | null => {
  const s = txt(form, k);
  if (!s || /^[R$\s0.,]*$/.test(s)) return 0;
  return parseMoney(s);
};

/* ---------------------------------------------------------------------
 * Baixa com encargos (multa, juros, desconto)
 * ------------------------------------------------------------------- */

/**
 * Registra o recebimento de um título a receber com a composição separada.
 * Campos: amount (valor original pago: abate do título), paid_on, method, notes, fine, interest, discount,
 * encargos ("sugeridos" | "editados" | "dispensados").
 * O servidor recalcula a sugestão (para o histórico) com a regra do contrato/escritório.
 */
export async function receberComEncargosAction(entryId: string, form: FormData): Promise<{ ok: true; paymentId: string; total: number } | Fail> {
  const g = await gate("baixar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    if (!UUID.test(entryId)) return fail("Lançamento não encontrado.");
    const cfg = await lerConfigFinanceira(ctx.supabase, ctx.office.id);
    if (!cfg.disponivel) return SEM_MIGRACAO;
    const { data: cur } = await ctx.supabase.from("financial_entries")
      .select("id, kind, status, amount_cents, paid_cents, open_cents, due_date, process_id, contract_id")
      .eq("id", entryId).eq("office_id", ctx.office.id).maybeSingle();
    const e = cur as { id: string; kind: string; status: string; amount_cents: number; paid_cents: number; open_cents: number; due_date: string | null; process_id: string | null; contract_id: string | null } | null;
    if (!e) return fail("Lançamento não encontrado.");
    if (e.kind !== "receita") return fail("Encargos só valem para valores a receber.");
    if (e.status === "cancelado") return fail("Título cancelado. Reabra antes de registrar pagamento.");
    if (e.status === "pago" || e.open_cents <= 0) return fail("Este título já está quitado.");

    const principal = parseMoney(form.get("amount"));
    if (!principal) return fail("Informe o valor original pago.", "amount");
    if (principal > e.open_cents) return fail(`Maior que o saldo em aberto (${brl(e.open_cents)}).`, "amount");
    const hoje = hojeBR();
    const paidOn = txt(form, "paid_on") || hoje;
    if (!isISO(paidOn)) return fail("Data inválida.", "paid_on");
    if (paidOn > hoje) return fail("A data do pagamento não pode ser futura.", "paid_on");
    const method = txt(form, "method") || "pix";
    if (!(method in METODO) || method === "retencao") return fail("Forma de pagamento inválida.", "method");
    const notes = txt(form, "notes") || null;
    if (notes && notes.length > 300) return fail("Observação longa demais.", "notes");

    const modo = txt(form, "encargos");
    const dispensados = modo === "dispensados";
    const fine = dispensados ? 0 : centavos(form, "fine");
    const interest = dispensados ? 0 : centavos(form, "interest");
    const discount = centavos(form, "discount");
    if (fine === null) return fail("Multa inválida.", "fine");
    if (interest === null) return fail("Juros inválidos.", "interest");
    if (discount === null) return fail("Desconto inválido.", "discount");
    const invalida = validarComposicao({ principalCents: principal, multaCents: fine, jurosCents: interest, descontoCents: discount });
    if (invalida) {
      const campo = { principalCents: "amount", multaCents: "fine", jurosCents: "interest", descontoCents: "discount" }[invalida.campo] ?? undefined;
      return fail(invalida.erro, campo);
    }

    const contrato = e.contract_id ? (await lerContratosConfig(ctx.supabase, ctx.office.id, [e.contract_id])).get(e.contract_id) : null;
    const regra = encargosDoTitulo(cfg, contrato);
    const sug = calcularEncargos({ principalCents: principal, vencimento: e.due_date, pagamento: paidOn, regra });
    const editados = !dispensados && (fine !== sug.multaCents || interest !== sug.jurosCents);
    const detalhe = {
      multa_pct: regra.multaPct, juros_mes_pct: regra.jurosMesPct, dias: sug.dias, vencimento: e.due_date,
      multa_sugerida: sug.multaCents, juros_sugeridos: sug.jurosCents, juros_pct_periodo: sug.jurosPctPeriodo,
      encargos: dispensados ? "dispensados" : editados ? "editados" : "sugeridos",
    };

    const { data, error } = await ctx.supabase.from("fin_payments").insert({
      office_id: ctx.office.id, entry_id: entryId, amount_cents: principal, paid_on: paidOn, method, notes, created_by: ctx.user.id,
      fine_cents: fine, interest_cents: interest, discount_cents: discount, late_days: sug.dias, charges_detail: detalhe,
    }).select("id").single();
    if (error?.code === "23514" || (error && /saldo em aberto/i.test(error.message))) {
      if (/cancelado/i.test(error.message)) return fail("Título cancelado. Reabra antes de registrar pagamento.");
      return fail("Outro pagamento deste título foi registrado ao mesmo tempo. Confira o saldo e tente de novo.", "amount");
    }
    if (error && /fine_cents|interest_cents|discount_cents|charges_detail|column|schema cache/i.test(error.message)) return SEM_MIGRACAO;
    if (error || !data) return fail(ERRO);
    const paymentId = String((data as { id: string }).id);
    const total = principal + fine + interest - discount;

    // Divisão de honorários: parte de cada pessoa neste recebimento (se falhar, o cron diário completa).
    // Gravada pela service role (a regra vem da configuração, nunca do navegador): authenticated só lê as partes.
    await sincronizarDivisao(createAdminClient(), ctx.office.id, { paymentIds: [paymentId], userId: ctx.user.id, cfg });
    await log(ctx, "fin.payment.created", "financial_entry", entryId, {
      payment_id: paymentId, amount_cents: principal, fine_cents: fine, interest_cents: interest, discount_cents: discount,
      method, parcial: principal < e.open_cents, encargos: detalhe.encargos,
    });
    reval(e.process_id);
    return { ok: true, paymentId, total };
  } catch {
    return fail(ERRO);
  }
}

/* ---------------------------------------------------------------------
 * Padrões do escritório: encargos e divisão
 * ------------------------------------------------------------------- */

/** Membros do escritório (para validar a divisão). */
async function membrosDoEscritorio(ctx: Ctx): Promise<Set<string>> {
  const { data } = await ctx.supabase.from("office_members").select("user_id").eq("office_id", ctx.office.id);
  return new Set(((data ?? []) as { user_id: string }[]).map((m) => m.user_id.toLowerCase()));
}

/**
 * Lê a divisão do formulário: split_office (taxa do escritório), split_user[] e split_pct[] (mesma ordem).
 * Sem nenhuma pessoa = sem divisão (null no padrão; lista vazia no contrato = "não dividir").
 */
async function lerDivisaoDoForm(ctx: Ctx, form: FormData, desdeAnterior: string | null): Promise<{ ok: true; regra: RegraDivisao | null } | Fail> {
  const users = form.getAll("split_user").map((v) => String(v).trim().toLowerCase());
  const pcts = form.getAll("split_pct").map((v) => String(v).trim());
  const membros: { user_id: string; pct: number }[] = [];
  for (let i = 0; i < users.length; i++) {
    if (!users[i] && !pcts[i]) continue;
    if (!UUID.test(users[i])) return fail("Escolha a pessoa em cada linha da divisão.", "split_user");
    const pct = lerPct(pcts[i]);
    if (pct === null || pct <= 0) return fail("Informe o percentual de cada pessoa (ex.: 50 ou 33,33).", "split_pct");
    membros.push({ user_id: users[i], pct });
  }
  const escRaw = txt(form, "split_office");
  const esc = escRaw ? lerPct(escRaw) : 0;
  if (esc === null) return fail("Taxa do escritório: de 0 a 100%.", "split_office");
  if (!membros.length) return { ok: true, regra: null };
  const doEscritorio = await membrosDoEscritorio(ctx);
  if (membros.some((m) => !doEscritorio.has(m.user_id))) return fail("Alguém da divisão não faz mais parte do escritório.", "split_user");
  const regra: RegraDivisao = { escritorio_pct: esc, membros, desde: desdeAnterior ?? hojeBR() };
  const erro = validarRegra(regra);
  if (erro) return fail(erro, "split_pct");
  return { ok: true, regra };
}

/** Salva multa e juros padrão e a divisão padrão do escritório (Financeiro › Configurações). */
export async function salvarPadroesFinanceirosAction(form: FormData): Promise<R> {
  const g = await gate("configurar"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    const cfg = await lerConfigFinanceira(ctx.supabase, ctx.office.id);
    if (!cfg.disponivel) return SEM_MIGRACAO;
    const multa = lerPct(txt(form, "late_fee_pct") || "0", MULTA_MAX);
    if (multa === null) return fail(`Multa: de 0 a ${MULTA_MAX}%.`, "late_fee_pct");
    const juros = lerPct(txt(form, "late_interest_pct") || "0", JUROS_MES_MAX);
    if (juros === null) return fail(`Juros: de 0 a ${JUROS_MES_MAX}% ao mês.`, "late_interest_pct");
    // "desde" só muda quando a regra muda: recebimentos anteriores à regra nova não entram na divisão.
    const div = await lerDivisaoDoForm(ctx, form, null);
    if (!div.ok) return div;
    let regra = div.regra;
    if (regra && cfg.divisao && mesmaRegra(regra, cfg.divisao)) regra = { ...regra, desde: cfg.divisao.desde };
    const { error } = await ctx.supabase.from("fin_settings").upsert({
      office_id: ctx.office.id, late_fee_pct: multa, late_interest_pct: juros, split_rules: regra,
      updated_by: ctx.user.id, updated_at: new Date().toISOString(),
    }, { onConflict: "office_id" });
    if (error) return /column|schema cache/i.test(error.message) ? SEM_MIGRACAO : fail(ERRO);
    await log(ctx, "fin.settings.encargos", "office", ctx.office.id, { multa, juros, divisao: regra ? regra.membros.length : 0, escritorio_pct: regra?.escritorio_pct ?? 0 });
    reval();
    return { ok: true };
  } catch {
    return fail(ERRO);
  }
}

const mesmaRegra = (a: RegraDivisao, b: RegraDivisao) =>
  a.escritorio_pct === b.escritorio_pct && a.membros.length === b.membros.length
  && a.membros.every((m, i) => m.user_id === b.membros[i].user_id && m.pct === b.membros[i].pct);

/* ---------------------------------------------------------------------
 * Configuração do contrato: encargos, reajuste anual, divisão
 * ------------------------------------------------------------------- */

/**
 * Campos: late_fee_pct / late_interest_pct (vazio = padrão do escritório), adjust_index ("" | ipca | inpc | igpm | fixo),
 * adjust_month (1–12), adjust_fixed_pct, split_mode ("padrao" | "proprio" | "nenhum") + split_*.
 */
export async function salvarConfigContratoAction(contractId: string, form: FormData): Promise<R> {
  const g = await gate("lancar", "contratos"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    if (!UUID.test(contractId)) return fail("Contrato não encontrado.");
    const cfg = await lerConfigFinanceira(ctx.supabase, ctx.office.id);
    if (!cfg.disponivel) return SEM_MIGRACAO;
    const atual = (await lerContratosConfig(ctx.supabase, ctx.office.id, [contractId])).get(contractId);
    if (!atual) return fail("Contrato não encontrado.");

    const multaRaw = txt(form, "late_fee_pct"), jurosRaw = txt(form, "late_interest_pct");
    const multa = multaRaw ? lerPct(multaRaw, MULTA_MAX) : null;
    if (multaRaw && multa === null) return fail(`Multa: de 0 a ${MULTA_MAX}%.`, "late_fee_pct");
    const juros = jurosRaw ? lerPct(jurosRaw, JUROS_MES_MAX) : null;
    if (jurosRaw && juros === null) return fail(`Juros: de 0 a ${JUROS_MES_MAX}% ao mês.`, "late_interest_pct");

    const index = txt(form, "adjust_index");
    let adjust: { adjust_index: string | null; adjust_month: number | null; adjust_fixed_pct: number | null } = { adjust_index: null, adjust_month: null, adjust_fixed_pct: null };
    if (index) {
      if (!isIndice(index)) return fail("Índice inválido.", "adjust_index");
      const mes = Math.trunc(Number(txt(form, "adjust_month")));
      if (!(mes >= 1 && mes <= 12)) return fail("Escolha o mês do aniversário.", "adjust_month");
      let fixo: number | null = null;
      if (index === "fixo") {
        fixo = lerPct(txt(form, "adjust_fixed_pct"));
        if (fixo === null || fixo <= 0) return fail("Informe o percentual fixo do reajuste (ex.: 5).", "adjust_fixed_pct");
      }
      adjust = { adjust_index: index, adjust_month: mes, adjust_fixed_pct: fixo };
    }

    const modo = txt(form, "split_mode") || "padrao";
    let split: RegraDivisao | null = null;
    if (modo === "nenhum") split = { escritorio_pct: 0, membros: [], desde: null };
    else if (modo === "proprio") {
      const div = await lerDivisaoDoForm(ctx, form, null);
      if (!div.ok) return div;
      if (!div.regra) return fail("Inclua pelo menos uma pessoa na divisão, ou escolha \"Padrão do escritório\".", "split_user");
      split = atual.split_rules && mesmaRegra(div.regra, atual.split_rules) ? { ...div.regra, desde: atual.split_rules.desde } : div.regra;
    } else if (modo !== "padrao") return fail("Divisão inválida.", "split_mode");

    const { error } = await ctx.supabase.from("fin_contracts").update({
      late_fee_pct: multa, late_interest_pct: juros, ...adjust, split_rules: split,
    }).eq("id", contractId).eq("office_id", ctx.office.id);
    if (error) return /column|schema cache/i.test(error.message) ? SEM_MIGRACAO : fail(ERRO);
    await log(ctx, "fin.contract.config", "fin_contract", contractId, { multa, juros, reajuste: adjust.adjust_index, mes: adjust.adjust_month, divisao: modo });
    reval();
    return { ok: true };
  } catch {
    return fail(ERRO);
  }
}

/* ---------------------------------------------------------------------
 * Reajustes pendentes
 * ------------------------------------------------------------------- */

async function lerAjuste(ctx: Ctx, id: string): Promise<AdjustmentRow | null> {
  if (!UUID.test(id)) return null;
  const { data } = await ctx.supabase.from("fin_adjustments")
    .select("id, contract_id, ref_month, index_key, index_period, pct, status, items, total_before, total_after, monthly_before, monthly_after, created_at")
    .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  return (data as AdjustmentRow | null) ?? null;
}

/** Confirma o reajuste: muda o valor das parcelas futuras em aberto (nunca as pagas) e a mensalidade do contrato. */
export async function aplicarReajusteAction(id: string): Promise<R> {
  const g = await gate("lancar", "contratos"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    const adj = await lerAjuste(ctx, id);
    if (!adj) return fail("Reajuste não encontrado.");
    if (adj.status !== "pendente") return fail("Este reajuste já foi aplicado ou descartado.");
    const r = await aplicarReajuste(ctx.supabase, ctx.office.id, adj, hojeBR(), ctx.user.id);
    if (!r.ok) return fail(r.error);
    await log(ctx, "fin.contract.adjusted", "fin_contract", adj.contract_id, { adjustment_id: id, pct: Number(adj.pct), indice: adj.index_key, parcelas: r.aplicadas });
    reval();
    return { ok: true };
  } catch {
    return fail(ERRO);
  }
}

/** Descarta o reajuste (fica no histórico como descartado; nenhuma parcela muda). */
export async function descartarReajusteAction(id: string): Promise<R> {
  const g = await gate("lancar", "contratos"); if (!g.ok) return g;
  const ctx = g.ctx;
  try {
    const adj = await lerAjuste(ctx, id);
    if (!adj) return fail("Reajuste não encontrado.");
    if (adj.status !== "pendente") return fail("Este reajuste já foi aplicado ou descartado.");
    const { error } = await ctx.supabase.from("fin_adjustments")
      .update({ status: "descartado", decided_at: new Date().toISOString(), decided_by: ctx.user.id })
      .eq("id", id).eq("office_id", ctx.office.id).eq("status", "pendente");
    if (error) return fail(ERRO);
    await log(ctx, "fin.contract.adjust_discarded", "fin_contract", adj.contract_id, { adjustment_id: id });
    reval();
    return { ok: true };
  } catch {
    return fail(ERRO);
  }
}
