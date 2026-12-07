"use client";
import Link from "@/components/link";
import { useId, useState, useTransition } from "react";
import { linkDeadlineProcessAction } from "../../_actions/agenda";
import { ProcessoCombobox } from "./processo-combobox";

/**
 * Liga um prazo lançado sem processo a um processo já cadastrado (necessário para confirmar).
 * A lista recebida é só o começo: o campo busca em todos os processos do escritório.
 */
export function VincularProcesso({ deadlineId, processos }: { deadlineId: string; processos: { id: string; label: string }[] }) {
  const id = useId();
  const [processId, setProcessId] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!processos.length) {
    return (
      <p className="text-xs text-muted">
        Nenhum processo cadastrado. <Link href="/app/processos?novo=1" className="btn-link text-xs">Cadastrar processo</Link> e volte aqui para ligar o prazo.
      </p>
    );
  }

  return (
    <form className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!processId) { setErr("Escolha o processo."); return; }
        setErr(null);
        start(async () => {
          try {
            const r = await linkDeadlineProcessAction(deadlineId, processId);
            if (!r.ok) setErr(r.error);
          } catch {
            setErr("Não foi possível ligar ao processo. Confira a conexão e tente de novo.");
          }
        });
      }}>
      <div className="min-w-0 flex-1 text-sm">
        <ProcessoCombobox processos={processos} value={processId} onChange={(v) => { setProcessId(v); setErr(null); }} id={`${id}-proc`} name="process_id_ligar"
          label="Ligar a um processo" obrigatorio error={err ?? undefined} />
      </div>
      <button className="btn-ghost" disabled={pending}>{pending ? "Ligando…" : "Ligar"}</button>
      <p className="hint w-full">Digite o número, uma parte ou o cliente. A data não muda. Se o tribunal do processo tiver feriado diferente, confira a contagem.</p>
    </form>
  );
}
