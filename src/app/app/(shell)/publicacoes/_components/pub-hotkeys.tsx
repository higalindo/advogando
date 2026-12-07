"use client";
import { useEffect, useRef } from "react";
import { useRouter } from "@/lib/nav-painel";
import { isTypingTarget } from "@/lib/use-hotkeys";
import { marcarComDesfazer, leituraComDesfazer } from "./status-button";
import { mostrarToast } from "./toast";

const XL = "(min-width: 1280px)";

/**
 * Atalhos de triagem (item 39), só nesta tela e fora de campos de texto:
 *  j ou ↓  próxima            k ou ↑  anterior          Enter  abre a primeira (sem nenhuma aberta)
 *  Esc     volta para a lista
 *  c       vai até "Confirmar prazo" ou, com o prazo vencido, até "Já foi cumprido" (não confirma nem dá baixa)
 *  a       "Lida, sem providência": abre a confirmação; em item "Só ciência", arquiva na hora (com Desfazer)
 *  l       marca como lida e segue para a próxima      u  marca como não lida
 *  /       foca a busca
 * Não interfere nas sequências globais "g + letra" (ex.: "g a" vai para a Agenda).
 * `letras = false` (preferência "Atalhos de uma letra" desligada): só Enter, Esc e as setas agem.
 */
export function PubHotkeys({ ids, atual, detalhe, qs, letras = true }: { ids: string[]; atual: string | null; detalhe: boolean; qs: string; letras?: boolean }) {
  const router = useRouter();
  const ref = useRef({ ids, atual, detalhe, qs, letras });
  ref.current = { ids, atual, detalhe, qs, letras };
  const ocupado = useRef(false);

  // Mantém o item aberto visível na lista lateral
  useEffect(() => {
    if (!atual || !window.matchMedia(XL).matches) return; // a lista lateral só existe em telas largas
    const el = document.querySelector<HTMLElement>(`[data-pub-id="${atual}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [atual]);

  useEffect(() => {
    let ultimaG = 0;
    const href = (id: string) => `/app/publicacoes/${id}${ref.current.qs ? `?${ref.current.qs}` : ""}`;
    const lista = () => `/app/publicacoes${ref.current.qs ? `?${ref.current.qs}` : ""}`;
    // Na tela da lista, em telas largas, a primeira publicação já aparece aberta ao lado
    const selecionada = () => {
      const { atual: a, detalhe: d } = ref.current;
      if (d) return a;
      return window.matchMedia(XL).matches ? a : null;
    };
    const focar = (el: HTMLElement) => { el.scrollIntoView({ block: "center" }); el.focus(); };

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]')) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const seta = k === "ArrowDown" || k === "ArrowUp";
      if (!ref.current.letras && k !== "Enter" && k !== "Escape" && !seta) return;
      const agora = Date.now();
      if (k === "g") { ultimaG = agora; return; }
      if (agora - ultimaG <= 1000) { ultimaG = 0; return; } // 2ª tecla de "g + letra": é do atalho global
      const { ids: lst } = ref.current;
      const sel = selecionada();
      const i = sel ? lst.indexOf(sel) : -1;

      switch (k) {
        case "j":
        case "k":
        case "ArrowDown":
        case "ArrowUp": {
          if (!lst.length) return;
          // Setas dentro de menus, listas de opções e controles seguem o comportamento deles
          if (seta && document.activeElement && document.activeElement !== document.body && !(document.activeElement as HTMLElement).closest?.("[data-pub-id]")) return;
          e.preventDefault();
          const desce = k === "j" || k === "ArrowDown";
          const prox = desce ? (i < 0 ? 0 : Math.min(lst.length - 1, i + 1)) : (i < 0 ? 0 : Math.max(0, i - 1));
          if (lst[prox] !== sel) router.push(href(lst[prox]));
          return;
        }
        case "Enter": {
          if (sel || !lst.length) return;
          if (document.activeElement && document.activeElement !== document.body) return; // Enter em link/botão segue o normal
          e.preventDefault();
          router.push(href(lst[0]));
          return;
        }
        case "Escape": {
          if (!ref.current.detalhe) return;
          e.preventDefault();
          router.push(lista(), { scroll: false });
          return;
        }
        case "/": {
          const busca = document.getElementById("pub-busca") as HTMLInputElement | null;
          if (!busca || busca.offsetParent === null) return; // escondida (detalhe em tela estreita)
          e.preventDefault();
          busca.focus();
          busca.select();
          return;
        }
        case "c": {
          if (!sel) return;
          e.preventDefault();
          const conf = document.querySelector<HTMLElement>("#pub-confirmar");
          const btnConf = conf?.querySelector<HTMLButtonElement>("button");
          const btnCumprido = document.querySelector<HTMLButtonElement>("#pub-cumprido button");
          // Prazo vencido: o caminho é "Já foi cumprido"
          if (btnCumprido && (!btnConf || conf?.dataset.vencido === "1")) { focar(btnCumprido); return; }
          if (btnConf) { focar(btnConf); return; }
          mostrarToast({ texto: "Esta publicação não tem prazo em aberto." });
          return;
        }
        case "a": {
          if (!sel || ocupado.current) return;
          e.preventDefault();
          const art = document.querySelector<HTMLElement>("article[data-pub-detalhe]");
          if (art?.dataset.categoria === "so_ciencia" && (art.dataset.status === "nova" || art.dataset.status === "lida")) {
            ocupado.current = true;
            marcarComDesfazer(sel, "arquivada").finally(() => { ocupado.current = false; });
            return;
          }
          const btn = document.querySelector<HTMLButtonElement>("#pub-arquivar");
          if (btn) { btn.click(); return; }
          mostrarToast({ texto: art ? "Esta publicação já saiu da caixa." : "Abra a publicação para arquivá-la." });
          return;
        }
        case "l":
        case "u": {
          if (!sel || ocupado.current) return;
          e.preventDefault();
          ocupado.current = true;
          const proximo = k === "l" ? lst[i + 1] ?? null : null;
          (k === "l" ? leituraComDesfazer(sel, true) : leituraComDesfazer(sel, false))
            .then((ok) => { if (ok && proximo) router.push(href(proximo)); })
            .finally(() => { ocupado.current = false; });
          return;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  return null;
}
