import type { Metadata } from "next";
import Link from "@/components/link";
import { hojeBR } from "@/lib/sync";
import { PageHeader, Empty } from "@/components/app/bits";
import { DocumentoSelo } from "@/components/illustrations";
import { segTrilho, SegLink } from "../../processos/visual";
import { ActionButton } from "@/components/app/action";
import { finBadges, finContext, fetchAllRows } from "@/components/app/financeiro/guard";
import { FinNav, SemAcesso } from "@/components/app/financeiro/fin-nav";
import { ContratoModal } from "../_ui/modais";
import { TIPO_CONTRATO, brl } from "@/components/app/financeiro/money";
import { deleteContractAction, setContractStatusAction, type FinOption } from "@/app/app/_actions/financeiro";
import { ContratoConfigButton, type MembroOpcao } from "../_ui/encargos";
import { AvisoMigracaoEncargos } from "../_ui/avisos";
import { aplicarReajusteAction, descartarReajusteAction } from "../_lib/acoes";
import { lerConfigFinanceira, lerContratosConfig, reajustesPendentes, type ContratoConfig } from "../_lib/dados";
import { INDICES, pctTexto, textoReajuste } from "../_lib/encargos";
import type { RegraDivisao } from "../_lib/divisao";

export const metadata: Metadata = { title: "Contratos de honorários" };

const dmy = (iso?: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—");
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

type C = {
  id: string; kind: string; description: string; total_cents: number | null; installments: number | null; monthly_cents: number | null;
  first_due: string | null; due_day: number | null; end_date: string | null; success_pct: number | string | null; status: string; created_at: string;
  success_base?: string | null;
  clients: { id: string; name: string } | { id: string; name: string }[] | null;
  processes: { id: string; numero_mask: string | null; numero: string } | { id: string; numero_mask: string | null; numero: string }[] | null;
};

const STATUS: Record<string, [string, string]> = {
  ativo: ["Ativo", "border-brand-100 bg-brand-50 text-brand-700"],
  encerrado: ["Encerrado", "border-line bg-sunken text-muted"],
  cancelado: ["Cancelado", "border-deadline-critical-line bg-deadline-critical-bg text-deadline-critical"],
};

export default async function Contratos({ searchParams }: { searchParams: Promise<{ status?: string; novo?: string; processo?: string }> }) {
  const sp = await searchParams;
  const ctx = await finContext();
  if (!ctx.canFinance) return <SemAcesso />;
  const badges = await finBadges(ctx);
  const { supabase, office } = ctx;
  const hoje = hojeBR();
  // Veio da ficha de um processo (?processo=): o contrato já abre com o processo e o cliente dele.
  let processoOpt: FinOption | null = null;
  let clienteOpt: FinOption | null = null;
  if (sp.novo && sp.processo && /^[0-9a-f-]{36}$/i.test(sp.processo)) {
    const { data: pr } = await supabase.from("processes").select("id, numero_mask, numero, client_id, clients(name)").eq("id", sp.processo).eq("office_id", office.id).maybeSingle();
    const proc = pr as { id: string; numero_mask: string | null; numero: string; client_id: string | null; clients: { name: string } | { name: string }[] | null } | null;
    const cl = one(proc?.clients);
    if (proc?.client_id && cl) {
      clienteOpt = { id: proc.client_id, label: cl.name };
      processoOpt = { id: proc.id, label: proc.numero_mask ?? proc.numero, sub: cl.name, clientId: proc.client_id, clientName: cl.name };
    }
  }
  const status = sp.status === "encerrado" || sp.status === "cancelado" || sp.status === "todos" ? sp.status : "ativo";

  const COLS = "id, kind, description, total_cents, installments, monthly_cents, first_due, due_day, end_date, success_pct, status, created_at, clients(id, name), processes(id, numero_mask, numero)";
  // success_base ("Sobre o quê" do êxito) vem da migração 20261210000700_1; sem ela, a lista sai sem o campo.
  const consulta = (comBase: boolean) => {
    let qb = supabase.from("fin_contracts").select(comBase ? `${COLS}, success_base` : COLS).eq("office_id", office.id);
    if (status !== "todos") qb = qb.eq("status", status);
    return qb.order("created_at", { ascending: false }).limit(300);
  };
  let res = await consulta(true);
  if (res.error) res = await consulta(false);
  const { data, error } = res;
  const contratos = (data ?? []) as unknown as C[];

  // Situação das parcelas por contrato (pago / em aberto / vencido)
  const ids = contratos.map((c) => c.id);
  const parc = new Map<string, { pago: number; aberto: number; vencido: number; n: number; pagas: number; proxima: string | null }>();
  if (ids.length) {
    type E = { contract_id: string; status: string; paid_cents: number; open_cents: number; due_date: string | null };
    const lotes: string[][] = [];
    for (let i = 0; i < ids.length; i += 100) lotes.push(ids.slice(i, i + 100)); // URL curta para o PostgREST
    const ents = (await Promise.all(lotes.map((lote) => fetchAllRows<E>((a, b) => supabase.from("financial_entries")
      .select("contract_id, status, paid_cents, open_cents, due_date")
      .eq("office_id", office.id).in("contract_id", lote).order("id").range(a, b), 10_000).catch(() => [] as E[])))).flat();
    for (const e of ents) {
      const p = parc.get(e.contract_id) ?? { pago: 0, aberto: 0, vencido: 0, n: 0, pagas: 0, proxima: null };
      if (e.status === "cancelado") { parc.set(e.contract_id, p); continue; }
      p.n++;
      p.pago += e.paid_cents;
      p.aberto += e.open_cents;
      if (e.status === "pago") p.pagas++;
      if (e.open_cents > 0 && e.due_date && e.due_date < hoje) p.vencido += e.open_cents;
      if (e.open_cents > 0 && e.due_date && e.due_date >= hoje && (!p.proxima || e.due_date < p.proxima)) p.proxima = e.due_date;
      parc.set(e.contract_id, p);
    }
  }

  // Encargos, reajuste anual e divisão (migração 20261214000400_1; sem ela, nada disso aparece).
  const cfg = await lerConfigFinanceira(supabase, office.id);
  const podeConfigurar = cfg.disponivel && ctx.fin.lancar && ctx.fin.contratos;
  const [cfgContratos, pendentes, historico, membrosRes] = cfg.disponivel ? await Promise.all([
    lerContratosConfig(supabase, office.id, ids),
    reajustesPendentes(supabase, office.id),
    ids.length
      ? supabase.from("fin_adjustments").select("contract_id, ref_month, index_key, pct, status, decided_at")
        .eq("office_id", office.id).in("contract_id", ids.slice(0, 300)).neq("status", "pendente").order("ref_month", { ascending: false }).limit(600)
        .then((r: { data: unknown }) => (r.data ?? []) as { contract_id: string; ref_month: string; index_key: string; pct: number | string; status: string }[])
      : Promise.resolve([] as { contract_id: string; ref_month: string; index_key: string; pct: number | string; status: string }[]),
    podeConfigurar ? supabase.from("office_members").select("user_id, profiles(full_name, email)").eq("office_id", office.id) : Promise.resolve({ data: [] }),
  ]) : [new Map<string, ContratoConfig>(), [], [], { data: [] }] as const;
  const ultimoReajuste = new Map<string, { ref_month: string; index_key: string; pct: number | string; status: string }>();
  for (const h of historico) if (!ultimoReajuste.has(h.contract_id)) ultimoReajuste.set(h.contract_id, h);
  type MembroRow = { user_id: string; profiles: { full_name: string | null; email: string } | { full_name: string | null; email: string }[] | null };
  const membros: MembroOpcao[] = ((membrosRes.data ?? []) as MembroRow[]).map((m) => {
    const p = one(m.profiles);
    return { user_id: m.user_id, nome: p?.full_name || p?.email || "Pessoa" };
  }).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const nomeDe = new Map(membros.map((m) => [m.user_id, m.nome]));
  const textoDivisao = (r: RegraDivisao | null) => {
    if (!r) return "sem divisão";
    if (!r.membros.length) return "não dividir";
    const pessoas = r.membros.map((m) => `${nomeDe.get(m.user_id)?.split(" ")[0] ?? "pessoa"} ${pctTexto(m.pct, 2)}%`).join(", ");
    return `${r.escritorio_pct ? `escritório ${pctTexto(r.escritorio_pct, 2)}% + ` : ""}${pessoas}`;
  };
  const divisaoPadraoTexto = cfg.divisao ? `Padrão do escritório: ${textoDivisao(cfg.divisao)}.` : "O escritório ainda não tem divisão padrão (Financeiro › Configurações): sem divisão.";
  const mesAno = (ref: string) => `${ref.slice(5, 7)}/${ref.slice(0, 4)}`;

  const valorTexto = (c: C) =>
    c.kind === "exito" ? `${String(c.success_pct ?? "").replace(".", ",")}% ${c.success_base ? `sobre ${c.success_base}` : "do que entrar"}`
      : c.kind === "mensal" ? `${brl(c.monthly_cents ?? 0)}/mês${c.end_date ? ` até ${dmy(c.end_date)}` : ""}`
        : c.kind === "parcelado" ? `${brl(c.total_cents ?? 0)} em ${c.installments}x`
          : brl(c.total_cents ?? 0);

  return (
    <>
      <PageHeader title="Financeiro" overline="Contratos de honorários"
        sub={<>As parcelas entram sozinhas em A receber. <span className="font-voice">Combine uma vez, cobre todo mês.</span></>} />
      <AvisoMigracaoEncargos ctx={ctx} />
      <FinNav current="contratos" badges={badges} />
      <div className="space-y-4">
        {pendentes.length > 0 && (
          <section id="reajustes" aria-labelledby="reaj-titulo" className="card border-tag-sky-line p-5">
            <h2 id="reaj-titulo" className="text-title-3 text-ink">Reajustes anuais aguardando confirmação</h2>
            <p className="hint mt-1">Calculados no aniversário de cada contrato com o índice acumulado em 12 meses. Só parcelas futuras em aberto e sem pagamento mudam; confirme para aplicar.</p>
            <ul className="mt-3 divide-y divide-line">
              {pendentes.map((a) => {
                const itens = a.items ?? [];
                return (
                  <li key={a.id} className="flex flex-wrap items-start gap-3 py-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-ink">{one(a.fin_contracts)?.description ?? "Contrato"}</p>
                      <p className="text-small text-ink-2">
                        {INDICES[a.index_key as keyof typeof INDICES] ?? a.index_key} <span className="mono">{pctTexto(Number(a.pct))}%</span>
                        {a.index_period ? ` (${a.index_period})` : ""} · aniversário {mesAno(a.ref_month)}
                      </p>
                      <p className="text-small text-muted">
                        {itens.length ? <>{itens.length} {itens.length === 1 ? "parcela" : "parcelas"}: <span className="mono">{brl(a.total_before)}</span> → <span className="mono text-ink">{brl(a.total_after)}</span></> : "Nenhuma parcela futura em aberto agora."}
                        {a.monthly_before != null && a.monthly_after != null && <> · mensalidade <span className="mono">{brl(a.monthly_before)}</span> → <span className="mono text-ink">{brl(a.monthly_after)}</span></>}
                      </p>
                      {itens.length > 0 && (
                        <details className="mt-1 text-small">
                          <summary className="cursor-pointer text-muted hover:text-ink">Ver parcelas</summary>
                          <ul className="mt-1 space-y-0.5">
                            {itens.slice(0, 60).map((i) => <li key={i.entry_id} className="mono text-ink-2">{dmy(i.due_date)}: {brl(i.antes)} → {brl(i.depois)}</li>)}
                          </ul>
                        </details>
                      )}
                    </div>
                    {ctx.fin.lancar && ctx.fin.contratos && (
                      <span className="flex flex-wrap gap-1">
                        <ActionButton action={aplicarReajusteAction.bind(null, a.id)} className="btn-primary px-3 py-1.5 text-small"
                          confirm={`Aplicar o reajuste de ${pctTexto(Number(a.pct))}%? As parcelas futuras em aberto mudam de valor (as pagas não mudam).`}>Aplicar reajuste</ActionButton>
                        <ActionButton action={descartarReajusteAction.bind(null, a.id)} className="btn-ghost px-3 py-1.5 text-small"
                          confirm="Descartar este reajuste? Nenhuma parcela muda; ele fica no histórico como descartado.">Descartar</ActionButton>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <nav className={segTrilho} data-abas="pilula" aria-label="Situação do contrato">
            {([["todos", "Todos"], ["ativo", "Ativos"], ["encerrado", "Encerrados"], ["cancelado", "Cancelados"]] as [string, string][]).map(([k, l]) => (
              <SegLink key={k} href={`/app/financeiro/contratos?status=${k}`} atual={status === k}>{l}</SegLink>
            ))}
          </nav>
          {ctx.fin.lancar && ctx.fin.contratos && (contratos.length > 0 || status !== "ativo" || !!sp.novo) && (
            <span className="ml-auto"><ContratoModal triggerClass="btn-primary" defaultOpen={!!sp.novo} hoje={hoje} defaultClient={clienteOpt} defaultProcess={processoOpt} /></span>
          )}
        </div>
        {error ? <Empty ilustracao={<DocumentoSelo size={112} />} title="A lista não carregou.">Não foi possível carregar os contratos.</Empty> : contratos.length ? (
          <ul className="space-y-3">
            {contratos.map((c) => {
              const cl = one(c.clients), pr = one(c.processes), p = parc.get(c.id);
              const [stLabel, stCls] = STATUS[c.status] ?? STATUS.ativo;
              const cc = cfgContratos.get(c.id) ?? null;
              const ult = ultimoReajuste.get(c.id);
              const extras = cfg.disponivel && cc ? [
                cc.late_fee_pct != null || cc.late_interest_pct != null
                  ? `atraso: multa ${pctTexto(cc.late_fee_pct ?? cfg.encargos.multaPct, 2)}% e juros ${pctTexto(cc.late_interest_pct ?? cfg.encargos.jurosMesPct, 2)}% a.m.` : null,
                textoReajuste(cc.adjust_index, cc.adjust_month, cc.adjust_fixed_pct) ? `reajuste: ${textoReajuste(cc.adjust_index, cc.adjust_month, cc.adjust_fixed_pct)}` : null,
                ult ? `último reajuste ${mesAno(ult.ref_month)}: ${pctTexto(Number(ult.pct))}% (${ult.status})` : null,
                cc.split_rules ? `divisão: ${textoDivisao(cc.split_rules)}` : null,
              ].filter(Boolean) as string[] : [];
              return (
                <li key={c.id} className="card p-5">
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-title-3 text-[1.0625rem] leading-6 text-ink">{c.description} <span className={`badge ml-1 rounded-md align-middle font-sans ${stCls}`}>{stLabel}</span></p>
                      <p className="mt-0.5 text-small tabular text-muted">
                        {TIPO_CONTRATO[c.kind] ?? c.kind} · {valorTexto(c)}
                        {cl && <> · <Link href={`/app/clientes/${cl.id}`} className="hover:text-ink">{cl.name}</Link></>}
                        {pr && <> · <Link href={`/app/processos/${pr.id}`} className="mono hover:text-ink">{pr.numero_mask ?? pr.numero}</Link></>}
                      </p>
                      {extras.length > 0 && <p className="mt-0.5 text-small text-muted">{extras.join(" · ")}</p>}
                    </div>
                    {c.kind !== "exito" && p && (
                      <dl className="grid w-full grid-cols-2 gap-x-5 gap-y-1 text-right text-caption sm:w-auto sm:grid-cols-3 [&>*]:min-w-0">
                        <div><dt className="text-overline text-[0.6875rem] text-muted">Recebido</dt><dd className="text-data mt-0.5 text-brand-700">{brl(p.pago)}</dd></div>
                        <div><dt className="text-overline text-[0.6875rem] text-muted">Em aberto</dt><dd className="text-data mt-0.5 text-ink">{brl(p.aberto)}</dd></div>
                        <div><dt className="text-overline text-[0.6875rem] text-muted">Vencido</dt><dd className={`text-data mt-0.5 ${p.vencido ? "font-semibold text-danger" : "text-ink"}`}>{brl(p.vencido)}</dd></div>
                      </dl>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
                    {c.kind === "exito" ? (
                      <span className="text-muted">O honorário é calculado ao registrar o levantamento do processo.</span>
                    ) : p ? (
                      <span className="tabular text-muted">
                        {p.pagas} de {p.n} {p.n === 1 ? "parcela paga" : "parcelas pagas"}{p.proxima ? ` · próxima ${dmy(p.proxima)}` : ""}
                      </span>
                    ) : <span className="text-muted">Sem parcelas geradas.</span>}
                    <span className="ml-auto flex flex-wrap gap-1">
                      {c.kind !== "exito" && <Link href={`/app/financeiro?tab=receber&situacao=todos&contrato=${c.id}`} className="btn-ghost px-2 py-1 text-small">Ver parcelas</Link>}
                      {c.kind === "exito" && pr && <Link href={`/app/financeiro?tab=levantamentos&novo=1&processo=${pr.id}`} className="btn-ghost px-2 py-1 text-small">Registrar levantamento</Link>}
                      {podeConfigurar && cc && c.status !== "cancelado" && (
                        <ContratoConfigButton membros={membros} padrao={cfg.encargos} divisaoPadraoTexto={divisaoPadraoTexto}
                          c={{ id: c.id, descricao: c.description, kind: c.kind, late_fee_pct: cc.late_fee_pct, late_interest_pct: cc.late_interest_pct,
                            adjust_index: cc.adjust_index, adjust_month: cc.adjust_month, adjust_fixed_pct: cc.adjust_fixed_pct, split_rules: cc.split_rules }} />
                      )}
                      {ctx.fin.lancar && ctx.fin.contratos && c.status === "ativo" && (
                        <>
                          {c.kind === "mensal" && (
                            <ActionButton action={setContractStatusAction.bind(null, c.id, "encerrado")} className="btn-ghost px-2 py-1 text-small"
                              confirm="Encerrar o contrato? Paramos de gerar novas mensalidades; as já lançadas continuam.">Encerrar</ActionButton>
                          )}
                          <ActionButton action={setContractStatusAction.bind(null, c.id, "cancelado")} className="btn-ghost px-2 py-1 text-small"
                            confirm="Cancelar o contrato? As parcelas sem pagamento são canceladas (dá para reativar depois).">Cancelar</ActionButton>
                        </>
                      )}
                      {ctx.fin.lancar && ctx.fin.contratos && c.status !== "ativo" && (
                        <ActionButton action={setContractStatusAction.bind(null, c.id, "ativo")} className="btn-ghost px-2 py-1 text-small">Reativar</ActionButton>
                      )}
                      {ctx.fin.excluir && ctx.fin.contratos && (!p || p.pago === 0) && (
                        <ActionButton action={deleteContractAction.bind(null, c.id)} className="btn-ghost px-2 py-1 text-small text-danger"
                          confirm="Excluir o contrato e todas as parcelas? Não dá para desfazer.">Excluir</ActionButton>
                      )}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty ilustracao={<DocumentoSelo size={124} />} title={status === "ativo" ? "Nenhum contrato de honorários ativo." : "Nenhum contrato aqui."}
            action={ctx.fin.lancar && ctx.fin.contratos && status === "ativo" && !sp.novo ? <ContratoModal triggerClass="btn-primary" hoje={hoje} /> : undefined}>
            Com um contrato, as mensalidades ou parcelas entram sozinhas em A receber, cada uma com o seu vencimento.
          </Empty>
        )}
      </div>
    </>
  );
}
