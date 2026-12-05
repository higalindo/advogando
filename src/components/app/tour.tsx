"use client";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Compass, X } from "lucide-react";
import { TOUR_EVENT } from "@/lib/use-hotkeys";
import { setTourDone } from "@/app/app/_actions/shell";

/**
 * Visita de 1 minuto: 4 paradas em páginas reais, seguindo o caminho de um prazo.
 * Não escurece a tela; só contorna o elemento da parada. O passo atual fica no sessionStorage
 * para sobreviver à troca de página.
 */
const STOPS: { route: string; targets: string[]; title: string; text: string }[] = [
  {
    route: "/app/publicacoes",
    targets: ["[data-tour='nav-/app/publicacoes']", "main h1"],
    title: "1. A publicação chega",
    text: "Buscamos no DJEN pelas OABs do escritório. Cada publicação chega com resumo, prazo sugerido e a conta dia a dia.",
  },
  {
    route: "/app/hoje",
    targets: ["[data-tour='nav-/app/hoje']", "main h1"],
    title: "2. Você confere e confirma",
    text: "No Hoje ficam os prazos sugeridos para um sócio conferir e confirmar, os que vencem na semana e o que falta ler.",
  },
  {
    route: "/app/agenda",
    targets: ["[data-tour='nav-/app/agenda']", "main h1"],
    title: "3. O prazo vai para a Agenda",
    text: "Confirmado, o prazo deixa de ser tracejado e passa a gerar lembretes na meta interna, na véspera e no dia fatal.",
  },
  {
    route: "/app/board",
    targets: ["[data-tour='nav-/app/board']", "main h1"],
    title: "4. E vira trabalho no Board",
    text: "Cada prazo confirmado vira cartão. A equipe move até Revisão; o sócio leva para Feito e o prazo recebe baixa.",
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
  const path = usePathname();
  const titleId = useId();
  const nextRef = useRef<HTMLButtonElement>(null);

  const go = useCallback((i: number) => {
    const st = STOPS[i];
    if (!st) return;
    try { sessionStorage.setItem(KEY, String(i)); } catch { /* ok */ }
    setStep(i);
    if (!window.location.pathname.startsWith(st.route)) router.push(st.route);
  }, [router]);

  const end = useCallback((completed: boolean) => {
    try { sessionStorage.removeItem(KEY); } catch { /* ok */ }
    setStep(null);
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

  // Contorna o elemento da parada quando a página certa estiver na tela.
  useEffect(() => {
    if (step === null) return;
    const st = STOPS[step];
    if (!path.startsWith(st.route)) return;
    let el: HTMLElement | null = null;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const find = () => {
      for (const sel of st.targets) {
        const c = document.querySelector(sel);
        if (visible(c)) { el = c; break; }
      }
      if (el) {
        el.classList.add("tour-target");
        el.scrollIntoView({ block: "nearest" });
      } else if (tries++ < 15) {
        timer = setTimeout(find, 200);
      }
    };
    timer = setTimeout(find, 150);
    return () => { clearTimeout(timer); el?.classList.remove("tour-target"); };
  }, [step, path]);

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
    <div role="dialog" aria-modal="false" aria-labelledby={titleId}
      className="card fixed bottom-4 left-1/2 z-50 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 border-brand/40 p-4 shadow-[var(--shadow-pop)]">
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
            <button type="button" className="btn-link ml-auto text-small font-medium text-muted" onClick={() => end(false)}>Encerrar visita</button>
          </div>
        </div>
        <button type="button" className="btn-ghost px-1.5 py-1" aria-label="Encerrar visita" onClick={() => end(false)}><X size={14} /></button>
      </div>
    </div>
  );
}
