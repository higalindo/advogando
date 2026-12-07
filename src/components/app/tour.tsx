"use client";
import { caminhoInterno } from "@/lib/dominio";
import { useRouter, usePainelPath } from "@/lib/nav-painel";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Compass, X } from "lucide-react";
import { TOUR_EVENT } from "@/lib/use-hotkeys";
import { setTourDone } from "@/app/app/_actions/shell";

/**
 * Visita de 1 minuto: 4 paradas em páginas reais (Hoje → Publicações → Board → Busca e Novo).
 * Não escurece a tela; contorna o elemento da parada e ancora o cartão nele (no celular, o cartão fica embaixo).
 * O passo atual fica no sessionStorage para sobreviver à troca de página.
 *  - route: página da parada (null = fica na página atual);
 *  - targets: seletores tentados em ordem (o primeiro visível ganha);
 *  - abrir: seletor de um link a abrir ao chegar (ex.: a primeira publicação da lista).
 */
type Stop = { route: string | null; targets: string[]; title: string; text: string; abrir?: string };
const STOPS: Stop[] = [
  {
    route: "/app/hoje",
    targets: ["[data-tour='hoje-sugeridos']", "section[aria-labelledby='h-confirmar']", "[data-tour='nav-/app/hoje']", "main h1"],
    title: "Comece pelo Hoje",
    text: "Aqui ficam os prazos sugeridos para conferir e confirmar, o que vence na semana e as publicações que chegaram.",
  },
  {
    route: "/app/publicacoes",
    targets: ["main a[data-pub-id][aria-current='page']", "main [data-pub-id]", "[data-tour='nav-/app/publicacoes']", "main h1"],
    abrir: "main a[data-pub-id]",
    title: "As publicações chegam sozinhas",
    text: "Buscamos no DJEN pelas OABs do escritório e contamos o prazo. Você abre, confere a contagem e confirma.",
  },
  {
    route: null,
    targets: ["[data-tour='nav-/app/board']", "header"],
    title: "Prazo confirmado vira cartão",
    text: "No Board, cada prazo confirmado vira um cartão que a equipe acompanha até o protocolo.",
  },
  {
    route: null,
    targets: ["[data-tour='busca']", "[data-tour='novo']", "header button[aria-haspopup='dialog']", "header"],
    title: "Busca e Novo",
    text: "Ache qualquer coisa com Ctrl K. Para criar processo, prazo ou compromisso, use o “+ Novo” ao lado.",
  },
];

const KEY = "adv-tour";
const END_EVENT = "advogando:visita-fim";

function visible(el: Element | null): el is HTMLElement {
  return el instanceof HTMLElement && el.offsetParent !== null && el.getClientRects().length > 0;
}

export function Tour() {
  const [step, setStep] = useState<number | null>(null);
  const router = useRouter();
  const path = usePainelPath();
  const titleId = useId();
  const nextRef = useRef<HTMLButtonElement>(null);
  /** Parada que já abriu o item dela nesta visita (não abre de novo ao voltar). */
  const abriu = useRef<number | null>(null);

  const go = useCallback((i: number) => {
    const st = STOPS[i];
    if (!st) return;
    try { sessionStorage.setItem(KEY, String(i)); } catch { /* ok */ }
    setStep(i);
    if (st.route && !caminhoInterno(window.location.pathname).startsWith(st.route)) router.push(st.route);
  }, [router]);

  const end = useCallback((completed: boolean) => {
    try { sessionStorage.removeItem(KEY); } catch { /* ok */ }
    setStep(null);
    abriu.current = null;
    window.dispatchEvent(new Event(END_EVENT));
    if (completed) setTourDone(true).catch(() => {});
  }, []);

  // Retoma depois da troca de página e escuta o pedido de início.
  useEffect(() => {
    try {
      const s = sessionStorage.getItem(KEY);
      const n = s === null ? NaN : Number(s);
      if (Number.isInteger(n) && n >= 0 && n < STOPS.length) setStep(n);
    } catch { /* ok */ }
    const start = () => go(0);
    window.addEventListener(TOUR_EVENT, start);
    return () => window.removeEventListener(TOUR_EVENT, start);
  }, [go]);

  // Contorna o elemento da parada quando a página certa estiver na tela e ancora o cartão nele.
  const cardRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useEffect(() => {
    setPos(null);
    if (step === null) return;
    const st = STOPS[step];
    if (st.route && !path.startsWith(st.route)) return;
    let el: HTMLElement | null = null;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    let raf = 0;
    const place = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const card = cardRef.current;
        if (!el || !card || window.innerWidth < 640) { setPos(null); return; }
        const r = el.getBoundingClientRect();
        const w = card.offsetWidth, h = card.offsetHeight, gap = 12, m = 16;
        let top = r.bottom + gap;
        if (top + h > window.innerHeight - m) top = r.top - gap - h; // não cabe embaixo: em cima
        if (top < m) top = Math.min(Math.max(m, r.top + gap), window.innerHeight - h - m); // nem em cima: sobre o elemento
        const left = Math.min(Math.max(m, r.left), window.innerWidth - w - m);
        setPos({ top, left });
      });
    };
    const find = () => {
      // Parada que abre um item (ex.: a primeira publicação): abre uma vez e espera a página nova.
      if (st.abrir && abriu.current !== step && /^\/app\/publicacoes\/?$/.test(caminhoInterno(window.location.pathname))) {
        const a = document.querySelector<HTMLAnchorElement>(st.abrir);
        if (a?.getAttribute("href")) { abriu.current = step; router.push(a.getAttribute("href")!); return; }
      }
      for (const sel of st.targets) {
        const c = document.querySelector(sel);
        if (visible(c)) { el = c; break; }
      }
      if (el) {
        el.classList.add("tour-target");
        el.scrollIntoView({ block: "nearest" });
        place();
      } else if (tries++ < 15) {
        timer = setTimeout(find, 200);
      }
    };
    timer = setTimeout(find, 150);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      el?.classList.remove("tour-target");
    };
  }, [step, path, router]);

  useEffect(() => {
    if (step === null) return;
    nextRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") end(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, end]);

  if (step === null) return null;
  const st = STOPS[step];
  const last = step === STOPS.length - 1;
  return (
    <div ref={cardRef} role="dialog" aria-modal="false" aria-labelledby={titleId}
      style={pos ? { top: pos.top, left: pos.left } : undefined}
      className={`card fixed z-50 w-[min(28rem,calc(100vw-2rem))] border-brand/40 p-4 shadow-overlay ${pos ? "" : "bottom-4 left-1/2 -translate-x-1/2"}`}>
      <div className="flex items-start gap-3">
        <Compass size={18} className="mt-0.5 shrink-0 text-brand" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="eyebrow">Parada {step + 1} de {STOPS.length}</p>
          <h2 id={titleId} className="mt-1 text-heading text-ink">{st.title}</h2>
          <p className="mt-1.5 text-body text-ink-2" aria-live="polite">{st.text}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {step > 0 && <button type="button" className="btn-ghost px-3 py-1.5 text-small" onClick={() => go(step - 1)}>Voltar</button>}
            <button ref={nextRef} type="button" className="btn-primary px-3 py-1.5 text-small"
              onClick={() => (last ? end(true) : go(step + 1))}>
              {last ? "Concluir" : "Próxima"}
            </button>
            <button type="button" className="btn-link ml-auto text-small font-medium text-muted" onClick={() => end(false)}>Fechar visita</button>
          </div>
        </div>
        <button type="button" className="btn-ghost px-1.5 py-1" aria-label="Encerrar visita" onClick={() => end(false)}><X size={14} /></button>
      </div>
    </div>
  );
}
