"use client";
import { useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { MOTIVOS_CANCELAMENTO } from "@/lib/plans";
import { cancelarTesteDoCadastroAction } from "@/app/app/_actions/assinatura";
import { entrarNoEscritorioAction } from "./actions";

/**
 * "Não quero continuar": cancela o teste (ou a assinatura) no cartão durante o cadastro, sem precisar abrir o painel
 * (que só abre depois de concluir). Mesma regra de Escritório › Plano: no teste, nada é cobrado.
 */
export function CancelarTesteCadastro({ emTeste }: { emTeste: boolean }) {
  const [aberto, setAberto] = useState(false);
  const [feito, setFeito] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);

  async function cancelar() {
    if (busy) return;
    setBusy(true); setMsg(null);
    try {
      const r = await cancelarTesteDoCadastroAction(motivo || undefined);
      if (r.ok) { setMsg({ ok: true, texto: r.message ?? "Cancelado. Nada mais será cobrado." }); setAberto(false); setFeito(true); }
      else setMsg({ ok: false, texto: r.error });
    } catch {
      setMsg({ ok: false, texto: "Não foi possível cancelar agora. Confira sua internet e tente de novo." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="cancelar-t" className="mt-6 rounded-[14px] border border-line p-4 text-small text-ink-2 sm:p-5">
      <h2 id="cancelar-t" className="text-ui font-semibold text-ink">Não quer continuar?</h2>
      <p className="mt-1">
        {emTeste
          ? "Cancele o teste agora: nada é cobrado e o cartão não recebe nenhuma cobrança."
          : "Cancele a assinatura: nenhuma nova cobrança é feita."}
      </p>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mt-2.5 rounded-lg px-3 py-2 ${msg.ok ? "bg-brand-50 text-ink" : "bg-danger-50 text-danger"}`}>{msg.texto}</p>}
      {feito ? null : !aberto ? (
        <button type="button" className="mt-2.5 font-semibold text-ink underline" onClick={() => { setAberto(true); setMsg(null); }}>
          {emTeste ? "Cancelar o teste" : "Cancelar a assinatura"}
        </button>
      ) : (
        <div className="mt-3 space-y-3">
          <div>
            <label className="label" htmlFor="cancelar-motivo">Motivo (opcional)</label>
            <select id="cancelar-motivo" className="input" value={motivo} disabled={busy} onChange={(e) => setMotivo(e.target.value)}>
              <option value="">Prefiro não dizer</option>
              {MOTIVOS_CANCELAMENTO.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary" disabled={busy} aria-busy={busy} onClick={() => void cancelar()}>
              {busy ? <><Loader2 className="size-4 animate-spin" aria-hidden /> Cancelando…</> : "Confirmar cancelamento"}
            </button>
            <button type="button" className="btn-ghost px-4 py-2 text-sm" disabled={busy} onClick={() => setAberto(false)}>Voltar</button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Outros escritórios de que a pessoa participa (ex.: aceitou o convite de um colega no meio do próprio cadastro). */
export function OutrosEscritorios({ escritorios }: { escritorios: { id: string; name: string }[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  if (!escritorios.length) return null;

  async function entrar(id: string) {
    if (busy) return;
    setBusy(id); setErro(null);
    try {
      const r = await entrarNoEscritorioAction(id);
      if (r.ok) { window.location.assign("/app/hoje"); return; }
      setErro(r.error);
    } catch {
      setErro("Não foi possível abrir agora. Tente de novo.");
    }
    setBusy(null);
  }

  return (
    <section aria-labelledby="outros-t" className="mt-6 rounded-[14px] border border-line p-4 text-small text-ink-2 sm:p-5">
      <h2 id="outros-t" className="text-ui font-semibold text-ink">Você também participa de</h2>
      <ul className="mt-2 divide-y divide-line">
        {escritorios.map((o) => (
          <li key={o.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 truncate text-ink" title={o.name}>{o.name}</span>
            <button type="button" className="btn-ghost shrink-0 px-3 py-1.5 text-sm" disabled={!!busy} onClick={() => void entrar(o.id)}>
              {busy === o.id ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <>Abrir <ArrowRight className="size-4" aria-hidden /></>}
            </button>
          </li>
        ))}
      </ul>
      {erro && <p role="alert" className="mt-2 rounded-lg bg-danger-50 px-3 py-2 text-danger">{erro}</p>}
    </section>
  );
}
