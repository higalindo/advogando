import "server-only";
import { addDaysISO, addMonthsISO, dividir, mesCurto, parcelas, vencimentoParcela } from "./money";

/** Cliente Supabase mínimo (serve o do usuário, com RLS, e o da service role, no cron). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Sb = { from: (table: string) => any };

export type ContractRow = {
  id: string;
  office_id: string;
  client_id: string | null;
  process_id: string | null;
  kind: "fixo" | "parcelado" | "mensal" | "exito";
  description: string;
  total_cents: number | null;
  installments: number | null;
  monthly_cents: number | null;
  first_due: string | null;
  due_day: number | null;
  end_date: string | null;
  generated_until: string | null;
  status: string;
  created_by: string | null;
};

export const CONTRACT_COLS = "id, office_id, client_id, process_id, kind, description, total_cents, installments, monthly_cents, first_due, due_day, end_date, generated_until, status, created_by";

/** Mensal: gera parcelas até esta distância de hoje (o cron diário estende a janela). */
export const HORIZONTE_MENSAL_DIAS = 92;

type EntryInsert = {
  office_id: string; kind: "receita"; tipo: "honorario"; description: string; amount_cents: number; due_date: string;
  client_id: string | null; process_id: string | null; contract_id: string; installment_no: number; installments_total: number | null; created_by: string | null;
};

/**
 * Gera as parcelas que faltam de um contrato (idempotente: parte do que já existe).
 * Fixo: 1 parcela. Parcelado: N parcelas (centavos que sobram vão na 1ª). Mensal: uma por mês até o fim
 * do contrato ou até hoje + 92 dias. Êxito: nada (o honorário nasce no levantamento).
 */
export async function gerarParcelas(sb: Sb, c: ContractRow, hoje: string): Promise<{ ok: true; criadas: number } | { ok: false; error: string }> {
  if (c.status !== "ativo" || c.kind === "exito" || !c.first_due) return { ok: true, criadas: 0 };
  const base = { office_id: c.office_id, kind: "receita" as const, tipo: "honorario" as const, client_id: c.client_id, process_id: c.process_id, contract_id: c.id, created_by: c.created_by };
  const rows: EntryInsert[] = [];

  if (c.kind === "fixo" || c.kind === "parcelado") {
    const { count, error } = await sb.from("financial_entries").select("id", { count: "exact", head: true }).eq("contract_id", c.id);
    if (error) return { ok: false, error: String(error.message) };
    if ((count ?? 0) > 0 || !c.total_cents) return { ok: true, criadas: 0 };
    const n = c.kind === "fixo" ? 1 : Math.max(1, Math.min(60, c.installments ?? 1));
    const valores = dividir(c.total_cents, n);
    const datas = parcelas(c.first_due, n, c.due_day);
    for (let i = 0; i < n; i++) {
      rows.push({ ...base, description: n === 1 ? c.description : `${c.description} — parcela ${i + 1}/${n}`, amount_cents: valores[i], due_date: datas[i], installment_no: i + 1, installments_total: n });
    }
  } else if (c.kind === "mensal") {
    if (!c.monthly_cents) return { ok: true, criadas: 0 };
    const { data: last, error } = await sb.from("financial_entries").select("installment_no, due_date")
      .eq("contract_id", c.id).not("installment_no", "is", null).order("installment_no", { ascending: false }).limit(1).maybeSingle();
    if (error) return { ok: false, error: String(error.message) };
    const ultima = last as { installment_no: number; due_date: string | null } | null;
    let no = ultima?.installment_no ?? 0;
    // 1ª parcela: nunca antes do 1º vencimento (vencimentoParcela). As seguintes: 1 mês depois da anterior, no dia
    // escolhido (sem dia, no dia do 1º, limitado ao fim do mês). Partir da última gerada mantém a série dos
    // contratos antigos sem pular nem repetir mês.
    const first = c.first_due;
    const dia = c.due_day ?? Number(first.slice(8, 10));
    let anterior: string | null = ultima?.due_date ? String(ultima.due_date).slice(0, 10) : null;
    const horizonte = addDaysISO(hoje, HORIZONTE_MENSAL_DIAS);
    for (let i = 0; i < 60; i++) {
      const next = anterior ? addMonthsISO(anterior, 1, dia) : vencimentoParcela(first, no, c.due_day);
      if (next > horizonte || (c.end_date && next > c.end_date)) break;
      no += 1;
      anterior = next;
      rows.push({ ...base, description: `${c.description} — ${mesCurto(next.slice(0, 7))}/${next.slice(0, 4)}`, amount_cents: c.monthly_cents, due_date: next, installment_no: no, installments_total: null });
    }
  }

  if (!rows.length) return { ok: true, criadas: 0 };
  const { error } = await sb.from("financial_entries").insert(rows);
  if (error) return { ok: false, error: String(error.message) };
  await sb.from("fin_contracts").update({ generated_until: rows[rows.length - 1].due_date }).eq("id", c.id).eq("office_id", c.office_id);
  return { ok: true, criadas: rows.length };
}
