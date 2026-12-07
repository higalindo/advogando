"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Lightbulb, X } from "lucide-react";
import { TIPS_RESET_EVENT, TOUR_EVENT } from "@/lib/use-hotkeys";
import { dismissTip, resetTipsAction } from "@/app/app/_actions/shell";

/** Uma dica curta por tela, mostrada na primeira visita. */
const TIPS: Record<string, { title: string; text: string; link?: [string, string] }> = {
  hoje: { title: "Comece pelo que vence", text: "Aqui ficam os prazos da semana, os sugeridos para confirmar e as publicações para ler. Vencidos e meta interna vencida aparecem primeiro." },
  publicacoes: { title: "Cada publicação já vem lida", text: "Abra uma publicação para ver o resumo, o prazo sugerido e a conta dia a dia em “Como contamos”." },
  agenda: { title: "Tracejado = a confirmar", text: "Prazos sugeridos ficam tracejados até um(a) sócio(a) confirmar. Para um prazo que não veio do DJEN, use + Novo › Lançar prazo." },
  board: { title: "Do prazo ao protocolo", text: "Cada prazo confirmado vira cartão. Quem prepara a peça move para Revisão; o(a) sócio(a) leva para Feito, o que dá baixa no prazo." },
  processos: { title: "Processos chegam sozinhos", text: "Quando sai publicação de um processo novo, ele é cadastrado pelo número. Abra a ficha para ligar o cliente." },
  clientes: { title: "Busca por qualquer pedaço", text: "Procure por parte do nome, do CPF/CNPJ ou do telefone. Os filtros mostram quem tem prazo na semana ou valor vencido." },
  financeiro: { title: "Honorários e despesas", text: "Lance o que o escritório tem a receber e a pagar. O que está em aberto também aparece na ficha do cliente." },
  escritorio: { title: "Configurações do escritório", text: "OABs monitoradas, equipe, meta interna e plano ficam aqui. Algumas opções são só para sócios." },
  notificacoes: { title: "Avisos do seu jeito", text: "Escolha o horário do resumo da manhã e quais avisos receber. Dia fatal e vencido sem baixa sempre chegam." },
};

const LOCAL_KEY = "adv-tips";
const TOUR_KEY = "adv-tour";

function readLocal(): string[] {
  try { const v = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
}

export function ScreenTip({ seen }: { seen: string[] }) {
  const path = usePathname();
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set(seen));
  const [ready, setReady] = useState(false);
  const [tour, setTour] = useState(false);

  // Junta o que o servidor sabe com o que este aparelho já dispensou.
  useEffect(() => {
    setDismissed((prev) => new Set([...prev, ...seen, ...readLocal()]));
  }, [seen]);

  // Pequeno atraso para não piscar durante a navegação.
  useEffect(() => {
    setReady(false);
    const t = setTimeout(() => setReady(true), 900);
    return () => clearTimeout(t);
  }, [path]);

  useEffect(() => {
    const check = () => { try { setTour(sessionStorage.getItem(TOUR_KEY) !== null); } catch { setTour(false); } };
    check();
    const onTour = () => setTour(true);
    const onReset = () => {
      try { localStorage.removeItem(LOCAL_KEY); } catch { /* ok */ }
      setDismissed(new Set());
      resetTipsAction().catch(() => {});
    };
    window.addEventListener(TOUR_EVENT, onTour);
    window.addEventListener("advogando:visita-fim", check);
    window.addEventListener(TIPS_RESET_EVENT, onReset);
    return () => {
      window.removeEventListener(TOUR_EVENT, onTour);
      window.removeEventListener("advogando:visita-fim", check);
      window.removeEventListener(TIPS_RESET_EVENT, onReset);
    };
  }, []);

  const m = /^\/app\/([a-z]+)\/?$/.exec(path);
  const key = m?.[1];
  const tip = key ? TIPS[key] : undefined;
  const visible = !!(ready && !tour && key && tip && !dismissed.has(key));
  const boxRef = useRef<HTMLElement>(null);

  const dismiss = () => {
    if (!key) return;
    setDismissed((s) => new Set(s).add(key));
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify([...new Set([...readLocal(), key])])); } catch { /* ok */ }
    dismissTip(key).catch(() => {});
  };
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  // Enquanto a dica aparece: espaço extra no fim da página (para rolar o que ficaria atrás dela)
  // e Esc fecha (se não houver diálogo ou menu aberto, que têm o próprio Esc).
  useEffect(() => {
    if (!visible) return;
    const el = boxRef.current;
    const antes = document.body.style.paddingBottom;
    const ajustar = () => { if (el) document.body.style.paddingBottom = `${Math.ceil(el.getBoundingClientRect().height) + 24}px`; };
    ajustar();
    const ro = typeof ResizeObserver !== "undefined" && el ? new ResizeObserver(ajustar) : null;
    if (ro && el) ro.observe(el);
    // Fase de captura: confere antes que o menu/diálogo trate o próprio Esc e feche.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("[aria-modal='true'], dialog[open], header details[open]")) return;
      // Menu dentro de <details> fechado tem offsetParent mas não aparece: checkVisibility resolve.
      const menuAberto = [...document.querySelectorAll<HTMLElement>("[role='menu']")].some((m) =>
        !m.closest("details:not([open])") && (m.checkVisibility?.() ?? m.offsetParent !== null));
      if (menuAberto) return;
      dismissRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      ro?.disconnect();
      document.body.style.paddingBottom = antes;
      window.removeEventListener("keydown", onKey, true);
    };
  }, [visible]);

  if (!visible || !tip) return null;

  return (
    <aside ref={boxRef} aria-label="Dica desta tela"
      className="card fixed bottom-4 right-4 z-30 w-[min(22rem,calc(100vw-2rem))] border-brand/30 p-4 shadow-overlay">
      <div className="flex items-start gap-3">
        <Lightbulb size={18} className="mt-0.5 shrink-0 text-brand" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-ui text-ink">{tip.title}</p>
          <p className="mt-1 text-small text-ink-2">{tip.text}</p>
          <div className="mt-3 flex items-center gap-3">
            <button type="button" className="btn-primary px-3 py-1.5 text-small" onClick={dismiss}>Entendi</button>
            {tip.link && <Link href={tip.link[1]} className="btn-link text-small text-brand-700">{tip.link[0]}</Link>}
            <Link href="/app/ajuda" className="btn-link text-small font-medium text-muted">Ver ajuda</Link>
          </div>
        </div>
        <button type="button" className="btn-ghost px-1.5 py-1" aria-label="Fechar dica (Esc)" title="Fechar (Esc)" onClick={dismiss}><X size={14} /></button>
      </div>
    </aside>
  );
}
