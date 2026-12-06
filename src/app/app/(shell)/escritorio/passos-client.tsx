"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Compass, Keyboard, Lightbulb, PartyPopper } from "lucide-react";
import { startTour, openShortcuts, resetTips } from "@/lib/use-hotkeys";
import { setStepsHidden } from "../../_actions/shell";
import { setDicasAction, reverBoasVindasAction } from "../../_actions/primeiros-passos";

const TELAS = ["hoje", "publicacoes", "agenda", "board", "processos", "clientes", "financeiro", "escritorio", "notificacoes"];

type Msg = { ok: boolean; text: string } | null;

function Aviso({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return <span role={msg.ok ? "status" : "alert"} className={`text-small ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</span>;
}

/** Mostrar ou esconder a lista de primeiros passos na lateral e no Hoje (vale só para você). */
export function PassosVisiveis({ ocultos }: { ocultos: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(!ocultos);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" role="switch" className="mt-0.5 size-4" checked={v} disabled={pending} aria-describedby="pp-vis-h"
          onChange={(e) => {
            const novo = e.target.checked;
            setV(novo); setMsg(null);
            start(async () => {
              const r = await setStepsHidden(!novo);
              if (!r.ok) { setV(!novo); setMsg({ ok: false, text: r.error }); return; }
              setMsg({ ok: true, text: novo ? "A lista volta a aparecer." : "Lista escondida." });
              router.refresh();
            });
          }} />
        <span><span className="font-semibold">Mostrar a lista na lateral e no Hoje</span>
          <span id="pp-vis-h" className="block text-small font-normal text-muted">Some sozinha quando os 6 passos estiverem feitos.</span></span>
      </label>
      <Aviso msg={msg} />
    </div>
  );
}

/** Visita guiada, atalhos, dicas por tela e boas-vindas. */
export function PassosAcoes({ dicasLigadas }: { dicasLigadas: boolean }) {
  const router = useRouter();
  const [dicas, setDicas] = useState(dicasLigadas);
  const [msgDicas, setMsgDicas] = useState<Msg>(null);
  const [msgBv, setMsgBv] = useState<Msg>(null);
  const [pDicas, startDicas] = useTransition();
  const [pBv, startBv] = useTransition();

  const trocarDicas = (ligar: boolean) => startDicas(async () => {
    setMsgDicas(null);
    if (ligar) {
      // O componente das dicas limpa o que este aparelho já dispensou e grava no servidor.
      resetTips();
      setDicas(true);
      setMsgDicas({ ok: true, text: "Dicas ligadas: aparecem de novo na primeira visita a cada tela." });
      router.refresh();
      return;
    }
    const r = await setDicasAction(false);
    if (!r.ok) { setMsgDicas({ ok: false, text: r.error }); return; }
    try { localStorage.setItem("adv-tips", JSON.stringify(TELAS)); } catch { /* ok */ }
    setDicas(false);
    setMsgDicas({ ok: true, text: "Dicas desligadas." });
    router.refresh();
  });

  const reverBoasVindas = () => startBv(async () => {
    setMsgBv(null);
    const r = await reverBoasVindasAction();
    if (!r.ok) { setMsgBv({ ok: false, text: r.error }); return; }
    router.push("/app/hoje?rever=boas-vindas");
  });

  const linha = "flex flex-wrap items-start gap-3 rounded-lg border border-line bg-sunken/40 p-4";
  return (
    <ul className="space-y-2 text-sm">
      <li className={linha}>
        <Compass size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-brand-700" aria-hidden />
        <div className="min-w-0 flex-1"><p className="font-semibold">Visita de 1 minuto</p><p className="text-small text-muted">Mostra onde ficam publicações, prazos, agenda e Board.</p></div>
        <button type="button" className="btn-ghost px-3 py-1.5 text-small" onClick={() => startTour()}>Começar a visita</button>
      </li>
      <li className={linha}>
        <Keyboard size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-brand-700" aria-hidden />
        <div className="min-w-0 flex-1"><p className="font-semibold">Atalhos de teclado</p><p className="text-small text-muted">Ctrl K busca em tudo; ? mostra a lista. Os atalhos de uma letra ligam e desligam em Preferências.</p></div>
        <button type="button" className="btn-ghost px-3 py-1.5 text-small" onClick={() => openShortcuts()}>Ver atalhos</button>
      </li>
      <li className={linha}>
        <Lightbulb size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-brand-700" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Dicas por tela</p>
          <p className="text-small text-muted">Uma dica curta na primeira visita a cada tela.</p>
          <Aviso msg={msgDicas} />
        </div>
        <label className="flex items-center gap-2 text-small">
          <input type="checkbox" role="switch" className="size-4" checked={dicas} disabled={pDicas} onChange={(e) => trocarDicas(e.target.checked)} />
          {dicas ? "Ligadas" : "Desligadas"}
        </label>
      </li>
      <li className={linha}>
        <PartyPopper size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-brand-700" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Rever as boas-vindas</p>
          <p className="text-small text-muted">Abre de novo, no Hoje, o cartão que explica como o Advogando trabalha.</p>
          <Aviso msg={msgBv} />
        </div>
        <button type="button" className="btn-ghost px-3 py-1.5 text-small" onClick={reverBoasVindas} disabled={pBv}>{pBv ? "Abrindo…" : "Rever as boas-vindas"}</button>
      </li>
    </ul>
  );
}

