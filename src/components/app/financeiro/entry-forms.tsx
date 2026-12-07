"use client";
import Link from "@/components/link";
import { useEffect, useState } from "react";
import { Ban, Pencil, RotateCcw, Trash2, X } from "lucide-react";
import { ActionButton } from "@/components/app/action";
import {
  cancelEntryAction, createEntryAction, deleteEntryAction, registerPaymentAction, reopenEntryAction, undoPaymentAction, updateEntryAction,
  type FinOption,
} from "@/app/app/_actions/financeiro";
import { FinForm } from "./fin-form";
import { MoneyInput } from "./money-input";
import { FinCombobox } from "./combobox";
import { FinDialog } from "./dialog";
import { METODO, STATUS_TITULO, TIPO_RECEITA, brl, diasEntre, parseMoney, situacaoTitulo, vencimentoRelativo } from "./money";

const METODOS_MANUAIS = Object.entries(METODO).filter(([k]) => k !== "retencao");

/* ---------------------------------------------------------------------
 * Novo lançamento
 * ------------------------------------------------------------------- */

export type FinPermsProp = { lancar: boolean; baixar: boolean; excluir: boolean };
const TUDO: FinPermsProp = { lancar: true, baixar: true, excluir: true };

export function EntryForm({ kind: fixedKind, hoje, defaultProcess, defaultClient, podeBaixar = true }: {
  kind?: "receita" | "despesa";
  hoje: string;
  defaultProcess?: FinOption | null;
  defaultClient?: FinOption | null;
  /** Mostra "Já recebido/pago" (exige permissão de registrar pagamento). */
  podeBaixar?: boolean;
}) {
  const [kind, setKind] = useState<"receita" | "despesa">(fixedKind ?? "receita");
  const [jaPago, setJaPago] = useState(false);
  return (
    <FinForm action={createEntryAction} className="grid grid-cols-1 gap-3 sm:grid-cols-6 [&>*]:min-w-0" submitLabel="Salvar lançamento" okText="Lançamento salvo."
      onOk={() => { setJaPago(false); }}>
      {fixedKind ? <input type="hidden" name="kind" value={fixedKind} /> : (
        <fieldset className="sm:col-span-6">
          <legend className="text-sm">Tipo</legend>
          <div className="mt-1 flex gap-4 text-sm">
            <label className="inline-flex items-center gap-2"><input type="radio" name="kind" value="receita" checked={kind === "receita"} onChange={() => setKind("receita")} />A receber</label>
            <label className="inline-flex items-center gap-2"><input type="radio" name="kind" value="despesa" checked={kind === "despesa"} onChange={() => setKind("despesa")} />A pagar (despesa do escritório)</label>
          </div>
        </fieldset>
      )}
      <label className="text-sm sm:col-span-4">Descrição<span className="text-danger"> *</span>
        <input name="description" required maxLength={200} className="input mt-1"
          placeholder={kind === "receita" ? "Consulta inicial, acordo, honorários…" : "Aluguel, software, contador…"} />
      </label>
      <label className="text-sm sm:col-span-2">Valor<span className="text-danger"> *</span>
        <span className="mt-1 block"><MoneyInput name="amount" required placeholder="0,00" /></span>
      </label>
      <label className="text-sm sm:col-span-2">Vencimento
        <input name="due_date" type="date" className="input mt-1" />
      </label>
      {kind === "receita" ? (
        <label className="text-sm sm:col-span-2">Tipo de receita
          <select name="tipo" className="input mt-1" defaultValue="honorario">
            {Object.entries(TIPO_RECEITA).filter(([k]) => k !== "reembolso" && k !== "exito").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
      ) : (
        <label className="text-sm sm:col-span-2">Categoria
          <input name="category" maxLength={60} className="input mt-1" list="fin-categorias" placeholder="Aluguel, software…" />
          <datalist id="fin-categorias">{["Aluguel", "Software", "Contador", "Internet e telefone", "Anuidade OAB", "Impostos", "Material", "Pessoal", "Outros"].map((c) => <option key={c} value={c} />)}</datalist>
        </label>
      )}
      <label className="text-sm sm:col-span-2">Repetir por
        <select name="repetir" className="input mt-1" defaultValue="1" aria-describedby="fin-repetir-hint">
          <option value="1">Não repetir</option>
          {[2, 3, 4, 6, 10, 12, 18, 24].map((n) => <option key={n} value={n}>{n} meses</option>)}
        </select>
        <span id="fin-repetir-hint" className="hint mt-1 block">Cria um lançamento por mês.</span>
      </label>
      {kind === "receita" && (
        <>
          <div className="sm:col-span-3"><FinCombobox name="client_id" kind="clients" label="Cliente" defaultValue={defaultClient} /></div>
          <div className="sm:col-span-3"><FinCombobox name="process_id" kind="processes" label="Processo" defaultValue={defaultProcess} hint="Sem cliente, usamos o do processo." /></div>
        </>
      )}
      <label className="text-sm sm:col-span-6">Observação
        <input name="notes" maxLength={1000} className="input mt-1" />
      </label>
      {podeBaixar && <div className="sm:col-span-6">
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" name="ja_pago" checked={jaPago} onChange={(e) => setJaPago(e.target.checked)} />
          {kind === "receita" ? "Já recebido" : "Já pago"}
        </label>
        {jaPago && <p className="hint mt-1">Se repetir, só o primeiro mês fica pago; os outros entram em aberto.</p>}
        {jaPago && (
          <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
            <label className="text-sm">Data do pagamento<input name="paid_on" type="date" max={hoje} defaultValue={hoje} className="input mt-1" /></label>
            <label className="text-sm">Forma
              <select name="method" className="input mt-1" defaultValue="pix">{METODOS_MANUAIS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </label>
          </div>
        )}
      </div>}
    </FinForm>
  );
}

/* ---------------------------------------------------------------------
 * Ações da linha: pagar, editar, cancelar/reabrir, excluir
 * ------------------------------------------------------------------- */

export type EntryRowData = {
  id: string;
  kind: "receita" | "despesa";
  status: string;
  description: string;
  amount_cents: number;
  paid_cents: number;
  open_cents: number;
  due_date: string | null;
  category: string | null;
  tipo: string | null;
  notes: string | null;
  client: FinOption | null;
  process: FinOption | null;
  fromLevantamento: boolean;
  payments: { id: string; amount_cents: number; paid_on: string; method: string; receipt_no: number | null; levantamento: boolean }[];
};

/* ---------------------------------------------------------------------
 * Aviso do último pagamento com link do recibo.
 * Fica fora da linha da tabela: quando o título é quitado, a linha sai do filtro "Em aberto"
 * (e o diálogo some junto); o aviso continua na página com o link do recibo.
 * ------------------------------------------------------------------- */

const EVT_PAGAMENTO = "fin:pagamento";
type PagamentoEvt = { paymentId: string; kind: "receita" | "despesa"; description: string; valor: string };

export function UltimoRecibo() {
  const [p, setP] = useState<PagamentoEvt | null>(null);
  useEffect(() => {
    const on = (ev: Event) => setP((ev as CustomEvent<PagamentoEvt>).detail);
    window.addEventListener(EVT_PAGAMENTO, on);
    return () => window.removeEventListener(EVT_PAGAMENTO, on);
  }, []);
  if (!p) return null;
  return (
    <div role="status" className="card flex flex-wrap items-center gap-3 border-brand/30 bg-brand-50 p-3 text-sm">
      <span className="min-w-0 flex-1">{p.kind === "receita" ? "Recebimento" : "Pagamento"} de <strong className="text-data">{p.valor}</strong> registrado: {p.description}.</span>
      {p.kind === "receita" && <Link href={`/app/financeiro/recibo/${p.paymentId}`} target="_blank" className="btn-link">Abrir recibo</Link>}
      <button type="button" className="text-muted hover:text-ink" aria-label="Fechar aviso" onClick={() => setP(null)}><X size={16} aria-hidden /></button>
    </div>
  );
}

export function PaymentButton({ e, hoje }: { e: EntryRowData; hoje: string }) {
  if (e.status === "cancelado" || e.open_cents <= 0) return null;
  return (
    <FinDialog trigger={e.kind === "receita" ? "Receber" : "Pagar"} triggerClass="btn-primary px-2 py-1 text-xs"
      title={e.kind === "receita" ? "Registrar recebimento" : "Registrar pagamento"}>
      {(close) => <PaymentBody e={e} hoje={hoje} close={close} />}
    </FinDialog>
  );
}

/**
 * Conteúdo do diálogo Receber/Pagar. Fica num componente próprio: o diálogo desmonta ao fechar,
 * então mensagem de sucesso/erro e link do recibo não reaparecem ao abrir de novo.
 */
function PaymentBody({ e, hoje, close }: { e: EntryRowData; hoje: string; close: () => void }) {
  const [paymentId, setPaymentId] = useState<string | null>(null);
  // Depois de registrar, troca o formulário pela confirmação (evita registrar o mesmo valor duas vezes).
  if (paymentId) {
    return (
      <div className="space-y-3 text-sm">
        <p role="status" className="text-brand">{e.kind === "receita" ? "Recebimento registrado." : "Pagamento registrado."}</p>
        <div className="flex flex-wrap items-center gap-3">
          {e.kind === "receita" && <Link href={`/app/financeiro/recibo/${paymentId}`} className="btn-link" target="_blank">Abrir recibo para imprimir</Link>}
          <button type="button" className="btn-ghost ml-auto" onClick={close}>Fechar</button>
        </div>
      </div>
    );
  }
  return (
        <div>
          <p className="mb-3 text-sm text-ink-2">{e.description}<span className="block text-caption text-muted">Saldo em aberto: <strong className="text-data">{brl(e.open_cents)}</strong>{e.paid_cents > 0 && ` · já pago ${brl(e.paid_cents)}`}</span></p>
          <FinForm action={registerPaymentAction.bind(null, e.id)} className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0" submitLabel="Registrar" okText="Pagamento registrado."
            reset={false} onOk={(r, fd) => {
              const pid = (r as { paymentId?: string }).paymentId ?? null;
              setPaymentId(pid);
              if (!pid) return;
              const detail: PagamentoEvt = { paymentId: pid, kind: e.kind, description: e.description, valor: brl(parseMoney(fd.get("amount")) ?? 0) };
              window.dispatchEvent(new CustomEvent<PagamentoEvt>(EVT_PAGAMENTO, { detail }));
            }}>
            <label className="text-sm">Valor
              <span className="mt-1 block"><MoneyInput name="amount" defaultCents={e.open_cents} required aria-describedby={`parcial-${e.id}`} /></span>
              <span id={`parcial-${e.id}`} className="hint mt-1 block">Menos que o saldo = pagamento parcial.</span>
            </label>
            <label className="text-sm">Data<input name="paid_on" type="date" max={hoje} defaultValue={hoje} required className="input mt-1" /></label>
            <label className="text-sm">Forma
              <select name="method" className="input mt-1" defaultValue="pix">{METODOS_MANUAIS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </label>
            <label className="text-sm">Observação<input name="notes" maxLength={300} className="input mt-1" /></label>
          </FinForm>
        </div>
  );
}

export function EntryActions({ e, hoje, fin = TUDO }: { e: EntryRowData; hoje: string; fin?: FinPermsProp }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      {fin.baixar && <PaymentButton e={e} hoje={hoje} />}
      <FinDialog trigger={<><Pencil size={14} aria-hidden className="shrink-0" /><span className="sm:hidden">Detalhes</span></>}
        triggerClass="btn-ghost gap-1.5 px-2.5 py-1.5 text-xs max-sm:min-h-10" triggerLabel={`Detalhes de ${e.description}`} title="Lançamento" wide>
        {(close) => <EntryDetail e={e} hoje={hoje} close={close} fin={fin} />}
      </FinDialog>
    </div>
  );
}

/* Selo de situação igual ao da lista (vencido no tom crítico, parcial no tom "próximo"). */
const SITUACAO_CLS: Record<string, string> = {
  vencido: "border-deadline-critical-line bg-deadline-critical-bg text-deadline-critical",
  parcial: "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon",
  pago: "border-brand-100 bg-brand-50 text-brand-700",
};
const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/** Resumo no topo do detalhe: valor, situação, saldo, atraso e os vínculos do título. Só leitura. */
function EntryResumo({ e, hoje }: { e: EntryRowData; hoje: string }) {
  const receita = e.kind === "receita";
  const s = situacaoTitulo(e.status, e.due_date, hoje);
  const st = STATUS_TITULO[s];
  const emAberto = (e.status === "aberto" || e.status === "parcial") && e.open_cents > 0;
  const atraso = emAberto && e.due_date && e.due_date < hoje ? diasEntre(e.due_date, hoje) : 0;
  const relativo = emAberto ? vencimentoRelativo(e.due_date, hoje) : null;
  const selo = s === "parcial" && atraso > 0 ? "Parcial · vencido" : s === "pago" && receita ? "Recebido" : st.label;
  const ultimo = e.payments.length ? e.payments[e.payments.length - 1] : null;
  return (
    <section aria-label="Resumo do lançamento" className="rounded-[14px] border border-line bg-sunken/50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className={`mono min-w-0 text-[1.5rem] leading-8 font-semibold tracking-[-0.02em] [overflow-wrap:anywhere] ${e.status === "cancelado" ? "text-muted line-through" : s === "pago" && receita ? "text-brand-700" : "text-ink"}`}>{brl(e.amount_cents)}</p>
        <span className={`badge rounded-md whitespace-nowrap ${SITUACAO_CLS[s] ?? st.cls}`}>{selo}</span>
      </div>
      <p className="mt-1 text-small text-ink-2">
        {e.due_date ? <>Vencimento <span className="text-data">{dmy(e.due_date)}</span>{relativo && atraso === 0 ? <span className="text-muted"> ({relativo})</span> : null}</> : "Sem vencimento"}
        {e.status === "parcial" && <> · <span className="whitespace-nowrap">falta <strong className="text-data font-semibold text-ink">{brl(e.open_cents)}</strong></span> <span className="whitespace-nowrap text-muted">({receita ? "recebido" : "pago"} {brl(e.paid_cents)})</span></>}
        {e.status === "pago" && ultimo && <> · {receita ? "recebido" : "pago"} em <span className="text-data">{dmy(ultimo.paid_on)}</span></>}
      </p>
      {atraso > 0 && (
        <p className="mt-3 rounded-lg border border-deadline-critical-line bg-deadline-critical-bg px-3 py-2 text-small text-deadline-critical">
          Venceu há {atraso === 1 ? "1 dia" : `${atraso} dias`}. {receita ? "Vale um lembrete ao cliente." : "Confira se a conta já foi paga."}
        </p>
      )}
      {(e.client || e.process) && (
        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-small">
          {e.client && <Link href={`/app/clientes/${e.client.id}`} className="btn-link inline-flex min-h-10 min-w-0 items-center sm:min-h-0"><span className="truncate">{e.client.label}</span></Link>}
          {e.process && <Link href={`/app/processos/${e.process.id}`} className="mono inline-flex min-h-10 min-w-0 items-center text-muted hover:text-ink sm:min-h-0 [overflow-wrap:anywhere]">{e.process.label}</Link>}
        </p>
      )}
    </section>
  );
}

function EntryDetail({ e, hoje, close, fin }: { e: EntryRowData; hoje: string; close: () => void; fin: FinPermsProp }) {
  const editavel = fin.lancar && !e.fromLevantamento && e.status !== "cancelado";
  return (
    <div className="space-y-5">
      <EntryResumo e={e} hoje={hoje} />
      {editavel ? (
        <FinForm action={updateEntryAction.bind(null, e.id)} className="grid grid-cols-1 gap-3 sm:grid-cols-6 [&>*]:min-w-0" reset={false} okText="Alterações salvas.">
          <label className="text-sm sm:col-span-4">Descrição<input name="description" required maxLength={200} defaultValue={e.description} className="input mt-1" /></label>
          <label className="text-sm sm:col-span-2">Valor<span className="mt-1 block"><MoneyInput name="amount" defaultCents={e.amount_cents} required /></span></label>
          <label className="text-sm sm:col-span-2">Vencimento<input name="due_date" type="date" defaultValue={e.due_date ?? ""} className="input mt-1" /></label>
          {e.kind === "receita" ? (
            <label className="text-sm sm:col-span-2">Tipo
              <select name="tipo" className="input mt-1" defaultValue={e.tipo ?? "honorario"}>
                {Object.entries(TIPO_RECEITA).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
          ) : (
            <label className="text-sm sm:col-span-2">Categoria<input name="category" maxLength={60} defaultValue={e.category ?? ""} className="input mt-1" /></label>
          )}
          <div className="sm:col-span-2" />
          {e.kind === "receita" && (
            <>
              <div className="sm:col-span-3"><FinCombobox name="client_id" kind="clients" label="Cliente" defaultValue={e.client} /></div>
              <div className="sm:col-span-3"><FinCombobox name="process_id" kind="processes" label="Processo" defaultValue={e.process} /></div>
            </>
          )}
          <label className="text-sm sm:col-span-6">Observação<input name="notes" maxLength={1000} defaultValue={e.notes ?? ""} className="input mt-1" /></label>
        </FinForm>
      ) : (
        <div className="text-sm text-ink-2">
          <p className="font-semibold text-ink">{e.description}</p>
          <p className="mt-1">
            {e.fromLevantamento ? "Honorário gerado por um levantamento. Para mudar, exclua e refaça o levantamento."
              : e.status === "cancelado" ? "Título cancelado. Reabra para editar." : "Sua função não permite editar lançamentos."}
          </p>
        </div>
      )}

      <section aria-label="Pagamentos">
        <h3 className="eyebrow mb-2">Pagamentos</h3>
        {e.payments.length ? (
          <ul className="divide-y divide-line text-sm">
            {e.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="text-data">{brl(p.amount_cents)}</span>
                <span className="text-muted">{p.paid_on.split("-").reverse().join("/")} · {METODO[p.method] ?? p.method}</span>
                <span className="ml-auto flex items-center gap-2">
                  {e.kind === "receita" && <Link href={`/app/financeiro/recibo/${p.id}`} target="_blank" className="btn-link text-xs">Recibo{p.receipt_no ? ` nº ${p.receipt_no}` : ""}</Link>}
                  {!p.levantamento && fin.baixar && (
                    <ActionButton action={undoPaymentAction.bind(null, p.id)} className="btn-ghost px-2 py-1 text-xs"
                      confirm={`Desfazer o pagamento de ${brl(p.amount_cents)}? O título volta a ficar em aberto.`}>
                      <RotateCcw size={12} aria-hidden className="shrink-0" />Desfazer
                    </ActionButton>
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">Nenhum pagamento ainda.</p>}
        {fin.baixar && e.status !== "cancelado" && e.open_cents > 0 && <div className="mt-2"><PaymentButton e={e} hoje={hoje} /></div>}
      </section>

      {!e.fromLevantamento && (fin.lancar || fin.excluir) && (
        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          {!fin.lancar ? null : e.status === "cancelado" ? (
            <ActionButton action={reopenEntryAction.bind(null, e.id)} className="btn-ghost text-sm"><RotateCcw size={14} aria-hidden className="shrink-0" />Reabrir título</ActionButton>
          ) : e.status !== "pago" && (
            <ActionButton action={cancelEntryAction.bind(null, e.id, undefined)} className="btn-ghost text-sm"
              confirm={e.paid_cents > 0 ? `Cancelar o saldo de ${brl(e.open_cents)}? O que já foi pago continua registrado.` : "Cancelar este título? Ele fica no histórico como cancelado."}>
              <Ban size={14} aria-hidden className="shrink-0" />Cancelar título
            </ActionButton>
          )}
          {fin.excluir && e.payments.length === 0 && (
            <ActionButton action={async () => { const r = await deleteEntryAction(e.id); if (r.ok) close(); return r; }} className="btn-ghost text-sm text-danger"
              confirm="Excluir este lançamento de vez? Não dá para desfazer.">
              <Trash2 size={14} aria-hidden className="shrink-0" />Excluir
            </ActionButton>
          )}
        </div>
      )}
    </div>
  );
}
