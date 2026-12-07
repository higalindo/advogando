"use client";
import Link from "@/components/link";
import { useId, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { FinDialog } from "@/components/app/financeiro/dialog";
import { FinForm } from "@/components/app/financeiro/fin-form";
import { MoneyInput } from "@/components/app/financeiro/money-input";
import { METODO, brl } from "@/components/app/financeiro/money";
import { INDICES, JUROS_MES_MAX, MESES_NOME, MULTA_MAX, calcularEncargos, pctTexto, type RegraEncargos } from "../_lib/encargos";
import type { RegraDivisao } from "../_lib/divisao";
import { receberComEncargosAction, salvarConfigContratoAction, salvarPadroesFinanceirosAction } from "../_lib/acoes";

const METODOS_MANUAIS = Object.entries(METODO).filter(([k]) => k !== "retencao");
const pctCampo = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n).replace(".", ","));

export type MembroOpcao = { user_id: string; nome: string };

/* =====================================================================
 * Receber parcela atrasada: sugere multa e juros, mostra a conta, permite aceitar, editar ou dispensar
 * ===================================================================== */

export type TituloAtrasado = { id: string; description: string; open_cents: number; paid_cents: number; due_date: string | null };

/** Mesmo evento do aviso "Recebimento registrado · Abrir recibo" (UltimoRecibo, entry-forms). */
const EVT_PAGAMENTO = "fin:pagamento";

export function ReceberComEncargos({ e, hoje, regra }: { e: TituloAtrasado; hoje: string; regra: RegraEncargos }) {
  return (
    <FinDialog trigger="Receber" triggerClass="btn-primary px-2 py-1 text-xs" title="Registrar recebimento com encargos" wide>
      {(close) => <ReceberBody e={e} hoje={hoje} regra={regra} close={close} />}
    </FinDialog>
  );
}

function ReceberBody({ e, hoje, regra, close }: { e: TituloAtrasado; hoje: string; regra: RegraEncargos; close: () => void }) {
  const [principal, setPrincipal] = useState(e.open_cents);
  const [paidOn, setPaidOn] = useState(hoje);
  const [modo, setModo] = useState<"sugeridos" | "editados" | "dispensados">("sugeridos");
  const [multaEd, setMultaEd] = useState(0);
  const [jurosEd, setJurosEd] = useState(0);
  const [desconto, setDesconto] = useState(0);
  const [feito, setFeito] = useState<{ paymentId: string; total: number } | null>(null);
  const contaId = useId();

  const sug = useMemo(() => calcularEncargos({ principalCents: principal, vencimento: e.due_date, pagamento: paidOn || hoje, regra }), [principal, paidOn, e.due_date, regra, hoje]);
  const multa = modo === "dispensados" ? 0 : modo === "editados" ? multaEd : sug.multaCents;
  const juros = modo === "dispensados" ? 0 : modo === "editados" ? jurosEd : sug.jurosCents;
  const total = principal + multa + juros - desconto;

  if (feito) {
    return (
      <div className="space-y-3 text-sm">
        <p role="status" className="text-brand-700">Recebimento de <strong className="text-data">{brl(feito.total)}</strong> registrado.</p>
        <div className="flex flex-wrap items-center gap-3">
          <Link href={`/app/financeiro/recibo/${feito.paymentId}`} className="btn-link" target="_blank">Abrir recibo para imprimir</Link>
          <button type="button" className="btn-ghost ml-auto" onClick={close}>Fechar</button>
        </div>
      </div>
    );
  }

  const editar = (campo: "multa" | "juros", v: number) => {
    if (modo !== "editados") { setMultaEd(sug.multaCents); setJurosEd(sug.jurosCents); setModo("editados"); }
    if (campo === "multa") setMultaEd(v); else setJurosEd(v);
  };

  return (
    <div>
      <p className="mb-3 text-sm text-ink-2">
        {e.description}
        <span className="block text-caption text-muted">
          Saldo em aberto: <strong className="text-data">{brl(e.open_cents)}</strong>{e.paid_cents > 0 && ` · já pago ${brl(e.paid_cents)}`}
          {e.due_date && ` · venceu em ${e.due_date.split("-").reverse().join("/")}`}
        </span>
      </p>
      <FinForm action={receberComEncargosAction.bind(null, e.id)} className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0" submitLabel={`Registrar ${brl(Math.max(0, total))}`}
        reset={false} okText="Recebimento registrado."
        onOk={(res) => {
          const r = res as unknown as { paymentId: string; total: number };
          setFeito({ paymentId: r.paymentId, total: r.total });
          window.dispatchEvent(new CustomEvent(EVT_PAGAMENTO, { detail: { paymentId: r.paymentId, kind: "receita", description: e.description, valor: brl(r.total) } }));
        }}>
        <input type="hidden" name="encargos" value={modo} />
        <label className="text-sm">Valor original pago
          <span className="mt-1 block"><MoneyInput name="amount" cents={principal} onCents={setPrincipal} required aria-describedby={`${contaId}-p`} /></span>
          <span id={`${contaId}-p`} className="hint mt-1 block">Abate do título. Menos que o saldo = pagamento parcial.</span>
        </label>
        <label className="text-sm">Data do pagamento<input name="paid_on" type="date" max={hoje} value={paidOn} onChange={(ev) => setPaidOn(ev.target.value)} required className="input mt-1" /></label>

        <fieldset className="sm:col-span-2 rounded-[14px] border border-line bg-sunken p-4 [&>legend+*]:clear-both">
          <legend className="float-left w-full text-sm font-medium text-ink mb-2">Multa e juros por atraso</legend>
          <div className="mb-3 flex flex-wrap gap-4 text-sm">
            <label className="inline-flex items-center gap-2"><input type="radio" name="_modo" checked={modo !== "dispensados"} onChange={() => setModo("sugeridos")} />Cobrar</label>
            <label className="inline-flex items-center gap-2"><input type="radio" name="_modo" checked={modo === "dispensados"} onChange={() => setModo("dispensados")} />Dispensar</label>
            {modo === "editados" && <button type="button" className="btn-link text-sm" onClick={() => setModo("sugeridos")}>Voltar ao cálculo</button>}
          </div>
          {modo !== "dispensados" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
              <label className="text-sm">Multa{regra.multaPct > 0 && <span className="text-muted"> ({pctTexto(regra.multaPct, 2)}%)</span>}
                <span className="mt-1 block"><MoneyInput name="fine" cents={multa} onCents={(v) => editar("multa", v)} placeholder="0,00" /></span>
              </label>
              <label className="text-sm">Juros{regra.jurosMesPct > 0 && <span className="text-muted"> ({pctTexto(regra.jurosMesPct, 2)}% a.m.)</span>}
                <span className="mt-1 block"><MoneyInput name="interest" cents={juros} onCents={(v) => editar("juros", v)} placeholder="0,00" /></span>
              </label>
            </div>
          )}
          <div id={contaId} className="mt-3 space-y-0.5 text-small text-ink-2" aria-live="polite">
            {sug.memoria.length ? sug.memoria.map((l) => <p key={l}>{l}</p>) : <p>Pago até o vencimento: sem multa nem juros.</p>}
            {regra.multaPct === 0 && regra.jurosMesPct === 0 && <p className="text-muted">Sem multa nem juros configurados para este título.</p>}
            {modo === "editados" && <p className="text-warn-700">Valores editados à mão (o cálculo sugerido fica registrado no histórico).</p>}
          </div>
        </fieldset>

        <label className="text-sm">Desconto
          <span className="mt-1 block"><MoneyInput name="discount" cents={desconto} onCents={setDesconto} placeholder="0,00" /></span>
        </label>
        <label className="text-sm">Forma
          <select name="method" className="input mt-1" defaultValue="pix">{METODOS_MANUAIS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <label className="text-sm sm:col-span-2">Observação<input name="notes" maxLength={300} className="input mt-1" /></label>

        <dl className="sm:col-span-2 grid grid-cols-2 gap-x-4 gap-y-1 rounded-[14px] border border-line bg-sheet p-3 text-sm">
          <dt className="text-muted">Valor original</dt><dd className="text-data text-right">{brl(principal)}</dd>
          <dt className="text-muted">Multa</dt><dd className="text-data text-right">{brl(multa)}</dd>
          <dt className="text-muted">Juros</dt><dd className="text-data text-right">{brl(juros)}</dd>
          <dt className="text-muted">Desconto</dt><dd className="text-data text-right">{desconto ? `− ${brl(desconto)}` : brl(0)}</dd>
          <dt className="font-semibold text-ink">Total a receber</dt><dd className={`text-data text-right font-semibold ${total < 0 ? "text-danger" : "text-ink"}`}>{brl(total)}</dd>
        </dl>
      </FinForm>
    </div>
  );
}

/* =====================================================================
 * Editor da divisão de honorários (taxa do escritório + percentuais por pessoa)
 * ===================================================================== */

type Linha = { k: number; user_id: string; pct: string };

function DivisaoEditor({ inicial, membros, legenda }: { inicial: RegraDivisao | null; membros: MembroOpcao[]; legenda?: string }) {
  const [linhas, setLinhas] = useState<Linha[]>(() => (inicial?.membros ?? []).map((m, i) => ({ k: i, user_id: m.user_id, pct: pctCampo(m.pct) })));
  const [esc, setEsc] = useState(pctCampo(inicial?.escritorio_pct || null));
  const [seq, setSeq] = useState(linhas.length + 1);
  const soma = linhas.reduce((s, l) => s + (Number(l.pct.replace(",", ".")) || 0), 0);
  const somaOk = !linhas.length || Math.abs(soma - 100) < 0.005;
  const somaId = useId();
  const add = () => { setLinhas((x) => [...x, { k: seq, user_id: "", pct: "" }]); setSeq((n) => n + 1); };
  const igual = () => {
    if (!linhas.length) return;
    const n = linhas.length;
    const base = Math.floor(10_000 / n) / 100;
    const ultimo = Math.round((100 - base * (n - 1)) * 100) / 100;
    setLinhas((x) => x.map((l, i) => ({ ...l, pct: pctCampo(i === n - 1 ? ultimo : base) })));
  };
  return (
    <div className="space-y-3">
      {legenda && <p className="hint">{legenda}</p>}
      <label className="block max-w-56 text-sm">Taxa do escritório (%)
        <input name="split_office" inputMode="decimal" value={esc} onChange={(ev) => setEsc(ev.target.value)} className="input mt-1" placeholder="0" aria-describedby={`${somaId}-esc`} />
        <span id={`${somaId}-esc`} className="hint mt-1 block">Separada antes da divisão entre as pessoas.</span>
      </label>
      <ul className="space-y-2">
        {linhas.map((l) => (
          <li key={l.k} className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 text-sm">Pessoa
              <select name="split_user" value={l.user_id} className="input mt-1" onChange={(ev) => setLinhas((x) => x.map((y) => (y.k === l.k ? { ...y, user_id: ev.target.value } : y)))}>
                <option value="">Escolha…</option>
                {membros.map((m) => <option key={m.user_id} value={m.user_id}>{m.nome}</option>)}
              </select>
            </label>
            <label className="w-28 text-sm">%
              <input name="split_pct" inputMode="decimal" value={l.pct} className="input mono mt-1 text-right" placeholder="50"
                onChange={(ev) => setLinhas((x) => x.map((y) => (y.k === l.k ? { ...y, pct: ev.target.value } : y)))} />
            </label>
            <button type="button" className="btn-ghost px-2" aria-label="Tirar esta pessoa da divisão" onClick={() => setLinhas((x) => x.filter((y) => y.k !== l.k))}><Trash2 size={14} aria-hidden /></button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" className="btn-ghost px-2.5 py-1.5 text-small" onClick={add}><Plus size={14} aria-hidden className="shrink-0" />Pessoa</button>
        {linhas.length > 1 && <button type="button" className="btn-link text-small" onClick={igual}>Dividir igualmente</button>}
        {linhas.length > 0 && (
          <span id={somaId} aria-live="polite" className={`ml-auto text-small ${somaOk ? "text-muted" : "font-semibold text-danger"}`}>
            Soma: <span className="mono">{soma.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%</span>{somaOk ? "" : " (precisa dar 100%)"}
          </span>
        )}
      </div>
      {!linhas.length && <p className="text-small text-muted">Sem pessoas: os recebimentos não são divididos.</p>}
    </div>
  );
}

/* =====================================================================
 * Padrões do escritório (Configurações)
 * ===================================================================== */

export function PadroesFinanceirosForm({ encargos, divisao, membros }: { encargos: RegraEncargos; divisao: RegraDivisao | null; membros: MembroOpcao[] }) {
  return (
    <FinForm action={salvarPadroesFinanceirosAction} reset={false} okText="Padrões salvos." className="space-y-5">
      <fieldset>
        <legend className="text-heading text-ink">Multa e juros por atraso</legend>
        <p className="hint mt-1">Sugeridos ao dar baixa numa parcela vencida (dá para editar ou dispensar na hora). Cada contrato pode ter os seus.</p>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
          <label className="text-sm">Multa (%)
            <input name="late_fee_pct" inputMode="decimal" defaultValue={pctCampo(encargos.multaPct)} className="input mt-1" placeholder="2" aria-describedby="fin-multa-hint" />
            <span id="fin-multa-hint" className="hint mt-1 block">Única, sobre o valor em atraso. Até {MULTA_MAX}%. Relação de consumo: no máximo 2%.</span>
          </label>
          <label className="text-sm">Juros de mora (% ao mês)
            <input name="late_interest_pct" inputMode="decimal" defaultValue={pctCampo(encargos.jurosMesPct)} className="input mt-1" placeholder="1" aria-describedby="fin-juros-hint" />
            <span id="fin-juros-hint" className="hint mt-1 block">Pro rata die (por dia de atraso, mês de 30 dias), a partir do dia seguinte ao vencimento. Até {JUROS_MES_MAX}%.</span>
          </label>
        </div>
      </fieldset>
      <fieldset className="border-t border-line pt-5 [&>legend+*]:clear-both">
        <legend className="float-left w-full text-heading text-ink mb-2">Divisão de honorários padrão</legend>
        <div className="mt-2">
          <DivisaoEditor inicial={divisao} membros={membros}
            legenda="Vale para os recebimentos de honorários a partir de hoje (reembolsos de despesa ficam de fora). Contratos podem ter divisão própria." />
        </div>
      </fieldset>
    </FinForm>
  );
}

/* =====================================================================
 * Configuração do contrato: encargos, reajuste anual e divisão
 * ===================================================================== */

export type ContratoConfigProps = {
  id: string; descricao: string; kind: string;
  late_fee_pct: number | null; late_interest_pct: number | null;
  adjust_index: string | null; adjust_month: number | null; adjust_fixed_pct: number | null;
  split_rules: RegraDivisao | null;
};

export function ContratoConfigButton({ c, padrao, divisaoPadraoTexto, membros }: { c: ContratoConfigProps; padrao: RegraEncargos; divisaoPadraoTexto: string; membros: MembroOpcao[] }) {
  return (
    <FinDialog trigger="Encargos e divisão" triggerClass="btn-ghost px-2 py-1 text-small" title={`Contrato: ${c.descricao}`} wide>
      {() => <ContratoConfigBody c={c} padrao={padrao} divisaoPadraoTexto={divisaoPadraoTexto} membros={membros} />}
    </FinDialog>
  );
}

function ContratoConfigBody({ c, padrao, divisaoPadraoTexto, membros }: { c: ContratoConfigProps; padrao: RegraEncargos; divisaoPadraoTexto: string; membros: MembroOpcao[] }) {
  const [index, setIndex] = useState(c.adjust_index ?? "");
  const modoInicial = !c.split_rules ? "padrao" : c.split_rules.membros.length ? "proprio" : "nenhum";
  const [modo, setModo] = useState<string>(modoInicial);
  return (
    <FinForm action={salvarConfigContratoAction.bind(null, c.id)} reset={false} okText="Contrato atualizado." className="space-y-5">
      <fieldset>
        <legend className="text-sm font-semibold text-ink">Multa e juros por atraso</legend>
        <p className="hint mt-1">Em branco = padrão do escritório ({pctTexto(padrao.multaPct, 2)}% de multa e {pctTexto(padrao.jurosMesPct, 2)}% ao mês). Use 0 para não cobrar.</p>
        <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
          <label className="text-sm">Multa (%)<input name="late_fee_pct" inputMode="decimal" defaultValue={pctCampo(c.late_fee_pct)} placeholder={pctCampo(padrao.multaPct)} className="input mt-1" /></label>
          <label className="text-sm">Juros (% ao mês)<input name="late_interest_pct" inputMode="decimal" defaultValue={pctCampo(c.late_interest_pct)} placeholder={pctCampo(padrao.jurosMesPct)} className="input mt-1" /></label>
        </div>
      </fieldset>

      {c.kind !== "exito" && (
        <fieldset className="border-t border-line pt-4 [&>legend+*]:clear-both">
          <legend className="float-left w-full text-sm font-semibold text-ink mb-2">Reajuste anual</legend>
          <p className="hint mt-1">No mês do aniversário, calculamos o reajuste das parcelas futuras em aberto (índice acumulado em 12 meses) e você confirma com um clique. Parcelas pagas nunca mudam.</p>
          <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
            <label className="text-sm">Índice
              <select name="adjust_index" value={index} onChange={(ev) => setIndex(ev.target.value)} className="input mt-1">
                <option value="">Sem reajuste</option>
                {Object.entries(INDICES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            {index && (
              <label className="text-sm">Mês do aniversário
                <select name="adjust_month" defaultValue={c.adjust_month ?? ""} className="input mt-1" required>
                  <option value="">Escolha…</option>
                  {MESES_NOME.map((m, i) => <option key={m} value={i + 1}>{m.charAt(0).toUpperCase() + m.slice(1)}</option>)}
                </select>
              </label>
            )}
            {index === "fixo" && (
              <label className="text-sm">Percentual (%)<input name="adjust_fixed_pct" inputMode="decimal" defaultValue={pctCampo(c.adjust_fixed_pct)} placeholder="5" className="input mt-1" required /></label>
            )}
          </div>
        </fieldset>
      )}

      <fieldset className="border-t border-line pt-4 [&>legend+*]:clear-both">
        <legend className="float-left w-full text-sm font-semibold text-ink mb-2">Divisão de honorários</legend>
        <div className="mt-2 flex flex-wrap gap-4 text-sm">
          <label className="inline-flex items-center gap-2"><input type="radio" name="split_mode" value="padrao" checked={modo === "padrao"} onChange={() => setModo("padrao")} />Padrão do escritório</label>
          <label className="inline-flex items-center gap-2"><input type="radio" name="split_mode" value="proprio" checked={modo === "proprio"} onChange={() => setModo("proprio")} />Própria deste contrato</label>
          <label className="inline-flex items-center gap-2"><input type="radio" name="split_mode" value="nenhum" checked={modo === "nenhum"} onChange={() => setModo("nenhum")} />Não dividir</label>
        </div>
        {modo === "padrao" && <p className="hint mt-2">{divisaoPadraoTexto}</p>}
        {modo === "proprio" && <div className="mt-3"><DivisaoEditor inicial={c.split_rules?.membros.length ? c.split_rules : null} membros={membros} /></div>}
      </fieldset>
    </FinForm>
  );
}
