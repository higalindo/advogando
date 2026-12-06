"use client";
import { useId, useState, useTransition } from "react";
import { MOTIVOS_DESCARTE } from "../_lib/paridade";
import { Modal } from "./modal";

/** Campo de motivo do descarte (atalhos de motivo + texto livre). Também usado na ação em lote. */
export function MotivoCampo({ valor, onChange, idBase }: { valor: string; onChange: (v: string) => void; idBase: string }) {
  return (
    <div>
      <label className="label" htmlFor={`${idBase}-motivo`}>Motivo <span className="font-normal text-muted">(opcional)</span></label>
      <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Motivos frequentes">
        {MOTIVOS_DESCARTE.map((m) => (
          <button key={m} type="button" aria-pressed={valor === m}
            className={`badge cursor-pointer ${valor === m ? "border-ink bg-sunken text-ink" : "border-line bg-sheet text-ink-2 hover:text-ink"}`}
            onClick={() => onChange(valor === m ? "" : m)}>{m}</button>
        ))}
      </div>
      <textarea id={`${idBase}-motivo`} data-autofocus rows={2} maxLength={500} className="input" value={valor} onChange={(e) => onChange(e.target.value)}
        placeholder="Conte em poucas palavras por que esta publicação não serve." aria-describedby={`${idBase}-motivo-h`} />
      <p id={`${idBase}-motivo-h`} className="hint">Fica registrado com seu nome e a data. Quem abrir a publicação vê o motivo.</p>
    </div>
  );
}

/**
 * Confirmação do descarte com motivo. Os prazos ainda a confirmar saem da Agenda; "Devolver à caixa" desfaz.
 */
export function DescartarDialog({ titulo, onConfirmar, onClose }: {
  titulo: string;
  onConfirmar: (motivo: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const uid = useId();
  const [motivo, setMotivo] = useState("");
  const [pending, start] = useTransition();
  return (
    <Modal titulo="Descartar publicação" alerta onClose={onClose}
      sub={<>“{titulo.length > 120 ? `${titulo.slice(0, 118)}…` : titulo}” sai da caixa e vai para Descartadas. Os prazos ainda a confirmar dela saem da Agenda.</>}>
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        start(async () => { if (await onConfirmar(motivo.trim())) onClose(); });
      }}>
        <MotivoCampo valor={motivo} onChange={setMotivo} idBase={uid} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn bg-danger px-4 py-2 text-on-danger hover:opacity-90" disabled={pending}>{pending ? "Descartando…" : "Descartar"}</button>
        </div>
      </form>
    </Modal>
  );
}
