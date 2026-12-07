import { corrigirCaixaAlta } from "@/lib/texto-caixa";
import type { Metadata } from "next";
import Link from "@/components/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight, Paperclip, Trash2 } from "lucide-react";
import { hojeBR } from "@/lib/sync";
import { tryPixPayload } from "@/lib/pix";
import { PageHeader, Empty, SectionHeader, diaBR } from "@/components/app/bits";
import { Lupa, Moeda } from "@/components/illustrations";
import { segTrilho, SegLink } from "../processos/visual";
import { ActionButton } from "@/components/app/action";
import { contasVencidasQtd, finContext, fetchAllRows } from "@/components/app/financeiro/guard";
import { createAdminClient } from "@/lib/supabase/server";
import { FinNav, MiniGrafico, SemAcesso } from "@/components/app/financeiro/fin-nav";
import { EntryActions, UltimoRecibo, type EntryRowData } from "@/components/app/financeiro/entry-forms";
import { CobrancaButton } from "@/components/app/financeiro/cobranca-button";
import { RepasseButton } from "@/components/app/financeiro/process-forms";
import { ComprovanteUpload } from "@/components/app/financeiro/comprovante-upload";
import { PixDiretoAviso } from "@/components/app/financeiro/pix-aviso";
import { FinCombobox } from "@/components/app/financeiro/combobox";
import {
  CATEGORIA_DESPESA, CATEGORIA_FILTRO, CATEGORIAS_DESPESA_ATUAIS, METODO, QUEM_PAGOU, STATUS_TITULO, TIPO_LEVANTAMENTO, TIPO_RECEITA,
  addDaysISO, brl, mesExtenso, monthRange, montarMensagem, shiftMonth, situacaoTitulo, textoParcela, vencimentoRelativo,
} from "@/components/app/financeiro/money";
import { deleteExpenseAction, deleteLevantamentoAction, setExpensePaidAction, setRepasseAction, type FinOption } from "@/app/app/_actions/financeiro";
import { ContaPagarModal, DespesaModal, LevantamentoModal, NovoLancamentoModal } from "./_ui/modais";
import { ComprovanteLevantamentoUpload, DesfazerLevantamentoButton, MarcarPagaButton, VencimentoFiltro } from "./_ui/acoes";
import { ReceberComEncargos } from "./_ui/encargos";
import { AvisoMigracaoEncargos, AvisoReajustesPendentes, LinkMinhaParte } from "./_ui/avisos";
import { calcularEncargos } from "./_lib/encargos";
import { encargosDoTitulo, lerConfigFinanceira, lerContratosConfig } from "./_lib/dados";

export const metadata: Metadata = { title: "Financeiro" };

type SP = {
  tab?: string; aba?: string; relatorio?: string; mes?: string; m?: string; novo?: string; processo?: string; cliente?: string;
  situacao?: string; tipo?: string; de?: string; ate?: string; vence?: string; q?: string; pagina?: string; repasse?: string; categoria?: string; contrato?: string;
  reembolsar?: string; naopagas?: string;
};

/** ?aba= (endereços no formato de abas) → aba interna. Contratos, Relatórios e Configurações têm página própria. */
const ABA: Record<string, string> = { "visao-do-mes": "mes", mes: "mes", "a-receber": "receber", receber: "receber", "a-pagar": "pagar", pagar: "pagar", despesas: "despesas", levantamentos: "levantamentos" };
const VENCE = ["mes", "proximo_mes", "7dias", "intervalo"] as const;

const PAGE = 50;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dmy = (iso?: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—");
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);
/** "dezembro de 2026" → "Dezembro de 2026" (só a primeira letra; CSS capitalize deixaria "De"). */
const primeiraMaiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const titulos = (n: number) => (n === 1 ? "1 título" : `${n} títulos`);
const contas = (n: number) => (n === 1 ? "1 conta" : `${n} contas`);
/* Destinos dos indicadores clicáveis (as listas que explicam cada número). */
const IR = {
  receber: "/app/financeiro?tab=receber",
  receberVencidos: "/app/financeiro?tab=receber&situacao=vencidos",
  reembolsos: "/app/financeiro?tab=receber&tipo=reembolso",
  pagar: "/app/financeiro?tab=pagar",
  pagarVencidos: "/app/financeiro?tab=pagar&situacao=vencidos",
  aRepassar: "/app/financeiro?tab=levantamentos&repasse=a_repassar",
  despesasNaoPagas: "/app/financeiro?tab=despesas&naopagas=1",
};
/* No celular os indicadores ficam em duas colunas; o que sobra sozinho na última linha ocupa a linha toda. */
const KPI_SOBRA = "col-span-2 sm:col-span-1";

type Resumo = {
  a_receber: number; a_receber_qtd: number; vencido: number; vencido_qtd: number; a_pagar: number; a_pagar_vencido: number;
  previsto_mes: number; aberto_mes: number; recebido_mes: number; pago_mes: number; despesas_processo_mes: number;
  dinheiro_clientes: number; repasses_pendentes: number; reembolsos_abertos: number; despesas_nao_pagas: number; despesas_nao_pagas_qtd: number;
};
const RESUMO_ZERO: Resumo = {
  a_receber: 0, a_receber_qtd: 0, vencido: 0, vencido_qtd: 0, a_pagar: 0, a_pagar_vencido: 0, previsto_mes: 0, aberto_mes: 0,
  recebido_mes: 0, pago_mes: 0, despesas_processo_mes: 0, dinheiro_clientes: 0, repasses_pendentes: 0, reembolsos_abertos: 0,
  despesas_nao_pagas: 0, despesas_nao_pagas_qtd: 0,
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

/** Indicador: overline, valor grande em mono e uma linha de contexto. Com `href`, o cartão inteiro leva à lista que explica o número. */
function Kpi({ label, value, tone = "", sub, href, className = "" }: { label: string; value: number; tone?: string; sub?: string; href?: string; className?: string }) {
  const corpo = (
    <>
      <p className="eyebrow">{label}</p>
      <p className={`mono mt-2 text-[1.0625rem] leading-7 font-semibold tracking-[-0.02em] [overflow-wrap:anywhere] sm:mt-2.5 sm:text-[1.5rem] sm:leading-8 ${tone || "text-ink"}`}>{brl(value)}</p>
      {sub && <p className="mt-1 text-caption font-normal text-muted">{sub}</p>}
    </>
  );
  const cls = `card flex min-w-0 flex-col p-4 sm:p-5 ${className}`;
  if (!href) return <div className={cls}>{corpo}</div>;
  return <Link href={href} className={`${cls} transition-quick hover:bg-sunken focus-visible:outline-2 focus-visible:outline-brand`}>{corpo}</Link>;
}

/* Selo de situação no padrão das telas (cantos de 6px; vencido no tom crítico, parcial no tom "próximo"). */
const SITUACAO_CLS: Record<string, string> = {
  vencido: "border-deadline-critical-line bg-deadline-critical-bg text-deadline-critical",
  parcial: "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon",
  pago: "border-brand-100 bg-brand-50 text-brand-700",
};
/*
 * Listas no celular (abaixo de 640px): a mesma <table> vira uma pilha de cartões, sem rolagem lateral.
 * Cada linha é uma grade de 2 colunas (descrição | valor na 1ª faixa; o resto ocupa a largura toda) e o cabeçalho
 * fica só para leitor de tela. Os role="..." repetem a semântica de tabela, que o navegador descarta quando o
 * display muda. Do sm para cima nada muda: todas as classes são max-sm:.
 */
const T_TABELA = "data-table max-sm:block";
const T_LINHA = "max-sm:grid max-sm:h-auto max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-3 max-sm:gap-y-2 max-sm:border-b max-sm:border-line max-sm:p-4 max-sm:last:border-b-0";
const T_CEL = "max-sm:block max-sm:min-w-0 max-sm:border-0 max-sm:bg-transparent max-sm:p-0";
const T_DESC = `${T_CEL} max-sm:col-start-1 max-sm:row-start-1 max-sm:font-medium max-sm:[overflow-wrap:anywhere]`;
const T_VALOR = `${T_CEL} max-sm:col-start-2 max-sm:row-start-1`;
const T_LARGA = `${T_CEL} max-sm:col-span-2`;
/* Célula sem dado: no celular some só da vista. Continua na árvore de acessibilidade para não deslocar as colunas
   seguintes em relação ao cabeçalho (com display:none o leitor de tela anunciaria cada célula sob o título errado). */
const T_OCULTA = "max-sm:sr-only";
/* Ações da linha: no celular alinham à esquerda e todo botão, link ou rótulo de anexo tem 40px de toque. */
const T_ACOES = "flex flex-wrap items-center justify-end gap-1 max-sm:justify-start max-sm:gap-2 max-sm:pt-1 max-sm:[&>:is(button,a)]:min-h-10 max-sm:[&>:is(button,a)]:min-w-10 max-sm:[&>span>:is(button,label)]:min-h-10 max-sm:[&>span>:is(button,label)]:min-w-10 max-sm:[&>div>button]:min-h-10 max-sm:[&>span>div>button]:min-h-10";
const ROTULO_CEL = "font-sans text-caption font-normal text-muted sm:hidden";

function Situacao({ status, due, hoje }: { status: string; due: string | null; hoje: string }) {
  const s = situacaoTitulo(status, due, hoje);
  const st = STATUS_TITULO[s];
  return <span className={`badge rounded-md whitespace-nowrap ${SITUACAO_CLS[s] ?? st.cls}`}>{s === "parcial" && due && due < hoje ? "Parcial · vencido" : st.label}</span>;
}

export default async function Financeiro({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  // Endereços no formato de abas (?aba=contratos, ?aba=relatorios&relatorio=receipts…): levam à página certa.
  const abaPedida = sp.aba ?? sp.tab;
  if (abaPedida === "contratos") redirect(`/app/financeiro/contratos${sp.novo ? "?novo=1" : ""}`);
  if (abaPedida === "relatorios") redirect(`/app/financeiro/relatorios${sp.relatorio ? `?relatorio=${encodeURIComponent(sp.relatorio)}` : ""}`);
  if (abaPedida === "configuracoes") redirect("/app/financeiro/configuracoes");
  const ctx = await finContext();
  // Só "fin.despesas" (sem "fin.ver"): vê e lança as próprias despesas de processo, sem o resto do financeiro.
  if (!ctx.canFinance && ctx.fin.despesas) return <MinhasDespesas ctx={ctx} sp={sp} />;
  // Sem acesso ao financeiro: ainda pode ver a própria parte na divisão de honorários, se houver.
  if (!ctx.canFinance) return <><SemAcesso /><LinkMinhaParte officeId={ctx.office.id} userId={ctx.user.id} /></>;
  const { supabase, office } = ctx;

  const hoje = hojeBR();
  const mesAtual = hoje.slice(0, 7);
  const mesParam = sp.mes ?? sp.m;
  const mes = mesParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(mesParam) ? mesParam : mesAtual;
  const TABS = ["mes", "receber", "pagar", "despesas", "levantamentos"];
  // ?tab= ou ?aba=, com a chave interna (receber) ou o endereço de aba (a-receber)
  const tabPedida = abaPedida ? (TABS.includes(abaPedida) ? abaPedida : ABA[abaPedida]) : undefined;
  const tab = tabPedida ?? (sp.novo ? "receber" : "mes");
  const [ini, fim] = monthRange(mes);
  const pagina = Math.max(1, Math.min(1000, Number(sp.pagina) || 1));

  const { data: resumoRaw, error: resumoErr } = await supabase.rpc("fin_resumo", { p_office: office.id, p_hoje: hoje, p_ini: ini, p_fim: fim });
  const resumo: Resumo = { ...RESUMO_ZERO, ...((resumoRaw ?? {}) as Partial<Resumo>) };
  const semMigracao = !!resumoErr;
  // Quantidade de contas vencidas (selo da aba "A pagar" e apoio do indicador): só conta quando o resumo já acusa valor vencido.
  const aPagarVencidoQtd = resumo.a_pagar_vencido > 0 ? await contasVencidasQtd(ctx, hoje) : 0;

  // Processo pré-escolhido (?processo=) para os formulários e filtros
  let processoOpt: FinOption | null = null;
  if (sp.processo && UUID.test(sp.processo)) {
    const { data } = await supabase.from("processes").select("id, numero_mask, numero, classe, client_id, clients(name)").eq("id", sp.processo).eq("office_id", office.id).maybeSingle();
    if (data) {
      const p = data as { id: string; numero_mask: string | null; numero: string; classe: string | null; client_id: string | null; clients: { name: string } | { name: string }[] | null };
      const cl = one(p.clients);
      processoOpt = { id: p.id, label: p.numero_mask ?? p.numero, sub: [corrigirCaixaAlta(p.classe), cl?.name].filter(Boolean).join(" · ") || null, clientId: p.client_id, clientName: cl?.name ?? null };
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

  // Vencimento: períodos prontos; "intervalo" usa De/Até (links antigos só com de/ate também viram intervalo).
  const deOk = sp.de && ISO.test(sp.de) ? sp.de : undefined, ateOk = sp.ate && ISO.test(sp.ate) ? sp.ate : undefined;
  const vence = (VENCE as readonly string[]).includes(sp.vence ?? "") ? sp.vence! : (deOk || ateOk) && tab !== "despesas" ? "intervalo" : undefined;
  const baseParams: Record<string, string | undefined> = {
    tab, mes: tab === "mes" ? mes : undefined, processo: processoOpt?.id, cliente: clienteOpt?.id, contrato: contratoOpt?.id, situacao: sp.situacao, tipo: sp.tipo,
    vence, de: tab === "despesas" || vence === "intervalo" ? deOk : undefined, ate: tab === "despesas" || vence === "intervalo" ? ateOk : undefined, q: sp.q?.trim() || undefined,
    repasse: sp.repasse, categoria: sp.categoria, reembolsar: sp.reembolsar === "1" ? "1" : undefined, naopagas: sp.naopagas === "1" ? "1" : undefined,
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
      {!semMigracao && <AvisoMigracaoEncargos ctx={ctx} />}
      {!semMigracao && <AvisoReajustesPendentes ctx={ctx} />}
      <FinNav current={tab} badges={{ receber: resumo.vencido_qtd, pagar: aPagarVencidoQtd, levantamentos: resumo.repasses_pendentes }} />
      {tab === "mes" && <VisaoDoMes mes={mes} mesAtual={mesAtual} ini={ini} fim={fim} resumo={resumo} ctx={ctx} />}
      {(tab === "receber" || tab === "pagar") && (
        <Titulos kind={tab === "receber" ? "receita" : "despesa"} sp={sp} vence={vence ?? ""} hoje={hoje} pagina={pagina} ctx={ctx} href={href}
          processoOpt={processoOpt} clienteOpt={clienteOpt} contratoOpt={tab === "receber" ? contratoOpt : null} resumo={resumo} aPagarVencidoQtd={aPagarVencidoQtd} />
      )}
      {tab === "despesas" && <Despesas sp={sp} hoje={hoje} pagina={pagina} ctx={ctx} href={href} processoOpt={processoOpt} clienteOpt={clienteOpt} resumo={resumo} />}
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
  // received_cents (valor original + multa + juros − desconto) só existe com a migração dos encargos.
  const lerPags = (cols: string) => supabase.from("fin_payments").select(cols)
    .eq("office_id", office.id).eq("financial_entries.kind", "receita").gte("paid_on", ini).lte("paid_on", fim)
    .order("paid_on", { ascending: false }).limit(100);
  const PAG_COLS = "id, amount_cents, paid_on, method, financial_entries!inner(kind, description, clients(name))";
  const [{ data: serieRaw }, { data: venc }, { data: pags }] = await Promise.all([
    supabase.rpc("fin_serie", { p_office: office.id, p_ini: serieIni, p_fim: fim }),
    supabase.from("financial_entries").select("id, description, status, amount_cents, open_cents, due_date, clients(name)")
      .eq("office_id", office.id).eq("kind", "receita").neq("status", "cancelado").gte("due_date", ini).lte("due_date", fim)
      .order("due_date", { ascending: true }).limit(100),
    lerPags(`received_cents, ${PAG_COLS}`).then((r) => (r.error ? lerPags(PAG_COLS) : r)),
  ]);
  const porMes = new Map(((serieRaw ?? []) as { mes: string; entradas: number | string; saidas: number | string }[]).map((s) => [s.mes, s]));
  const serie = Array.from({ length: 6 }, (_, i) => {
    const m = shiftMonth(mes, i - 5);
    const s = porMes.get(m);
    return { mes: m, entradas: Number(s?.entradas ?? 0), saidas: Number(s?.saidas ?? 0) };
  });
  const saidas = resumo.pago_mes + resumo.despesas_processo_mes;
  const resultado = resumo.recebido_mes - saidas;
  // Mês sem nenhum lançamento (nada vence, entra ou sai): só o estado vazio, com o caminho para A receber.
  const mesVazio = !(venc ?? []).length && !(pags ?? []).length && !resumo.previsto_mes && !resumo.recebido_mes && !saidas && !serie.some((s) => s.mes === mes && (s.entradas || s.saidas));
  // Mesma lista do link "Ver todos em A receber": os títulos que vencem no mês em tela.
  const verNoReceber = mes === mesAtual ? "/app/financeiro?tab=receber&situacao=todos&vence=mes" : `/app/financeiro?tab=receber&situacao=todos&vence=intervalo&de=${ini}&ate=${fim}`;
  type V = { id: string; description: string; status: string; amount_cents: number; open_cents: number; due_date: string | null; clients: { name: string } | { name: string }[] | null };
  type P = { id: string; amount_cents: number; received_cents?: number | null; paid_on: string; method: string; financial_entries: { description: string; clients: { name: string } | { name: string }[] | null } | { description: string; clients: { name: string } | { name: string }[] | null }[] | null };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/app/financeiro?tab=mes&mes=${shiftMonth(mes, -1)}`} className="btn-ghost px-2" aria-label="Mês anterior"><ChevronLeft size={16} aria-hidden /></Link>
        <h2 className="min-w-44 text-center text-title-2 text-ink" aria-live="polite">{primeiraMaiuscula(mesExtenso(mes))}</h2>
        <Link href={`/app/financeiro?tab=mes&mes=${shiftMonth(mes, 1)}`} className="btn-ghost px-2" aria-label="Próximo mês"><ChevronRight size={16} aria-hidden /></Link>
        {mes !== mesAtual && <Link href="/app/financeiro?tab=mes" className="btn-link ml-2 text-sm">Ir para o mês atual</Link>}
        {/* key: campo não controlado; sem remontar, ficaria com o mês antigo ao navegar pelas setas */}
        <form key={mes} action="/financeiro" className="ml-auto flex gap-2">
          <input type="hidden" name="tab" value="mes" />
          <label className="sr-only" htmlFor="fin-mes">Escolher mês</label>
          <input id="fin-mes" type="month" name="mes" defaultValue={mes} className="input w-auto min-w-[13.5rem]" />
          <button className="btn-ghost">Ver</button>
        </form>
      </div>

      {mesVazio ? (
        <>
          <Empty ilustracao={<Moeda size={124} />} title="Nada lançado ainda."
            action={<>
              <Link href="/app/financeiro?tab=receber" className="btn-primary">Ver o a receber</Link>
              {ctx.fin.lancar && ctx.fin.contratos && <Link href="/app/financeiro/contratos?novo=1" className="btn-ghost">Criar contrato</Link>}
            </>}>
            Nenhum valor vence, entra ou sai em {mesExtenso(mes)}. Crie um contrato de honorários ou lance um valor a receber e o mês se monta sozinho.
          </Empty>
          {(resumo.a_receber > 0 || resumo.a_pagar > 0 || resumo.dinheiro_clientes > 0) && (
            <div className="app-escada grid grid-cols-2 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
              <Kpi href={IR.receber} label="Total a receber" value={resumo.a_receber} sub={titulos(resumo.a_receber_qtd)} />
              <Kpi href={resumo.vencido_qtd ? IR.receberVencidos : undefined} label="Vencido" value={resumo.vencido} tone={resumo.vencido ? "text-danger" : ""} sub={resumo.vencido_qtd ? titulos(resumo.vencido_qtd) : "Nada vencido"} />
              <Kpi href={resumo.repasses_pendentes ? IR.aRepassar : undefined} className={KPI_SOBRA} label="Dinheiro de clientes" value={resumo.dinheiro_clientes} tone={resumo.dinheiro_clientes ? "text-warn" : ""} sub="Levantado e ainda não repassado" />
            </div>
          )}
        </>
      ) : <>

      <div className="app-escada grid grid-cols-2 gap-3 xl:grid-cols-3 2xl:grid-cols-5 [&>*]:min-w-0">
        <Kpi label="Recebido no mês" value={resumo.recebido_mes} tone="text-brand-700" />
        <Kpi label="Previsto no mês" value={resumo.previsto_mes} sub={resumo.aberto_mes ? `${brl(resumo.aberto_mes)} ainda em aberto` : "Nada em aberto"} />
        <Kpi label="Saídas do mês" value={saidas} tone="text-danger" sub={`Contas ${brl(resumo.pago_mes)} · processos ${brl(resumo.despesas_processo_mes)}`} />
        <Kpi label="Resultado do mês" value={resultado} tone={resultado < 0 ? "text-danger" : ""} />
        <Kpi href={resumo.repasses_pendentes ? IR.aRepassar : undefined} className="col-span-2 xl:col-span-1" label="Dinheiro de clientes" value={resumo.dinheiro_clientes} tone={resumo.dinheiro_clientes ? "text-warn" : ""} sub="Levantado e ainda não repassado" />
      </div>

      <div className="grid gap-4 2xl:grid-cols-[minmax(0,22rem)_1fr]">
        <MiniGrafico serie={serie} atual={mes} />
        <div className="app-escada grid grid-cols-2 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
          <Kpi href={IR.receber} label="Total a receber" value={resumo.a_receber} sub={titulos(resumo.a_receber_qtd)} />
          <Kpi href={resumo.vencido_qtd ? IR.receberVencidos : undefined} label="Vencido" value={resumo.vencido} tone={resumo.vencido ? "text-danger" : ""} sub={resumo.vencido_qtd ? titulos(resumo.vencido_qtd) : "Nada vencido"} />
          <Kpi href={IR.pagar} className={KPI_SOBRA} label="Contas a pagar" value={resumo.a_pagar} sub={resumo.a_pagar_vencido ? `${brl(resumo.a_pagar_vencido)} vencido` : undefined} />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5" aria-labelledby="fin-venc">
          <h3 id="fin-venc" className="text-overline text-ink-2">Vencimentos do mês{(venc ?? []).length ? <span className="font-mono font-medium tracking-normal text-muted"> · {(venc ?? []).length === 100 ? "100+" : (venc ?? []).length}</span> : null}</h3>
          <p className="mb-3 mt-1 font-voice text-[1.0625rem] leading-6">O que deve entrar, dia a dia.</p>
          {(venc ?? []).length ? (
            <ul className="app-escada divide-y divide-line text-ui font-normal">
              {((venc ?? []) as V[]).map((v) => (
                <li key={v.id} className="flex min-h-11 flex-wrap items-center gap-2 py-2">
                  <span className="text-data w-12 shrink-0 text-muted">{dmy(v.due_date).slice(0, 5)}</span>
                  <span className="min-w-0 flex-1 truncate" title={`${v.description} · ${one(v.clients)?.name ?? "Sem cliente"}`}>{v.description}<span className="block text-small font-normal text-muted">{one(v.clients)?.name ?? "Sem cliente"}</span></span>
                  <Situacao status={v.status} due={v.due_date} hoje={hoje} />
                  <span className="text-data font-medium text-ink">{brl(v.status === "pago" ? v.amount_cents : v.open_cents)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="rounded-[14px] border border-dashed border-line px-4 py-4 text-small text-muted">Nada vence neste mês.{ctx.fin.lancar && <> <Link href="/app/financeiro?tab=receber&novo=1" className="btn-link">Lançar honorário</Link> ou <Link href="/app/financeiro/contratos?novo=1" className="btn-link">criar contrato</Link>.</>}</p>}
          {(venc ?? []).length === 100 && <p className="mt-2 text-small text-muted">Mostrando os 100 primeiros vencimentos do mês.</p>}
          <p className="mt-3 text-sm"><Link className="btn-link" href={verNoReceber}>Ver todos em A receber</Link></p>
        </section>
        <section className="card p-5" aria-labelledby="fin-receb">
          <h3 id="fin-receb" className="text-overline text-ink-2">Recebimentos do mês{(pags ?? []).length ? <span className="font-mono font-medium tracking-normal text-muted"> · {(pags ?? []).length === 100 ? "100+" : (pags ?? []).length}</span> : null}</h3>
          <p className="mb-3 mt-1 font-voice text-[1.0625rem] leading-6">O que já entrou, com recibo.</p>
          {(pags ?? []).length ? (
            <ul className="app-escada divide-y divide-line text-ui font-normal">
              {((pags ?? []) as unknown as P[]).map((p) => {
                const e = one(p.financial_entries);
                return (
                  <li key={p.id} className="flex min-h-11 flex-wrap items-center gap-2 py-2">
                    <span className="text-data w-12 shrink-0 text-muted">{dmy(p.paid_on).slice(0, 5)}</span>
                    <span className="min-w-0 flex-1 truncate" title={`${e?.description ?? "—"} · ${one(e?.clients)?.name ?? "Sem cliente"}`}>{e?.description ?? "—"}<span className="block text-small font-normal text-muted">{one(e?.clients)?.name ?? "Sem cliente"} · {METODO[p.method] ?? p.method}</span></span>
                    <Link href={`/app/financeiro/recibo/${p.id}`} className="btn-link text-small" target="_blank">Recibo</Link>
                    <span className="text-data font-medium text-brand-700">{brl(Number(p.received_cents ?? p.amount_cents))}</span>
                  </li>
                );
              })}
            </ul>
          ) : <p className="rounded-[14px] border border-dashed border-line px-4 py-4 text-small text-muted">Nenhum recebimento registrado neste mês.</p>}
          {(pags ?? []).length === 100 && <p className="mt-2 text-small text-muted">Mostrando os 100 recebimentos mais recentes. O relatório Recebimentos traz todos.</p>}
        </section>
      </div>
      </>}
    </div>
  );
}

/* =====================================================================
 * A receber / A pagar
 * ===================================================================== */

type Totais = { amount_cents: number; open_cents: number; paid_cents: number };

const SITUACOES = (kind: "receita" | "despesa"): [string, string][] => [
  ["abertos", "Em aberto"], ["avencer", "A vencer"], ["hoje", "Vencem hoje"], ["vencidos", "Vencidos"], ["parciais", "Parciais"],
  ["pagos", kind === "receita" ? "Recebidos" : "Pagos"], ["cancelados", "Cancelados"], ["todos", "Todos"],
];

/** Faixa de vencimento do filtro "Vencimento" (períodos prontos ou De/Até). */
function faixaVencimento(vence: string, hoje: string, de: string | null, ate: string | null): [string | null, string | null] {
  const mes = hoje.slice(0, 7);
  if (vence === "mes") return monthRange(mes);
  if (vence === "proximo_mes") return monthRange(shiftMonth(mes, 1));
  if (vence === "7dias") return [hoje, addDaysISO(hoje, 7)];
  if (vence === "intervalo") return [de, ate];
  return [null, null];
}

type FinSettingsRow = { pix_key: string | null; pix_name: string | null; pix_city: string | null; charge_message: string | null; charge_signature?: string | null };

/** Configurações para a cobrança (assinatura da mensagem só com a migração nova; sem ela, cai nas colunas antigas). */
async function settingsCobranca(ctx: Ctx): Promise<FinSettingsRow | null> {
  const q = (cols: string) => ctx.supabase.from("fin_settings").select(cols).eq("office_id", ctx.office.id).maybeSingle();
  const full = await q("pix_key, pix_name, pix_city, charge_message, charge_signature");
  if (!full.error) return (full.data as unknown as FinSettingsRow | null) ?? null;
  const basic = await q("pix_key, pix_name, pix_city, charge_message");
  return (basic.data as unknown as FinSettingsRow | null) ?? null;
}

async function Titulos({ kind, sp, vence, hoje, pagina, ctx, href, processoOpt, clienteOpt, contratoOpt, resumo, aPagarVencidoQtd }: {
  kind: "receita" | "despesa"; sp: SP; vence: string; hoje: string; pagina: number; ctx: Ctx; href: Href;
  processoOpt: FinOption | null; clienteOpt: FinOption | null; contratoOpt: FinOption | null; resumo: Resumo; aPagarVencidoQtd: number;
}) {
  const { supabase, office } = ctx;
  const situacoes = SITUACOES(kind);
  const situacao = sp.situacao === "recebidos" ? "pagos" : situacoes.some(([k]) => k === sp.situacao) ? sp.situacao! : "abertos";
  const deCampo = sp.de && ISO.test(sp.de) ? sp.de : null;
  const ateCampo = sp.ate && ISO.test(sp.ate) ? sp.ate : null;
  const [de, ate] = faixaVencimento(vence, hoje, deCampo, ateCampo);
  const q = (sp.q ?? "").replace(/[%_,()*\\"]/g, " ").trim().slice(0, 80);
  const tipo = kind === "receita" && sp.tipo && sp.tipo in TIPO_RECEITA ? sp.tipo : null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filtrar = (b: any) => {
    let x = b.eq("office_id", office.id).eq("kind", kind);
    if (situacao === "abertos") x = x.in("status", ["aberto", "parcial"]);
    else if (situacao === "vencidos") x = x.in("status", ["aberto", "parcial"]).lt("due_date", hoje);
    else if (situacao === "avencer") x = x.in("status", ["aberto", "parcial"]).or(`due_date.gt.${hoje},due_date.is.null`);
    else if (situacao === "hoje") x = x.in("status", ["aberto", "parcial"]).eq("due_date", hoje);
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
  const [{ data, count, error }, totals, settings] = await Promise.all([
    ordered.order("id").range(from, from + PAGE - 1),
    fetchAllRows<Totais>((a, b) =>
      filtrar(supabase.from("financial_entries").select("amount_cents, open_cents, paid_cents")).order("id").range(a, b), 20_000).catch(() => [] as Totais[]),
    kind === "receita" ? settingsCobranca(ctx) : Promise.resolve(null),
  ]);
  const rows = (data ?? []) as EntryDb[];
  // Página além do fim (o último item dela foi baixado ou excluído): volta para a primeira.
  if (pagina > 1 && rows.length === 0) redirect(href({ pagina: undefined }));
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
  const st = settings;
  // Multa e juros (migração 20261214000400_1): regra do contrato ou do escritório, para as parcelas vencidas desta página.
  const temAtrasado = kind === "receita" && rows.some((r) => r.open_cents > 0 && r.status !== "cancelado" && !!r.due_date && r.due_date < hoje);
  const cfgEncargos = temAtrasado ? await lerConfigFinanceira(supabase, office.id) : null;
  const contratosCfg = cfgEncargos?.disponivel
    ? await lerContratosConfig(supabase, office.id, rows.map((r) => r.contract_id ?? "").filter(Boolean))
    : new Map();
  const novoAberto = !!sp.novo;
  const filtrosAtivos = !!(processoOpt || clienteOpt || contratoOpt || tipo || vence || q || situacao !== "abertos");
  // Campos do filtro não são controlados: a chave remonta o formulário quando a URL muda (Limpar, paginação, links)
  const filtroKey = [kind, situacao, q, tipo, vence, deCampo, ateCampo, clienteOpt?.id, processoOpt?.id, contratoOpt?.id].join("|");
  // A lista em tela já é exatamente o destino do indicador? Então ele não vira link.
  const semOutrosFiltros = !(processoOpt || clienteOpt || contratoOpt || vence || q);
  const soVencidos = situacao === "vencidos" && !tipo && semOutrosFiltros;
  const soReembolsos = situacao === "abertos" && tipo === "reembolso" && semOutrosFiltros;
  const tabKey = kind === "receita" ? "receber" : "pagar";
  const defaultClient = clienteOpt ?? (processoOpt?.clientId ? { id: processoOpt.clientId, label: processoOpt.clientName ?? "" } : null);
  const botaoNovo = (cls: string, open = false) => kind === "receita"
    ? <NovoLancamentoModal triggerClass={cls} defaultOpen={open} hoje={hoje} podeBaixar={ctx.fin.baixar} defaultProcess={processoOpt} defaultClient={defaultClient} />
    : <ContaPagarModal triggerClass={cls} defaultOpen={open} hoje={hoje} podeBaixar={ctx.fin.baixar} />;

  return (
    <div className="space-y-4">
      {kind === "receita" ? (
        <div className="app-escada grid grid-cols-2 gap-3 xl:grid-cols-4 [&>*]:min-w-0">
          {/* O indicador da própria lista só vira link quando há filtro para tirar. */}
          <Kpi href={filtrosAtivos ? IR.receber : undefined} label="A receber" value={resumo.a_receber} sub={titulos(resumo.a_receber_qtd)} />
          <Kpi href={resumo.vencido_qtd && !soVencidos ? IR.receberVencidos : undefined} label="Vencido" value={resumo.vencido} tone={resumo.vencido ? "text-danger" : ""} sub={resumo.vencido_qtd ? titulos(resumo.vencido_qtd) : "Nada vencido"} />
          <Kpi href={resumo.reembolsos_abertos > 0 && !soReembolsos ? IR.reembolsos : undefined} label="Reembolsos em aberto" value={resumo.reembolsos_abertos} />
          <Kpi label="Recebido no mês" value={resumo.recebido_mes} tone="text-brand-700" />
        </div>
      ) : (
        <div className="app-escada grid grid-cols-2 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
          <Kpi href={filtrosAtivos ? IR.pagar : undefined} label="A pagar" value={resumo.a_pagar} />
          <Kpi href={resumo.a_pagar_vencido > 0 && !soVencidos ? IR.pagarVencidos : undefined} label="Vencido" value={resumo.a_pagar_vencido} tone={resumo.a_pagar_vencido ? "text-danger" : ""}
            sub={aPagarVencidoQtd ? contas(aPagarVencidoQtd) : resumo.a_pagar_vencido > 0 ? undefined : "Nada vencido"} />
          <Kpi className={KPI_SOBRA} label="Pago no mês" value={resumo.pago_mes} />
        </div>
      )}

      {kind === "receita" && <PixDiretoAviso configurado={!!st?.pix_key} />}
      <UltimoRecibo />

      {contratoOpt && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="badge rounded-md border-tag-sky-line bg-tag-sky text-tag-sky-ink">Parcelas do contrato: {contratoOpt.label}</span>
          <Link href={href({ contrato: undefined, pagina: undefined })} className="btn-link">Ver todos os títulos</Link>
        </p>
      )}
      {ctx.fin.lancar && (filtrosAtivos || rows.length > 0 || novoAberto) && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {kind === "receita" && <p className="hint mr-auto">Cobrança recorrente ou parcelada? <Link href="/app/financeiro/contratos?novo=1" className="btn-link">Crie um contrato</Link> e as parcelas aparecem aqui.</p>}
          {botaoNovo("btn-primary", novoAberto)}
        </div>
      )}
      <form key={filtroKey} action="/financeiro" className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-6 [&>*]:min-w-0" role="search" aria-label="Filtrar lançamentos">
        <input type="hidden" name="tab" value={tabKey} />
        {contratoOpt && <input type="hidden" name="contrato" value={contratoOpt.id} />}
        <label className="text-sm font-medium text-ink sm:col-span-2">Situação
          <select name="situacao" defaultValue={situacao} className="input mt-1">{situacoes.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <label className="text-sm font-medium text-ink sm:col-span-2">Descrição<input name="q" defaultValue={q} className="input mt-1" placeholder="Buscar…" /></label>
        {kind === "receita" ? (
          <label className="text-sm font-medium text-ink sm:col-span-2">Tipo
            <select name="tipo" defaultValue={tipo ?? ""} className="input mt-1"><option value="">Todos os tipos</option>{Object.entries(TIPO_RECEITA).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
        ) : <div className="hidden sm:col-span-2 sm:block" />}
        {kind === "receita" && (
          <>
            <div className="sm:col-span-3"><FinCombobox name="cliente" kind="clients" label="Cliente" defaultValue={clienteOpt} placeholder="Todos os clientes" /></div>
            <div className="sm:col-span-3"><FinCombobox name="processo" kind="processes" label="Processo" defaultValue={processoOpt} placeholder="Todos os processos" /></div>
          </>
        )}
        <VencimentoFiltro className="sm:col-span-4" vence={vence} de={deCampo} ate={ateCampo} />
        <div className="flex items-end gap-2 sm:col-span-2">
          <button className="btn-primary">Filtrar</button>
          {filtrosAtivos && <Link href={`/app/financeiro?tab=${tabKey}`} className="btn-ghost">Limpar</Link>}
        </div>
      </form>

      {error ? <Empty ilustracao={<Moeda size={112} />} title="A lista não carregou.">Não foi possível carregar os lançamentos. Recarregue a página.</Empty> : rows.length ? (
        <>
          <SectionHeader title={kind === "receita" ? "Títulos a receber" : "Contas a pagar"} count={total} className="mb-1!" />
          <p className="text-small text-muted" aria-live="polite">
            {total} {total === 1 ? "título" : "títulos"} · valor <span className="mono">{brl(somaValor)}</span> · {kind === "receita" ? "recebido" : "pago"} <span className="mono">{brl(somaPago)}</span> · <strong className="font-semibold text-ink">em aberto <span className="mono">{brl(somaAberto)}</span></strong>
          </p>
          <div className="card relative max-w-full overflow-x-auto">
            <table className={T_TABELA} role="table">
              <caption className="sr-only">{kind === "receita" ? "Títulos a receber" : "Contas a pagar"}</caption>
              <thead className="max-sm:sr-only" role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader" className="px-3 py-2.5">Descrição</th>
                  {kind === "receita" && <th scope="col" role="columnheader" className="px-3 py-2.5">Cliente / processo</th>}
                  <th scope="col" role="columnheader" className="px-3 py-2.5">Vencimento</th>
                  <th scope="col" role="columnheader" className="px-3 py-2.5">Situação</th>
                  <th scope="col" role="columnheader" className="px-3 py-2.5 text-right">Valor</th>
                  <th scope="col" role="columnheader" className="px-3 py-2.5"><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody className="max-sm:block" role="rowgroup">
                {rows.map((e) => {
                  const cl = one(e.clients), pr = one(e.processes);
                  const emAberto = e.status === "aberto" || e.status === "parcial";
                  const late = emAberto && !!e.due_date && e.due_date < hoje;
                  const relativo = emAberto ? vencimentoRelativo(e.due_date, hoje) : null;
                  // Recibo direto na linha: o do recebimento mais recente (os demais ficam no detalhe). No mesmo dia, desempata pelo número do recibo.
                  const pagamentos = paysBy.get(e.id) ?? [];
                  const ultimoPag = kind === "receita" && pagamentos.length
                    ? pagamentos.reduce((a, b) => (b.paid_on > a.paid_on || (b.paid_on === a.paid_on && (b.receipt_no ?? 0) >= (a.receipt_no ?? 0)) ? b : a))
                    : null;
                  const rowData: EntryRowData = {
                    id: e.id, kind: e.kind, status: e.status, description: e.description, amount_cents: e.amount_cents, paid_cents: e.paid_cents,
                    open_cents: e.open_cents, due_date: e.due_date, category: e.category, tipo: e.tipo, notes: e.notes,
                    client: cl ? { id: cl.id, label: cl.name } : null, process: pr ? { id: pr.id, label: pr.numero_mask ?? pr.numero } : null,
                    fromLevantamento: !!e.levantamento_id, payments: pagamentos,
                  };
                  const podeCobrar = kind === "receita" && e.open_cents > 0 && ctx.fin.baixar;
                  // Parcela vencida a receber: o "Receber" abre o formulário com multa e juros calculados.
                  const regraAtraso = kind === "receita" && late && e.status !== "cancelado" && cfgEncargos?.disponivel
                    ? encargosDoTitulo(cfgEncargos, e.contract_id ? contratosCfg.get(e.contract_id) : null) : null;
                  const encargosHoje = regraAtraso && (regraAtraso.multaPct > 0 || regraAtraso.jurosMesPct > 0)
                    ? calcularEncargos({ principalCents: e.open_cents, vencimento: e.due_date, pagamento: hoje, regra: regraAtraso }) : null;
                  const pix = podeCobrar && st?.pix_key
                    ? tryPixPayload({ key: st.pix_key, name: st.pix_name ?? office.name, city: st.pix_city ?? office.city ?? "", amountCents: e.open_cents, txid: e.id.replace(/-/g, "").slice(0, 25) })
                    : null;
                  return (
                    <tr key={e.id} role="row" className={`h-11 ${T_LINHA} ${e.status === "cancelado" ? "text-muted" : ""}`}>
                      <td role="cell" className={`p-3 align-top ${T_DESC}`}>
                        <span className={e.status === "cancelado" ? "line-through" : "text-ink"}>{e.description}</span>
                        <span className="block text-small font-normal text-muted">
                          {[kind === "receita" ? TIPO_RECEITA[e.tipo ?? ""] : e.category, e.contract_id ? "contrato" : null, e.last_contact_at ? `cobrado ${dmy(diaBR(e.last_contact_at))}` : null].filter(Boolean).join(" · ")}
                        </span>
                      </td>
                      {kind === "receita" && (
                        <td role="cell" className={`p-3 align-top ${T_LARGA} ${cl || pr ? "" : T_OCULTA}`}>
                          {cl ? <Link href={`/app/clientes/${cl.id}`} className="btn-link">{cl.name}</Link> : <span className="text-muted">—</span>}
                          {pr && <Link href={`/app/processos/${pr.id}`} className="mono block text-small font-normal text-muted hover:text-ink">{pr.numero_mask ?? pr.numero}</Link>}
                        </td>
                      )}
                      <td role="cell" className={`text-data whitespace-nowrap p-3 align-top ${T_CEL} max-sm:whitespace-normal ${late ? "font-semibold text-danger" : ""}`}>
                        <span className={ROTULO_CEL}>Vencimento </span>{dmy(e.due_date)}
                        {relativo && <span className={`block font-sans text-caption font-normal ${late ? "text-danger" : "text-muted"}`}>{relativo}</span>}
                        {e.paid_at && <span className="block text-caption font-normal text-muted">{kind === "receita" ? "recebido" : "pago"} {dmy(e.paid_at)}</span>}
                      </td>
                      <td role="cell" className={`p-3 align-top ${T_CEL} max-sm:justify-self-end`}><Situacao status={e.status} due={e.due_date} hoje={hoje} /></td>
                      <td role="cell" className={`text-data whitespace-nowrap p-3 text-right align-top font-medium ${T_VALOR}`}>
                        {brl(e.amount_cents)}
                        {e.status === "parcial" && <span className="block text-small font-normal text-muted">falta {brl(e.open_cents)}</span>}
                        {encargosHoje && encargosHoje.totalCents > e.open_cents && (
                          <span className="block text-small font-normal text-danger" title={encargosHoje.memoria.join(" ")}><span className="max-sm:block max-sm:font-sans">com encargos hoje</span> {brl(encargosHoje.totalCents)}</span>
                        )}
                      </td>
                      <td role="cell" className={`p-3 align-top ${T_LARGA}`}>
                        <div className={T_ACOES}>
                          {podeCobrar && (
                            <CobrancaButton entryId={e.id} clientName={cl?.name ?? null} phone={cl?.phone ?? null} email={cl?.email ?? null}
                              subject={`Pagamento: ${e.description}`}
                              lastContact={e.last_contact_at ? dmy(diaBR(e.last_contact_at)) : null}
                              settingsHref={ctx.fin.configurar ? "/app/financeiro/configuracoes" : null}
                              pix={pix}
                              message={montarMensagem(st?.charge_message, {
                                cliente: cl?.name?.split(" ")[0] ?? "tudo bem",
                                valor: brl(e.open_cents),
                                vencimento: e.due_date ? dmy(e.due_date) : "a combinar",
                                descricao: e.description,
                                parcela: textoParcela(e.installment_no, e.installments_total),
                                pix: pix ?? "",
                                escritorio: office.name,
                                assinatura: st?.charge_signature ?? "",
                              })} />
                          )}
                          {ultimoPag && (
                            <Link href={`/app/financeiro/recibo/${ultimoPag.id}`} target="_blank" className="btn-ghost px-2 py-1 text-xs max-sm:min-h-10"
                              title={pagamentos.length > 1 ? `Recibo do recebimento mais recente (${dmy(ultimoPag.paid_on)}). Os outros ficam em Detalhes.` : undefined}>
                              {pagamentos.length > 1 ? "Último recibo" : "Recibo"}<span className="sr-only"> de {e.description}</span>
                            </Link>
                          )}
                          {regraAtraso && encargosHoje && ctx.fin.baixar ? (
                            <>
                              <ReceberComEncargos e={{ id: e.id, description: e.description, open_cents: e.open_cents, paid_cents: e.paid_cents, due_date: e.due_date }} hoje={hoje} regra={regraAtraso} />
                              {/* O "Receber" simples (1º botão de EntryActions) dá lugar ao de cima; o detalhe (lápis) continua igual,
                                  com o histórico de pagamentos, o desfazer e a baixa sem encargos. */}
                              <span className="contents [&>div>button:first-child]:hidden"><EntryActions e={rowData} hoje={hoje} fin={ctx.fin} /></span>
                            </>
                          ) : <EntryActions e={rowData} hoje={hoje} fin={ctx.fin} />}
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
        <Empty ilustracao={<Lupa size={112} />} title="Nada com esses filtros."
          action={<Link href={`/app/financeiro?tab=${tabKey}`} className="btn-ghost">Limpar filtros</Link>}>
          Tente outra situação ou amplie o período de vencimento.
        </Empty>
      ) : (
        <Empty ilustracao={<Moeda size={124} />} title={kind === "receita" ? "Nada a receber em aberto." : "Nenhuma conta a pagar em aberto."}
          action={ctx.fin.lancar && !novoAberto ? <>
            {botaoNovo("btn-primary")}
            {kind === "receita" && <Link href="/app/financeiro/contratos?novo=1" className="btn-ghost">Criar contrato</Link>}
          </> : undefined}>
          {kind === "receita" ? "Honorários, parcelas de contrato, custas e reembolsos aparecem aqui, com o vencimento, até serem pagos." : "Aluguel, assinaturas e outras contas do escritório aparecem aqui até serem pagas."}
        </Empty>
      )}
    </div>
  );
}

/* =====================================================================
 * Despesas de processos
 * ===================================================================== */

async function Despesas({ sp, hoje, pagina, ctx, href, processoOpt, clienteOpt, resumo }: {
  sp: SP; hoje: string; pagina: number; ctx: Ctx; href: Href; processoOpt: FinOption | null; clienteOpt: FinOption | null; resumo: Resumo;
}) {
  const { supabase, office } = ctx;
  const de = sp.de && ISO.test(sp.de) ? sp.de : null;
  const ate = sp.ate && ISO.test(sp.ate) ? sp.ate : null;
  const categoria = sp.categoria && sp.categoria in CATEGORIA_DESPESA ? sp.categoria : null;
  const aReembolsar = sp.reembolsar === "1";
  const naoPagas = sp.naopagas === "1";
  // Colunas de vencimento/pagamento (migração 20261210000700_1); sem elas, a lista sai como antes e o chip "Não pagas" some.
  const BASE = "id, description, category, amount_cents, spent_on, paid_by, reimbursable, receipt_path, receipt_name, process_id, client_id, created_by, processes(id, numero_mask, numero), clients(name)";
  const consulta = (novas: boolean) => {
    const reemb = aReembolsar ? ", financial_entries!inner(open_cents)" : "";
    let qb = supabase.from("fin_expenses").select(`${BASE}${novas ? ", due_date, paid_on" : ""}${reemb}`, { count: "exact" }).eq("office_id", office.id);
    if (processoOpt) qb = qb.eq("process_id", processoOpt.id);
    if (clienteOpt) qb = qb.eq("client_id", clienteOpt.id);
    if (categoria) qb = qb.in("category", CATEGORIA_FILTRO[categoria] ?? [categoria]);
    if (de) qb = qb.gte("spent_on", de);
    if (ate) qb = qb.lte("spent_on", ate);
    if (aReembolsar) qb = qb.gt("financial_entries.open_cents", 0);
    if (naoPagas && novas) qb = qb.is("paid_on", null).neq("paid_by", "cliente");
    const from = (pagina - 1) * PAGE;
    return qb.order("spent_on", { ascending: false }).order("id").range(from, from + PAGE - 1);
  };
  let res = await consulta(true);
  const temPagamento = !res.error;
  if (res.error) res = await consulta(false);
  const { data, count, error } = res;
  type X = {
    id: string; description: string; category: string; amount_cents: number; spent_on: string; paid_by: string; reimbursable: boolean;
    receipt_path: string | null; receipt_name: string | null; process_id: string | null; due_date?: string | null; paid_on?: string | null;
    created_by?: string | null;
    processes: { id: string; numero_mask: string | null; numero: string } | { id: string; numero_mask: string | null; numero: string }[] | null;
    clients: { name: string } | { name: string }[] | null;
  };
  const rows = (data ?? []) as unknown as X[];
  if (pagina > 1 && rows.length === 0) redirect(href({ pagina: undefined }));
  const ids = rows.map((r) => r.id);
  const { data: reemb } = ids.length
    ? await supabase.from("financial_entries").select("expense_id, status, open_cents").eq("office_id", office.id).in("expense_id", ids)
    : { data: [] };
  const rBy = new Map(((reemb ?? []) as { expense_id: string; status: string; open_cents: number }[]).map((r) => [r.expense_id, r]));
  const filtros = !!(processoOpt || clienteOpt || categoria || de || ate || aReembolsar || naoPagas);
  const chip = (ativo: boolean) => `inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-small font-medium transition-quick ${ativo ? "border-primary bg-primary text-on-primary" : "border-line bg-canvas text-ink-2 hover:bg-sheet hover:text-ink"}`;
  const novo = ctx.fin.despesas
    ? (cls: string, open = false) => <DespesaModal triggerClass={cls} defaultOpen={open} hoje={hoje} defaultProcess={processoOpt} reembolsoPadrao={addDaysISO(hoje, 10)} podeReembolso={ctx.fin.lancar} />
    : null;

  return (
    <div className="space-y-4">
      {(resumo.reembolsos_abertos > 0 || resumo.despesas_nao_pagas > 0) && (
        <div className="app-escada grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
          <Kpi href={resumo.reembolsos_abertos > 0 ? IR.reembolsos : undefined} label="Reembolsos a receber" value={resumo.reembolsos_abertos} sub="O que o escritório adiantou e o cliente ainda deve" />
          {temPagamento && <Kpi href={resumo.despesas_nao_pagas_qtd && !naoPagas ? IR.despesasNaoPagas : undefined} label="Despesas não pagas" value={resumo.despesas_nao_pagas} tone={resumo.despesas_nao_pagas ? "text-warn" : ""}
            sub={resumo.despesas_nao_pagas_qtd ? `${resumo.despesas_nao_pagas_qtd} ${resumo.despesas_nao_pagas_qtd === 1 ? "despesa" : "despesas"}` : "Tudo pago"} />}
        </div>
      )}
      <form key={[processoOpt?.id, clienteOpt?.id, categoria, de, ate, aReembolsar, naoPagas].join("|")} action="/financeiro" className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-6 [&>*]:min-w-0" role="search" aria-label="Filtrar despesas">
        <input type="hidden" name="tab" value="despesas" />
        {aReembolsar && <input type="hidden" name="reembolsar" value="1" />}
        {naoPagas && <input type="hidden" name="naopagas" value="1" />}
        <label className="text-sm font-medium text-ink sm:col-span-2">Categoria
          <select name="categoria" defaultValue={categoria ?? ""} className="input mt-1"><option value="">Todas as categorias</option>{CATEGORIAS_DESPESA_ATUAIS.map((k) => <option key={k} value={k}>{CATEGORIA_DESPESA[k]}</option>)}</select>
        </label>
        <div className="sm:col-span-2"><FinCombobox name="processo" kind="processes" label="Processo" defaultValue={processoOpt} placeholder="Todos os processos" /></div>
        <div className="sm:col-span-2"><FinCombobox name="cliente" kind="clients" label="Cliente" defaultValue={clienteOpt} placeholder="Todos os clientes" /></div>
        <label className="text-sm font-medium text-ink sm:col-span-2">De<input name="de" type="date" defaultValue={de ?? ""} className="input mt-1" /></label>
        <label className="text-sm font-medium text-ink sm:col-span-2">Até<input name="ate" type="date" defaultValue={ate ?? ""} className="input mt-1" /></label>
        <div className="flex items-end gap-2 sm:col-span-2">
          <button className="btn-primary">Filtrar</button>
          {filtros && <Link href="/app/financeiro?tab=despesas" className="btn-ghost">Limpar</Link>}
        </div>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <Link href={href({ reembolsar: aReembolsar ? undefined : "1", pagina: undefined })} aria-pressed={aReembolsar} className={chip(aReembolsar)}>A reembolsar</Link>
        {temPagamento && <Link href={href({ naopagas: naoPagas ? undefined : "1", pagina: undefined })} aria-pressed={naoPagas} className={chip(naoPagas)}>Não pagas</Link>}
        {novo && (filtros || rows.length > 0 || !!sp.novo) && <span className="ml-auto">{novo("btn-primary", !!sp.novo)}</span>}
      </div>
      {error ? <Empty ilustracao={<Moeda size={112} />} title="A lista não carregou.">Não foi possível carregar as despesas.</Empty> : rows.length ? (
        <>
          <div className="card relative max-w-full overflow-x-auto">
            <table className={T_TABELA} role="table">
              <caption className="sr-only">Despesas de processos</caption>
              <thead className="max-sm:sr-only" role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">Despesa</th><th scope="col" role="columnheader">Processo</th><th scope="col" role="columnheader">Data</th>
                  {temPagamento && <th scope="col" role="columnheader">Pagamento</th>}
                  <th scope="col" role="columnheader">Reembolso</th><th scope="col" role="columnheader" className="text-right">Valor</th><th scope="col" role="columnheader"><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody className="max-sm:block" role="rowgroup">
                {rows.map((x) => {
                  const pr = one(x.processes), cl = one(x.clients), r = rBy.get(x.id);
                  const naoPaga = temPagamento && !x.paid_on && x.paid_by !== "cliente";
                  const vencida = naoPaga && !!x.due_date && x.due_date < hoje;
                  // "fin.lancar" mexe em todas; só "fin.despesas", nas que a própria pessoa lançou (igual ao servidor).
                  const podeMexer = ctx.fin.lancar || (ctx.fin.despesas && x.created_by === ctx.user.id);
                  return (
                    <tr key={x.id} role="row" className={`h-11 ${T_LINHA}`}>
                      <td role="cell" className={`align-top ${T_DESC}`}>{x.description}<span className="block text-small font-normal text-muted">{CATEGORIA_DESPESA[x.category] ?? x.category} · {x.paid_by === "cliente" ? "cliente pagou direto" : `${(QUEM_PAGOU[x.paid_by] ?? x.paid_by).toLowerCase()} adiantou`}</span></td>
                      <td role="cell" className={`align-top ${T_LARGA} ${pr || cl ? "" : T_OCULTA}`}>
                        {pr ? <Link href={`/app/processos/${pr.id}`} className="mono btn-link">{pr.numero_mask ?? pr.numero}</Link> : <span className="text-muted">—</span>}
                        {cl && <span className="block text-small font-normal text-muted">{cl.name}</span>}
                      </td>
                      <td role="cell" className={`text-data whitespace-nowrap align-top ${T_LARGA}`}><span className={ROTULO_CEL}>Data </span>{dmy(x.spent_on)}</td>
                      {temPagamento && (
                        <td role="cell" className={`align-top ${T_LARGA} ${x.paid_by === "cliente" ? T_OCULTA : ""}`}>
                          {x.paid_by === "cliente" ? <span className="text-small text-muted">—</span>
                            : x.paid_on ? <span className="text-small text-ink-2">Paga em <span className="text-data">{dmy(x.paid_on)}</span></span>
                              : <span className={`badge rounded-md ${vencida ? "border-deadline-critical-line bg-deadline-critical-bg text-deadline-critical" : "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon"}`}>
                                Não paga{x.due_date ? ` · vence ${dmy(x.due_date).slice(0, 5)}` : ""}
                              </span>}
                        </td>
                      )}
                      <td role="cell" className={`align-top ${T_LARGA}`}>
                        {r ? <span className={`badge ${STATUS_TITULO[situacaoTitulo(r.status, null, hoje)].cls}`}>{r.status === "pago" ? "Reembolsado" : r.status === "cancelado" ? "Cancelado" : `A reembolsar ${brl(r.open_cents)}`}</span>
                          : <span className="text-small text-muted">{x.paid_by === "cliente" ? "Pago pelo cliente" : "Sem reembolso"}</span>}
                      </td>
                      <td role="cell" className={`text-data whitespace-nowrap text-right align-top font-medium ${T_VALOR}`}>{brl(x.amount_cents)}</td>
                      <td role="cell" className={`align-top ${T_LARGA}`}>
                        <div className={T_ACOES}>
                          {naoPaga && podeMexer && <MarcarPagaButton id={x.id} hoje={hoje} />}
                          {temPagamento && x.paid_on && x.paid_by !== "cliente" && podeMexer && (
                            <ActionButton action={setExpensePaidAction.bind(null, x.id, null)} className="btn-ghost px-2 py-1 text-small" title="Voltar para não paga"
                              confirm="Marcar esta despesa como não paga? Ela sai das saídas do mês.">Desmarcar</ActionButton>
                          )}
                          {x.receipt_path
                            ? <a href={`/api/financeiro/comprovante?despesa=${x.id}`} target="_blank" rel="noopener" className="btn-ghost px-2 py-1 text-small" title={x.receipt_name ?? "Comprovante"}><Paperclip size={12} aria-hidden className="mr-1 inline" />Comprovante</a>
                            : podeMexer ? <ComprovanteUpload expenseId={x.id} /> : null}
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
        <Empty ilustracao={filtros ? <Lupa size={112} /> : <Moeda size={124} />} title={filtros ? "Nada com esses filtros." : "Nenhuma despesa lançada."}
          action={filtros ? <Link href="/app/financeiro?tab=despesas" className="btn-ghost">Limpar filtros</Link> : novo && !sp.novo ? novo("btn-primary") : undefined}>
          {!filtros ? "Custas, cópias, diligências e perícias lançadas aqui ficam no processo, e o que o escritório adiantou pode virar reembolso para o cliente." : null}
        </Empty>
      )}
    </div>
  );
}

/* =====================================================================
 * Só "fin.despesas": as próprias despesas de processo (sem títulos, levantamentos nem totais do escritório)
 * ===================================================================== */

async function MinhasDespesas({ ctx, sp }: { ctx: Ctx; sp: SP }) {
  const { supabase, office } = ctx;
  const hoje = hojeBR();
  let processoOpt: FinOption | null = null;
  if (sp.processo && UUID.test(sp.processo)) {
    const { data } = await supabase.from("processes").select("id, numero_mask, numero, classe, client_id, clients(name)").eq("id", sp.processo).eq("office_id", office.id).maybeSingle();
    if (data) {
      const p = data as { id: string; numero_mask: string | null; numero: string; classe: string | null; client_id: string | null; clients: { name: string } | { name: string }[] | null };
      const cl = one(p.clients);
      processoOpt = { id: p.id, label: p.numero_mask ?? p.numero, sub: [corrigirCaixaAlta(p.classe), cl?.name].filter(Boolean).join(" · ") || null, clientId: p.client_id, clientName: cl?.name ?? null };
    }
  }
  const BASE = "id, description, category, amount_cents, spent_on, paid_by, receipt_path, receipt_name, processes(id, numero_mask, numero)";
  const consulta = (novas: boolean) => {
    let qb = supabase.from("fin_expenses").select(`${BASE}${novas ? ", paid_on" : ""}`).eq("office_id", office.id).eq("created_by", ctx.user.id);
    if (processoOpt) qb = qb.eq("process_id", processoOpt.id);
    return qb.order("spent_on", { ascending: false }).order("id").limit(100);
  };
  let res = await consulta(true);
  const temPagamento = !res.error;
  if (res.error) res = await consulta(false);
  type X = {
    id: string; description: string; category: string; amount_cents: number; spent_on: string; paid_by: string;
    receipt_path: string | null; receipt_name: string | null; paid_on?: string | null;
    processes: { id: string; numero_mask: string | null; numero: string } | { id: string; numero_mask: string | null; numero: string }[] | null;
  };
  const rows = (res.data ?? []) as unknown as X[];
  const novo = (cls: string, open = false) => (
    <DespesaModal triggerClass={cls} defaultOpen={open} hoje={hoje} defaultProcess={processoOpt} reembolsoPadrao={addDaysISO(hoje, 10)} podeReembolso={false} />
  );

  return (
    <>
      <PageHeader title="Despesas dos processos"
        sub={<>Custas, cópias e diligências que você lançou. <span className="font-voice">O restante do financeiro fica com quem cuida dele no escritório.</span></>}>
        <span className="ml-auto">{novo("btn-primary", !!sp.novo)}</span>
      </PageHeader>
      {processoOpt && (
        <p className="mb-4 text-small text-ink-2">
          Processo <span className="mono">{processoOpt.label}</span> · <Link href="/app/financeiro?tab=despesas" className="btn-link">Ver todas as suas despesas</Link>
        </p>
      )}
      {res.error ? <Empty ilustracao={<Moeda size={112} />} title="A lista não carregou.">Não foi possível carregar as despesas.</Empty> : rows.length ? (
        <div className="card relative max-w-full overflow-x-auto">
          <table className={T_TABELA} role="table">
            <caption className="sr-only">Suas despesas de processos</caption>
            <thead className="max-sm:sr-only" role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Despesa</th><th scope="col" role="columnheader">Processo</th><th scope="col" role="columnheader">Data</th>
                {temPagamento && <th scope="col" role="columnheader">Pagamento</th>}
                <th scope="col" role="columnheader" className="text-right">Valor</th><th scope="col" role="columnheader"><span className="sr-only">Ações</span></th>
              </tr>
            </thead>
            <tbody className="max-sm:block" role="rowgroup">
              {rows.map((x) => {
                const pr = one(x.processes);
                const naoPaga = temPagamento && !x.paid_on && x.paid_by !== "cliente";
                return (
                  <tr key={x.id} role="row" className={`h-11 ${T_LINHA}`}>
                    <td role="cell" className={`align-top ${T_DESC}`}>{x.description}<span className="block text-small font-normal text-muted">{CATEGORIA_DESPESA[x.category] ?? x.category} · {x.paid_by === "cliente" ? "cliente pagou direto" : `${(QUEM_PAGOU[x.paid_by] ?? x.paid_by).toLowerCase()} adiantou`}</span></td>
                    <td role="cell" className={`align-top ${T_LARGA} ${pr ? "" : T_OCULTA}`}>{pr ? <Link href={`/app/processos/${pr.id}`} className="mono btn-link">{pr.numero_mask ?? pr.numero}</Link> : <span className="text-muted">—</span>}</td>
                    <td role="cell" className={`text-data whitespace-nowrap align-top ${T_LARGA}`}><span className={ROTULO_CEL}>Data </span>{dmy(x.spent_on)}</td>
                    {temPagamento && (
                      <td role="cell" className={`align-top ${T_LARGA} ${x.paid_by === "cliente" ? T_OCULTA : ""}`}>
                        {x.paid_by === "cliente" ? <span className="text-small text-muted">—</span>
                          : x.paid_on ? <span className="text-small text-ink-2">Paga em <span className="text-data">{dmy(x.paid_on)}</span></span>
                            : <span className="badge rounded-md border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon">Não paga</span>}
                      </td>
                    )}
                    <td role="cell" className={`text-data whitespace-nowrap text-right align-top font-medium ${T_VALOR}`}>{brl(x.amount_cents)}</td>
                    <td role="cell" className={`align-top ${T_LARGA}`}>
                      <div className={T_ACOES}>
                        {naoPaga && <MarcarPagaButton id={x.id} hoje={hoje} />}
                        {x.receipt_path
                          ? <a href={`/api/financeiro/comprovante?despesa=${x.id}`} target="_blank" rel="noopener" className="btn-ghost px-2 py-1 text-small" title={x.receipt_name ?? "Comprovante"}><Paperclip size={12} aria-hidden className="mr-1 inline" />Comprovante</a>
                          : <ComprovanteUpload expenseId={x.id} />}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty ilustracao={<Moeda size={124} />} title="Nenhuma despesa lançada por você." action={sp.novo ? undefined : novo("btn-primary")}>
          Custas, cópias, diligências e perícias lançadas aqui ficam no processo, com o comprovante.
        </Empty>
      )}
    </>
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
  // Nível 2: + comprovante e levantamento desfeito (migração 20261210000700_1). Nível 1: + repasse desfeito (20261208000600_1).
  const consulta = (nivel: 0 | 1 | 2) => {
    const cols = nivel === 2 ? `${BASE_COLS}, transfer_undone_at, transfer_undone_by, receipt_path, receipt_name, undone_at, undone_by, undo_reason`
      : nivel === 1 ? `${BASE_COLS}, transfer_undone_at, transfer_undone_by` : BASE_COLS;
    let qb = supabase.from("fin_levantamentos").select(cols, { count: "exact" }).eq("office_id", office.id);
    if (processoOpt) qb = qb.eq("process_id", processoOpt.id);
    if (repasse === "desfeito") {
      qb = nivel === 2 ? qb.or("transfer_status.eq.desfeito,and(transfer_status.eq.a_repassar,transfer_undone_at.not.is.null)")
        : qb.eq("transfer_status", "a_repassar").not("transfer_undone_at", "is", null);
    } else if (repasse) qb = qb.eq("transfer_status", repasse);
    const from = (pagina - 1) * PAGE;
    return qb.order("received_on", { ascending: false }).order("id").range(from, from + PAGE - 1);
  };
  let res = await consulta(2);
  const temLevDesfeito = !res.error;
  if (res.error) res = await consulta(1);
  const temDesfeito = !res.error;
  if (res.error && repasse !== "desfeito") res = await consulta(0);
  const { data, count, error } = res;
  type L = {
    id: string; kind: string; received_on: string; gross_cents: number; fee_cents: number; expenses_cents: number; client_cents: number;
    transfer_status: string; transferred_on: string | null; transfer_method: string | null; notes: string | null;
    transfer_undone_at?: string | null; transfer_undone_by?: string | null;
    receipt_path?: string | null; receipt_name?: string | null; undone_at?: string | null; undone_by?: string | null; undo_reason?: string | null;
    processes: { id: string; numero_mask: string | null; numero: string } | { id: string; numero_mask: string | null; numero: string }[] | null;
    clients: { name: string } | { name: string }[] | null;
  };
  const rows = (data ?? []) as unknown as L[];
  if (pagina > 1 && rows.length === 0) redirect(href({ pagina: undefined }));

  // Histórico do repasse (quem e quando marcou ou desfez), pela trilha de auditoria. Leitura pela service role,
  // filtrada pelo escritório e pelos levantamentos desta página (o acesso ao financeiro já foi conferido).
  const historico = new Map<string, { acao: "done" | "undone"; quando: string; quem: string; data: string | null }[]>();
  const nomes = new Map<string, string>();
  if (rows.length) {
    const admin = createAdminClient();
    const { data: logs } = await admin.from("activity_log").select("entity_id, action, created_at, user_id, meta")
      .eq("office_id", office.id).eq("entity", "fin_levantamento").in("action", ["fin.repasse.done", "fin.repasse.undone"])
      .in("entity_id", rows.map((r) => r.id)).order("created_at", { ascending: false }).limit(500);
    const lista = (logs ?? []) as { entity_id: string; action: string; created_at: string; user_id: string | null; meta: Record<string, unknown> | null }[];
    const ids = [...new Set([...lista.map((l) => l.user_id), ...rows.map((r) => r.transfer_undone_by ?? null), ...rows.map((r) => r.undone_by ?? null)].filter((x): x is string => !!x))];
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
      <div className="app-escada grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
        <Kpi href={resumo.repasses_pendentes && repasse !== "a_repassar" ? IR.aRepassar : undefined} label="Dinheiro de clientes a repassar" value={resumo.dinheiro_clientes} tone={resumo.dinheiro_clientes ? "text-danger" : ""}
          sub={resumo.repasses_pendentes ? `${resumo.repasses_pendentes} ${resumo.repasses_pendentes === 1 ? "repasse pendente" : "repasses pendentes"}` : "Tudo repassado"} />
        <div className="card p-5 text-small text-ink-2">
          <p className="mb-1.5 font-voice text-[1.0625rem] leading-6">O que é do cliente fica separado até o repasse.</p>
          Registre aqui alvarás, RPVs e precatórios. O honorário retido vira recebimento e os reembolsos escolhidos são quitados. O que sobra é do cliente até você marcar o repasse.
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <nav className={segTrilho} data-abas="pilula" aria-label="Filtrar por repasse">
          {([[null, "Todos"], ["a_repassar", "A repassar"], ["repassado", "Repassados"], ...(temDesfeito ? [["desfeito", "Desfeitos"]] : [])] as [string | null, string][]).map(([k, l]) => (
            <SegLink key={l} href={href({ repasse: k ?? undefined, pagina: undefined })} atual={repasse === k}>{l}</SegLink>
          ))}
        </nav>
        {processoOpt && <Link href="/app/financeiro?tab=levantamentos" className="btn-link text-sm">Tirar filtro do processo <span className="font-mono">{processoOpt.label}</span></Link>}
        {ctx.fin.baixar && ctx.fin.contratos && (repasse || processoOpt || rows.length > 0 || !!sp.novo) && (
          <span className="ml-auto"><LevantamentoModal triggerClass="btn-primary" defaultOpen={!!sp.novo} hoje={hoje} defaultProcess={processoOpt} /></span>
        )}
      </div>
      {error ? <Empty ilustracao={<Moeda size={112} />} title="A lista não carregou.">Não foi possível carregar os levantamentos.</Empty> : rows.length ? (
        <>
          <ul className="space-y-3">
            {rows.map((l) => {
              const pr = one(l.processes), cl = one(l.clients);
              const pendente = l.transfer_status === "a_repassar" && l.client_cents > 0;
              const levDesfeito = l.transfer_status === "desfeito";
              return (
                <li key={l.id} className={`card p-5 ${pendente ? "border-deadline-critical-line" : ""} ${levDesfeito ? "bg-sunken" : ""}`}>
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-title-3 text-[1.0625rem] leading-6 text-ink">{TIPO_LEVANTAMENTO[l.kind] ?? l.kind} <span className="font-sans text-muted">·</span> <span className="text-data text-ink-2">{dmy(l.received_on)}</span></p>
                      <p className="mt-0.5 text-small text-muted">
                        {pr ? <Link href={`/app/processos/${pr.id}`} className="mono hover:text-ink">{pr.numero_mask ?? pr.numero}</Link> : "Sem processo"}
                        {cl ? ` · ${cl.name}` : ""}{l.notes ? ` · ${l.notes}` : ""}
                      </p>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-5 gap-y-1 text-right text-caption sm:grid-cols-4">
                      <div><dt className="text-overline text-[0.6875rem] text-muted">Levantado</dt><dd className={`text-data ${levDesfeito ? "text-muted line-through" : "text-ink"}`}>{brl(l.gross_cents)}</dd></div>
                      <div><dt className="text-overline text-[0.6875rem] text-muted">Honorário</dt><dd className="text-data text-ink">{brl(l.fee_cents)}</dd></div>
                      <div><dt className="text-overline text-[0.6875rem] text-muted">Despesas</dt><dd className="text-data text-ink">{brl(l.expenses_cents)}</dd></div>
                      <div><dt className="text-overline text-[0.6875rem] text-muted">Cliente</dt><dd className="text-data text-ink font-semibold">{brl(l.client_cents)}</dd></div>
                    </dl>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
                    {levDesfeito ? (
                      <span className="badge rounded-md border-line bg-sheet text-ink-2" title={l.undo_reason ?? undefined}>
                        Levantamento desfeito{l.undone_at ? ` em ${quandoBR(l.undone_at).slice(0, 5)}` : ""}{l.undone_by ? ` por ${nomes.get(l.undone_by) ?? "pessoa removida"}` : ""}{l.undo_reason ? ` · ${l.undo_reason}` : ""}
                      </span>
                    ) : l.client_cents <= 0 ? <span className="text-muted">Nada a repassar.</span>
                      : l.transfer_status === "repassado" ? (
                        <>
                          <span className="badge rounded-md border-brand-100 bg-brand-50 text-brand-700">Repassado em {dmy(l.transferred_on)}{l.transfer_method ? ` · ${METODO[l.transfer_method] ?? l.transfer_method}` : ""}</span>
                          {ctx.fin.baixar && ctx.fin.contratos && <ActionButton action={setRepasseAction.bind(null, l.id, { done: false })} className="btn-ghost px-2 py-1 text-small" confirm="Desfazer o repasse? O valor volta para A repassar e fica registrado quem desfez e quando.">Desfazer repasse</ActionButton>}
                        </>
                      ) : (
                        <>
                          {(() => {
                            const d = ultimoDesfeito(l);
                            return d ? <span className="badge rounded-md border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon" title={`Repasse desfeito por ${d.quem}`}>Desfeito em {quandoBR(d.quando).slice(0, 5)}</span> : null;
                          })()}
                          <span className="badge rounded-md border-deadline-critical-line bg-deadline-critical-bg font-mono text-deadline-critical">A repassar {brl(l.client_cents)}</span>
                          {ctx.fin.baixar && ctx.fin.contratos && <RepasseButton id={l.id} valor={l.client_cents} hoje={hoje} />}
                        </>
                      )}
                    <span className="ml-auto flex flex-wrap items-center gap-1">
                      {l.receipt_path
                        ? <a href={`/api/financeiro/comprovante-levantamento?levantamento=${l.id}`} target="_blank" rel="noopener" className="btn-ghost px-2 py-1 text-small" title={l.receipt_name ?? "Comprovante"}><Paperclip size={12} aria-hidden className="mr-1 inline" />Comprovante</a>
                        : temLevDesfeito && ctx.fin.baixar && ctx.fin.contratos && !levDesfeito ? <ComprovanteLevantamentoUpload levId={l.id} /> : null}
                      {temLevDesfeito && ctx.fin.baixar && ctx.fin.contratos && l.transfer_status === "a_repassar" && <DesfazerLevantamentoButton id={l.id} valor={l.gross_cents} honorario={l.fee_cents} />}
                    </span>
                    {ctx.fin.excluir && ctx.fin.contratos && l.transfer_status === "a_repassar" && <span>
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
        <Empty ilustracao={<Moeda size={120} />} title={`Nenhum levantamento ${repasse === "a_repassar" ? "a repassar" : repasse === "repassado" ? "repassado" : repasse === "desfeito" ? "desfeito" : "registrado"}.`}
          action={ctx.fin.baixar && ctx.fin.contratos && !repasse && !sp.novo ? <LevantamentoModal triggerClass="btn-primary" hoje={hoje} defaultProcess={processoOpt} /> : undefined}>
          {!repasse ? "Quando o dinheiro de alvará, RPV ou precatório cair na conta do escritório, registre aqui: o honorário fica separado da parte do cliente, para a prestação de contas." : null}
        </Empty>
      )}
    </div>
  );
}
