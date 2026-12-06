import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Paperclip, Trash2 } from "lucide-react";
import { hojeBR } from "@/lib/sync";
import { tryPixPayload } from "@/lib/pix";
import { PageHeader, Empty, SectionHeader, diaBR } from "@/components/app/bits";
import { Lupa, Moeda } from "@/components/illustrations";
import { segTrilho, SegLink } from "../processos/visual";
import { ActionButton, NewPanel } from "@/components/app/action";
import { finContext, fetchAllRows } from "@/components/app/financeiro/guard";
import { createAdminClient } from "@/lib/supabase/server";
import { FinNav, MiniGrafico, SemAcesso } from "@/components/app/financeiro/fin-nav";
import { EntryActions, EntryForm, UltimoRecibo, type EntryRowData } from "@/components/app/financeiro/entry-forms";
import { CobrancaButton } from "@/components/app/financeiro/cobranca-button";
import { ExpenseForm, LevantamentoForm, RepasseButton } from "@/components/app/financeiro/process-forms";
import { ComprovanteUpload } from "@/components/app/financeiro/comprovante-upload";
import { PixDiretoAviso } from "@/components/app/financeiro/pix-aviso";
import { FinCombobox } from "@/components/app/financeiro/combobox";
import {
  CATEGORIA_DESPESA, METODO, QUEM_PAGOU, STATUS_TITULO, TIPO_LEVANTAMENTO, TIPO_RECEITA,
  addDaysISO, brl, mesExtenso, monthRange, montarMensagem, shiftMonth, situacaoTitulo,
} from "@/components/app/financeiro/money";
import { deleteExpenseAction, deleteLevantamentoAction, setRepasseAction, type FinOption } from "@/app/app/_actions/financeiro";

export const metadata: Metadata = { title: "Financeiro" };

type SP = {
  tab?: string; mes?: string; m?: string; novo?: string; processo?: string; cliente?: string;
  situacao?: string; tipo?: string; de?: string; ate?: string; q?: string; pagina?: string; repasse?: string; categoria?: string; contrato?: string;
};

const PAGE = 50;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dmy = (iso?: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—");
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);
/** "dezembro de 2026" → "Dezembro de 2026" (só a primeira letra; CSS capitalize deixaria "De"). */
const primeiraMaiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const titulos = (n: number) => (n === 1 ? "1 título" : `${n} títulos`);

type Resumo = {
  a_receber: number; a_receber_qtd: number; vencido: number; vencido_qtd: number; a_pagar: number; a_pagar_vencido: number;
  previsto_mes: number; aberto_mes: number; recebido_mes: number; pago_mes: number; despesas_processo_mes: number;
  dinheiro_clientes: number; repasses_pendentes: number; reembolsos_abertos: number;
};
const RESUMO_ZERO: Resumo = {
  a_receber: 0, a_receber_qtd: 0, vencido: 0, vencido_qtd: 0, a_pagar: 0, a_pagar_vencido: 0, previsto_mes: 0, aberto_mes: 0,
  recebido_mes: 0, pago_mes: 0, despesas_processo_mes: 0, dinheiro_clientes: 0, repasses_pendentes: 0, reembolsos_abertos: 0,
};

type EntryDb = {
  id: string; kind: "receita" | "despesa"; status: string; description: string; amount_cents: number; paid_cents: number; open_cents: number;
  due_date: string | null; paid_at: string | null; category: string | null; tipo: string | null; notes: string | null;
  client_id: string | null; process_id: string | null; contract_id: string | null; installment_no: number | null; installments_total: number | null;
  levantamento_id: string | null; last_contact_at: string | null;
  clients: { id: string; name: string; phone: string | null; email: string | null } | { id: string; name: string; phone: string | null; email: string | null }[] | null;
  processes: { id: string; numero_mask: string | null; numero: string } | { id: string; numero_mask: string | null; numero: string }[] | null;
};
const ENTRY_COLS = "id, kind, status, description, amount_cents, paid_cents, open_cents, due_date, paid_at, category, tipo, notes, client_id, process_id, contract_id, installment_no, installments_total, levantamento_id, last_contact_at, clients(id, name, phone, email), processes(id, numero_mask, numero)";

/** Indicador: overline, valor grande em mono e uma linha de contexto. */
function Kpi({ label, value, tone = "", sub }: { label: string; value: number; tone?: string; sub?: string }) {
  return (
    <div className="card flex flex-col p-5">
      <p className="eyebrow">{label}</p>
      <p className={`mono mt-2.5 text-[1.5rem] leading-8 font-semibold tracking-[-0.02em] ${tone || "text-ink"}`}>{brl(value)}</p>
      {sub && <p className="mt-1 text-caption font-normal text-muted">{sub}</p>}
    </div>
  );
}

/* Selo de situação no padrão das telas (cantos de 6px; vencido no tom crítico, parcial no tom "próximo"). */
const SITUACAO_CLS: Record<string, string> = {
  vencido: "border-deadline-critical-line bg-deadline-critical-bg text-deadline-critical",
  parcial: "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon",
  pago: "border-brand-100 bg-brand-50 text-brand-700",
};
function Situacao({ status, due, hoje }: { status: string; due: string | null; hoje: string }) {
  const s = situacaoTitulo(status, due, hoje);
  const st = STATUS_TITULO[s];
  return <span className={`badge rounded-md whitespace-nowrap ${SITUACAO_CLS[s] ?? st.cls}`}>{s === "parcial" && due && due < hoje ? "Parcial · vencido" : st.label}</span>;
}

export default async function Financeiro({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const ctx = await finContext();
  if (!ctx.canFinance) return <SemAcesso />;
  const { supabase, office } = ctx;

  const hoje = hojeBR();
  const mesAtual = hoje.slice(0, 7);
  const mesParam = sp.mes ?? sp.m;
  const mes = mesParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(mesParam) ? mesParam : mesAtual;
  const TABS = ["mes", "receber", "pagar", "despesas", "levantamentos"];
  const tab = sp.tab && TABS.includes(sp.tab) ? sp.tab : sp.novo ? "receber" : "mes";
  const [ini, fim] = monthRange(mes);
  const pagina = Math.max(1, Math.min(1000, Number(sp.pagina) || 1));

  const { data: resumoRaw, error: resumoErr } = await supabase.rpc("fin_resumo", { p_office: office.id, p_hoje: hoje, p_ini: ini, p_fim: fim });
  const resumo: Resumo = { ...RESUMO_ZERO, ...((resumoRaw ?? {}) as Partial<Resumo>) };
  const semMigracao = !!resumoErr;

  // Processo pré-escolhido (?processo=) para os formulários e filtros
  let processoOpt: FinOption | null = null;
  if (sp.processo && UUID.test(sp.processo)) {
    const { data } = await supabase.from("processes").select("id, numero_mask, numero, classe, client_id, clients(name)").eq("id", sp.processo).eq("office_id", office.id).maybeSingle();
    if (data) {
      const p = data as { id: string; numero_mask: string | null; numero: string; classe: string | null; client_id: string | null; clients: { name: string } | { name: string }[] | null };
      const cl = one(p.clients);
      processoOpt = { id: p.id, label: p.numero_mask ?? p.numero, sub: [p.classe, cl?.name].filter(Boolean).join(" · ") || null, clientId: p.client_id, clientName: cl?.name ?? null };
    }
  }
  let clienteOpt: FinOption | null = null;
  if (sp.cliente && UUID.test(sp.cliente)) {
    const { data } = await supabase.from("clients").select("id, name").eq("id", sp.cliente).eq("office_id", office.id).maybeSingle();
    if (data) clienteOpt = { id: (data as { id: string }).id, label: (data as { name: string }).name };
  }
  // Parcelas de um contrato (?contrato=, vem de Contratos › Ver parcelas)
  let contratoOpt: FinOption | null = null;
  if (sp.contrato && UUID.test(sp.contrato)) {
    const { data } = await supabase.from("fin_contracts").select("id, description").eq("id", sp.contrato).eq("office_id", office.id).maybeSingle();
    if (data) contratoOpt = { id: (data as { id: string }).id, label: (data as { description: string }).description };
  }

  const baseParams: Record<string, string | undefined> = {
    tab, mes: tab === "mes" ? mes : undefined, processo: processoOpt?.id, cliente: clienteOpt?.id, contrato: contratoOpt?.id, situacao: sp.situacao, tipo: sp.tipo,
    de: sp.de && ISO.test(sp.de) ? sp.de : undefined, ate: sp.ate && ISO.test(sp.ate) ? sp.ate : undefined, q: sp.q?.trim() || undefined,
    repasse: sp.repasse, categoria: sp.categoria,
  };
  const href = (patch: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...baseParams, ...patch })) if (v) u.set(k, v);
    return `/app/financeiro?${u.toString()}`;
  };

  return (
    <>
      <PageHeader title="Financeiro" overline={primeiraMaiuscula(mesExtenso(mesAtual))}
        sub={<>Honorários, contas do escritório, despesas de processos e repasses. <span className="font-voice">O que entra, o que sai e o que é do cliente.</span></>} />
      {semMigracao && (
        <p role="alert" className="mb-4 rounded-[14px] border border-warn/40 bg-warn-50 px-4 py-3 text-small text-warn-700">O banco ainda não tem as tabelas novas do financeiro. Aplique a migração 20261206000001_financeiro.sql.</p>
      )}
      <FinNav current={tab} badges={{ receber: resumo.vencido_qtd, levantamentos: resumo.repasses_pendentes }} />
      {tab === "mes" && <VisaoDoMes mes={mes} mesAtual={mesAtual} ini={ini} fim={fim} resumo={resumo} ctx={ctx} />}
      {(tab === "receber" || tab === "pagar") && (
        <Titulos kind={tab === "receber" ? "receita" : "despesa"} sp={sp} hoje={hoje} pagina={pagina} ctx={ctx} href={href}
          processoOpt={processoOpt} clienteOpt={clienteOpt} contratoOpt={tab === "receber" ? contratoOpt : null} resumo={resumo} />
      )}
      {tab === "despesas" && <Despesas sp={sp} hoje={hoje} pagina={pagina} ctx={ctx} href={href} processoOpt={processoOpt} />}
      {tab === "levantamentos" && <Levantamentos sp={sp} hoje={hoje} pagina={pagina} ctx={ctx} href={href} processoOpt={processoOpt} resumo={resumo} />}
    </>
  );
}

type Ctx = Awaited<ReturnType<typeof finContext>>;
type Href = (patch: Record<string, string | undefined>) => string;

function Paginacao({ total, pagina, href }: { total: number; pagina: number; href: Href }) {
  const paginas = Math.max(1, Math.ceil(total / PAGE));
  if (paginas <= 1) return null;
  return (
    <nav className="mt-3 flex items-center justify-between text-small" aria-label="Paginação">
      <span className="text-muted">Página <span className="font-mono tabular-nums text-ink-2">{pagina}</span> de <span className="font-mono tabular-nums text-ink-2">{paginas}</span> · <span className="font-mono tabular-nums">{total}</span> itens</span>
      <span className="flex gap-2">
        {pagina > 1 && <Link className="btn-ghost" href={href({ pagina: String(pagina - 1) })}>Anterior</Link>}
        {pagina < paginas && <Link className="btn-ghost" href={href({ pagina: String(pagina + 1) })}>Próxima</Link>}
      </span>
    </nav>
  );
}

/* =====================================================================
 * Visão do mês
 * ===================================================================== */

async function VisaoDoMes({ mes, mesAtual, ini, fim, resumo, ctx }: { mes: string; mesAtual: string; ini: string; fim: string; resumo: Resumo; ctx: Ctx }) {
  const { supabase, office } = ctx;
  const hoje = hojeBR();
  const serieIni = monthRange(shiftMonth(mes, -5))[0];
  const [{ data: serieRaw }, { data: venc }, { data: pags }] = await Promise.all([
    supabase.rpc("fin_serie", { p_office: office.id, p_ini: serieIni, p_fim: fim }),
    supabase.from("financial_entries").select("id, description, status, amount_cents, open_cents, due_date, clients(name)")
      .eq("office_id", office.id).eq("kind", "receita").neq("status", "cancelado").gte("due_date", ini).lte("due_date", fim)
      .order("due_date", { ascending: true }).limit(100),
    supabase.from("fin_payments").select("id, amount_cents, paid_on, method, financial_entries!inner(kind, description, clients(name))")
      .eq("office_id", office.id).eq("financial_entries.kind", "receita").gte("paid_on", ini).lte("paid_on", fim)
      .order("paid_on", { ascending: false }).limit(100),
  ]);
  const porMes = new Map(((serieRaw ?? []) as { mes: string; entradas: number | string; saidas: number | string }[]).map((s) => [s.mes, s]));
  const serie = Array.from({ length: 6 }, (_, i) => {
    const m = shiftMonth(mes, i - 5);
    const s = porMes.get(m);
    return { mes: m, entradas: Number(s?.entradas ?? 0), saidas: Number(s?.saidas ?? 0) };
  });
  const saidas = resumo.pago_mes + resumo.despesas_processo_mes;
  const resultado = resumo.recebido_mes - saidas;
  type V = { id: string; description: string; status: string; amount_cents: number; open_cents: number; due_date: string | null; clients: { name: string } | { name: string }[] | null };
  type P = { id: string; amount_cents: number; paid_on: string; method: string; financial_entries: { description: string; clients: { name: string } | { name: string }[] | null } | { description: string; clients: { name: string } | { name: string }[] | null }[] | null };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/app/financeiro?tab=mes&mes=${shiftMonth(mes, -1)}`} className="btn-ghost px-2" aria-label="Mês anterior"><ChevronLeft size={16} aria-hidden /></Link>
        <h2 className="min-w-44 text-center text-title-2 text-ink" aria-live="polite">{primeiraMaiuscula(mesExtenso(mes))}</h2>
        <Link href={`/app/financeiro?tab=mes&mes=${shiftMonth(mes, 1)}`} className="btn-ghost px-2" aria-label="Próximo mês"><ChevronRight size={16} aria-hidden /></Link>
        {mes !== mesAtual && <Link href="/app/financeiro?tab=mes" className="btn-link ml-2 text-sm">Ir para o mês atual</Link>}
        {/* key: campo não controlado; sem remontar, ficaria com o mês antigo ao navegar pelas setas */}
        <form key={mes} action="/app/financeiro" className="ml-auto flex gap-2">
          <input type="hidden" name="tab" value="mes" />
          <label className="sr-only" htmlFor="fin-mes">Escolher mês</label>
          <input id="fin-mes" type="month" name="mes" defaultValue={mes} className="input w-44" />
          <button className="btn-ghost">Ver</button>
        </form>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi label="Recebido no mês" value={resumo.recebido_mes} tone="text-brand-700" />
        <Kpi label="Previsto no mês" value={resumo.previsto_mes} sub={resumo.aberto_mes ? `${brl(resumo.aberto_mes)} ainda em aberto` : "Nada em aberto"} />
        <Kpi label="Saídas do mês" value={saidas} tone="text-danger" sub={`Contas ${brl(resumo.pago_mes)} · processos ${brl(resumo.despesas_processo_mes)}`} />
        <Kpi label="Resultado do mês" value={resultado} tone={resultado < 0 ? "text-danger" : ""} />
        <Kpi label="Dinheiro de clientes" value={resumo.dinheiro_clientes} tone={resumo.dinheiro_clientes ? "text-warn" : ""} sub="Levantado e ainda não repassado" />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
        <MiniGrafico serie={serie} atual={mes} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
          <Kpi label="Total a receber" value={resumo.a_receber} sub={titulos(resumo.a_receber_qtd)} />
          <Kpi label="Vencido" value={resumo.vencido} tone={resumo.vencido ? "text-danger" : ""} sub={resumo.vencido_qtd ? titulos(resumo.vencido_qtd) : "Nada vencido"} />
          <Kpi label="Contas a pagar" value={resumo.a_pagar} sub={resumo.a_pagar_vencido ? `${brl(resumo.a_pagar_vencido)} vencido` : undefined} />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5" aria-labelledby="fin-venc">
          <h3 id="fin-venc" className="text-overline text-ink-2">Vencimentos do mês{(venc ?? []).length ? <span className="font-mono font-medium tracking-normal text-muted"> · {(venc ?? []).length}</span> : null}</h3>
          <p className="mb-3 mt-1 font-voice text-[1.0625rem] leading-6">O que deve entrar, dia a dia.</p>
          {(venc ?? []).length ? (
            <ul className="divide-y divide-line text-ui font-normal">
              {((venc ?? []) as V[]).map((v) => (
                <li key={v.id} className="flex min-h-11 flex-wrap items-center gap-2 py-2">
                  <span className="text-data w-12 text-muted">{dmy(v.due_date).slice(0, 5)}</span>
                  <span className="min-w-0 flex-1 truncate">{v.description}<span className="block text-small font-normal text-muted">{one(v.clients)?.name ?? "Sem cliente"}</span></span>
                  <Situacao status={v.status} due={v.due_date} hoje={hoje} />
                  <span className="text-data font-medium text-ink">{brl(v.status === "pago" ? v.amount_cents : v.open_cents)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="rounded-[14px] border border-dashed border-line px-4 py-4 text-small text-muted">Nada vence neste mês.{ctx.fin.lancar && <> <Link href="/app/financeiro?tab=receber&novo=1" className="btn-link">Lançar honorário</Link> ou <Link href="/app/financeiro/contratos?novo=1" className="btn-link">criar contrato</Link>.</>}</p>}
          <p className="mt-3 text-sm"><Link className="btn-link" href={`/app/financeiro?tab=receber&situacao=todos&de=${ini}&ate=${fim}`}>Ver todos em A receber</Link></p>
        </section>
        <section className="card p-5" aria-labelledby="fin-receb">
          <h3 id="fin-receb" className="text-overline text-ink-2">Recebimentos do mês{(pags ?? []).length ? <span className="font-mono font-medium tracking-normal text-muted"> · {(pags ?? []).length}</span> : null}</h3>
          <p className="mb-3 mt-1 font-voice text-[1.0625rem] leading-6">O que já entrou, com recibo.</p>
          {(pags ?? []).length ? (
            <ul className="divide-y divide-line text-ui font-normal">
              {((pags ?? []) as P[]).map((p) => {
                const e = one(p.financial_entries);
                return (
                  <li key={p.id} className="flex min-h-11 flex-wrap items-center gap-2 py-2">
                    <span className="text-data w-12 text-muted">{dmy(p.paid_on).slice(0, 5)}</span>
                    <span className="min-w-0 flex-1 truncate">{e?.description ?? "—"}<span className="block text-small font-normal text-muted">{one(e?.clients)?.name ?? "Sem cliente"} · {METODO[p.method] ?? p.method}</span></span>
                    <Link href={`/app/financeiro/recibo/${p.id}`} className="btn-link text-small" target="_blank">Recibo</Link>
                    <span className="text-data font-medium text-brand-700">{brl(p.amount_cents)}</span>
                  </li>
                );
              })}
            </ul>
          ) : <p className="rounded-[14px] border border-dashed border-line px-4 py-4 text-small text-muted">Nenhum recebimento registrado neste mês.</p>}
        </section>
      </div>
    </div>
  );
}

/* =====================================================================
 * A receber / A pagar
 * ===================================================================== */

type Totais = { amount_cents: number; open_cents: number; paid_cents: number };

const SITUACOES: [string, string][] = [
  ["abertos", "Em aberto"], ["vencidos", "Vencidos"], ["avencer", "A vencer"], ["parciais", "Parciais"], ["pagos", "Pagos"], ["cancelados", "Cancelados"], ["todos", "Todos"],
];

async function Titulos({ kind, sp, hoje, pagina, ctx, href, processoOpt, clienteOpt, contratoOpt, resumo }: {
  kind: "receita" | "despesa"; sp: SP; hoje: string; pagina: number; ctx: Ctx; href: Href;
  processoOpt: FinOption | null; clienteOpt: FinOption | null; contratoOpt: FinOption | null; resumo: Resumo;
}) {
  const { supabase, office } = ctx;
  const situacao = SITUACOES.some(([k]) => k === sp.situacao) ? sp.situacao! : "abertos";
  const de = sp.de && ISO.test(sp.de) ? sp.de : null;
  const ate = sp.ate && ISO.test(sp.ate) ? sp.ate : null;
  const q = (sp.q ?? "").replace(/[%_,()*\\"]/g, " ").trim().slice(0, 80);
  const tipo = kind === "receita" && sp.tipo && sp.tipo in TIPO_RECEITA ? sp.tipo : null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filtrar = (b: any) => {
    let x = b.eq("office_id", office.id).eq("kind", kind);
    if (situacao === "abertos") x = x.in("status", ["aberto", "parcial"]);
    else if (situacao === "vencidos") x = x.in("status", ["aberto", "parcial"]).lt("due_date", hoje);
    else if (situacao === "avencer") x = x.in("status", ["aberto", "parcial"]).or(`due_date.gte.${hoje},due_date.is.null`);
    else if (situacao === "parciais") x = x.eq("status", "parcial");
    else if (situacao === "pagos") x = x.eq("status", "pago");
    else if (situacao === "cancelados") x = x.eq("status", "cancelado");
    if (processoOpt) x = x.eq("process_id", processoOpt.id);
    if (clienteOpt) x = x.eq("client_id", clienteOpt.id);
    if (contratoOpt) x = x.eq("contract_id", contratoOpt.id);
    if (tipo) x = x.eq("tipo", tipo);
    if (de) x = x.gte("due_date", de);
    if (ate) x = x.lte("due_date", ate);
    if (q) x = x.ilike("description", `%${q}%`);
    return x;
  };

  const from = (pagina - 1) * PAGE;
  const listQ = filtrar(supabase.from("financial_entries").select(ENTRY_COLS, { count: "exact" }));
  const ordered = situacao === "pagos"
    ? listQ.order("paid_at", { ascending: false, nullsFirst: false })
    : listQ.order("due_date", { ascending: true, nullsFirst: false });
  const [{ data, count, error }, totals, { data: settings }] = await Promise.all([
    ordered.order("id").range(from, from + PAGE - 1),
    fetchAllRows<Totais>((a, b) =>
      filtrar(supabase.from("financial_entries").select("amount_cents, open_cents, paid_cents")).order("id").range(a, b), 20_000).catch(() => [] as Totais[]),
    kind === "receita"
      ? supabase.from("fin_settings").select("pix_key, pix_name, pix_city, charge_message").eq("office_id", office.id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const rows = (data ?? []) as EntryDb[];
  const total = count ?? rows.length;
  const somaAberto = totals.reduce((s, t) => s + t.open_cents, 0);
  const somaValor = totals.reduce((s, t) => s + t.amount_cents, 0);
  const somaPago = totals.reduce((s, t) => s + t.paid_cents, 0);

  const ids = rows.map((r) => r.id);
  const { data: pays } = ids.length
    ? await supabase.from("fin_payments").select("id, entry_id, amount_cents, paid_on, method, receipt_seq, receipt_no, levantamento_id").eq("office_id", office.id).in("entry_id", ids).order("paid_on")
    : { data: [] };
  const paysBy = new Map<string, EntryRowData["payments"]>();
  for (const p of (pays ?? []) as { id: string; entry_id: string; amount_cents: number; paid_on: string; method: string; receipt_seq: number | null; receipt_no: number | null; levantamento_id: string | null }[]) {
    const l = paysBy.get(p.entry_id) ?? [];
    l.push({ id: p.id, amount_cents: p.amount_cents, paid_on: p.paid_on, method: p.method, receipt_no: p.receipt_seq ?? p.receipt_no, levantamento: !!p.levantamento_id });
    paysBy.set(p.entry_id, l);
  }
  const st = settings as { pix_key: string | null; pix_name: string | null; pix_city: string | null; charge_message: string | null } | null;
  const novoAberto = !!sp.novo;
  const filtrosAtivos = !!(processoOpt || clienteOpt || contratoOpt || tipo || de || ate || q || situacao !== "abertos");
  // Campos do filtro não são controlados: a chave remonta o formulário quando a URL muda (Limpar, paginação, links)
  const filtroKey = [kind, situacao, q, tipo, de, ate, clienteOpt?.id, processoOpt?.id, contratoOpt?.id].join("|");

  return (
    <div className="space-y-4">
      {kind === "receita" ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 [&>*]:min-w-0">
          <Kpi label="A receber" value={resumo.a_receber} sub={titulos(resumo.a_receber_qtd)} />
          <Kpi label="Vencido" value={resumo.vencido} tone={resumo.vencido ? "text-danger" : ""} sub={resumo.vencido_qtd ? titulos(resumo.vencido_qtd) : "Nada vencido"} />
          <Kpi label="Reembolsos em aberto" value={resumo.reembolsos_abertos} />
          <Kpi label="Recebido no mês" value={resumo.recebido_mes} tone="text-brand-700" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
          <Kpi label="A pagar" value={resumo.a_pagar} />
          <Kpi label="Vencido" value={resumo.a_pagar_vencido} tone={resumo.a_pagar_vencido ? "text-danger" : ""} />
          <Kpi label="Pago no mês" value={resumo.pago_mes} />
        </div>
      )}

      {kind === "receita" && <PixDiretoAviso configurado={!!st?.pix_key} />}
      <UltimoRecibo />
      {ctx.fin.lancar && <NewPanel label={kind === "receita" ? "Novo lançamento a receber" : "Nova conta a pagar"} open={novoAberto}>
        <EntryForm key={`${processoOpt?.id ?? ""}|${clienteOpt?.id ?? ""}`} kind={kind} hoje={hoje} podeBaixar={ctx.fin.baixar} defaultProcess={processoOpt} defaultClient={clienteOpt ?? (processoOpt?.clientId ? { id: processoOpt.clientId, label: processoOpt.clientName ?? "" } : null)} />
        {kind === "receita" && <p className="hint mt-3">Cobrança recorrente ou parcelada? <Link href="/app/financeiro/contratos" className="btn-link">Crie um contrato</Link> e as parcelas aparecem aqui.</p>}
      </NewPanel>}

      {contratoOpt && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="badge rounded-md border-tag-sky-line bg-tag-sky text-tag-sky-ink">Parcelas do contrato: {contratoOpt.label}</span>
          <Link href={href({ contrato: undefined, pagina: undefined })} className="btn-link">Ver todos os títulos</Link>
        </p>
      )}
      <form key={filtroKey} action="/app/financeiro" className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-6 [&>*]:min-w-0" role="search" aria-label="Filtrar lançamentos">
        <input type="hidden" name="tab" value={kind === "receita" ? "receber" : "pagar"} />
        {contratoOpt && <input type="hidden" name="contrato" value={contratoOpt.id} />}
        <label className="text-sm font-medium text-ink sm:col-span-2">Situação
          <select name="situacao" defaultValue={situacao} className="input mt-1">{SITUACOES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <label className="text-sm font-medium text-ink sm:col-span-2">Descrição<input name="q" defaultValue={q} className="input mt-1" placeholder="Buscar…" /></label>
        {kind === "receita" ? (
          <label className="text-sm font-medium text-ink sm:col-span-2">Tipo
            <select name="tipo" defaultValue={tipo ?? ""} className="input mt-1"><option value="">Todos</option>{Object.entries(TIPO_RECEITA).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
        ) : <div className="hidden sm:col-span-2 sm:block" />}
        {kind === "receita" && (
          <>
            <div className="sm:col-span-3"><FinCombobox name="cliente" kind="clients" label="Cliente" defaultValue={clienteOpt} /></div>
            <div className="sm:col-span-3"><FinCombobox name="processo" kind="processes" label="Processo" defaultValue={processoOpt} /></div>
          </>
        )}
        <label className="text-sm font-medium text-ink sm:col-span-2">Vencimento de<input name="de" type="date" defaultValue={de ?? ""} className="input mt-1" /></label>
        <label className="text-sm font-medium text-ink sm:col-span-2">até<input name="ate" type="date" defaultValue={ate ?? ""} className="input mt-1" /></label>
        <div className="flex items-end gap-2 sm:col-span-2">
          <button className="btn-primary">Filtrar</button>
          {filtrosAtivos && <Link href={`/app/financeiro?tab=${kind === "receita" ? "receber" : "pagar"}`} className="btn-ghost">Limpar</Link>}
        </div>
      </form>

      {error ? <Empty ilustracao={<Moeda size={112} />} title="A lista não carregou.">Não foi possível carregar os lançamentos. Recarregue a página.</Empty> : rows.length ? (
        <>
          <SectionHeader title={kind === "receita" ? "Títulos a receber" : "Contas a pagar"} count={total} className="mb-1!" />
          <p className="text-small text-muted" aria-live="polite">
            {total} {total === 1 ? "título" : "títulos"} · valor <span className="mono">{brl(somaValor)}</span> · pago <span className="mono">{brl(somaPago)}</span> · <strong className="font-semibold text-ink">em aberto <span className="mono">{brl(somaAberto)}</span></strong>
          </p>
          <div className="card relative max-w-full overflow-x-auto">
            <table className="data-table">
              <caption className="sr-only">{kind === "receita" ? "Títulos a receber" : "Contas a pagar"}</caption>
              <thead>
                <tr>
                  <th scope="col" className="px-3 py-2.5">Descrição</th>
                  {kind === "receita" && <th scope="col" className="px-3 py-2.5">Cliente / processo</th>}
                  <th scope="col" className="px-3 py-2.5">Vencimento</th>
                  <th scope="col" className="px-3 py-2.5">Situação</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Valor</th>
                  <th scope="col" className="px-3 py-2.5"><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => {
                  const cl = one(e.clients), pr = one(e.processes);
                  const late = (e.status === "aberto" || e.status === "parcial") && !!e.due_date && e.due_date < hoje;
                  const rowData: EntryRowData = {
                    id: e.id, kind: e.kind, status: e.status, description: e.description, amount_cents: e.amount_cents, paid_cents: e.paid_cents,
                    open_cents: e.open_cents, due_date: e.due_date, category: e.category, tipo: e.tipo, notes: e.notes,
                    client: cl ? { id: cl.id, label: cl.name } : null, process: pr ? { id: pr.id, label: pr.numero_mask ?? pr.numero } : null,
                    fromLevantamento: !!e.levantamento_id, payments: paysBy.get(e.id) ?? [],
                  };
                  const podeCobrar = kind === "receita" && e.open_cents > 0 && ctx.fin.lancar;
                  const pix = podeCobrar && st?.pix_key
                    ? tryPixPayload({ key: st.pix_key, name: st.pix_name ?? office.name, city: st.pix_city ?? office.city ?? "", amountCents: e.open_cents, txid: e.id.replace(/-/g, "").slice(0, 25) })
                    : null;
                  return (
                    <tr key={e.id} className={`h-11 ${e.status === "cancelado" ? "text-muted" : ""}`}>
                      <td className="p-3 align-top">
                        <span className={e.status === "cancelado" ? "line-through" : "text-ink"}>{e.description}</span>
                        <span className="block text-small font-normal text-muted">
                          {[kind === "receita" ? TIPO_RECEITA[e.tipo ?? ""] : e.category, e.contract_id ? "contrato" : null, e.last_contact_at ? `cobrado ${dmy(diaBR(e.last_contact_at))}` : null].filter(Boolean).join(" · ")}
                        </span>
                      </td>
                      {kind === "receita" && (
                        <td className="p-3 align-top">
                          {cl ? <Link href={`/app/clientes/${cl.id}`} className="btn-link">{cl.name}</Link> : <span className="text-muted">—</span>}
                          {pr && <Link href={`/app/processos/${pr.id}`} className="mono block text-small font-normal text-muted hover:text-ink">{pr.numero_mask ?? pr.numero}</Link>}
                        </td>
                      )}
                      <td className={`text-data whitespace-nowrap p-3 align-top ${late ? "font-semibold text-danger" : ""}`}>{dmy(e.due_date)}{e.paid_at && <span className="block text-caption font-normal text-muted">pago {dmy(e.paid_at)}</span>}</td>
                      <td className="p-3 align-top"><Situacao status={e.status} due={e.due_date} hoje={hoje} /></td>
                      <td className="text-data whitespace-nowrap p-3 text-right align-top font-medium">
                        {brl(e.amount_cents)}
                        {e.status === "parcial" && <span className="block text-small font-normal text-muted">falta {brl(e.open_cents)}</span>}
                      </td>
                      <td className="p-3 align-top">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {podeCobrar && (
                            <CobrancaButton entryId={e.id} clientName={cl?.name ?? null} phone={cl?.phone ?? null} email={cl?.email ?? null}
                              subject={`Pagamento: ${e.description}`}
                              lastContact={e.last_contact_at ? dmy(diaBR(e.last_contact_at)) : null}
                              settingsHref={ctx.isSocio ? "/app/financeiro/configuracoes" : null}
                              pix={pix}
                              message={montarMensagem(st?.charge_message, {
                                cliente: cl?.name?.split(" ")[0] ?? "tudo bem",
                                valor: brl(e.open_cents),
                                vencimento: e.due_date ? dmy(e.due_date) : "a combinar",
                                descricao: e.description,
                                pix: pix ?? "",
                                escritorio: office.name,
                              })} />
                          )}
                          <EntryActions e={rowData} hoje={hoje} fin={ctx.fin} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Paginacao total={total} pagina={pagina} href={href} />
        </>
      ) : filtrosAtivos ? (
        <Empty ilustracao={<Lupa size={112} />} title="Nenhum lançamento com esses filtros."
          action={<Link href={`/app/financeiro?tab=${kind === "receita" ? "receber" : "pagar"}`} className="btn-ghost">Limpar filtros</Link>}>
          Tente outra situação ou amplie o período de vencimento.
        </Empty>
      ) : (
        <Empty ilustracao={<Moeda size={124} />} title={kind === "receita" ? "Nada a receber em aberto." : "Nenhuma conta a pagar em aberto."}
          action={ctx.fin.lancar ? <Link href={href({ novo: "1" })} className="btn-primary">{kind === "receita" ? "Lançar honorário" : "Lançar conta"}</Link> : undefined}>
          {kind === "receita" ? "Honorários, parcelas de contrato e reembolsos aparecem aqui até serem pagos." : "Aluguel, assinaturas e outras contas do escritório aparecem aqui até serem pagas."}
        </Empty>
      )}
    </div>
  );
}

/* =====================================================================
 * Despesas de processos
 * ===================================================================== */

async function Despesas({ sp, hoje, pagina, ctx, href, processoOpt }: { sp: SP; hoje: string; pagina: number; ctx: Ctx; href: Href; processoOpt: FinOption | null }) {
  const { supabase, office } = ctx;
  const de = sp.de && ISO.test(sp.de) ? sp.de : null;
  const ate = sp.ate && ISO.test(sp.ate) ? sp.ate : null;
  const categoria = sp.categoria && sp.categoria in CATEGORIA_DESPESA ? sp.categoria : null;
  let qb = supabase.from("fin_expenses").select("id, description, category, amount_cents, spent_on, paid_by, reimbursable, receipt_path, receipt_name, process_id, processes(id, numero_mask, numero), clients(name)", { count: "exact" })
    .eq("office_id", office.id);
  if (processoOpt) qb = qb.eq("process_id", processoOpt.id);
  if (categoria) qb = qb.eq("category", categoria);
  if (de) qb = qb.gte("spent_on", de);
  if (ate) qb = qb.lte("spent_on", ate);
  const from = (pagina - 1) * PAGE;
  const { data, count, error } = await qb.order("spent_on", { ascending: false }).order("id").range(from, from + PAGE - 1);
  type X = {
    id: string; description: string; category: string; amount_cents: number; spent_on: string; paid_by: string; reimbursable: boolean;
    receipt_path: string | null; receipt_name: string | null; process_id: string | null;
    processes: { id: string; numero_mask: string | null; numero: string } | { id: string; numero_mask: string | null; numero: string }[] | null;
    clients: { name: string } | { name: string }[] | null;
  };
  const rows = (data ?? []) as X[];
  const ids = rows.map((r) => r.id);
  const { data: reemb } = ids.length
    ? await supabase.from("financial_entries").select("expense_id, status, open_cents").eq("office_id", office.id).in("expense_id", ids)
    : { data: [] };
  const rBy = new Map(((reemb ?? []) as { expense_id: string; status: string; open_cents: number }[]).map((r) => [r.expense_id, r]));
  const filtros = !!(processoOpt || categoria || de || ate);

  return (
    <div className="space-y-4">
      {ctx.fin.lancar && <NewPanel label="Nova despesa de processo" open={!!sp.novo}>
        <ExpenseForm key={processoOpt?.id ?? ""} hoje={hoje} defaultProcess={processoOpt} reembolsoPadrao={addDaysISO(hoje, 10)} />
      </NewPanel>}
      <form key={[processoOpt?.id, categoria, de, ate].join("|")} action="/app/financeiro" className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-6 [&>*]:min-w-0" role="search" aria-label="Filtrar despesas">
        <input type="hidden" name="tab" value="despesas" />
        <div className="sm:col-span-3"><FinCombobox name="processo" kind="processes" label="Processo" defaultValue={processoOpt} /></div>
        <label className="text-sm font-medium text-ink sm:col-span-3">Categoria
          <select name="categoria" defaultValue={categoria ?? ""} className="input mt-1"><option value="">Todas</option>{Object.entries(CATEGORIA_DESPESA).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <label className="text-sm font-medium text-ink sm:col-span-2">De<input name="de" type="date" defaultValue={de ?? ""} className="input mt-1" /></label>
        <label className="text-sm font-medium text-ink sm:col-span-2">Até<input name="ate" type="date" defaultValue={ate ?? ""} className="input mt-1" /></label>
        <div className="flex items-end gap-2 sm:col-span-2">
          <button className="btn-primary">Filtrar</button>
          {filtros && <Link href="/app/financeiro?tab=despesas" className="btn-ghost">Limpar</Link>}
        </div>
      </form>
      {error ? <Empty ilustracao={<Moeda size={112} />} title="A lista não carregou.">Não foi possível carregar as despesas.</Empty> : rows.length ? (
        <>
          <div className="card relative max-w-full overflow-x-auto">
            <table className="data-table">
              <caption className="sr-only">Despesas de processos</caption>
              <thead>
                <tr><th scope="col" className="px-3 py-2.5">Despesa</th><th scope="col" className="px-3 py-2.5">Processo</th><th scope="col" className="px-3 py-2.5">Data</th><th scope="col" className="px-3 py-2.5">Reembolso</th><th scope="col" className="px-3 py-2.5 text-right">Valor</th><th scope="col" className="p-3"><span className="sr-only">Ações</span></th></tr>
              </thead>
              <tbody>
                {rows.map((x) => {
                  const pr = one(x.processes), cl = one(x.clients), r = rBy.get(x.id);
                  return (
                    <tr key={x.id} className="h-11">
                      <td className="p-3 align-top">{x.description}<span className="block text-small font-normal text-muted">{CATEGORIA_DESPESA[x.category] ?? x.category} · pago por {(QUEM_PAGOU[x.paid_by] ?? x.paid_by).toLowerCase()}</span></td>
                      <td className="p-3 align-top">
                        {pr ? <Link href={`/app/processos/${pr.id}`} className="mono btn-link">{pr.numero_mask ?? pr.numero}</Link> : <span className="text-muted">—</span>}
                        {cl && <span className="block text-small font-normal text-muted">{cl.name}</span>}
                      </td>
                      <td className="text-data whitespace-nowrap p-3 align-top">{dmy(x.spent_on)}</td>
                      <td className="p-3 align-top">
                        {r ? <span className={`badge ${STATUS_TITULO[situacaoTitulo(r.status, null, hoje)].cls}`}>{r.status === "pago" ? "Reembolsado" : r.status === "cancelado" ? "Cancelado" : `Em aberto ${brl(r.open_cents)}`}</span>
                          : <span className="text-small text-muted">{x.paid_by === "cliente" ? "Pago pelo cliente" : "Sem reembolso"}</span>}
                      </td>
                      <td className="text-data whitespace-nowrap p-3 text-right align-top font-medium">{brl(x.amount_cents)}</td>
                      <td className="p-3 align-top">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {x.receipt_path
                            ? <a href={`/api/financeiro/comprovante?despesa=${x.id}`} target="_blank" rel="noopener" className="btn-ghost px-2 py-1 text-small" title={x.receipt_name ?? "Comprovante"}><Paperclip size={12} aria-hidden className="mr-1 inline" />Comprovante</a>
                            : ctx.fin.lancar ? <ComprovanteUpload expenseId={x.id} /> : null}
                          {ctx.fin.excluir && <ActionButton action={deleteExpenseAction.bind(null, x.id)} className="btn-ghost px-2 py-1 text-small text-danger"
                            confirm="Excluir esta despesa? O reembolso ainda não pago também é excluído." title="Excluir despesa">
                            <Trash2 size={12} aria-hidden /><span className="sr-only">Excluir {x.description}</span>
                          </ActionButton>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Paginacao total={count ?? rows.length} pagina={pagina} href={href} />
        </>
      ) : (
        <Empty ilustracao={filtros ? <Lupa size={112} /> : <Moeda size={124} />} title={filtros ? "Nenhuma despesa com esses filtros." : "Nenhuma despesa de processo lançada."}
          action={ctx.fin.lancar ? <Link href={href({ novo: "1" })} className={filtros ? "btn-ghost" : "btn-primary"}>Lançar custas, perícia ou diligência</Link>
            : filtros ? <Link href="/app/financeiro?tab=despesas" className="btn-ghost">Limpar filtros</Link> : undefined}>
          {!filtros ? "Custas, perícias e diligências lançadas aqui podem virar reembolso para o cliente." : null}
        </Empty>
      )}
    </div>
  );
}

/* =====================================================================
 * Levantamentos e repasses
 * ===================================================================== */

async function Levantamentos({ sp, hoje, pagina, ctx, href, processoOpt, resumo }: { sp: SP; hoje: string; pagina: number; ctx: Ctx; href: Href; processoOpt: FinOption | null; resumo: Resumo }) {
  const { supabase, office } = ctx;
  const repasse = sp.repasse === "a_repassar" || sp.repasse === "repassado" || sp.repasse === "desfeito" ? sp.repasse : null;
  // Colunas de "desfeito" (migração 20261208000600_1); sem elas, a lista sai como antes e o filtro "Desfeitos" some.
  const BASE_COLS: string = "id, kind, received_on, gross_cents, fee_cents, expenses_cents, client_cents, transfer_status, transferred_on, transfer_method, notes, processes(id, numero_mask, numero), clients(name)";
  const consulta = (comDesfeito: boolean) => {
    let qb = supabase.from("fin_levantamentos").select(comDesfeito ? `${BASE_COLS}, transfer_undone_at, transfer_undone_by` : BASE_COLS, { count: "exact" })
      .eq("office_id", office.id);
    if (processoOpt) qb = qb.eq("process_id", processoOpt.id);
    if (repasse === "desfeito") qb = qb.eq("transfer_status", "a_repassar").not("transfer_undone_at", "is", null);
    else if (repasse) qb = qb.eq("transfer_status", repasse);
    const from = (pagina - 1) * PAGE;
    return qb.order("received_on", { ascending: false }).order("id").range(from, from + PAGE - 1);
  };
  let res = await consulta(true);
  const temDesfeito = !res.error;
  if (res.error && repasse !== "desfeito") res = await consulta(false);
  const { data, count, error } = res;
  type L = {
    id: string; kind: string; received_on: string; gross_cents: number; fee_cents: number; expenses_cents: number; client_cents: number;
    transfer_status: string; transferred_on: string | null; transfer_method: string | null; notes: string | null;
    transfer_undone_at?: string | null; transfer_undone_by?: string | null;
    processes: { id: string; numero_mask: string | null; numero: string } | { id: string; numero_mask: string | null; numero: string }[] | null;
    clients: { name: string } | { name: string }[] | null;
  };
  const rows = (data ?? []) as unknown as L[];

  // Histórico do repasse (quem e quando marcou ou desfez), pela trilha de auditoria. Leitura pela service role,
  // filtrada pelo escritório e pelos levantamentos desta página (o acesso ao financeiro já foi conferido).
  const historico = new Map<string, { acao: "done" | "undone"; quando: string; quem: string; data: string | null }[]>();
  if (rows.length) {
    const admin = createAdminClient();
    const { data: logs } = await admin.from("activity_log").select("entity_id, action, created_at, user_id, meta")
      .eq("office_id", office.id).eq("entity", "fin_levantamento").in("action", ["fin.repasse.done", "fin.repasse.undone"])
      .in("entity_id", rows.map((r) => r.id)).order("created_at", { ascending: false }).limit(500);
    const lista = (logs ?? []) as { entity_id: string; action: string; created_at: string; user_id: string | null; meta: Record<string, unknown> | null }[];
    const ids = [...new Set([...lista.map((l) => l.user_id), ...rows.map((r) => r.transfer_undone_by ?? null)].filter((x): x is string => !!x))];
    const nomes = new Map<string, string>();
    if (ids.length) {
      const { data: ps } = await admin.from("profiles").select("id, full_name, email").in("id", ids);
      for (const p of (ps ?? []) as { id: string; full_name: string | null; email: string | null }[]) nomes.set(p.id, p.full_name || p.email || "pessoa");
    }
    for (const l of lista) {
      const arr = historico.get(l.entity_id) ?? [];
      const m = l.meta ?? {};
      arr.push({
        acao: l.action === "fin.repasse.done" ? "done" : "undone", quando: l.created_at,
        quem: l.user_id ? nomes.get(l.user_id) ?? "pessoa removida" : "sistema",
        data: typeof m.transferred_on === "string" ? m.transferred_on : typeof m.desfeito_repasse_de === "string" ? m.desfeito_repasse_de : null,
      });
      historico.set(l.entity_id, arr);
    }
    for (const r of rows) {
      // Sem registro na trilha (desfeito antes desta versão), usa as colunas do levantamento.
      if (!historico.has(r.id) && r.transfer_undone_at) {
        historico.set(r.id, [{ acao: "undone", quando: r.transfer_undone_at, quem: r.transfer_undone_by ? nomes.get(r.transfer_undone_by) ?? "pessoa removida" : "—", data: null }]);
      }
    }
  }
  const ultimoDesfeito = (l: L) => {
    if (l.transfer_status !== "a_repassar") return null;
    const h = historico.get(l.id)?.[0];
    if (h?.acao === "undone") return h;
    return l.transfer_undone_at ? { acao: "undone" as const, quando: l.transfer_undone_at, quem: "—", data: null } : null;
  };
  const quandoBR = (ts: string) => new Date(ts).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
        <Kpi label="Dinheiro de clientes a repassar" value={resumo.dinheiro_clientes} tone={resumo.dinheiro_clientes ? "text-danger" : ""}
          sub={resumo.repasses_pendentes ? `${resumo.repasses_pendentes} ${resumo.repasses_pendentes === 1 ? "repasse pendente" : "repasses pendentes"}` : "Tudo repassado"} />
        <div className="card p-5 text-small text-ink-2">
          <p className="mb-1.5 font-voice text-[1.0625rem] leading-6">O que é do cliente fica separado até o repasse.</p>
          Registre aqui alvarás, RPVs e precatórios. O honorário retido vira recebimento e os reembolsos escolhidos são quitados. O que sobra é do cliente até você marcar o repasse.
        </div>
      </div>
      {ctx.fin.baixar && <NewPanel label="Registrar levantamento" open={!!sp.novo}>
        <LevantamentoForm key={processoOpt?.id ?? ""} hoje={hoje} defaultProcess={processoOpt} />
      </NewPanel>}
      <div className="flex flex-wrap items-center gap-3">
        <nav className={segTrilho} aria-label="Filtrar por repasse">
          {([[null, "Todos"], ["a_repassar", "A repassar"], ["repassado", "Repassados"], ...(temDesfeito ? [["desfeito", "Desfeitos"]] : [])] as [string | null, string][]).map(([k, l]) => (
            <SegLink key={l} href={href({ repasse: k ?? undefined, pagina: undefined })} atual={repasse === k}>{l}</SegLink>
          ))}
        </nav>
        {processoOpt && <Link href="/app/financeiro?tab=levantamentos" className="btn-link text-sm">Tirar filtro do processo <span className="font-mono">{processoOpt.label}</span></Link>}
      </div>
      {error ? <Empty ilustracao={<Moeda size={112} />} title="A lista não carregou.">Não foi possível carregar os levantamentos.</Empty> : rows.length ? (
        <>
          <ul className="space-y-3">
            {rows.map((l) => {
              const pr = one(l.processes), cl = one(l.clients);
              const pendente = l.transfer_status === "a_repassar" && l.client_cents > 0;
              return (
                <li key={l.id} className={`card p-5 ${pendente ? "border-deadline-critical-line" : ""}`}>
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-title-3 text-[1.0625rem] leading-6 text-ink">{TIPO_LEVANTAMENTO[l.kind] ?? l.kind} <span className="font-sans text-muted">·</span> <span className="text-data text-ink-2">{dmy(l.received_on)}</span></p>
                      <p className="mt-0.5 text-small text-muted">
                        {pr ? <Link href={`/app/processos/${pr.id}`} className="mono hover:text-ink">{pr.numero_mask ?? pr.numero}</Link> : "Sem processo"}
                        {cl ? ` · ${cl.name}` : ""}{l.notes ? ` · ${l.notes}` : ""}
                      </p>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-5 gap-y-1 text-right text-caption sm:grid-cols-4">
                      <div><dt className="text-overline text-[0.6875rem] text-muted">Levantado</dt><dd className="text-data text-ink">{brl(l.gross_cents)}</dd></div>
                      <div><dt className="text-overline text-[0.6875rem] text-muted">Honorário</dt><dd className="text-data text-ink">{brl(l.fee_cents)}</dd></div>
                      <div><dt className="text-overline text-[0.6875rem] text-muted">Despesas</dt><dd className="text-data text-ink">{brl(l.expenses_cents)}</dd></div>
                      <div><dt className="text-overline text-[0.6875rem] text-muted">Cliente</dt><dd className="text-data text-ink font-semibold">{brl(l.client_cents)}</dd></div>
                    </dl>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
                    {l.client_cents <= 0 ? <span className="text-muted">Nada a repassar.</span>
                      : l.transfer_status === "repassado" ? (
                        <>
                          <span className="badge rounded-md border-brand-100 bg-brand-50 text-brand-700">Repassado em {dmy(l.transferred_on)}{l.transfer_method ? ` · ${METODO[l.transfer_method] ?? l.transfer_method}` : ""}</span>
                          {ctx.fin.baixar && <ActionButton action={setRepasseAction.bind(null, l.id, { done: false })} className="btn-ghost px-2 py-1 text-small" confirm="Desfazer o repasse? O valor volta para A repassar e fica registrado quem desfez e quando.">Desfazer repasse</ActionButton>}
                        </>
                      ) : (
                        <>
                          {(() => {
                            const d = ultimoDesfeito(l);
                            return d ? <span className="badge rounded-md border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon" title={`Repasse desfeito por ${d.quem}`}>Desfeito em {quandoBR(d.quando).slice(0, 5)}</span> : null;
                          })()}
                          <span className="badge rounded-md border-deadline-critical-line bg-deadline-critical-bg font-mono text-deadline-critical">A repassar {brl(l.client_cents)}</span>
                          {ctx.fin.baixar && <RepasseButton id={l.id} valor={l.client_cents} hoje={hoje} />}
                        </>
                      )}
                    {ctx.fin.excluir && <span className="ml-auto">
                      <ActionButton action={deleteLevantamentoAction.bind(null, l.id)} className="btn-ghost px-2 py-1 text-small text-danger"
                        confirm="Excluir este levantamento? O honorário gerado some e os reembolsos retidos voltam a ficar em aberto.">
                        <Trash2 size={12} aria-hidden className="mr-1 inline" />Excluir
                      </ActionButton>
                    </span>}
                  </div>
                  {(historico.get(l.id)?.length ?? 0) > 0 && (
                    <details className="mt-2 text-small">
                      <summary className="cursor-pointer text-muted hover:text-ink">Histórico do repasse ({historico.get(l.id)!.length})</summary>
                      <ol className="mt-1 space-y-0.5 pl-4">
                        {historico.get(l.id)!.map((h, i) => (
                          <li key={i} className={h.acao === "undone" ? "font-semibold text-ink" : "text-ink-2"}>
                            {quandoBR(h.quando)} · {h.quem} · {h.acao === "done" ? `marcou como repassado${h.data ? ` em ${dmy(h.data)}` : ""}` : `desfez o repasse${h.data ? ` de ${dmy(h.data)}` : ""}`}
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
          <Paginacao total={count ?? rows.length} pagina={pagina} href={href} />
        </>
      ) : (
        <Empty ilustracao={<Moeda size={120} />} title={`Nenhum levantamento ${repasse === "a_repassar" ? "a repassar" : repasse === "repassado" ? "repassado" : repasse === "desfeito" ? "com repasse desfeito" : "registrado"}.`}
          action={ctx.fin.baixar ? <Link href={href({ novo: "1" })} className="btn-ghost">Registrar alvará ou RPV</Link> : undefined}>
          {!repasse ? "Alvarás, RPVs e precatórios registrados aqui separam o honorário do que é do cliente." : null}
        </Empty>
      )}
    </div>
  );
}
