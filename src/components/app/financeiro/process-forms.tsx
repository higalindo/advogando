"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "@/lib/nav-painel";
import {
  createContractAction, createExpenseAction, createLevantamentoAction, levantamentoContextAction, setRepasseAction,
  type FinOption, type LevantamentoCtx,
} from "@/app/app/_actions/financeiro";
import { FinForm } from "./fin-form";
import { MoneyInput } from "./money-input";
import { FinCombobox } from "./combobox";
import { FinDialog } from "./dialog";
import { ACEITA_COMPROVANTE, MAX_COMPROVANTE, enviarComprovante } from "./upload";
import { CATEGORIA_DESPESA, METODO, QUEM_PAGOU, TIPO_CONTRATO, TIPO_LEVANTAMENTO, brl, dividir, parcelas, parsePct } from "./money";

const dmy = (iso: string) => iso.split("-").reverse().join("/");

/* ---------------------------------------------------------------------
 * Despesa do processo (com comprovante)
 * ------------------------------------------------------------------- */

export function ExpenseForm({ hoje, defaultProcess, reembolsoPadrao }: { hoje: string; defaultProcess?: FinOption | null; reembolsoPadrao: string }) {
  const [paidBy, setPaidBy] = useState("escritorio");
  const [reembolsa, setReembolsa] = useState(true);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const router = useRouter();
  return (
    <FinForm action={createExpenseAction} className="grid grid-cols-1 gap-3 sm:grid-cols-6 [&>*]:min-w-0" submitLabel="Salvar despesa" okText="Despesa salva."
      onOk={async (r, fd) => {
        setPaidBy("escritorio"); setReembolsa(true);
        const file = fd.get("comprovante");
        if (!(file instanceof File) || !file.size) return;
        const erro = await enviarComprovante(r.id, file);
        if (erro) return { warn: `Despesa salva, mas o comprovante não foi enviado: ${erro} Anexe de novo pela lista.` };
        router.refresh();
      }}>
      <div className="sm:col-span-6"><FinCombobox name="process_id" kind="processes" label="Processo" required defaultValue={defaultProcess} /></div>
      <label className="text-sm sm:col-span-4">Descrição<span className="text-danger"> *</span>
        <input name="description" required maxLength={200} className="input mt-1" placeholder="Custas iniciais, diligência do oficial…" />
      </label>
      <label className="text-sm sm:col-span-2">Valor<span className="text-danger"> *</span>
        <span className="mt-1 block"><MoneyInput name="amount" required placeholder="0,00" /></span>
      </label>
      <label className="text-sm sm:col-span-2">Categoria
        <select name="category" className="input mt-1" defaultValue="custas">{Object.entries(CATEGORIA_DESPESA).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </label>
      <label className="text-sm sm:col-span-2">Data<input name="spent_on" type="date" defaultValue={hoje} className="input mt-1" /></label>
      <label className="text-sm sm:col-span-2">Quem pagou
        <select name="paid_by" className="input mt-1" value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
          {Object.entries(QUEM_PAGOU).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      {paidBy !== "cliente" ? (
        <div className="sm:col-span-6 grid grid-cols-1 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
          <label className="inline-flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="reimbursable" checked={reembolsa} onChange={(e) => setReembolsa(e.target.checked)} />
            Cliente reembolsa (cria um título &quot;Reembolso&quot; em A receber)
          </label>
          {reembolsa && <label className="text-sm">Cobrar reembolso em<input name="reimburse_due" type="date" defaultValue={reembolsoPadrao} className="input mt-1" /></label>}
        </div>
      ) : <p className="hint sm:col-span-6">Paga pelo cliente: fica só no histórico do processo.</p>}
      <label className="text-sm sm:col-span-6">Comprovante (PDF ou imagem, até 10 MB)
        <input name="comprovante" type="file" accept={ACEITA_COMPROVANTE} className="input mt-1"
          aria-describedby={fileErr ? "fin-comprovante-erro" : undefined}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f && f.size > MAX_COMPROVANTE) { setFileErr("Arquivo maior que 10 MB."); e.target.value = ""; } else setFileErr(null);
          }} />
        {fileErr && <span id="fin-comprovante-erro" role="alert" className="mt-1 block text-caption text-danger">{fileErr}</span>}
      </label>
    </FinForm>
  );
}

/* ---------------------------------------------------------------------
 * Levantamento (alvará, RPV, precatório) com resumo ao vivo
 * ------------------------------------------------------------------- */

export function LevantamentoForm({ hoje, defaultProcess }: { hoje: string; defaultProcess?: FinOption | null }) {
  const [proc, setProc] = useState<FinOption | null>(defaultProcess ?? null);
  const [info, setInfo] = useState<LevantamentoCtx>({ pct: null, contrato: null, reembolsos: [] });
  const [gross, setGross] = useState(0);
  const [fee, setFee] = useState(0);
  const [feeTouched, setFeeTouched] = useState(false);
  const [pct, setPct] = useState("");
  const [outras, setOutras] = useState(0);
  const [sel, setSel] = useState<Set<string>>(new Set());
  // Recarrega os reembolsos em aberto depois de salvar (os retidos deixam de aparecer)
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    let vivo = true;
    if (!proc) { setInfo({ pct: null, contrato: null, reembolsos: [] }); setSel(new Set()); return; }
    levantamentoContextAction(proc.id).then((r) => {
      if (!vivo) return;
      setInfo(r);
      setSel(new Set(r.reembolsos.map((x) => x.id)));
      setPct((atual) => atual || (r.pct ? String(r.pct).replace(".", ",") : ""));
    }, () => { /* sem contexto: o formulário continua funcionando sem sugestões */ });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proc?.id, recarga]);

  // Honorário sugerido = % × levantado (até a pessoa digitar outro valor)
  const pctN = parsePct(pct);
  useEffect(() => {
    if (!feeTouched) setFee(pctN && gross ? Math.round((gross * pctN) / 100) : 0);
  }, [gross, pctN, feeTouched]);

  const retidos = useMemo(() => info.reembolsos.filter((r) => sel.has(r.id)).reduce((s, r) => s + r.open_cents, 0), [info, sel]);
  const despesas = retidos + outras;
  const cliente = gross - fee - despesas;

  return (
    <FinForm action={createLevantamentoAction} className="grid grid-cols-1 gap-3 sm:grid-cols-6 [&>*]:min-w-0" submitLabel="Registrar levantamento" okText="Levantamento registrado."
      onOk={() => {
        // O formulário é limpo depois do sucesso; o combobox volta ao processo padrão e o resumo acompanha.
        setGross(0); setFee(0); setFeeTouched(false); setPct(""); setOutras(0);
        setProc(defaultProcess ?? null);
        setRecarga((n) => n + 1);
      }}>
      <div className="sm:col-span-4"><FinCombobox name="process_id" kind="processes" label="Processo" required defaultValue={defaultProcess} onPick={setProc} /></div>
      <label className="text-sm sm:col-span-2">Tipo
        <select name="kind" className="input mt-1" defaultValue="alvara">{Object.entries(TIPO_LEVANTAMENTO).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </label>
      <label className="text-sm sm:col-span-2">Data do levantamento<input name="received_on" type="date" max={hoje} defaultValue={hoje} className="input mt-1" /></label>
      <label className="text-sm sm:col-span-2">Valor levantado<span className="text-danger"> *</span>
        <span className="mt-1 block"><MoneyInput name="gross" required cents={gross} onCents={setGross} /></span>
      </label>
      <label className="text-sm sm:col-span-1">Êxito (%)
        <input name="fee_pct" inputMode="decimal" className="input mono mt-1" value={pct} placeholder="20"
          onChange={(e) => { setPct(e.target.value); setFeeTouched(false); }} aria-describedby="lev-pct-hint" />
      </label>
      <label className="text-sm sm:col-span-1">Honorário
        <span className="mt-1 block"><MoneyInput name="fee" cents={fee} onCents={(c) => { setFee(c); setFeeTouched(true); }} /></span>
      </label>
      <p id="lev-pct-hint" className="hint sm:col-span-6">
        {info.pct ? `Contrato de êxito do processo: ${String(info.pct).replace(".", ",")}%${info.contrato ? ` (${info.contrato})` : ""}. ` : ""}
        O honorário é sugerido pelo percentual; você pode digitar outro valor.
      </p>

      <fieldset className="sm:col-span-6">
        <legend className="text-sm">Despesas a reter</legend>
        {info.reembolsos.length ? (
          <ul className="mt-1 space-y-1 text-sm">
            {info.reembolsos.map((r) => (
              <li key={r.id}>
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" name="reembolso_ids" value={r.id} checked={sel.has(r.id)}
                    onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} />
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

      <div className="card bg-sunken p-4 sm:col-span-6" aria-live="polite">
        <p className="eyebrow mb-2">Resumo</p>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm text-ink-2 sm:max-w-md">
          <dt>Levantado</dt><dd className="text-data text-right">{brl(gross)}</dd>
          <dt>− Honorário</dt><dd className="text-data text-right">{brl(fee)}</dd>
          <dt>− Despesas</dt><dd className="text-data text-right">{brl(despesas)}</dd>
          <dt className="font-semibold text-ink">= Valor do cliente</dt>
          <dd className={`text-data text-right font-semibold ${cliente < 0 ? "text-danger" : ""}`}>{brl(cliente)}</dd>
        </dl>
        {cliente < 0 && <p role="alert" className="mt-2 text-small text-danger">Honorário e despesas passam do valor levantado.</p>}
      </div>
    </FinForm>
  );
}

/** Marcar repasse feito (data + forma) — o desfazer fica na lista. */
export function RepasseButton({ id, valor, hoje }: { id: string; valor: number; hoje: string }) {
  return (
    <FinDialog trigger="Repassar" triggerClass="btn-primary px-2 py-1 text-xs" title={`Repasse ao cliente: ${brl(valor)}`}>
      {(close) => (
        <FinForm action={async (fd) => {
          const r = await setRepasseAction(id, { done: true, date: String(fd.get("date") ?? ""), method: String(fd.get("method") ?? "") });
          if (r.ok) close();
          return r;
        }} className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0" submitLabel="Confirmar repasse" reset={false}>
          <label className="text-sm">Data<input name="date" type="date" max={hoje} defaultValue={hoje} className="input mt-1" /></label>
          <label className="text-sm">Forma
            <select name="method" className="input mt-1" defaultValue="pix">{Object.entries(METODO).filter(([k]) => k !== "retencao").map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
        </FinForm>
      )}
    </FinDialog>
  );
}

/* ---------------------------------------------------------------------
 * Contrato de honorários com prévia das parcelas
 * ------------------------------------------------------------------- */

export function ContractForm({ hoje, defaultClient }: { hoje: string; /** Cliente já escolhido (ex.: ficha do cliente). */ defaultClient?: FinOption | null }) {
  const [kind, setKind] = useState("parcelado");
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
    if (kind === "mensal" && monthly) {
      return parcelas(first, 12, d).filter((x) => !end || x <= end).map((due) => ({ due, v: monthly }));
    }
    return [];
  }, [kind, total, n, monthly, first, day, end]);

  return (
    <FinForm action={createContractAction} className="grid grid-cols-1 gap-3 sm:grid-cols-6 [&>*]:min-w-0" submitLabel="Salvar contrato"
      onOk={(r) => {
        setTotal(0); setMonthly(0); setN(3); setFirst(hoje); setDay(""); setEnd("");
        return r.criadas ? `Contrato salvo. ${r.criadas} ${r.criadas === 1 ? "parcela gerada" : "parcelas geradas"} em A receber.` : "Contrato salvo.";
      }}>
      <fieldset className="sm:col-span-6">
        <legend className="text-sm">Tipo de contrato</legend>
        <div className="mt-1 flex flex-wrap gap-4 text-sm">
          {Object.entries(TIPO_CONTRATO).map(([k, l]) => (
            <label key={k} className="inline-flex items-center gap-2"><input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} />{l}</label>
          ))}
        </div>
      </fieldset>
      <label className="text-sm sm:col-span-6">Descrição<span className="text-danger"> *</span>
        <input name="description" required maxLength={200} className="input mt-1" placeholder="Honorários contratuais — ação de cobrança" />
      </label>
      <div className="sm:col-span-3"><FinCombobox name="client_id" kind="clients" label="Cliente" required={kind !== "exito"} defaultValue={defaultClient} /></div>
      <div className="sm:col-span-3"><FinCombobox name="process_id" kind="processes" label="Processo" required={kind === "exito"} hint={kind === "exito" ? "Obrigatório no êxito: o honorário nasce no levantamento." : "Opcional."} /></div>

      {kind === "exito" ? (
        <label className="text-sm sm:col-span-2">Percentual de êxito<span className="text-danger"> *</span>
          <input name="success_pct" inputMode="decimal" required className="input mono mt-1" placeholder="20" />
        </label>
      ) : (
        <>
          {kind !== "mensal" ? (
            <label className="text-sm sm:col-span-2">Valor total<span className="text-danger"> *</span>
              <span className="mt-1 block"><MoneyInput name="total" required cents={total} onCents={setTotal} /></span>
            </label>
          ) : (
            <label className="text-sm sm:col-span-2">Valor mensal<span className="text-danger"> *</span>
              <span className="mt-1 block"><MoneyInput name="monthly" required cents={monthly} onCents={setMonthly} /></span>
            </label>
          )}
          {kind === "parcelado" && (
            <label className="text-sm sm:col-span-1">Parcelas
              <input name="installments" type="number" min={2} max={60} value={n} onChange={(e) => setN(Number(e.target.value))} className="input mt-1" />
            </label>
          )}
          <label className="text-sm sm:col-span-2">{kind === "fixo" ? "Vencimento" : "1º vencimento"}<span className="text-danger"> *</span>
            <input name="first_due" type="date" required value={first} onChange={(e) => setFirst(e.target.value)} className="input mt-1" />
          </label>
          {kind !== "fixo" && (
            <label className="text-sm sm:col-span-1">Dia (1–28)
              <input name="due_day" type="number" min={1} max={28} value={day} onChange={(e) => setDay(e.target.value)} className="input mt-1" placeholder="—" />
            </label>
          )}
          {kind === "mensal" && (
            <label className="text-sm sm:col-span-2">Até (opcional)
              <input name="end_date" type="date" value={end} min={first} onChange={(e) => setEnd(e.target.value)} className="input mt-1" />
            </label>
          )}
        </>
      )}
      <label className="text-sm sm:col-span-6">Observação<input name="notes" maxLength={1000} className="input mt-1" /></label>

      {kind !== "exito" && (
        <div className="sm:col-span-6" aria-live="polite">
          <p className="eyebrow mb-1">Prévia {kind === "mensal" ? "(próximos 12 meses; geramos 3 meses à frente e o resto mês a mês)" : ""}</p>
          {preview.length ? (
            <ol className="flex flex-wrap gap-2 text-caption">
              {preview.map((p, i) => <li key={i} className="badge border-line bg-sunken text-ink-2"><span className="font-mono tabular-nums">{dmy(p.due)}</span>&nbsp;·&nbsp;<span className="font-mono tabular-nums">{brl(p.v)}</span></li>)}
            </ol>
          ) : <p className="hint">Preencha valor e vencimento para ver as parcelas.</p>}
        </div>
      )}
    </FinForm>
  );
}
