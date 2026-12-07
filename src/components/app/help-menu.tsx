"use client";
import Link from "@/components/link";
import { usePainelPath } from "@/lib/nav-painel";
import { useRef, type KeyboardEvent, type MouseEvent } from "react";
import { CircleHelp, BookOpen, Keyboard, Smartphone, LifeBuoy, Compass, ListChecks, Lightbulb, Megaphone, Scale, Shield } from "lucide-react";
import { openShortcuts, openSteps, startTour, resetTips, useDismiss } from "@/lib/use-hotkeys";
import { useFitDetails } from "@/components/app/fit-panel";

/** Menu "?" do cabeçalho: primeiros passos, visita, atalhos, suporte, dicas, novidades e documentos legais. */
export function HelpMenu() {
  const ref = useRef<HTMLDetailsElement>(null);
  const path = usePainelPath();
  useDismiss(ref, path);
  const panelRef = useRef<HTMLDivElement>(null);
  useFitDetails(ref, panelRef);
  const close = () => { if (ref.current) ref.current.open = false; };
  const item = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-ui text-ink hover:bg-sunken focus:bg-sunken focus:outline-none";
  const onKey = (e: KeyboardEvent<HTMLDetailsElement>) => {
    if (e.key === "Escape") { close(); ref.current?.querySelector("summary")?.focus(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(ref.current?.querySelectorAll<HTMLElement>("[data-menu-item]") ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[e.key === "ArrowDown" ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1)].focus();
  };
  const act = (fn: () => void) => () => { close(); fn(); };
  // Já na Ajuda: o Link do Next troca o hash sem disparar "hashchange", e o artigo não abriria.
  // Troca o hash pelo navegador para o OpenFromHash da página abrir o artigo.
  const hashLink = (hash: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    close();
    if (path === "/app/ajuda") { e.preventDefault(); window.location.hash = hash; }
  };
  return (
    <details ref={ref} className="relative" onKeyDown={onKey}>
      <summary className="grid size-10 cursor-pointer list-none place-items-center rounded-lg text-ink-2 transition-quick hover:bg-sheet hover:text-ink hover:shadow-sheet focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden" aria-label="Ajuda" title="Ajuda (?)">
        <CircleHelp size={18} strokeWidth={1.5} aria-hidden />
      </summary>
      <div ref={panelRef} className="card absolute right-0 z-40 mt-2 max-h-[calc(100dvh-5rem)] w-64 overflow-y-auto p-1.5 shadow-raised" role="menu" aria-label="Ajuda">
        <button type="button" role="menuitem" data-menu-item onClick={act(openSteps)} className={item}><ListChecks size={15} strokeWidth={1.5} aria-hidden />Primeiros passos</button>
        <button type="button" role="menuitem" data-menu-item onClick={act(startTour)} className={item}><Compass size={15} strokeWidth={1.5} aria-hidden />Visita de 1 minuto</button>
        <button type="button" role="menuitem" data-menu-item onClick={act(openShortcuts)} className={item}>
          <Keyboard size={15} strokeWidth={1.5} aria-hidden />Atalhos de teclado
          <kbd className="mono ml-auto rounded-sm border border-line bg-sunken px-1.5 text-[11px] text-muted">?</kbd>
        </button>
        <button type="button" role="menuitem" data-menu-item onClick={act(resetTips)} className={item}><Lightbulb size={15} strokeWidth={1.5} aria-hidden />Mostrar dicas de novo</button>
        <div className="my-1 border-t border-line" />
        <Link href="/app/ajuda" role="menuitem" data-menu-item onClick={close} className={item}><BookOpen size={15} strokeWidth={1.5} aria-hidden />Central de ajuda</Link>
        <Link href="/app/ajuda/suporte" role="menuitem" data-menu-item onClick={close} className={item}><LifeBuoy size={15} strokeWidth={1.5} aria-hidden />Falar com o suporte</Link>
        <Link href="/app/ajuda#celular" role="menuitem" data-menu-item onClick={hashLink("celular")} className={item}><Smartphone size={15} strokeWidth={1.5} aria-hidden />Instalar no celular</Link>
        <Link href="/app/ajuda#novidades" role="menuitem" data-menu-item onClick={hashLink("novidades")} className={item}><Megaphone size={15} strokeWidth={1.5} aria-hidden />Novidades</Link>
        <div className="my-1 border-t border-line" />
        <a href="/termos" target="_blank" rel="noopener" role="menuitem" data-menu-item onClick={close} className={item}><Scale size={15} strokeWidth={1.5} aria-hidden />Termos de uso</a>
        <a href="/privacidade" target="_blank" rel="noopener" role="menuitem" data-menu-item onClick={close} className={item}><Shield size={15} strokeWidth={1.5} aria-hidden />Privacidade</a>
      </div>
    </details>
  );
}
