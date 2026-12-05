"use client";
import { useEffect, type RefObject } from "react";

/**
 * Mantém um painel suspenso (menu, sino) dentro da largura da tela.
 * Mede o painel já aberto e o desloca na horizontal o quanto faltar; no celular,
 * menus ancorados à direita de um botão que não fica na borda saíam pela esquerda.
 */
export function fitPanel(panel: HTMLElement | null, margin = 8) {
  if (!panel) return;
  panel.style.transform = "";
  panel.style.maxWidth = `calc(100vw - ${margin * 2}px)`;
  const r = panel.getBoundingClientRect();
  if (!r.width) return; // fechado
  const vw = document.documentElement.clientWidth || window.innerWidth;
  let dx = 0;
  if (r.left < margin) dx = margin - r.left;
  else if (r.right > vw - margin) dx = vw - margin - r.right;
  if (dx) panel.style.transform = `translateX(${Math.round(dx)}px)`;
}

/** Para menus feitos com <details>: ajusta o painel ao abrir e quando a janela muda de tamanho. */
export function useFitDetails(detailsRef: RefObject<HTMLDetailsElement | null>, panelRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const d = detailsRef.current;
    if (!d) return;
    const run = () => { if (d.open) fitPanel(panelRef.current); };
    d.addEventListener("toggle", run);
    window.addEventListener("resize", run);
    return () => { d.removeEventListener("toggle", run); window.removeEventListener("resize", run); };
  }, [detailsRef, panelRef]);
}

/** Para menus com estado próprio (aberto/fechado). */
export function useFitPanel(panelRef: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    if (!open) return;
    const run = () => fitPanel(panelRef.current);
    run();
    window.addEventListener("resize", run);
    return () => window.removeEventListener("resize", run);
  }, [panelRef, open]);
}
