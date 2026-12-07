"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Compass, Keyboard, Lightbulb, PartyPopper, RotateCcw, Smartphone } from "lucide-react";
import { InstalarPainel } from "@/components/app/instalar-painel";
import { Drawer } from "./acessos-ui";
import { abrirModal } from "./equipe-client";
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
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-small">
            <input type="checkbox" role="switch" className="size-4" checked={dicas} disabled={pDicas} onChange={(e) => trocarDicas(e.target.checked)} />
            {dicas ? "Ligadas" : "Desligadas"}
          </label>
          <button type="button" className="btn-ghost px-3 py-1.5 text-small" disabled={pDicas} onClick={() => trocarDicas(true)}>
            <RotateCcw size={14} aria-hidden /> Mostrar as dicas de novo
          </button>
        </div>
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


/** Botão "Ver como instalar" do passo do celular: abre a gaveta com o QR e o passo a passo. */
export function InstalarBotao({ label }: { label: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="btn-ghost shrink-0 px-3 py-1 text-small" onClick={() => abrirModal(ref.current)}>
        <Smartphone size={14} aria-hidden /> {label}
      </button>
      <Drawer dref={ref} title="Receber os avisos no celular" eyebrow="Primeiros passos">
        <InstalarPainel onDone={() => ref.current?.close()} />
      </Drawer>
    </>
  );
}

/** Perguntas curtas sobre como o app trabalha (abre uma de cada vez). */
export function Explicacoes({ itens }: { itens: { q: string; a: string }[] }) {
  const [aberto, setAberto] = useState<number | null>(null);
  return (
    <ul className="divide-y divide-line rounded-lg border border-line text-sm">
      {itens.map((it, i) => {
        const id = `pp-exp-${i}`;
        const on = aberto === i;
        return (
          <li key={it.q}>
            <h3>
              <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-2.5 text-left font-semibold text-ink hover:bg-sunken/60"
                aria-expanded={on} aria-controls={id} onClick={() => setAberto(on ? null : i)}>
                {it.q}<span aria-hidden className={`text-muted transition-quick ${on ? "rotate-45" : ""}`}>+</span>
              </button>
            </h3>
            <div id={id} hidden={!on} className="px-4 pb-3 text-ink-2">{it.a}</div>
          </li>
        );
      })}
    </ul>
  );
}
