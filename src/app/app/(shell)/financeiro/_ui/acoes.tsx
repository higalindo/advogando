"use client";
import { useId, useRef, useState } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Upload } from "lucide-react";
import { setExpensePaidAction, undoLevantamentoAction } from "@/app/app/_actions/financeiro";
import { FinDialog } from "@/components/app/financeiro/dialog";
import { FinForm } from "@/components/app/financeiro/fin-form";
import { ACEITA_COMPROVANTE, MAX_COMPROVANTE } from "@/components/app/financeiro/upload";
import { brl } from "@/components/app/financeiro/money";
import { enviarComprovanteLevantamento } from "./upload-levantamento";

/** Anexa (ou troca) o comprovante de um levantamento já registrado. */
export function ComprovanteLevantamentoUpload({ levId, label = "Anexar comprovante" }: { levId: string; label?: string }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [st, setSt] = useState<{ busy: boolean; err: string | null }>({ busy: false, err: null });
  return (
    <span className="inline-flex flex-col items-end">
      <label htmlFor={id} className={`btn-ghost cursor-pointer px-2 py-1 text-small ${st.busy ? "pointer-events-none opacity-60" : ""}`}>
        <Upload size={12} aria-hidden className="shrink-0" />{st.busy ? "Enviando…" : label}
      </label>
      <input id={id} ref={input} type="file" className="sr-only" accept={ACEITA_COMPROVANTE} disabled={st.busy}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          if (f.size > MAX_COMPROVANTE) { setSt({ busy: false, err: "Arquivo maior que 10 MB." }); e.target.value = ""; return; }
          setSt({ busy: true, err: null });
          const erro = await enviarComprovanteLevantamento(levId, f);
          setSt({ busy: false, err: erro });
          if (!erro) router.refresh();
          if (input.current) input.current.value = "";
        }} />
      {st.err && <span role="alert" className="mt-1 text-caption text-danger">{st.err}</span>}
    </span>
  );
}

/** Desfazer (estornar) o levantamento, com motivo opcional. Fica no histórico como "Desfeito". */
export function DesfazerLevantamentoButton({ id, valor, honorario }: { id: string; valor: number; honorario: number }) {
  return (
    <FinDialog trigger="Desfazer levantamento" triggerClass="btn-ghost px-2 py-1 text-small" title="Desfazer levantamento">
      {(close) => (
        <div className="space-y-3">
          <p className="text-sm text-ink-2">
            O levantamento de <strong className="text-data">{brl(valor)}</strong> fica no histórico como desfeito.
            {honorario > 0 ? <> O honorário retido (<span className="text-data">{brl(honorario)}</span>) sai dos recebimentos</> : " Nada sai dos recebimentos"} e os reembolsos retidos voltam a ficar em aberto.
          </p>
          <FinForm action={async (fd) => {
            const r = await undoLevantamentoAction(id, String(fd.get("reason") ?? ""));
            if (r.ok) close();
            return r;
          }} reset={false} submitLabel="Desfazer levantamento" className="grid gap-3"
            extraButtons={<button type="button" className="btn-ghost" onClick={close}>Voltar</button>}>
            <label className="text-sm">Motivo (opcional)
              <textarea name="reason" maxLength={300} rows={2} className="input mt-1 min-h-16 font-sans" placeholder="Ex.: valor lançado no processo errado, depósito devolvido…" />
            </label>
          </FinForm>
        </div>
      )}
    </FinDialog>
  );
}

/** Marca a despesa como paga (com a data). */
export function MarcarPagaButton({ id, hoje }: { id: string; hoje: string }) {
  return (
    <FinDialog trigger="Marcar paga" triggerClass="btn-ghost px-2 py-1 text-small" title="Despesa paga">
      {(close) => (
        <FinForm action={async (fd) => {
          const r = await setExpensePaidAction(id, String(fd.get("paid_on") ?? "") || hoje);
          if (r.ok) close();
          return r;
        }} reset={false} submitLabel="Marcar como paga" className="grid gap-3">
          <label className="text-sm">Paga em<input name="paid_on" type="date" max={hoje} defaultValue={hoje} required className="input mt-1" /></label>
        </FinForm>
      )}
    </FinDialog>
  );
}

/** Vencimento com períodos prontos; só "Escolher datas" mostra De e Até. */
export function VencimentoFiltro({ vence, de, ate, className = "" }: { vence: string; de: string | null; ate: string | null; className?: string }) {
  const [v, setV] = useState(vence);
  return (
    <div className={`grid grid-cols-1 gap-3 sm:grid-cols-3 [&>*]:min-w-0 ${className}`}>
      <label className="text-sm font-medium text-ink">Vencimento
        <select name="vence" value={v} onChange={(e) => setV(e.target.value)} className="input mt-1">
          <option value="">Qualquer data</option>
          <option value="mes">Este mês</option>
          <option value="proximo_mes">Próximo mês</option>
          <option value="7dias">Próximos 7 dias</option>
          <option value="intervalo">Escolher datas</option>
        </select>
      </label>
      {v === "intervalo" && (
        <>
          <label className="text-sm font-medium text-ink">De<input name="de" type="date" defaultValue={de ?? ""} className="input mt-1" /></label>
          <label className="text-sm font-medium text-ink">Até<input name="ate" type="date" defaultValue={ate ?? ""} className="input mt-1" /></label>
        </>
      )}
    </div>
  );
}
