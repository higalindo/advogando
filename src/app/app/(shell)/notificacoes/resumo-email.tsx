"use client";
import { useState, useTransition } from "react";
import { Mail } from "lucide-react";
import { saveResumoEmail } from "./actions";

/**
 * Interruptor "Receber o resumo da manhã por e-mail" (Avisos › Preferências › Onde chegam).
 * `inicial` já vem com o padrão aplicado no servidor (ligado para quem não tem push ativo).
 * Salva na hora ao trocar (sem botão), com o estado anterior de volta se falhar.
 */
export function ResumoEmailPref({ inicial, escolhido, email, ativo, disponivel }: {
  inicial: boolean;
  /** A pessoa já escolheu (true/false gravado) ou está no padrão. */
  escolhido: boolean;
  email: string | null;
  /** O envio por e-mail está ligado neste ambiente (Resend + EMAIL_RESUMO_ATIVO). */
  ativo: boolean;
  /** profiles.prefs existe nesta conta. */
  disponivel: boolean;
}) {
  const [ligado, setLigado] = useState(inicial);
  const [padrao, setPadrao] = useState(!escolhido);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const trocar = () => {
    const novo = !ligado;
    setLigado(novo); setMsg(null);
    start(async () => {
      const r = await saveResumoEmail(novo);
      if (!r.ok) { setLigado(!novo); setMsg({ ok: false, text: r.error }); return; }
      setPadrao(false);
      setMsg({ ok: true, text: novo ? "Pronto: o resumo também chega por e-mail." : "Pronto: o resumo não chega mais por e-mail." });
    });
  };

  return (
    <div className="border-t border-line pt-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <label htmlFor="pref-resumo-email" className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
            <Mail size={15} strokeWidth={1.5} aria-hidden />Receber o resumo da manhã por e-mail
          </label>
          <p id="pref-resumo-email-hint" className="hint">
            Prazos de hoje, de amanhã e da semana, compromissos do dia e publicações novas, num e-mail só, no horário do resumo.
            {email ? <> Vai para <strong className="font-semibold text-ink-2">{email}</strong>.</> : null}
            {padrao ? " Sem aviso no aparelho, já vem ligado." : null}
          </p>
          {!ativo && <p className="hint">O envio por e-mail ainda está sendo ligado. A sua escolha fica guardada.</p>}
        </div>
        <button id="pref-resumo-email" type="button" role="switch" aria-checked={ligado} aria-describedby="pref-resumo-email-hint"
          disabled={pending || !disponivel} onClick={trocar}
          className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-settle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50 ${ligado ? "bg-brand" : "bg-line-strong/70"}`}>
          <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow-raised transition-settle ${ligado ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </div>
      {msg && <p role="status" className={`mt-2 text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</p>}
    </div>
  );
}
