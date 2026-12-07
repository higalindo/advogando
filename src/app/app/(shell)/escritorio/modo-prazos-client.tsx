"use client";
import { useId, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { escolherModoPrazos } from "@/app/app/_actions/prazo-auto";

/**
 * Escritório › Preferências › Prazos: como os prazos das publicações entram na Agenda
 * (offices.settings.prazos_publicacao). Mesma explicação da pergunta do 1º acesso (hoje/escolha-prazos.tsx).
 */
type Modo = "confirmar" | "automatico";

/** `escolhido = false`: o escritório ainda não escolheu (vale "confirmar"); dá para salvar "Eu confirmo cada prazo" sem mudar nada. */
export function ModoPrazosForm({ value, escolhido, podeAuto }: { value: Modo; escolhido: boolean; podeAuto: boolean }) {
  const router = useRouter();
  const id = useId();
  const [modo, setModo] = useState<Modo>(value);
  const [base, setBase] = useState<Modo>(value);
  const [jaEscolheu, setJaEscolheu] = useState(escolhido);
  const [entendo, setEntendo] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const mudou = modo !== base || !jaEscolheu;
  const podeSalvar = mudou && (modo === "confirmar" || entendo);

  return (
    <form className="mt-3 space-y-3" onSubmit={(e) => {
      e.preventDefault();
      if (!podeSalvar) return;
      setMsg(null);
      start(async () => {
        try {
          const r = await escolherModoPrazos(modo === "automatico" ? { modo, entendo: true } : { modo });
          if (r.ok) { setBase(modo); setJaEscolheu(true); setEntendo(false); router.refresh(); }
          setMsg(r.ok ? { ok: true, text: "Salvo." } : { ok: false, text: r.error });
        } catch {
          setMsg({ ok: false, text: "Não foi possível salvar. Confira a conexão e tente de novo." });
        }
      });
    }}>
      <fieldset className="space-y-2">
        <legend className="label">Como os prazos das publicações entram na Agenda</legend>
        {!jaEscolheu && <p className="text-sm text-muted">Ainda não escolhido: por enquanto, cada prazo é confirmado.</p>}
        <label className="flex items-start gap-2 text-sm">
          <input type="radio" name={`${id}-modo`} value="confirmar" checked={modo === "confirmar"} onChange={() => setModo("confirmar")} className="mt-1 shrink-0" />
          <span><strong className="font-semibold text-ink">Eu confirmo cada prazo.</strong> <span className="text-ink-2">A IA lê e sugere; nada entra nos lembretes sem confirmação.</span></span>
        </label>
        <label className={`flex items-start gap-2 text-sm ${podeAuto ? "" : "opacity-60"}`}>
          <input type="radio" name={`${id}-modo`} value="automatico" checked={modo === "automatico"} disabled={!podeAuto} onChange={() => setModo("automatico")} className="mt-1 shrink-0" />
          <span><strong className="font-semibold text-ink">Agendar automaticamente.</strong> <span className="text-ink-2">Prazos com leitura segura já entram na Agenda com lembretes, marcados &quot;Automático · revisar&quot;; os incertos continuam esperando confirmação.</span>
            {!podeAuto && <span className="mt-0.5 block text-caption text-muted">Exige também a permissão &quot;Confirmar prazo&quot;.</span>}
          </span>
        </label>
      </fieldset>
      {mudou && modo === "automatico" && (
        <label className="flex items-start gap-2 text-sm text-ink">
          <input type="checkbox" checked={entendo} onChange={(e) => setEntendo(e.target.checked)} className="mt-0.5 shrink-0" />
          Entendo que devo revisar e descartar os que não se aplicam.
        </label>
      )}
      <p className="hint">A mudança vale para as próximas publicações lidas; prazos já gravados não mudam.</p>
      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={pending || !podeSalvar}>{pending ? "Salvando…" : "Salvar"}</button>
        {modo !== base && !pending && <button type="button" className="btn-link" onClick={() => { setModo(base); setEntendo(false); setMsg(null); }}>Desfazer</button>}
        {msg && <span role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}
