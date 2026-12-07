"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { MOTIVOS_CANCELAMENTO, MAX_EXTRA_OABS, brl } from "@/lib/plans";
import { carregarStripe, SEM_PAGAMENTO_MSG } from "@/components/app/stripe-cartao";
import { cancelarAssinaturaAction, reativarAssinaturaAction } from "../../_actions/assinatura";
import { previaOabsExtrasAction, alterarOabsExtrasAction, confirmarOabsExtrasAction } from "../../_actions/oabs-extras";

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

/**
 * OABs adicionais na assinatura no cartão que já existe (sem trocar a assinatura): escolhe o número, vê o que
 * acontece (prévia calculada no servidor) e confirma. No teste nada é cobrado agora; com o plano ativo, aumentar
 * cobra hoje o proporcional (3DS no modal da Stripe, se o banco pedir) e diminuir vale na renovação.
 */
export function OabsExtrasAssinatura({ atual, incluidas, ativas, unitCents, sufixo, teste }: {
  atual: number; incluidas: number; ativas: number; unitCents: number; sufixo: string; teste: boolean;
}) {
  const router = useRouter();
  const trava = useRef(false);
  const [novo, setNovo] = useState(atual);
  const [previa, setPrevia] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function rodar(fn: () => Promise<void>) {
    if (trava.current) return;
    trava.current = true;
    setBusy(true);
    setMsg(null);
    try { await fn(); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error && e.message ? e.message : "Não foi possível concluir agora. Tente de novo em alguns minutos." }); }
    finally { trava.current = false; setBusy(false); }
  }

  const verValor = () => rodar(async () => {
    const r = await previaOabsExtrasAction(novo);
    if (!r.ok) { setPrevia(null); setMsg({ ok: false, text: r.error }); return; }
    setPrevia(r.previa ?? null);
  });

  const confirmar = () => rodar(async () => {
    const r = await alterarOabsExtrasAction(novo);
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    if (r.action) {
      const stripe = await carregarStripe();
      if (!stripe) { setMsg({ ok: false, text: SEM_PAGAMENTO_MSG }); return; }
      let erro3ds: string | null = null;
      try {
        const { error } = await stripe.handleNextAction({ clientSecret: r.action.clientSecret });
        if (error) erro3ds = error.message || "O banco não confirmou o pagamento.";
      } catch (e) { erro3ds = e instanceof Error && e.message ? e.message : "O banco não confirmou o pagamento."; }
      // Mesmo com a autenticação recusada ou fechada, o servidor confere (não paga: anula a cobrança). A mensagem é
      // sempre a do servidor: só ele sabe se algo foi cobrado.
      if (erro3ds) console.warn("3DS:", erro3ds);
      const c = await confirmarOabsExtrasAction();
      if (!c.ok) { setMsg({ ok: false, text: c.error }); return; }
      setMsg({ ok: true, text: c.message ?? "Pronto." });
    } else {
      setMsg({ ok: true, text: r.message ?? "Pronto." });
    }
    setPrevia(null);
    router.refresh();
  });

  return (
    <section id="oabs-adicionais" aria-labelledby="oabs-extra-t" className="card scroll-mt-24 p-5">
      <h2 id="oabs-extra-t" className="text-heading text-ink">OABs adicionais</h2>
      <p className="mt-1 text-body text-ink-2">
        O plano inclui {incluidas} OABs. Cada adicional custa <span className="text-data text-ink">{brl(unitCents)}{sufixo}</span>.
        {teste ? " No teste nada é cobrado agora: elas entram na primeira cobrança." : " Incluir cobra hoje só os dias que faltam do período; depois renovam junto com o plano."}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-ink" htmlFor="oabs-extra-n">Adicionais
          <input id="oabs-extra-n" type="number" min={0} max={MAX_EXTRA_OABS} value={novo} disabled={busy} className="input w-24"
            onChange={(e) => { setNovo(Math.max(0, Math.min(MAX_EXTRA_OABS, Math.trunc(Number(e.target.value)) || 0))); setPrevia(null); setMsg(null); }} />
        </label>
        <span className="text-caption text-muted">Hoje: {atual} · {ativas} OAB(s) ativas</span>
        {!previa && (
          <button type="button" className="btn-ghost" onClick={verValor} disabled={busy || novo === atual} aria-busy={busy}>
            {busy ? "Calculando…" : "Ver valor"}
          </button>
        )}
      </div>
      {previa && (
        <div className="mt-3 rounded-[14px] border border-line bg-sunken p-4">
          <p className="text-sm text-ink" role="status">{previa}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn-primary" onClick={confirmar} disabled={busy} aria-busy={busy}>
              {busy ? "Processando…" : "Confirmar"}
            </button>
            <button type="button" className="btn-ghost" onClick={() => setPrevia(null)} disabled={busy}>Voltar</button>
          </div>
        </div>
      )}
      <div aria-live="polite">
        {msg && <p role={msg.ok ? "status" : "alert"} className={`mt-3 text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</p>}
      </div>
    </section>
  );
}
