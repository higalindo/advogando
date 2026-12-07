import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { fetchAllRows, type FinCtx } from "@/components/app/financeiro/guard";
import { dividirValor, regraEfetiva, divide } from "./divisao";
import { lerConfigFinanceira, lerContratosConfig, sincronizarDivisao, type Sb } from "./dados";

/**
 * Relatórios novos do financeiro: composição dos recebimentos (valor original, multa, juros, desconto)
 * e divisão de honorários por pessoa (recebido e a receber).
 */

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);
type Rel = { name: string } | { name: string }[] | null;

/* =====================================================================
 * Composição dos recebimentos
 * ===================================================================== */

export type LinhaComposicao = {
  id: string; data: string; cliente: string; descricao: string; recibo: number | null; forma: string;
  original: number; multa: number; juros: number; desconto: number; total: number; encargos: string;
};

/** Recebimentos do período com a composição. null: migração não aplicada. */
export async function composicaoRecebimentos(sb: Sb, officeId: string, de: string, ate: string): Promise<LinhaComposicao[] | null> {
  type P = {
    id: string; paid_on: string; method: string; receipt_seq: number | null; receipt_no: number | null; amount_cents: number;
    fine_cents: number; interest_cents: number; discount_cents: number; charges_detail: { encargos?: string } | null;
    financial_entries: { description: string; clients: Rel } | { description: string; clients: Rel }[] | null;
  };
  try {
    const rows = await fetchAllRows<P>((a, b) => sb.from("fin_payments")
      .select("id, paid_on, method, receipt_seq, receipt_no, amount_cents, fine_cents, interest_cents, discount_cents, charges_detail, financial_entries!inner(kind, description, clients(name))")
      .eq("office_id", officeId).eq("financial_entries.kind", "receita").gte("paid_on", de).lte("paid_on", ate)
      .order("paid_on").order("id").range(a, b), 20_000);
    return rows.map((p) => {
      const e = one(p.financial_entries);
      const multa = Number(p.fine_cents ?? 0), juros = Number(p.interest_cents ?? 0), desconto = Number(p.discount_cents ?? 0);
      const enc = p.charges_detail?.encargos;
      return {
        id: p.id, data: p.paid_on, cliente: one(e?.clients ?? null)?.name ?? "—", descricao: e?.description ?? "—",
        recibo: p.receipt_seq ?? p.receipt_no, forma: p.method,
        original: Number(p.amount_cents), multa, juros, desconto, total: Number(p.amount_cents) + multa + juros - desconto,
        encargos: enc === "dispensados" ? "Dispensados" : enc === "editados" ? "Editados" : enc === "sugeridos" ? (multa || juros ? "Calculados" : "—") : "—",
      };
    });
  } catch {
    return null;
  }
}

/* =====================================================================
 * Divisão por pessoa
 * ===================================================================== */

export type LinhaDivisao = {
  pessoa: string; user_id: string | null; situacao: "recebido" | "a_receber"; data: string | null; descricao: string; cliente: string; pct: number; valor: number;
};
export type ResumoPessoa = { chave: string; pessoa: string; recebido: number; aReceber: number };
export type RelatorioDivisao = { disponivel: boolean; linhas: LinhaDivisao[]; pessoas: ResumoPessoa[]; semRegra: boolean };

/**
 * Quem vê tudo na divisão: titular e sócios, ou quem tem acesso ao financeiro e cuida de contratos (fin.contratos).
 * Os demais veem só a própria parte (o banco aplica a mesma regra na leitura de fin_payment_shares).
 */
export const divisaoAmpla = (ctx: FinCtx) => ctx.isSocio || (ctx.canFinance && ctx.fin.contratos);

/**
 * Recebido (partes gravadas em fin_payment_shares, por data do pagamento) e a receber (projeção sobre o saldo em
 * aberto dos títulos de honorários com vencimento até a data final, pela regra atual do contrato ou do escritório).
 * `somenteUser`: só a parte desta pessoa (sem a taxa do escritório nem as outras pessoas).
 * Lê com a service role DEPOIS de a página/rota validar quem pede; toda consulta filtra office_id.
 */
export async function relatorioDivisao(officeId: string, de: string, ate: string, somenteUser: string | null): Promise<RelatorioDivisao> {
  const sb = createAdminClient();
  const cfg = await lerConfigFinanceira(sb, officeId);
  if (!cfg.disponivel) return { disponivel: false, linhas: [], pessoas: [], semRegra: true };
  // Recebimentos do período ainda sem divisão registrada (ex.: baixa feita pelo botão simples): grava agora.
  await sincronizarDivisao(sb, officeId, { de, ate, cfg });

  const { data: ms } = await sb.from("office_members").select("user_id, profiles(full_name, email)").eq("office_id", officeId);
  const nomes = new Map<string, string>();
  for (const m of (ms ?? []) as { user_id: string; profiles: { full_name: string | null; email: string } | { full_name: string | null; email: string }[] | null }[]) {
    const p = one(m.profiles);
    nomes.set(m.user_id, p?.full_name || p?.email || "Pessoa");
  }
  const nome = (uid: string | null, kind: string) => (kind === "escritorio" || !uid ? "Escritório (taxa)" : nomes.get(uid) ?? "Ex-integrante");

  type S = {
    user_id: string | null; kind: string; pct: number | string; amount_cents: number; paid_on: string;
    financial_entries: { description: string; clients: Rel } | { description: string; clients: Rel }[] | null;
  };
  const shares = await fetchAllRows<S>((a, b) => {
    let q = sb.from("fin_payment_shares").select("user_id, kind, pct, amount_cents, paid_on, financial_entries(description, clients(name))")
      .eq("office_id", officeId).gte("paid_on", de).lte("paid_on", ate);
    if (somenteUser) q = q.eq("user_id", somenteUser).eq("kind", "membro");
    return q.order("paid_on").order("id").range(a, b);
  }, 50_000).catch(() => [] as S[]);

  const linhas: LinhaDivisao[] = shares.map((s) => {
    const e = one(s.financial_entries);
    return {
      pessoa: nome(s.user_id, s.kind), user_id: s.kind === "escritorio" ? null : s.user_id, situacao: "recebido", data: s.paid_on,
      descricao: e?.description ?? "—", cliente: one(e?.clients ?? null)?.name ?? "—", pct: Number(s.pct), valor: Number(s.amount_cents),
    };
  });

  // A receber: saldo em aberto de honorários com vencimento até a data final.
  type E = { id: string; description: string; open_cents: number; due_date: string | null; tipo: string | null; contract_id: string | null; clients: Rel };
  const abertos = await fetchAllRows<E>((a, b) => sb.from("financial_entries")
    .select("id, description, open_cents, due_date, tipo, contract_id, clients(name)")
    .eq("office_id", officeId).eq("kind", "receita").in("status", ["aberto", "parcial"]).gt("open_cents", 0).lte("due_date", ate)
    .order("due_date").order("id").range(a, b), 20_000).catch(() => [] as E[]);
  const contratos = await lerContratosConfig(sb, officeId, abertos.map((e) => e.contract_id ?? "").filter(Boolean));
  let semRegra = !divide(cfg.divisao);
  for (const e of abertos) {
    if (e.tipo === "reembolso") continue;
    const regra = regraEfetiva(e.contract_id ? contratos.get(e.contract_id)?.split_rules ?? null : null, cfg.divisao);
    if (!divide(regra)) continue;
    semRegra = false;
    for (const p of dividirValor(e.open_cents, regra)) {
      if (somenteUser && (p.kind !== "membro" || p.user_id !== somenteUser)) continue;
      linhas.push({
        pessoa: nome(p.user_id, p.kind), user_id: p.user_id, situacao: "a_receber", data: e.due_date,
        descricao: e.description, cliente: one(e.clients)?.name ?? "—", pct: p.pct, valor: p.cents,
      });
    }
  }

  const por = new Map<string, ResumoPessoa>();
  for (const l of linhas) {
    const chave = l.user_id ?? "escritorio";
    const r = por.get(chave) ?? { chave, pessoa: l.pessoa, recebido: 0, aReceber: 0 };
    if (l.situacao === "recebido") r.recebido += l.valor; else r.aReceber += l.valor;
    por.set(chave, r);
  }
  const pessoas = [...por.values()].sort((a, b) => (a.chave === "escritorio" ? 1 : b.chave === "escritorio" ? -1 : a.pessoa.localeCompare(b.pessoa, "pt-BR")));
  return { disponivel: true, linhas, pessoas, semRegra };
}
