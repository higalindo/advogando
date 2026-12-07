"use client";
import { useEffect, useState } from "react";
import { Download, Share } from "lucide-react";
import { ehIOS, situacaoInstalacao, type SituacaoInstalacao } from "@/lib/instalacao";

/**
 * Botão "Instalar o Advogando" (PWA).
 * - Chrome/Edge/Android: guarda o evento beforeinstallprompt e mostra o botão que abre o pedido do navegador.
 * - iPhone/iPad (sem beforeinstallprompt): instrução curta "Compartilhar › Adicionar à Tela de Início".
 * - Aberto pelo ícone (display-mode: standalone) ou sem suporte: não mostra nada.
 * window/navigator só são lidos em efeito (nada disso roda no servidor).
 *
 * O evento costuma disparar logo no carregamento, às vezes antes de esta tela abrir: por isso a captura
 * fica num "store" do módulo, ligada também pela SideNav (iniciarCapturaInstalacao) em todas as telas do app.
 */

type PedidoInstalacao = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let pedido: PedidoInstalacao | null = null;
let instalou = false;
let ligado = false;
const ouvintes = new Set<() => void>();
const avisar = () => { for (const f of ouvintes) f(); };

/** Liga (uma vez) a escuta de beforeinstallprompt e appinstalled. Chamar só no navegador (em efeito). */
export function iniciarCapturaInstalacao() {
  if (ligado || typeof window === "undefined") return;
  ligado = true;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // segura a faixa automática do navegador; o botão abre o pedido quando a pessoa quiser
    pedido = e as PedidoInstalacao;
    avisar();
  });
  window.addEventListener("appinstalled", () => { pedido = null; instalou = true; avisar(); });
}

function lerSituacao(): SituacaoInstalacao {
  const standalone = instalou
    || window.matchMedia("(display-mode: standalone)").matches
    || (navigator as unknown as { standalone?: boolean }).standalone === true;
  return situacaoInstalacao({ standalone, temPrompt: !!pedido, ios: ehIOS(navigator.userAgent, navigator.maxTouchPoints ?? 0) });
}

export function InstalarApp({ className = "btn-brand", compacto = false, semDicaIOS = false }: {
  className?: string;
  /** Instrução do iPhone sem moldura (dentro de linhas de botões). */
  compacto?: boolean;
  /** Não mostra a instrução do iPhone (quando a tela já tem a mesma dica por perto). */
  semDicaIOS?: boolean;
}) {
  const [situacao, setSituacao] = useState<SituacaoInstalacao>("nada");
  const [aguardando, setAguardando] = useState(false);

  useEffect(() => {
    iniciarCapturaInstalacao();
    const atualizar = () => setSituacao(lerSituacao());
    atualizar();
    ouvintes.add(atualizar);
    const mq = window.matchMedia("(display-mode: standalone)");
    mq.addEventListener?.("change", atualizar);
    return () => { ouvintes.delete(atualizar); mq.removeEventListener?.("change", atualizar); };
  }, []);

  if (situacao === "prompt") {
    const instalar = async () => {
      const p = pedido;
      if (!p) return;
      setAguardando(true);
      try {
        await p.prompt();
        await p.userChoice;
      } catch { /* o navegador recusou abrir de novo; segue */ }
      // O mesmo evento não pode ser usado duas vezes: some o botão até o navegador oferecer de novo.
      pedido = null;
      setAguardando(false);
      avisar();
    };
    return (
      <button type="button" className={className} onClick={() => void instalar()} disabled={aguardando}>
        <Download size={15} aria-hidden />{aguardando ? "Abrindo…" : "Instalar o Advogando"}
      </button>
    );
  }
  if (situacao === "ios" && !semDicaIOS) {
    return (
      <p className={`text-small text-ink-2 ${compacto ? "" : "rounded-lg border border-line bg-sunken/60 px-3 py-2"}`}>
        <Share size={14} aria-hidden className="mr-1 inline align-[-0.125em] text-brand-700" />
        Para instalar no iPhone: toque em <strong className="font-semibold text-ink">Compartilhar</strong> › <strong className="font-semibold text-ink">Adicionar à Tela de Início</strong>.
      </p>
    );
  }
  return null;
}
