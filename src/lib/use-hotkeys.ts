"use client";
import { useEffect, useRef, type RefObject } from "react";

/**
 * Atalhos de teclado de uma tecla e em sequência ("g h").
 * - `keys`: "?" | "n" | "Escape" | "g h" (sequência separada por espaço, até 1 s entre as teclas).
 * - Ignora teclas com Ctrl, Cmd ou Alt (o Ctrl K fica com a busca) e, salvo `allowInInputs`,
 *   quando o foco está em input, textarea, select ou contenteditable.
 * - Com um modal aberto (<dialog> modal, role="dialog"/"alertdialog" com aria-modal), só valem os atalhos com `inModal`
 *   e os de Escape. Exceção: quem registra um Escape está com o próprio modal aberto (ex.: a lista de atalhos),
 *   então os atalhos dele continuam valendo.
 */
export type Hotkey = { keys: string; handler: (e: KeyboardEvent) => void; allowInInputs?: boolean; inModal?: boolean };

/** Eventos globais para abrir o modal de atalhos, o menu "+ Novo" e outras peças do shell de qualquer lugar. */
export const SHORTCUTS_EVENT = "advogando:atalhos";
export const NEW_MENU_EVENT = "advogando:novo";
export const PALETTE_EVENT = "advogando:paleta";
export const TOUR_EVENT = "advogando:visita";
export const STEPS_EVENT = "advogando:primeiros-passos";
export const TIPS_RESET_EVENT = "advogando:dicas";

export function openShortcuts() {
  window.dispatchEvent(new Event(SHORTCUTS_EVENT));
}
export function openPalette() {
  window.dispatchEvent(new Event(PALETTE_EVENT));
}
export function startTour() {
  window.dispatchEvent(new Event(TOUR_EVENT));
}
export function openSteps() {
  window.dispatchEvent(new Event(STEPS_EVENT));
}
export function resetTips() {
  window.dispatchEvent(new Event(TIPS_RESET_EVENT));
}

/**
 * Fecha um <details> usado como menu ao clicar fora dele ou ao trocar de página.
 * Uso: const ref = useRef<HTMLDetailsElement>(null); useDismiss(ref, pathname);
 */
export function useDismiss(ref: RefObject<HTMLDetailsElement | null>, routeKey?: string): void {
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const el = ref.current;
      if (el?.open && e.target instanceof Node && !el.contains(e.target)) el.open = false;
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [ref]);
  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [ref, routeKey]);
}

export function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (t as HTMLInputElement).type;
    return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(type);
  }
  return !!t.closest("[contenteditable='true'], [contenteditable='']");
}

const MODAIS = 'dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';
const naCamadaDoTopo = (el: Element) => { try { return el.matches(":modal"); } catch { return false; } };

/**
 * Modal aberto por cima de tudo (ou null). <dialog> aberto com showModal() fica na camada do topo e vale mais;
 * entre os demais, o último no documento. <dialog open> sem showModal e sem aria-modal (não modal) não conta.
 */
export function modalNoTopo(): Element | null {
  if (typeof document === "undefined") return null;
  const todos = [...document.querySelectorAll(MODAIS)]
    .filter((el) => el.tagName !== "DIALOG" || naCamadaDoTopo(el) || el.getAttribute("aria-modal") === "true");
  const topo = todos.filter(naCamadaDoTopo);
  const lista = topo.length ? topo : todos;
  return lista.length ? lista[lista.length - 1] : null;
}

const norm = (k: string) => (k.length === 1 ? k.toLowerCase() : k);
const SEQ_MS = 1000;

export function useHotkeys(bindings: Hotkey[], enabled = true): void {
  const ref = useRef(bindings);
  ref.current = bindings;

  useEffect(() => {
    if (!enabled) return;
    let prefix: string | null = null;
    let prefixAt = 0;

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const typing = isTypingTarget(e.target);
      const key = e.key === "?" ? "?" : norm(e.key);
      const now = Date.now();
      // Com um modal aberto que não é o de quem registrou os atalhos: só Escape e os marcados `inModal`.
      const dono = ref.current.some((b) => norm(b.keys) === "Escape");
      const list = !dono && modalNoTopo() ? ref.current.filter((b) => b.inModal || norm(b.keys) === "Escape") : ref.current;

      // 2ª tecla de uma sequência
      if (prefix && now - prefixAt <= SEQ_MS) {
        const combo = `${prefix} ${key}`;
        prefix = null;
        const hit = list.find((b) => norm(b.keys) === combo && (b.allowInInputs || !typing));
        if (hit) { e.preventDefault(); hit.handler(e); return; }
      }
      prefix = null;

      // 1ª tecla de alguma sequência?
      if (!typing && list.some((b) => b.keys.includes(" ") && b.keys.split(" ")[0].toLowerCase() === key)) {
        prefix = key;
        prefixAt = now;
        return;
      }

      const hit = list.find((b) => !b.keys.includes(" ") && norm(b.keys) === key && (b.allowInInputs || !typing));
      if (hit) { e.preventDefault(); hit.handler(e); }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}
