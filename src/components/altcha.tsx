"use client";
import "altcha/altcha.css";
import { useEffect, useRef, useState, type RefObject } from "react";
import { ShieldCheck } from "lucide-react";

/**
 * Captcha ALTCHA (prova de trabalho, código aberto, sem conta em terceiros e sem cookie) para /entrar e /comecar.
 *
 * Invisível: assim que a tela abre, o navegador busca um desafio em /api/altcha/desafio e o resolve em segundo plano
 * (workers do próprio site, ~0,5–1 s num celular médio). No envio do formulário, `controle.current.pegar()` entrega a
 * solução (esperando terminar, se preciso) e já começa a próxima, porque cada solução vale para um único pedido.
 * A solução vai para a server action, que confere no servidor (src/lib/altcha.ts).
 *
 * Sem quebrar o SSR: o widget (web component) só é importado no navegador, dentro do useEffect.
 * CSP: usa o pacote "altcha/external" (sem workers em blob:) com o worker empacotado como arquivo do site
 * (src/components/altcha-worker.ts), então basta worker-src 'self'. Se o widget falhar (navegador antigo, worker
 * bloqueado), a prova de trabalho roda na própria página com a altcha-lib, como reserva.
 */

export type AltchaControle = { pegar: () => Promise<string | null> };

type Estado = "carregando" | "verificando" | "pronto" | "erro";

type WidgetAltcha = HTMLElement & {
  verify: () => Promise<{ payload: string } | null>;
  reset: (state?: string) => void;
  getState: () => string;
};

type GlobalAltcha = { algorithms: Map<string, () => Worker | Promise<Worker>> };

const ROTA = "/api/altcha/desafio";
const ALGORITMO = "PBKDF2/SHA-256";
const PRAZO_MS = 12_000;

let carregar: Promise<void> | null = null;
/** Importa o widget e as traduções só uma vez, e registra o worker do algoritmo (servido pelo próprio site). */
function carregarWidget(): Promise<void> {
  if (!carregar) {
    carregar = (async () => {
      await import("altcha/external");
      await import("altcha/i18n/pt-br");
      const g = (globalThis as unknown as { $altcha?: GlobalAltcha }).$altcha;
      if (g && !g.algorithms.has(ALGORITMO)) {
        g.algorithms.set(ALGORITMO, () => new Worker(new URL("./altcha-worker.ts", import.meta.url)));
      }
    })().catch((e) => { carregar = null; throw e; });
  }
  return carregar;
}

const comPrazo = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<null>((ok) => setTimeout(() => ok(null), ms))]);

/** Reserva: resolve o desafio na própria página (WebCrypto), sem workers e sem o widget. */
async function resolverNaPagina(): Promise<string | null> {
  try {
    const [{ solveChallenge }, { deriveKey }] = await Promise.all([import("altcha-lib"), import("altcha-lib/algorithms/web/pbkdf2")]);
    const r = await fetch(ROTA, { cache: "no-store" });
    if (!r.ok) return null;
    const challenge = await r.json();
    const solution = await solveChallenge({ challenge, deriveKey, timeout: PRAZO_MS });
    if (!solution) return null;
    return btoa(JSON.stringify({ challenge: { parameters: challenge.parameters, signature: challenge.signature }, solution }));
  } catch {
    return null;
  }
}

export function Altcha({ controle, className = "" }: { controle: RefObject<AltchaControle | null>; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<WidgetAltcha | null>(null);
  const pronta = useRef<string | null>(null);
  const espera = useRef<((p: string | null) => void)[]>([]);
  const [estado, setEstado] = useState<Estado>("carregando");

  useEffect(() => {
    let vivo = true;
    let el: WidgetAltcha | null = null;
    const avisar = (p: string | null) => { const fila = espera.current; espera.current = []; fila.forEach((f) => f(p)); };
    const onState = (ev: Event) => {
      const d = (ev as CustomEvent<{ state?: string; payload?: string }>).detail ?? {};
      if (d.state === "verified" && d.payload) { pronta.current = d.payload; setEstado("pronto"); avisar(d.payload); }
      else if (d.state === "verifying") { pronta.current = null; setEstado("verificando"); }
      else if (d.state === "error") { pronta.current = null; setEstado("erro"); avisar(null); }
      else if (d.state === "expired") {
        // Desafio venceu (página aberta por mais de 10 minutos): pede outro em segundo plano.
        pronta.current = null;
        try { el?.reset(); void el?.verify(); } catch { /* segue */ }
      }
    };
    carregarWidget().then(() => {
      if (!vivo || !box.current) return;
      el = document.createElement("altcha-widget") as WidgetAltcha;
      el.setAttribute("challenge", ROTA);
      el.setAttribute("auto", "onload");
      el.setAttribute("display", "invisible");
      el.setAttribute("language", "pt-br");
      el.setAttribute("name", "altcha");
      el.setAttribute("configuration", JSON.stringify({ hideLogo: true, hideFooter: true, minDuration: 0, humanInteractionSignature: false, timeout: PRAZO_MS }));
      el.addEventListener("statechange", onState);
      box.current.appendChild(el);
      widget.current = el;
    }).catch(() => { if (vivo) setEstado("erro"); });
    return () => {
      vivo = false;
      el?.removeEventListener("statechange", onState);
      el?.remove();
      widget.current = null;
      avisar(null);
    };
  }, []);

  useEffect(() => {
    controle.current = {
      async pegar() {
        const el = widget.current;
        let payload: string | null = pronta.current;
        if (!payload && el) {
          try {
            payload = el.getState() === "verifying"
              ? await comPrazo(new Promise<string | null>((ok) => { espera.current.push(ok); }), PRAZO_MS)
              : (await comPrazo(el.verify(), PRAZO_MS))?.payload ?? null;
          } catch { payload = null; }
        }
        if (!payload) payload = await resolverNaPagina();
        // Uso único: descarta a solução entregue e já prepara a próxima.
        pronta.current = null;
        if (el) setTimeout(() => { try { el.reset(); void el.verify(); } catch { /* segue */ } }, 0);
        return payload;
      },
    };
    return () => { controle.current = null; };
  }, [controle]);

  const texto = estado === "pronto" ? "Proteção anti-robô ativa." : estado === "erro" ? "Proteção anti-robô: tentaremos de novo ao enviar." : "Preparando a proteção anti-robô…";
  return (
    <div className={`flex items-center gap-1.5 text-caption text-muted ${className}`}>
      <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
      <span aria-live="polite">{texto}</span>
      <div ref={box} hidden />
    </div>
  );
}
