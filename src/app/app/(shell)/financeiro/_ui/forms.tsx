"use client";
import Link from "@/components/link";
import { useEffect, useMemo, useState } from "react";
import {
  createContractAction, createEntryAction, createExpenseAction, createLevantamentoAction, levantamentoContextAction,
  type FinOption, type LevantamentoCtx,
} from "@/app/app/_actions/financeiro";
import { FinForm } from "@/components/app/financeiro/fin-form";
import { MoneyInput } from "@/components/app/financeiro/money-input";
import { ACEITA_COMPROVANTE, MAX_COMPROVANTE, enviarComprovante } from "@/components/app/financeiro/upload";
import {
  CATEGORIA_DESPESA, CATEGORIAS_DESPESA_ATUAIS, METODO, TIPO_CONTRATO, brl, dividir, parcelas, parsePct,
} from "@/components/app/financeiro/money";
import { FinBusca } from "./busca";
import { enviarComprovanteLevantamento } from "./upload-levantamento";
import type { ModalApi } from "./modal";

const dmy = (iso: string) => iso.split("-").reverse().join("/");
const METODOS_MANUAIS = Object.entries(METODO).filter(([k]) => k !== "retencao");

/**
 * O arquivo do comprovante não vai para a server action (limite de 1 MB do corpo): sai do FormData antes,
 * e o `onOk` envia o arquivo direto ao Storage pela URL assinada.
 */
function semArquivo<A extends (fd: FormData) => Promise<unknown>>(action: A): A {
  return ((fd: FormData) => {
    const limpo = new FormData();
    for (const [k, v] of fd.entries()) if (k !== "comprovante") limpo.append(k, v);
    return action(limpo);
  }) as A;
}

function Cancelar({ api }: { api: ModalApi }) {
  return <button type="button" className="btn-ghost" onClick={api.cancel}>Cancelar</button>;
}

/** Campo de arquivo do comprovante (PDF ou imagem, até 10 MB). */
function CampoComprovante({ disabled, hint }: { disabled?: boolean; hint?: string }) {
  const [erro, setErro] = useState<string | null>(null);
  return (
    <label className="text-sm sm:col-span-6">Anexar comprovante (opcional)
      <input name="comprovante" type="file" accept={ACEITA_COMPROVANTE} className="input mt-1" disabled={disabled}
        aria-describedby="fin-comp-hint"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && f.size > MAX_COMPROVANTE) { setErro("Arquivo maior que 10 MB."); e.target.value = ""; } else setErro(null);
        }} />
      <span id="fin-comp-hint" className="hint mt-1 block">{hint ?? "PDF ou imagem, até 10 MB. Só quem acessa o financeiro abre o arquivo."}</span>
      {erro && <span role="alert" className="mt-1 block text-caption text-danger">{erro}</span>}
    </label>
  );
}

/* ---------------------------------------------------------------------
 * Novo lançamento a receber (valores fora de contrato)
 * ------------------------------------------------------------------- */

const TIPOS_AVULSOS: [string, string][] = [
  ["consulta", "Consulta"], ["acordo", "Acordo"], ["multa", "Multa contratual"], ["outro", "Outro"], ["honorario", "Honorário avulso (sem contrato)"],
];

export function NovoLancamentoForm({ api, hoje, podeBaixar, defaultProcess, defaultClient }: {
  api: ModalApi; hoje: string; podeBaixar: boolean; defaultProcess?: FinOption | null; defaultClient?: FinOption | null;
}) {
  const [cliente, setCliente] = useState<FinOption | null>(defaultClient ?? null);
  const [clienteKey, setClienteKey] = useState(0);
  const [desc, setDesc] = useState("");
  const [jaPago, setJaPago] = useState(false);
  return (
    <FinForm action={createEntryAction} className="grid grid-cols-1 gap-3 sm:grid-cols-6 [&>*]:min-w-0" submitLabel="Criar lançamento"
      extraButtons={<Cancelar api={api} />}
      onOk={() => { api.done("Lançamento criado."); }}>
      <input type="hidden" name="kind" value="receita" />
      <input type="hidden" name="desc_curta" value="1" />
      <div className="sm:col-span-6">
        <FinBusca name="process_id" kind="processes" label="Processo (opcional)" emptyOption="Sem processo" defaultValue={defaultProcess}
          onPick={(p) => {
            // Processo de um cliente: o cliente vem junto (se ainda não foi escolhido).
            if (p?.clientId && !cliente) { setCliente({ id: p.clientId, label: p.clientName ?? "" }); setClienteKey((k) => k + 1); }
          }} />
      </div>
      <div className="sm:col-span-6">
        <FinBusca key={clienteKey} name="client_id" kind="clients" label="Cliente" defaultValue={cliente} onPick={setCliente} placeholder="Busque pelo nome" />
      </div>
      <label className="text-sm sm:col-span-3">Tipo<span className="text-danger"> *</span>
        <select name="tipo" required defaultValue="" className="input mt-1">
          <option value="" disabled>Escolha o tipo</option>
          {TIPOS_AVULSOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      <label className="text-sm sm:col-span-3">Valor<span className="text-danger"> *</span>
        <span className="mt-1 block"><MoneyInput name="amount" required placeholder="0,00" /></span>
      </label>
      <label className="text-sm sm:col-span-4">Descrição<span className="text-danger"> *</span>
        <input name="description" required maxLength={120} className="input mt-1" value={desc} onChange={(e) => setDesc(e.target.value)}
          placeholder="Consulta inicial, acordo extrajudicial…" aria-describedby="nl-desc-hint" />
        <span id="nl-desc-hint" className="hint mt-1 flex justify-between gap-2"><span>Entra na mensagem de cobrança.</span><span className="tabular">{desc.length}/120</span></span>
      </label>
      <label className="text-sm sm:col-span-2">Vence em<input name="due_date" type="date" defaultValue={hoje} className="input mt-1" /></label>

      <details className="sm:col-span-6 rounded-lg border border-line px-4 py-3">
        <summary className="cursor-pointer text-sm text-ink-2">Mais opções: repetir, observação, já recebido</summary>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-6 [&>*]:min-w-0">
          <label className="text-sm sm:col-span-2">Repetir por
            <select name="repetir" className="input mt-1" defaultValue="1">
              <option value="1">Não repetir</option>
              {[2, 3, 4, 6, 10, 12, 18, 24].map((n) => <option key={n} value={n}>{n} meses</option>)}
            </select>
          </label>
          <label className="text-sm sm:col-span-4">Observação (interna)<input name="notes" maxLength={1000} className="input mt-1" /></label>
          {podeBaixar && (
            <div className="sm:col-span-6">
              <label className="inline-flex items-center gap-2 text-sm">
                <input type="checkbox" name="ja_pago" checked={jaPago} onChange={(e) => setJaPago(e.target.checked)} />Já recebido
              </label>
              {jaPago && (
                <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
                  <label className="text-sm">Data do pagamento<input name="paid_on" type="date" max={hoje} defaultValue={hoje} className="input mt-1" /></label>
                  <label className="text-sm">Forma
                    <select name="method" className="input mt-1" defaultValue="pix">{METODOS_MANUAIS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                  </label>
                </div>
              )}
            </div>
          )}
        </div>
      </details>
      <p className="hint sm:col-span-6">Honorários combinados entram por <Link href="/app/financeiro/contratos?novo=1" className="btn-link">contrato</Link>; reembolsos, pelas despesas.</p>
    </FinForm>
  );
}

/* ---------------------------------------------------------------------
 * Novo contrato de honorários (cliente → processo do cliente → tipo)
 * ------------------------------------------------------------------- */

export function ContratoForm({ api, hoje, defaultClient, defaultProcess }: {
  api: ModalApi; hoje: string; defaultClient?: FinOption | null; defaultProcess?: FinOption | null;
}) {
  const [cliente, setCliente] = useState<FinOption | null>(defaultClient ?? null);
  const [kind, setKind] = useState("fixo");
  const [total, setTotal] = useState(0);
  const [n, setN] = useState(3);
  const [monthly, setMonthly] = useState(0);
  const [first, setFirst] = useState(hoje);
  const [day, setDay] = useState("");
  const [end, setEnd] = useState("");

  const preview = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(first)) return [];
    const d = day ? Number(day) : null;
    if (kind === "fixo" && total) return [{ due: first, v: total }];
    if (kind === "parcelado" && total && n >= 2 && n <= 60) {
      const vs = dividir(total, n), ds = parcelas(first, n, d);
      return ds.map((due, i) => ({ due, v: vs[i] }));
    }
    if (kind === "mensal" && monthly) return parcelas(first, 12, d).filter((x) => !end || x <= end).map((due) => ({ due, v: monthly }));
    return [];
  }, [kind, total, n, monthly, first, day, end]);

  return (
    <FinForm action={createContractAction} className="grid grid-cols-1 gap-3 sm:grid-cols-6 [&>*]:min-w-0" submitLabel="Criar contrato"
      extraButtons={<Cancelar api={api} />}
      onOk={(r) => { api.done(r.criadas ? `Contrato criado. ${r.criadas} ${r.criadas === 1 ? "parcela foi" : "parcelas foram"} para A receber.` : "Contrato criado."); }}>
      <div className="sm:col-span-6"><FinBusca name="client_id" kind="clients" label="Cliente" required placeholder="Busque pelo nome" defaultValue={defaultClient} onPick={setCliente} /></div>
      <div className="sm:col-span-6">
        <FinBusca name="process_id" kind="processes" label={kind === "exito" ? "Processo" : "Processo (opcional)"} required={kind === "exito"} defaultValue={defaultProcess}
          clientId={cliente?.id ?? null} disabled={!cliente} disabledText="Sem processo" emptyOption={kind === "exito" ? undefined : "Sem processo"}
          hint={!cliente ? "Escolha o cliente para ver os processos dele." : kind === "exito" ? "No êxito, o honorário incide sobre o dinheiro que entrar neste processo." : undefined} />
      </div>
      <label className="text-sm sm:col-span-3">Tipo
        <select name="kind" className="input mt-1" value={kind} onChange={(e) => setKind(e.target.value)}>
          {Object.entries(TIPO_CONTRATO).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>

      {kind === "exito" ? (
        <>
          <label className="text-sm sm:col-span-3">Percentual sobre o que entrar<span className="text-danger"> *</span>
            <span className="relative mt-1 block">
              <input name="success_pct" inputMode="decimal" required className="input mono pr-8" placeholder="Ex.: 30 ou 12,5" />
              <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">%</span>
            </span>
          </label>
          <label className="text-sm sm:col-span-6">Sobre o quê (opcional)
            <input name="success_base" maxLength={120} className="input mt-1" placeholder="Ex.: valor da condenação, acordo, proveito econômico" />
          </label>
        </>
      ) : (
        <>
          {kind !== "mensal" ? (
            <label className="text-sm sm:col-span-3">Valor total<span className="text-danger"> *</span>
              <span className="mt-1 block"><MoneyInput name="total" required cents={total} onCents={setTotal} /></span>
            </label>
          ) : (
            <label className="text-sm sm:col-span-3">Valor por mês<span className="text-danger"> *</span>
              <span className="mt-1 block"><MoneyInput name="monthly" required cents={monthly} onCents={setMonthly} /></span>
            </label>
          )}
          {kind === "parcelado" && (
            <label className="text-sm sm:col-span-2">Número de parcelas
              <input name="installments" type="number" min={2} max={60} value={n} onChange={(e) => setN(Number(e.target.value))} className="input mt-1" aria-describedby="ct-n-hint" />
              <span id="ct-n-hint" className="hint mt-1 block">De 2 a 60.</span>
            </label>
          )}
          <label className={`text-sm ${kind === "parcelado" ? "sm:col-span-2" : "sm:col-span-3"}`}>Primeira parcela vence em<span className="text-danger"> *</span>
            <input name="first_due" type="date" required value={first} onChange={(e) => setFirst(e.target.value)} className="input mt-1" />
          </label>
          {kind !== "fixo" && (
            <label className={`text-sm ${kind === "parcelado" ? "sm:col-span-2" : "sm:col-span-3"}`}>Dia do vencimento{kind === "parcelado" ? " (opcional)" : ""}
              <input name="due_day" type="number" min={1} max={28} value={day} onChange={(e) => setDay(e.target.value)} className="input mt-1" placeholder="1 a 28" />
            </label>
          )}
          {kind === "mensal" && (
            <label className="text-sm sm:col-span-3">Até (opcional)
              <input name="end_date" type="date" value={end} min={first} onChange={(e) => setEnd(e.target.value)} className="input mt-1" aria-describedby="ct-ate-hint" />
              <span id="ct-ate-hint" className="hint mt-1 block">Em branco, a mensalidade continua até você encerrar o contrato.</span>
            </label>
          )}
        </>
      )}
      <label className="text-sm sm:col-span-6">Descrição<span className="text-danger"> *</span>
        <input name="description" required maxLength={200} defaultValue="Honorários" className="input mt-1" />
      </label>
      <label className="text-sm sm:col-span-6">Observação (opcional)
        <textarea name="notes" maxLength={1000} rows={3} className="input mt-1 min-h-20 font-sans" />
      </label>

      {kind !== "exito" && (
        <div className="sm:col-span-6" aria-live="polite">
          <p className="eyebrow mb-1">Prévia {kind === "mensal" ? "(próximos 12 meses; as mensalidades entram em A receber 3 meses à frente)" : ""}</p>
          {preview.length ? (
            <ol className="flex flex-wrap gap-2 text-caption">
              {preview.map((p, i) => <li key={i} className="badge border-line bg-sunken text-ink-2"><span className="font-mono tabular-nums">{dmy(p.due)}</span>&nbsp;·&nbsp;<span className="font-mono tabular-nums">{brl(p.v)}</span></li>)}
            </ol>
          ) : <p className="hint">Preencha o valor e a data para ver as parcelas.</p>}
        </div>
      )}
    </FinForm>
  );
}

/* ---------------------------------------------------------------------
 * Lançar despesa do processo
 * ------------------------------------------------------------------- */

const QUEM_PAGOU_FORM: [string, string][] = [["escritorio", "Escritório adiantou"], ["cliente", "Cliente pagou direto"], ["advogado", "Advogado(a) adiantou"]];

export function DespesaForm({ api, hoje, defaultProcess, reembolsoPadrao, podeReembolso = true }: {
  api: ModalApi; hoje: string; defaultProcess?: FinOption | null; reembolsoPadrao: string;
  /** false: quem só lança despesas ("fin.despesas") não cria o título de reembolso em A receber. */
  podeReembolso?: boolean;
}) {
  const [proc, setProc] = useState<FinOption | null>(defaultProcess ?? null);
  const [paidBy, setPaidBy] = useState("escritorio");
  const [reembolsa, setReembolsa] = useState(true);
  return (
    <FinForm action={semArquivo(createExpenseAction)}className="grid grid-cols-1 gap-3 sm:grid-cols-6 [&>*]:min-w-0" submitLabel="Lançar despesa"
      extraButtons={<Cancelar api={api} />}
      onOk={async (r, fd) => {
        const file = fd.get("comprovante");
        if (file instanceof File && file.size) {
          const erro = await enviarComprovante(r.id, file);
          if (erro) return { warn: `Despesa lançada, mas o comprovante não foi enviado: ${erro} Anexe de novo pela lista.` };
        }
        api.done("Despesa lançada.");
      }}>
      <div className="sm:col-span-6"><FinBusca name="process_id" kind="processes" label="Processo" required defaultValue={defaultProcess} onPick={setProc} /></div>
      <label className="text-sm sm:col-span-3">Categoria
        <select name="category" className="input mt-1" defaultValue="custas">{CATEGORIAS_DESPESA_ATUAIS.map((k) => <option key={k} value={k}>{CATEGORIA_DESPESA[k]}</option>)}</select>
      </label>
      <label className="text-sm sm:col-span-3">Valor<span className="text-danger"> *</span>
        <span className="mt-1 block"><MoneyInput name="amount" required placeholder="0,00" /></span>
      </label>
      <label className="text-sm sm:col-span-6">Descrição<span className="text-danger"> *</span>
        <input name="description" required maxLength={200} className="input mt-1" placeholder="Custas iniciais, diligência do oficial…" />
      </label>
      <label className="text-sm sm:col-span-3">Vence em (opcional)<input name="due_date" type="date" className="input mt-1" /></label>
      <label className="text-sm sm:col-span-3">Paga em (opcional)
        <input name="paid_on" type="date" max={hoje} defaultValue={hoje} className="input mt-1" aria-describedby="dp-paga-hint" />
        <span id="dp-paga-hint" className="hint mt-1 block">Deixe em branco se ainda não foi paga.</span>
      </label>
      <label className="text-sm sm:col-span-3">Quem pagou
        <select name="paid_by" className="input mt-1" value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
          {QUEM_PAGOU_FORM.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      {paidBy !== "cliente" && !podeReembolso ? (
        <p className="hint sm:col-span-6">Se o cliente for reembolsar, quem cuida do financeiro lança a cobrança do reembolso.</p>
      ) : paidBy !== "cliente" ? (
        <div className="grid grid-cols-1 gap-3 sm:col-span-6 sm:grid-cols-6 [&>*]:min-w-0">
          <label className="inline-flex items-center gap-2 text-sm sm:col-span-3">
            <input type="checkbox" name="reimbursable" checked={reembolsa} onChange={(e) => setReembolsa(e.target.checked)} />
            Cliente reembolsa
          </label>
          {reembolsa && <label className="text-sm sm:col-span-3">Cobrar reembolso em<input name="reimburse_due" type="date" defaultValue={reembolsoPadrao} className="input mt-1" /></label>}
          <p className="hint sm:col-span-6">{reembolsa ? "Cria um título \"Reembolso\" em A receber, cobrado do cliente." : "Fica só como custo do escritório."}</p>
        </div>
      ) : <p className="hint sm:col-span-6">Paga pelo cliente: fica só no histórico do processo.</p>}
      <CampoComprovante disabled={!proc} hint={proc ? undefined : "Escolha o processo antes de anexar o comprovante."} />
    </FinForm>
  );
}

/* ---------------------------------------------------------------------
 * Registrar levantamento (honorário sugerido, despesas a reter, comprovante)
 * ------------------------------------------------------------------- */

const TIPOS_LEV: [string, string][] = [["alvara", "Alvará"], ["rpv", "RPV"], ["precatorio", "Precatório"], ["outro", "Outro depósito judicial"], ["acordo", "Acordo"]];

export function LevantamentoForm({ api, hoje, defaultProcess }: { api: ModalApi; hoje: string; defaultProcess?: FinOption | null }) {
  const [proc, setProc] = useState<FinOption | null>(defaultProcess ?? null);
  const [info, setInfo] = useState<LevantamentoCtx>({ pct: null, contrato: null, reembolsos: [] });
  const [gross, setGross] = useState(0);
  const [pct, setPct] = useState("");
  const [mudar, setMudar] = useState(false);
  const [feeManual, setFeeManual] = useState(0);
  const [outras, setOutras] = useState(0);
  const [sel, setSel] = useState<Set<string>>(new Set());

  useEffect(() => {
    let vivo = true;
    if (!proc) { setInfo({ pct: null, contrato: null, reembolsos: [] }); setSel(new Set()); return; }
    levantamentoContextAction(proc.id).then((r) => {
      if (!vivo) return;
      setInfo(r);
      setSel(new Set(r.reembolsos.map((x) => x.id)));
      setPct((atual) => atual || (r.pct ? String(r.pct).replace(".", ",") : ""));
    }, () => { /* sem contexto: o formulário funciona sem sugestões */ });
    return () => { vivo = false; };
  }, [proc?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const pctN = parsePct(pct);
  const sugerido = pctN && gross ? Math.round((gross * pctN) / 100) : 0;
  const fee = mudar && feeManual ? feeManual : sugerido;
  const retidos = useMemo(() => info.reembolsos.filter((r) => sel.has(r.id)).reduce((s, r) => s + r.open_cents, 0), [info, sel]);
  const despesas = retidos + outras;
  const cliente = gross - fee - despesas;

  return (
    <FinForm action={semArquivo(createLevantamentoAction)}className="grid grid-cols-1 gap-3 sm:grid-cols-6 [&>*]:min-w-0" submitLabel="Registrar levantamento"
      extraButtons={<Cancelar api={api} />}
      onOk={async (r, fd) => {
        const file = fd.get("comprovante");
        if (file instanceof File && file.size) {
          const erro = await enviarComprovanteLevantamento(r.id, file);
          if (erro) return { warn: `Levantamento registrado, mas o comprovante não foi enviado: ${erro} Anexe de novo pela lista.` };
        }
        api.done("Levantamento registrado.");
      }}>
      <div className="sm:col-span-4"><FinBusca name="process_id" kind="processes" label="Processo" required defaultValue={defaultProcess} onPick={setProc} /></div>
      <label className="text-sm sm:col-span-2">Tipo
        <select name="kind" className="input mt-1" defaultValue="alvara">{TIPOS_LEV.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </label>
      <label className="text-sm sm:col-span-3">Valor que caiu na conta<span className="text-danger"> *</span>
        <span className="mt-1 block"><MoneyInput name="gross" required cents={gross} onCents={setGross} /></span>
      </label>
      <label className="text-sm sm:col-span-3">Caiu em<input name="received_on" type="date" max={hoje} defaultValue={hoje} className="input mt-1" /></label>

      <div className="rounded-lg border border-line p-4 sm:col-span-6">
        <div className="flex flex-wrap items-end gap-3">
          <label className="w-32 text-sm">Êxito (%)
            <input name="fee_pct" inputMode="decimal" className="input mono mt-1" value={pct} placeholder="20" onChange={(e) => setPct(e.target.value)} aria-describedby="lev-pct-hint" />
          </label>
          <p className="min-w-0 flex-1 text-sm text-ink-2">
            Honorário de êxito{mudar ? " (sugerido)" : ""}: <strong className="text-data text-ink">{brl(sugerido)}</strong>
          </p>
          {!mudar
            ? <button type="button" className="btn-ghost px-3 py-1.5 text-small" onClick={() => { setMudar(true); setFeeManual(sugerido); }}>Mudar o valor do honorário</button>
            : <button type="button" className="btn-ghost px-3 py-1.5 text-small" onClick={() => { setMudar(false); setFeeManual(0); }}>Voltar ao valor sugerido</button>}
        </div>
        {mudar ? (
          <label className="mt-3 block max-w-xs text-sm">Valor do honorário (opcional)
            <span className="mt-1 block"><MoneyInput name="fee" cents={feeManual} onCents={setFeeManual} /></span>
          </label>
        ) : <input type="hidden" name="fee" value="" />}
        <p id="lev-pct-hint" className="hint mt-2">
          {info.pct ? `Contrato de êxito do processo: ${String(info.pct).replace(".", ",")}%${info.contrato ? ` (${info.contrato})` : ""}. ` : proc ? "Este processo não tem contrato de êxito ativo: informe o percentual, se houver. " : ""}
          {mudar ? "Em branco, vale o valor sugerido pelo percentual." : "O honorário sai do percentual sobre o valor que caiu."}
        </p>
      </div>

      <fieldset className="sm:col-span-6">
        <legend className="text-sm">Despesas a reter</legend>
        <p className="hint">Reembolsos em aberto deste processo. Os marcados saem da parte do cliente e ficam quitados.</p>
        {info.reembolsos.length ? (
          <ul className="mt-1 space-y-1 text-sm">
            {info.reembolsos.map((r) => (
              <li key={r.id}>
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" name="reembolso_ids" value={r.id} checked={sel.has(r.id)}
                    onChange={(e) => setSel((s) => { const x = new Set(s); if (e.target.checked) x.add(r.id); else x.delete(r.id); return x; })} />
                  {r.description} <span className="text-data text-muted">{brl(r.open_cents)}</span>
                </label>
              </li>
            ))}
          </ul>
        ) : <p className="hint mt-1">{proc ? "Nenhum reembolso em aberto neste processo." : "Escolha o processo para ver os reembolsos em aberto."}</p>}
        <label className="mt-2 block max-w-xs text-sm">Outras despesas a reter
          <span className="mt-1 block"><MoneyInput name="outras_despesas" cents={outras} onCents={setOutras} /></span>
        </label>
      </fieldset>

      <label className="text-sm sm:col-span-6">Observação<input name="notes" maxLength={1000} className="input mt-1" placeholder="Nº do alvará, banco, conta…" /></label>
      <CampoComprovante />

      <div className="card bg-sunken p-4 sm:col-span-6" aria-live="polite">
        <p className="eyebrow mb-2">Resumo</p>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm text-ink-2 sm:max-w-md">
          <dt>Caiu na conta</dt><dd className="text-data text-right">{brl(gross)}</dd>
          <dt>− Honorário</dt><dd className="text-data text-right">{brl(fee)}</dd>
          <dt>− Despesas</dt><dd className="text-data text-right">{brl(despesas)}</dd>
          <dt className="font-semibold text-ink">= Parte do cliente</dt>
          <dd className={`text-data text-right font-semibold ${cliente < 0 ? "text-danger" : ""}`}>{brl(cliente)}</dd>
        </dl>
        {!gross ? <p className="mt-2 text-small text-muted">Falta o valor que caiu na conta.</p>
          : cliente < 0 ? <p role="alert" className="mt-2 text-small text-danger">Honorário e despesas passam do valor que caiu na conta.</p> : null}
      </div>
    </FinForm>
  );
}
