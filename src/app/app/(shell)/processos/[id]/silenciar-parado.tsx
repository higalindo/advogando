"use client";
import { useId, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { silenciarProcessoParado } from "../../../_actions/controle-avisos";
import { SILENCIAR_DIAS } from "@/lib/controle-avisos";

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * "Silenciar este processo" no aviso semanal de processo parado (ex.: aguardando julgamento),
 * ou "Voltar a avisar" quando já está silenciado. Permissão: processo.silenciar_parado.
 */
export function SilenciarParado({ processId, silenciadoAte, podeSilenciar }: { processId: string; silenciadoAte: string | null; podeSilenciar: boolean }) {
  const router = useRouter();
  const id = useId();
  const [dias, setDias] = useState<number>(90);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const executar = (valor: number | null) => {
    setMsg(null);
    start(async () => {
      try {
        const r = await silenciarProcessoParado(processId, valor);
        if (r.ok) {
          setMsg({ ok: true, text: valor === null ? "O aviso voltou a valer para este processo." : "Aviso silenciado." });
          router.refresh();
        } else setMsg({ ok: false, text: r.error });
      } catch {
        setMsg({ ok: false, text: "Não foi possível salvar. Confira a conexão e tente de novo." });
      }
    });
  };

  if (silenciadoAte) {
    return (
      <div className="mt-3 space-y-2">
        <p className="text-small text-ink-2">Aviso silenciado até <span className="font-mono tabular-nums">{dmy(silenciadoAte)}</span>.</p>
        {podeSilenciar && (
          <button type="button" className="btn-ghost" disabled={pending} onClick={() => executar(null)}>
            {pending ? "Salvando…" : "Voltar a avisar"}
          </button>
        )}
        {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</p>}
      </div>
    );
  }
  if (!podeSilenciar) return null;
  return (
    <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); executar(dias); }}>
      <label htmlFor={`${id}-dias`} className="label">Silenciar este processo por</label>
      <div className="flex flex-wrap items-center gap-2">
        <select id={`${id}-dias`} className="input w-auto" value={dias} disabled={pending} aria-describedby={`${id}-h`}
          onChange={(e) => setDias(Number(e.target.value))}>
          {SILENCIAR_DIAS.map((d) => <option key={d} value={d}>{d} dias</option>)}
        </select>
        <button className="btn-ghost" disabled={pending}>{pending ? "Salvando…" : "Silenciar"}</button>
      </div>
      <p id={`${id}-h`} className="hint">Use quando o processo está parado por um motivo conhecido, como aguardando julgamento. Depois do prazo, o aviso volta sozinho.</p>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</p>}
    </form>
  );
}
