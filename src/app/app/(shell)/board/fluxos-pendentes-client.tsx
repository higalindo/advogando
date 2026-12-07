"use client";
import { useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { decidirFluxo, type DecisaoFluxo } from "../../_actions/fluxos";

/** Botões do aviso "o prazo mudou": ajustar/manter (reajuste) ou arquivar/manter (dispensa). */
export function FluxoDecisao({ id, pendente, prazo }: { id: string; pendente: "reajuste" | "dispensa"; prazo: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [qual, setQual] = useState<DecisaoFluxo | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const decidir = (acao: DecisaoFluxo) => {
    setQual(acao); setMsg(null);
    start(async () => {
      const r = await decidirFluxo(id, acao);
      if (!r.ok) { setMsg({ ok: false, text: r.error }); setQual(null); return; }
      const n = r.tarefas;
      setMsg({
        ok: true,
        text: acao === "ajustar" ? (n ? `${n} ${n === 1 ? "tarefa ajustada" : "tarefas ajustadas"}.` : "As datas já estavam certas.")
          : acao === "arquivar" ? `${n} ${n === 1 ? "tarefa arquivada" : "tarefas arquivadas"}. Dá para restaurar em Arquivadas.`
          : "Tarefas mantidas como estavam.",
      });
      router.refresh();
    });
  };

  const principal: DecisaoFluxo = pendente === "dispensa" ? "arquivar" : "ajustar";
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`O que fazer com as tarefas do prazo ${prazo}`}>
      <button type="button" className="btn-primary px-3 py-1.5 text-small" disabled={pending} onClick={() => decidir(principal)}>
        {pending && qual === principal ? "Salvando…" : principal === "ajustar" ? "Ajustar as datas" : "Arquivar as tarefas abertas"}
      </button>
      <button type="button" className="btn-ghost px-3 py-1.5 text-small" disabled={pending} onClick={() => decidir("manter")}>
        {pending && qual === "manter" ? "Salvando…" : "Manter como estão"}
      </button>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`w-full text-small ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</p>}
    </div>
  );
}
