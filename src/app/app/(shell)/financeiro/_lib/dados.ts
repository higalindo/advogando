import "server-only";
import { ENCARGOS_PADRAO, aniversarioDevido, calcularReajuste, isIndice, regraEncargos, type ItemReajuste, type ParcelaReajuste, type RegraEncargos } from "./encargos";
import { dividirValor, entraNaDivisao, lerRegra, regraEfetiva, type RegraDivisao } from "./divisao";
import { indiceAcumulado12m } from "./indices";

/**
 * Leitura e gravação do banco para encargos, reajuste anual e divisão de honorários
 * (migração 20261214000400_1_financeiro_encargos_reajuste_divisao.sql).
 * Tudo degrada: sem a migração, `disponivel` vem false e as telas escondem os recursos novos.
 * Recebe o cliente do contexto (RLS do usuário) ou o da service role (cron); sempre filtra office_id.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Sb = { from: (table: string) => any };

export const MIGRACAO_ENCARGOS = "20261214000400_1_financeiro_encargos_reajuste_divisao.sql";

export type ConfigFinanceira = {
  /** Migração aplicada (colunas e tabelas novas existem). */
  disponivel: boolean;
  encargos: RegraEncargos;
  divisao: RegraDivisao | null;
};

/** Padrões do escritório (encargos e divisão). Sem linha em fin_settings: multa 2% e juros 1% a.m., sem divisão. */
export async function lerConfigFinanceira(sb: Sb, officeId: string): Promise<ConfigFinanceira> {
  try {
    const { data, error } = await sb.from("fin_settings").select("late_fee_pct, late_interest_pct, split_rules").eq("office_id", officeId).maybeSingle();
    if (error) return { disponivel: false, encargos: { multaPct: 0, jurosMesPct: 0 }, divisao: null };
    // A tabela de reajustes também precisa existir (migração inteira aplicada).
    const probe = await sb.from("fin_adjustments").select("id").eq("office_id", officeId).limit(1);
    if (probe.error) return { disponivel: false, encargos: { multaPct: 0, jurosMesPct: 0 }, divisao: null };
    const row = data as { late_fee_pct: number | string | null; late_interest_pct: number | string | null; split_rules: unknown } | null;
    if (!row) return { disponivel: true, encargos: { ...ENCARGOS_PADRAO }, divisao: null };
    return {
      disponivel: true,
      encargos: regraEncargos(null, { multaPct: Number(row.late_fee_pct ?? 0), jurosMesPct: Number(row.late_interest_pct ?? 0) }),
      divisao: lerRegra(row.split_rules),
    };
  } catch {
    return { disponivel: false, encargos: { multaPct: 0, jurosMesPct: 0 }, divisao: null };
  }
}

export type ContratoConfig = {
  id: string;
  late_fee_pct: number | null; late_interest_pct: number | null;
  adjust_index: string | null; adjust_fixed_pct: number | null; adjust_month: number | null;
  split_rules: RegraDivisao | null;
};
export const CONTRATO_CONFIG_COLS = "id, late_fee_pct, late_interest_pct, adjust_index, adjust_fixed_pct, adjust_month, split_rules";

const numOuNull = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

/** Configuração (encargos, reajuste, divisão) dos contratos pedidos. Sem a migração: mapa vazio. */
export async function lerContratosConfig(sb: Sb, officeId: string, ids: string[]): Promise<Map<string, ContratoConfig>> {
  const out = new Map<string, ContratoConfig>();
  const unicos = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < unicos.length; i += 100) {
    const { data, error } = await sb.from("fin_contracts").select(CONTRATO_CONFIG_COLS).eq("office_id", officeId).in("id", unicos.slice(i, i + 100));
    if (error) return out;
    for (const r of (data ?? []) as Record<string, unknown>[]) {
      out.set(String(r.id), {
        id: String(r.id),
        late_fee_pct: numOuNull(r.late_fee_pct), late_interest_pct: numOuNull(r.late_interest_pct),
        adjust_index: (r.adjust_index as string | null) ?? null, adjust_fixed_pct: numOuNull(r.adjust_fixed_pct), adjust_month: numOuNull(r.adjust_month),
        split_rules: lerRegra(r.split_rules),
      });
    }
  }
  return out;
}

/** Regra de encargos de um título: a do contrato (campo a campo) ou a do escritório. */
export function encargosDoTitulo(cfg: ConfigFinanceira, contrato: ContratoConfig | null | undefined): RegraEncargos {
  return regraEncargos(contrato ? { multaPct: contrato.late_fee_pct, jurosMesPct: contrato.late_interest_pct } : null, cfg.encargos);
}

/* =====================================================================
 * Divisão: parte de cada pessoa em cada recebimento
 * ===================================================================== */

type PagamentoDivisao = {
  id: string; office_id: string; entry_id: string; paid_on: string; received_cents: number | null; amount_cents: number;
  financial_entries: { kind: string; tipo: string | null; contract_id: string | null } | { kind: string; tipo: string | null; contract_id: string | null }[] | null;
};
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

/**
 * Grava a parte de cada pessoa nos recebimentos que ainda não têm divisão registrada.
 * Pode ser chamada com ids de pagamentos (logo depois da baixa) ou com um período (cron, relatório).
 * Usa a regra que vale no momento (contrato › escritório) e só pagamentos a partir do "desde" da regra.
 * Idempotente: pagamento que já tem alguma parte gravada fica como está. Nunca lança.
 */
export async function sincronizarDivisao(sb: Sb, officeId: string, opts: { paymentIds?: string[]; de?: string; ate?: string; userId?: string | null; cfg?: ConfigFinanceira }): Promise<{ gravadas: number }> {
  try {
    const cfg = opts.cfg ?? await lerConfigFinanceira(sb, officeId);
    if (!cfg.disponivel) return { gravadas: 0 };
    let q = sb.from("fin_payments").select("id, office_id, entry_id, paid_on, received_cents, amount_cents, financial_entries!inner(kind, tipo, contract_id)")
      .eq("office_id", officeId).eq("financial_entries.kind", "receita");
    if (opts.paymentIds?.length) q = q.in("id", opts.paymentIds.slice(0, 200));
    if (opts.de) q = q.gte("paid_on", opts.de);
    if (opts.ate) q = q.lte("paid_on", opts.ate);
    const { data, error } = await q.order("paid_on").limit(2000);
    if (error) return { gravadas: 0 };
    const pays = (data ?? []) as PagamentoDivisao[];
    if (!pays.length) return { gravadas: 0 };

    const ja = new Set<string>();
    for (let i = 0; i < pays.length; i += 200) {
      const { data: s, error: e2 } = await sb.from("fin_payment_shares").select("payment_id").eq("office_id", officeId).in("payment_id", pays.slice(i, i + 200).map((p) => p.id));
      if (e2) return { gravadas: 0 };
      for (const r of (s ?? []) as { payment_id: string }[]) ja.add(r.payment_id);
    }
    const pendentes = pays.filter((p) => !ja.has(p.id));
    if (!pendentes.length) return { gravadas: 0 };
    const contratos = await lerContratosConfig(sb, officeId, pendentes.map((p) => one(p.financial_entries)?.contract_id ?? "").filter(Boolean));

    const rows: Record<string, unknown>[] = [];
    for (const p of pendentes) {
      const e = one(p.financial_entries);
      if (!e) continue;
      const c = e.contract_id ? contratos.get(e.contract_id) : null;
      const regra = regraEfetiva(c?.split_rules ?? null, cfg.divisao);
      if (!entraNaDivisao({ tipo: e.tipo, paidOn: p.paid_on, regra })) continue;
      const total = Number(p.received_cents ?? p.amount_cents);
      for (const parte of dividirValor(total, regra)) {
        rows.push({
          office_id: officeId, payment_id: p.id, entry_id: p.entry_id, contract_id: e.contract_id, user_id: parte.user_id,
          kind: parte.kind, pct: parte.pct, amount_cents: parte.cents, paid_on: p.paid_on, created_by: opts.userId ?? null,
        });
      }
    }
    let gravadas = 0;
    for (let i = 0; i < rows.length; i += 500) {
      const lote = rows.slice(i, i + 500);
      const { error: e3 } = await sb.from("fin_payment_shares").insert(lote);
      if (!e3) gravadas += lote.length;
    }
    return { gravadas };
  } catch {
    return { gravadas: 0 };
  }
}

/* =====================================================================
 * Reajuste anual
 * ===================================================================== */

type ContratoReajuste = {
  id: string; office_id: string; kind: string; description: string; status: string; monthly_cents: number | null;
  first_due: string | null; created_at: string; adjust_index: string | null; adjust_fixed_pct: number | string | null; adjust_month: number | null;
};

/** Parcelas do contrato (para reajustar). */
async function parcelasDoContrato(sb: Sb, officeId: string, contractId: string): Promise<ParcelaReajuste[]> {
  const { data, error } = await sb.from("financial_entries").select("id, amount_cents, paid_cents, due_date, status, canceled_at")
    .eq("office_id", officeId).eq("contract_id", contractId).eq("kind", "receita").order("due_date").limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []) as ParcelaReajuste[];
}

export type ResultadoReajuste = { criado: boolean; motivo?: string };

/**
 * Calcula e grava o reajuste PENDENTE de um contrato no mês de referência (não mexe nas parcelas).
 * Idempotente: um reajuste por contrato e mês (índice único). Índice ainda não divulgado → não grava (tenta amanhã).
 */
export async function criarReajustePendente(sb: Sb, c: ContratoReajuste, refMes: string, hoje: string): Promise<ResultadoReajuste> {
  if (!isIndice(c.adjust_index)) return { criado: false, motivo: "sem índice" };
  if (!aniversarioDevido({ status: c.status, adjust_index: c.adjust_index, adjust_month: c.adjust_month, inicio: c.first_due ?? c.created_at }, refMes)) {
    return { criado: false, motivo: "fora do aniversário" };
  }
  const { data: existe } = await sb.from("fin_adjustments").select("id").eq("contract_id", c.id).eq("ref_month", refMes).maybeSingle();
  if (existe) return { criado: false, motivo: "já calculado" };

  let pct: number; let periodo: string;
  if (c.adjust_index === "fixo") {
    pct = Number(c.adjust_fixed_pct ?? 0);
    periodo = "percentual fixo do contrato";
  } else {
    const r = await indiceAcumulado12m(c.adjust_index, refMes);
    if (!r) return { criado: false, motivo: "índice indisponível" };
    pct = r.pct; periodo = r.periodo;
  }
  const parcelas = await parcelasDoContrato(sb, c.office_id, c.id);
  const calc = calcularReajuste(parcelas, pct, hoje);
  const mensal = c.kind === "mensal" && c.monthly_cents ? Number(c.monthly_cents) : null;
  // Nada a reajustar (sem parcelas futuras em aberto e sem mensalidade a gerar): não cria pendência.
  if (!calc.itens.length && !mensal) return { criado: false, motivo: "sem parcelas futuras em aberto" };
  const { error } = await sb.from("fin_adjustments").insert({
    office_id: c.office_id, contract_id: c.id, ref_month: refMes, index_key: c.adjust_index, index_period: periodo.slice(0, 60), pct,
    status: "pendente", items: calc.itens, total_before: calc.antes, total_after: calc.depois,
    monthly_before: mensal, monthly_after: mensal != null ? reajustarMensal(mensal, pct) : null,
  });
  if (error) return { criado: false, motivo: /duplicate|unique/i.test(error.message) ? "já calculado" : "erro ao gravar" };
  return { criado: true };
}

const reajustarMensal = (cents: number, pct: number) => calcularReajuste([{ id: "m", amount_cents: cents, paid_cents: 0, due_date: "9999-12-31", status: "aberto" }], pct, "0000-01-01").depois;

/** Contratos com reajuste configurado (para o cron). */
export const CONTRATO_REAJUSTE_COLS = "id, office_id, kind, description, status, monthly_cents, first_due, created_at, adjust_index, adjust_fixed_pct, adjust_month";
export type { ContratoReajuste };

export type AdjustmentRow = {
  id: string; contract_id: string; ref_month: string; index_key: string; index_period: string | null; pct: number | string; status: string;
  items: ItemReajuste[] | null; total_before: number; total_after: number; monthly_before: number | null; monthly_after: number | null; created_at: string;
};

/**
 * Aplica um reajuste pendente: recalcula na hora com o percentual gravado (parcelas pagas no meio do caminho ficam
 * de fora; mensalidades geradas depois entram) e muda só parcelas futuras em aberto, sem pagamento, cujo valor não
 * mudou desde a leitura. Mensal: a mensalidade do contrato também muda (as próximas já nascem reajustadas).
 */
export async function aplicarReajuste(sb: Sb, officeId: string, adj: AdjustmentRow, hoje: string, userId: string): Promise<{ ok: true; aplicadas: number } | { ok: false; error: string }> {
  const pct = Number(adj.pct);
  // Reserva antes de mexer nas parcelas: dois cliques (ou duas abas) não reajustam duas vezes.
  const { data: reservado, error: errReserva } = await sb.from("fin_adjustments")
    .update({ status: "aplicado", decided_at: new Date().toISOString(), decided_by: userId })
    .eq("id", adj.id).eq("office_id", officeId).eq("status", "pendente").select("id");
  if (errReserva) return { ok: false, error: "Não foi possível aplicar o reajuste. Tente de novo." };
  if (!(reservado ?? []).length) return { ok: false, error: "Este reajuste já foi aplicado ou descartado." };
  const parcelas = await parcelasDoContrato(sb, officeId, adj.contract_id);
  const calc = calcularReajuste(parcelas, pct, hoje);
  const feitos: ItemReajuste[] = [];
  for (const it of calc.itens) {
    if (it.depois === it.antes) continue;
    // Só muda se continuar do mesmo valor, em aberto e sem pagamento (corrida com uma baixa simultânea).
    const { data, error } = await sb.from("financial_entries").update({ amount_cents: it.depois })
      .eq("id", it.entry_id).eq("office_id", officeId).eq("status", "aberto").eq("paid_cents", 0).eq("amount_cents", it.antes)
      .select("id");
    if (!error && (data ?? []).length) feitos.push(it);
  }
  if (adj.monthly_after != null) {
    const { data: c } = await sb.from("fin_contracts").select("kind, monthly_cents").eq("id", adj.contract_id).eq("office_id", officeId).maybeSingle();
    const cc = c as { kind: string; monthly_cents: number | null } | null;
    if (cc?.kind === "mensal" && cc.monthly_cents) {
      await sb.from("fin_contracts").update({ monthly_cents: reajustarMensal(Number(cc.monthly_cents), pct) }).eq("id", adj.contract_id).eq("office_id", officeId);
    }
  }
  // Histórico com o que de fato mudou (antes/depois de cada parcela).
  const { error } = await sb.from("fin_adjustments").update({
    items: feitos, total_before: feitos.reduce((s, i) => s + i.antes, 0), total_after: feitos.reduce((s, i) => s + i.depois, 0),
  }).eq("id", adj.id).eq("office_id", officeId);
  if (error) return { ok: false, error: "As parcelas foram reajustadas, mas o histórico não foi atualizado. Recarregue a página." };
  return { ok: true, aplicadas: feitos.length };
}

/** Reajustes pendentes do escritório (aviso no app). Sem a migração: lista vazia. */
export async function reajustesPendentes(sb: Sb, officeId: string): Promise<(AdjustmentRow & { fin_contracts: { description: string } | { description: string }[] | null })[]> {
  const { data, error } = await sb.from("fin_adjustments")
    .select("id, contract_id, ref_month, index_key, index_period, pct, status, items, total_before, total_after, monthly_before, monthly_after, created_at, fin_contracts(description)")
    .eq("office_id", officeId).eq("status", "pendente").order("created_at").limit(100);
  if (error) return [];
  return (data ?? []) as (AdjustmentRow & { fin_contracts: { description: string } | { description: string }[] | null })[];
}
