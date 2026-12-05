"use client";
import Link from "next/link";
import { useId, useState, useTransition } from "react";
import { linkDeadlineProcessAction } from "../../_actions/agenda";

/** Liga um prazo lançado sem processo a um processo já cadastrado (necessário para confirmar). */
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
      <label htmlFor={id} className="min-w-0 flex-1 text-sm">
        <span className="label">Ligar a um processo</span>
        <select id={id} className="input" value={processId} onChange={(e) => setProcessId(e.target.value)}
          aria-invalid={err ? true : undefined} aria-describedby={err ? `${id}-err` : undefined}>
          <option value="">Escolha o processo</option>
          {processos.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </label>
      <button className="btn-ghost" disabled={pending}>{pending ? "Ligando…" : "Ligar"}</button>
      {err && <p id={`${id}-err`} role="alert" className="w-full text-xs text-danger">{err}</p>}
      <p className="hint w-full">A data não muda. Se o tribunal do processo tiver feriado diferente, confira a contagem.</p>
    </form>
  );
}
