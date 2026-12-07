import "server-only";
import { fetchAllRows } from "./guard";
import type { Sb } from "./contracts";
import { CATEGORIA_DESPESA, METODO, QUEM_PAGOU, TIPO_LEVANTAMENTO, addMonthsISO, mesExtenso, monthRange } from "./money";

export const RELATORIOS = {
  recebimentos: { titulo: "Recebimentos", desc: "Tudo o que entrou no período, com forma de pagamento e recibo." },
  inadimplencia: { titulo: "A receber por cliente", desc: "Saldo em aberto de cada cliente por faixa de atraso (posição de hoje, vencimentos até a data final)." },
  honorarios_processo: { titulo: "Honorários por processo", desc: "Honorários com vencimento no período: contratado, recebido e em aberto em cada processo." },
  despesas_processo: { titulo: "Despesas", desc: "Custas e despesas lançadas no período, com pagamento e reembolso." },
  reembolsos_pendentes: { titulo: "Reembolsos pendentes", desc: "Despesas que o escritório adiantou e o cliente ainda não reembolsou (cobranças até a data final)." },
  levantamentos: { titulo: "Levantamentos e repasses", desc: "Alvarás, RPVs e precatórios do período e quanto já foi repassado ao cliente." },
  dinheiro_clientes: { titulo: "Dinheiro de clientes a repassar", desc: "Valores levantados ainda não repassados (até a data final)." },
  honorarios_cliente: { titulo: "Honorários por cliente", desc: "Quanto cada cliente pagou no período." },
  fluxo_caixa: { titulo: "Fluxo de caixa mensal", desc: "Entradas, saídas e resultado mês a mês." },
} as const;
export type RelatorioTipo = keyof typeof RELATORIOS;
export const isRelatorio = (s: string | undefined | null): s is RelatorioTipo => !!s && s in RELATORIOS;

/** Endereços curtos em inglês (?relatorio=receipts…) para os relatórios equivalentes. */
export const RELATORIO_SLUG: Record<string, RelatorioTipo> = {
  receipts: "recebimentos", "receivables-by-client": "inadimplencia", "fees-by-case": "honorarios_processo", expenses: "despesas_processo",
  "reimbursements-pending": "reembolsos_pendentes", "client-funds": "levantamentos", "cash-flow": "fluxo_caixa", "fees-by-client": "honorarios_cliente",
};
/** Tipo do relatório pela chave interna ou pelo endereço curto; null se não existir. */
export const relatorioDe = (s: string | undefined | null): RelatorioTipo | null => (isRelatorio(s) ? s : s && RELATORIO_SLUG[s] ? RELATORIO_SLUG[s] : null);

export type Coluna = { key: string; label: string; money?: boolean; date?: boolean; align?: "right" };
export type Relatorio = { tipo: RelatorioTipo; titulo: string; colunas: Coluna[]; linhas: Record<string, string | number | null>[]; totais: Record<string, number> };

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);
const diff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

/** Período válido: datas ISO, de ≤ até e no máximo 24 meses. Padrão: o mês atual inteiro (dia 01 ao último dia). */
export function periodo(de: string | undefined, ate: string | undefined, hoje: string): { de: string; ate: string; ajustado: boolean; aviso: string | null } {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  let a = ate && iso.test(ate) ? ate : monthRange(hoje.slice(0, 7))[1];
  let d = de && iso.test(de) ? de : `${hoje.slice(0, 7)}-01`;
  const avisos: string[] = [];
  if (d > a) { [d, a] = [a, d]; avisos.push("datas invertidas: a data inicial era depois da final"); }
  const min = addMonthsISO(a, -24);
  if (d < min) { d = min; avisos.push("máximo de 24 meses"); }
  return { de: d, ate: a, ajustado: avisos.length > 0, aviso: avisos.length ? `ajustado: ${avisos.join("; ")}` : null };
}

type Rel = { name: string } | { name: string }[] | null;
type Proc = { numero_mask: string | null; numero: string } | { numero_mask: string | null; numero: string }[] | null;
const nomeProc = (p: Proc) => { const x = one(p); return x ? x.numero_mask ?? x.numero : null; };

function somar(linhas: Record<string, string | number | null>[], keys: string[]) {
  const t: Record<string, number> = {};
  for (const k of keys) t[k] = linhas.reduce((s, l) => s + (typeof l[k] === "number" ? (l[k] as number) : 0), 0);
  return t;
}

export async function gerarRelatorio(sb: Sb, officeId: string, tipo: RelatorioTipo, de: string, ate: string, hoje: string): Promise<Relatorio> {
  const titulo = RELATORIOS[tipo].titulo;

  if (tipo === "recebimentos" || tipo === "honorarios_cliente") {
    type P = { id: string; amount_cents: number; received_cents?: number | null; paid_on: string; method: string; receipt_seq: number | null; receipt_no: number | null; financial_entries: { description: string; client_id: string | null; clients: Rel; processes: Proc } | { description: string; client_id: string | null; clients: Rel; processes: Proc }[] | null };
    const COLS = "id, amount_cents, paid_on, method, receipt_seq, receipt_no, financial_entries!inner(kind, description, client_id, clients(name), processes(numero_mask, numero))";
    const ler = (cols: string) => fetchAllRows<P>((a, b) => sb.from("fin_payments").select(cols)
      .eq("office_id", officeId).eq("financial_entries.kind", "receita").gte("paid_on", de).lte("paid_on", ate)
      .order("paid_on").order("id").range(a, b));
    // Valor recebido = original + multa + juros − desconto (received_cents, migração 20261214000400_1), como no recibo e no fluxo de caixa.
    const rows = await ler(`received_cents, ${COLS}`).catch(() => ler(COLS));
    const recebido = (p: P) => Number(p.received_cents ?? p.amount_cents);
    if (tipo === "recebimentos") {
      const linhas = rows.map((p) => {
        const e = one(p.financial_entries);
        return {
          data: p.paid_on, cliente: one(e?.clients ?? null)?.name ?? "—", descricao: e?.description ?? "—", processo: nomeProc(e?.processes ?? null) ?? "—",
          forma: METODO[p.method] ?? p.method, recibo: p.receipt_seq ?? p.receipt_no, valor: recebido(p),
        };
      });
      return {
        tipo, titulo, linhas, totais: somar(linhas, ["valor"]),
        colunas: [
          { key: "data", label: "Data", date: true }, { key: "cliente", label: "Cliente" }, { key: "descricao", label: "Descrição" },
          { key: "processo", label: "Processo" }, { key: "forma", label: "Forma" }, { key: "recibo", label: "Recibo nº", align: "right" },
          { key: "valor", label: "Valor", money: true },
        ],
      };
    }
    const by = new Map<string, { cliente: string; pagamentos: number; valor: number }>();
    for (const p of rows) {
      const e = one(p.financial_entries);
      const k = e?.client_id ?? "-";
      const cur = by.get(k) ?? { cliente: one(e?.clients ?? null)?.name ?? "Sem cliente", pagamentos: 0, valor: 0 };
      cur.pagamentos++; cur.valor += recebido(p);
      by.set(k, cur);
    }
    const linhas = [...by.values()].sort((a, b) => b.valor - a.valor);
    return {
      tipo, titulo, linhas, totais: somar(linhas, ["pagamentos", "valor"]),
      colunas: [{ key: "cliente", label: "Cliente" }, { key: "pagamentos", label: "Pagamentos", align: "right" }, { key: "valor", label: "Total recebido", money: true }],
    };
  }

  if (tipo === "inadimplencia") {
    type E = { client_id: string | null; open_cents: number; due_date: string | null; clients: Rel };
    const rows = await fetchAllRows<E>((a, b) => sb.from("financial_entries").select("client_id, open_cents, due_date, clients(name)")
      .eq("office_id", officeId).eq("kind", "receita").gt("open_cents", 0).lte("due_date", ate).order("id").range(a, b));
    const by = new Map<string, Record<string, string | number>>();
    for (const e of rows) {
      const k = e.client_id ?? "-";
      const cur = by.get(k) ?? { cliente: one(e.clients)?.name ?? "Sem cliente", a_vencer: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90: 0, total: 0, mais_antigo: "" };
      const atraso = e.due_date ? diff(hoje, e.due_date) : 0;
      const faixa = atraso <= 0 ? "a_vencer" : atraso <= 30 ? "d1_30" : atraso <= 60 ? "d31_60" : atraso <= 90 ? "d61_90" : "d90";
      cur[faixa] = (cur[faixa] as number) + e.open_cents;
      cur.total = (cur.total as number) + e.open_cents;
      if (atraso > 0 && e.due_date && (!cur.mais_antigo || e.due_date < (cur.mais_antigo as string))) cur.mais_antigo = e.due_date;
      by.set(k, cur);
    }
    const linhas = [...by.values()].map((l) => ({ ...l, mais_antigo: l.mais_antigo || null })).sort((a, b) => Number((b as Record<string, unknown>).total) - Number((a as Record<string, unknown>).total));
    return {
      tipo, titulo, linhas, totais: somar(linhas, ["a_vencer", "d1_30", "d31_60", "d61_90", "d90", "total"]),
      colunas: [
        { key: "cliente", label: "Cliente" }, { key: "mais_antigo", label: "Vencido desde", date: true },
        { key: "a_vencer", label: "A vencer", money: true }, { key: "d1_30", label: "1–30 dias", money: true }, { key: "d31_60", label: "31–60", money: true },
        { key: "d61_90", label: "61–90", money: true }, { key: "d90", label: "Mais de 90", money: true }, { key: "total", label: "Total", money: true },
      ],
    };
  }

  if (tipo === "despesas_processo") {
    type X = { id: string; description: string; category: string; amount_cents: number; spent_on: string; paid_by: string; reimbursable: boolean; due_date?: string | null; paid_on?: string | null; clients: Rel; processes: Proc };
    const BASE = "id, description, category, amount_cents, spent_on, paid_by, reimbursable, clients(name), processes(numero_mask, numero)";
    const ler = (cols: string) => fetchAllRows<X>((a, b) => sb.from("fin_expenses").select(cols)
      .eq("office_id", officeId).gte("spent_on", de).lte("spent_on", ate).order("spent_on").order("id").range(a, b));
    // Vencimento e pagamento só com a migração 20261210000700_1.
    let comPagamento = true;
    const rows = await ler(`${BASE}, due_date, paid_on`).catch(() => { comPagamento = false; return ler(BASE); });
    const linhas = rows.map((x) => ({
      data: x.spent_on, processo: nomeProc(x.processes) ?? "—", cliente: one(x.clients)?.name ?? "—", descricao: x.description,
      categoria: CATEGORIA_DESPESA[x.category] ?? x.category, pagou: QUEM_PAGOU[x.paid_by] ?? x.paid_by,
      vence: x.due_date ?? null, paga: x.paid_by === "cliente" ? "Cliente" : x.paid_on ? x.paid_on.split("-").reverse().join("/") : "Não paga",
      reembolso: x.reimbursable ? "Sim" : "Não", valor: x.amount_cents,
    }));
    return {
      tipo, titulo, linhas, totais: somar(linhas, ["valor"]),
      colunas: [
        { key: "data", label: "Data", date: true }, { key: "processo", label: "Processo" }, { key: "cliente", label: "Cliente" }, { key: "descricao", label: "Descrição" },
        { key: "categoria", label: "Categoria" }, { key: "pagou", label: "Quem pagou" },
        ...(comPagamento ? [{ key: "vence", label: "Vence", date: true }, { key: "paga", label: "Paga em" }] : []),
        { key: "reembolso", label: "Reembolsa" }, { key: "valor", label: "Valor", money: true },
      ],
    };
  }

  if (tipo === "honorarios_processo") {
    type E = { process_id: string; amount_cents: number; paid_cents: number; open_cents: number; due_date: string | null; status: string; contract_id: string | null; clients: Rel; processes: Proc };
    const rows = await fetchAllRows<E>((a, b) => sb.from("financial_entries")
      .select("process_id, amount_cents, paid_cents, open_cents, due_date, status, contract_id, clients(name), processes(numero_mask, numero)")
      .eq("office_id", officeId).eq("kind", "receita").in("tipo", ["honorario", "exito"]).not("process_id", "is", null).neq("status", "cancelado")
      .gte("due_date", de).lte("due_date", ate).order("id").range(a, b));
    const by = new Map<string, { processo: string; cliente: string; titulos: number; contratado: number; recebido: number; aberto: number; vencido: number }>();
    for (const e of rows) {
      const cur = by.get(e.process_id) ?? { processo: nomeProc(e.processes) ?? "—", cliente: one(e.clients)?.name ?? "—", titulos: 0, contratado: 0, recebido: 0, aberto: 0, vencido: 0 };
      cur.titulos++; cur.contratado += e.amount_cents; cur.recebido += e.paid_cents; cur.aberto += e.open_cents;
      if (e.open_cents > 0 && e.due_date && e.due_date < hoje) cur.vencido += e.open_cents;
      by.set(e.process_id, cur);
    }
    const linhas = [...by.values()].sort((a, b) => b.contratado - a.contratado);
    return {
      tipo, titulo, linhas, totais: somar(linhas, ["contratado", "recebido", "aberto", "vencido"]),
      colunas: [
        { key: "processo", label: "Processo" }, { key: "cliente", label: "Cliente" }, { key: "titulos", label: "Títulos", align: "right" },
        { key: "contratado", label: "Contratado", money: true }, { key: "recebido", label: "Recebido", money: true },
        { key: "aberto", label: "Em aberto", money: true }, { key: "vencido", label: "Vencido", money: true },
      ],
    };
  }

  if (tipo === "reembolsos_pendentes") {
    type E = { description: string; open_cents: number; due_date: string | null; clients: Rel; processes: Proc; fin_expenses: { spent_on: string; category: string } | { spent_on: string; category: string }[] | null };
    const rows = await fetchAllRows<E>((a, b) => sb.from("financial_entries")
      .select("description, open_cents, due_date, clients(name), processes(numero_mask, numero), fin_expenses(spent_on, category)")
      .eq("office_id", officeId).eq("kind", "receita").eq("tipo", "reembolso").gt("open_cents", 0)
      .or(`due_date.lte.${ate},due_date.is.null`).order("due_date", { ascending: true, nullsFirst: false }).order("id").range(a, b));
    const linhas = rows.map((e) => {
      const x = one(e.fin_expenses);
      return {
        despesa_em: x?.spent_on ?? null, processo: nomeProc(e.processes) ?? "—", cliente: one(e.clients)?.name ?? "—", descricao: e.description.replace(/^Reembolso: /, ""),
        categoria: x ? CATEGORIA_DESPESA[x.category] ?? x.category : "—", cobrar_em: e.due_date, atraso: e.due_date ? Math.max(0, diff(hoje, e.due_date)) : 0, valor: e.open_cents,
      };
    });
    return {
      tipo, titulo, linhas, totais: somar(linhas, ["valor"]),
      colunas: [
        { key: "despesa_em", label: "Despesa em", date: true }, { key: "processo", label: "Processo" }, { key: "cliente", label: "Cliente" },
        { key: "descricao", label: "Descrição" }, { key: "categoria", label: "Categoria" }, { key: "cobrar_em", label: "Cobrar em", date: true },
        { key: "atraso", label: "Dias de atraso", align: "right" }, { key: "valor", label: "A reembolsar", money: true },
      ],
    };
  }

  if (tipo === "levantamentos" || tipo === "dinheiro_clientes") {
    type L = { received_on: string; kind: string; gross_cents: number; fee_cents: number; expenses_cents: number; client_cents: number; transfer_status: string; transferred_on: string | null; clients: Rel; processes: Proc };
    const rows = await fetchAllRows<L>((a, b) => {
      let q = sb.from("fin_levantamentos").select("received_on, kind, gross_cents, fee_cents, expenses_cents, client_cents, transfer_status, transferred_on, clients(name), processes(numero_mask, numero)")
        .eq("office_id", officeId).lte("received_on", ate);
      // Levantamento desfeito (estornado) não entra na prestação de contas.
      q = tipo === "levantamentos" ? q.gte("received_on", de).neq("transfer_status", "desfeito") : q.eq("transfer_status", "a_repassar").gt("client_cents", 0);
      return q.order("received_on").order("id").range(a, b);
    });
    if (tipo === "levantamentos") {
      const linhas = rows.map((l) => ({
        data: l.received_on, processo: nomeProc(l.processes) ?? "—", cliente: one(l.clients)?.name ?? "—", tipo: TIPO_LEVANTAMENTO[l.kind] ?? l.kind,
        levantado: l.gross_cents, honorario: l.fee_cents, despesas: l.expenses_cents, valor_cliente: l.client_cents,
        repasse: l.transfer_status === "desfeito" ? "Levantamento desfeito" : l.client_cents <= 0 ? "—" : l.transfer_status === "repassado" ? `Repassado ${l.transferred_on?.split("-").reverse().join("/") ?? ""}` : "A repassar",
        repassado: l.transfer_status === "repassado" ? l.client_cents : 0,
      }));
      return {
        tipo, titulo, linhas, totais: somar(linhas, ["levantado", "honorario", "despesas", "valor_cliente", "repassado"]),
        colunas: [
          { key: "data", label: "Data", date: true }, { key: "processo", label: "Processo" }, { key: "cliente", label: "Cliente" }, { key: "tipo", label: "Tipo" },
          { key: "levantado", label: "Levantado", money: true }, { key: "honorario", label: "Honorário", money: true }, { key: "despesas", label: "Despesas", money: true },
          { key: "valor_cliente", label: "Do cliente", money: true }, { key: "repassado", label: "Já repassado", money: true }, { key: "repasse", label: "Repasse" },
        ],
      };
    }
    const linhas = rows.map((l) => ({
      cliente: one(l.clients)?.name ?? "—", processo: nomeProc(l.processes) ?? "—", data: l.received_on, dias: Math.max(0, diff(hoje, l.received_on)), valor: l.client_cents,
    })).sort((a, b) => b.dias - a.dias);
    return {
      tipo, titulo, linhas, totais: somar(linhas, ["valor"]),
      colunas: [
        { key: "cliente", label: "Cliente" }, { key: "processo", label: "Processo" }, { key: "data", label: "Levantado em", date: true },
        { key: "dias", label: "Dias sem repassar", align: "right" }, { key: "valor", label: "A repassar", money: true },
      ],
    };
  }

  // fluxo_caixa
  const { data, error } = await (sb as unknown as { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> })
    .rpc("fin_serie", { p_office: officeId, p_ini: de, p_fim: ate });
  if (error) throw new Error(error.message);
  const by = new Map(((data ?? []) as { mes: string; entradas: number | string; saidas: number | string }[]).map((r) => [r.mes, r]));
  const linhas: Record<string, string | number | null>[] = [];
  for (let m = de.slice(0, 7); m <= ate.slice(0, 7); m = addMonthsISO(`${m}-01`, 1).slice(0, 7)) {
    const r = by.get(m);
    const ent = Number(r?.entradas ?? 0), sai = Number(r?.saidas ?? 0);
    const nomeMes = mesExtenso(m); // "dezembro de 2026" → "Dezembro de 2026"
    linhas.push({ mes: nomeMes.charAt(0).toUpperCase() + nomeMes.slice(1), entradas: ent, saidas: sai, resultado: ent - sai });
  }
  return {
    tipo, titulo, linhas, totais: somar(linhas, ["entradas", "saidas", "resultado"]),
    colunas: [{ key: "mes", label: "Mês" }, { key: "entradas", label: "Entradas", money: true }, { key: "saidas", label: "Saídas", money: true }, { key: "resultado", label: "Resultado", money: true }],
  };
}

/** CSV (separador ;, BOM UTF-8, valores em reais com vírgula) e proteção contra fórmula no Excel. */
export function relatorioCSV(r: Relatorio) {
  // Texto: protege contra fórmula no Excel (=, +, -, @ no início). Números saem crus (inclusive negativos).
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return "";
    if (typeof v === "number") return String(v);
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const fmt = (c: Coluna, v: string | number | null): string | number | null =>
    c.money && typeof v === "number" ? `${v < 0 ? "-" : ""}${(Math.abs(v) / 100).toFixed(2).replace(".", ",")}`
      : c.date && typeof v === "string" ? v.split("-").reverse().join("/")
        : v;
  // Valor monetário já formatado ("-1234,56") não passa pela proteção de fórmula: é número, não texto.
  const money = (c: Coluna, v: string | number | null) => {
    const f = fmt(c, v);
    return c.money && typeof v === "number" ? String(f) : cell(f);
  };
  // Cabeçalhos são textos fixos nossos: só precisam de aspas quando têm ; ou ".
  const head = r.colunas.map((c) => (/[";\n]/.test(c.label) ? `"${c.label.replace(/"/g, '""')}"` : c.label)).join(";");
  const body = r.linhas.map((l) => r.colunas.map((c) => money(c, l[c.key] ?? null)).join(";"));
  const total = r.colunas.map((c, i) => (i === 0 ? "Total" : c.key in r.totais && (c.money || c.key === "pagamentos") ? money(c, r.totais[c.key]) : "")).join(";");
  return "﻿" + [head, ...body, ...(r.linhas.length ? [total] : [])].join("\r\n");
}
