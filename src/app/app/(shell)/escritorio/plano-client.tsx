"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MOTIVOS_CANCELAMENTO } from "@/lib/plans";
import { cancelarAssinaturaAction, reativarAssinaturaAction } from "../../_actions/assinatura";

/**
 * "Cancelar assinatura" com confirmação que diz a consequência (no teste, com período pago ou com pagamento pendente)
 * e um motivo opcional. A ação no servidor confere de novo quem pode cancelar.
 */
export function CancelarAssinatura({ consequencia }: { consequencia: string }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [feito, setFeito] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (feito) return <p role="status" className="text-small text-ink-2">{feito}</p>;
  if (!aberto) {
    return (
      <button type="button" className="btn-ghost text-danger" onClick={() => { setErro(null); setAberto(true); }}>
        Cancelar assinatura
      </button>
    );
  }
  return (
    <div role="group" aria-labelledby="cancelar-titulo" className="w-full rounded-[14px] border border-danger/30 bg-danger-50 p-4">
      <p id="cancelar-titulo" className="text-heading text-ink">Cancelar a assinatura?</p>
      <p className="mt-1 text-body text-ink-2">{consequencia}</p>
      <label className="mt-3 block text-ui text-ink" htmlFor="cancelar-motivo">Por que você está cancelando? <span className="text-muted">(opcional)</span></label>
      <select id="cancelar-motivo" className="input mt-1 max-w-xs" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
        <option value="">Prefiro não dizer</option>
        {MOTIVOS_CANCELAMENTO.map((m) => <option key={m} value={m}>{m}</option>)}
      </select>
      {erro && <p role="alert" className="mt-3 text-small text-danger">{erro}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn bg-danger text-on-danger hover:opacity-90" disabled={pending}
          onClick={() => start(async () => {
            setErro(null);
            const r = await cancelarAssinaturaAction(motivo || undefined);
            if (!r.ok) { setErro(r.error); return; }
            setFeito(r.message ?? "Assinatura cancelada.");
            router.refresh();
          })}>
          {pending ? "Cancelando…" : "Confirmar cancelamento"}
        </button>
        <button type="button" className="btn-ghost" disabled={pending} onClick={() => setAberto(false)}>Manter assinatura</button>
      </div>
    </div>
  );
}

/** "Reativar": nova assinatura sem cobrança em dobro (começa no fim do teste ou do período já pago). */
export function ReativarAssinatura({ detalhe }: { detalhe: string }) {
  const router = useRouter();
  const [erro, setErro] = useState<string | null>(null);
  const [feito, setFeito] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (feito) return <p role="status" className="text-small text-ink-2">{feito}</p>;
  return (
    <div className="flex flex-col items-start gap-1">
      <button type="button" className="btn-brand" disabled={pending}
        onClick={() => start(async () => {
          setErro(null);
          const r = await reativarAssinaturaAction();
          if (!r.ok) {
            setErro(r.error);
            if (r.needCheckout) document.getElementById("trocar-plano")?.scrollIntoView({ behavior: "smooth", block: "start" });
            return;
          }
          setFeito(r.message ?? "Assinatura reativada.");
          router.refresh();
        })}>
        {pending ? "Reativando…" : "Reativar"}
      </button>
      <p className="text-caption text-muted">{detalhe}</p>
      {erro && <p role="alert" className="text-small text-danger">{erro}</p>}
    </div>
  );
}
