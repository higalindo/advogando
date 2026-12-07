"use client";
import { useEffect } from "react";

/**
 * Revelar ao rolar (site público). Um único observador para a página toda: os blocos marcados com
 * .revela, .revela-tela ou .revela-grupo (classes postas no HTML do servidor) sobem e aparecem uma vez,
 * quando entram na tela. As regras de CSS ficam em globals.css ("Movimento do site público").
 *
 * - Sem JS, nada fica escondido: o CSS só oculta depois que este script marca <html data-revela>.
 * - O que já está na tela (ou acima dela) quando o script roda fica visível sem animar (data-rv="ja"):
 *   o hero e o texto acima da dobra aparecem na hora, sem piscar.
 * - Conteúdo novo (troca de página, blocos que aparecem depois) é pego por um MutationObserver que olha só
 *   os nós adicionados e processa uma vez por quadro (requestAnimationFrame, antes da pintura).
 * - Se o efeito rodar de novo (StrictMode, Fast Refresh, remontagem do layout), os blocos ainda em "espera"
 *   voltam a ser observados. Um bloco em espera que recebe foco de teclado aparece na hora (WCAG 2.4.7).
 * - Com prefers-reduced-motion não faz nada.
 * O estado fica em atributos data-*, que o React não regrava ao renderizar de novo.
 */
const ALVOS = ".revela, .revela-tela, .revela-grupo";
const DEGRAUS = 8;

export function RevelaAoRolar() {
  useEffect(() => {
    if (!("IntersectionObserver" in window) || !("MutationObserver" in window)) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (mq.matches) return;
    const html = document.documentElement;

    const io = new IntersectionObserver(
      (entradas) => {
        for (const e of entradas) {
          if (!e.isIntersecting) continue;
          (e.target as HTMLElement).dataset.rv = "on";
          io.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0 },
    );

    function prepara(el: HTMLElement, inicial: boolean) {
      // Efeito rodando de novo: o observador anterior foi desligado no cleanup, então observa outra vez.
      if (el.dataset.rv === "espera") { io.observe(el); return; }
      if (el.dataset.rv) return;
      if (el.classList.contains("revela-grupo")) {
        Array.from(el.children).forEach((f, i) => (f as HTMLElement).style.setProperty("--rv-i", String(Math.min(i, DEGRAUS))));
      }
      const r = el.getBoundingClientRect();
      const visivel = r.width > 0 || r.height > 0;
      if (visivel && r.top < window.innerHeight && (inicial || r.bottom <= 0)) {
        // Na primeira passada: já está na tela (ou acima) → fica como está. Depois: acima da tela → idem.
        el.dataset.rv = "ja";
      } else if (visivel && r.top < window.innerHeight && r.bottom > 0) {
        el.dataset.rv = "on"; // entrou junto com a página nova: anima na hora
      } else {
        el.dataset.rv = "espera";
        io.observe(el);
      }
    }
    const varre = (inicial: boolean) => document.querySelectorAll<HTMLElement>(ALVOS).forEach((el) => prepara(el, inicial));

    varre(true);
    html.dataset.revela = "";

    // Só os nós adicionados, agrupados por quadro (o chat, o tracking e as demos mexem no DOM o tempo todo).
    const novos = new Set<HTMLElement>();
    let pend = false;
    let raf = 0;
    const mo = new MutationObserver((recs) => {
      for (const r of recs) {
        r.addedNodes.forEach((n) => {
          if (!(n instanceof HTMLElement)) return;
          if (n.matches(ALVOS)) novos.add(n);
          n.querySelectorAll<HTMLElement>(ALVOS).forEach((x) => novos.add(x));
        });
      }
      if (!pend && novos.size) {
        pend = true;
        raf = requestAnimationFrame(() => {
          pend = false;
          novos.forEach((el) => { if (el.isConnected) prepara(el, false); });
          novos.clear();
        });
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });

    // Foco de teclado num bloco ainda escondido: mostra na hora (o CSS também não esconde o que tem :focus-within).
    const onFoco = (e: FocusEvent) => {
      const alvo = e.target instanceof Element ? e.target : null;
      const b = alvo?.closest<HTMLElement>(ALVOS);
      if (b?.dataset.rv === "espera") { b.dataset.rv = "on"; io.unobserve(b); }
    };
    document.addEventListener("focusin", onFoco);

    const onMq = () => { if (mq.matches) delete html.dataset.revela; };
    mq.addEventListener("change", onMq);
    return () => {
      mo.disconnect();
      cancelAnimationFrame(raf);
      io.disconnect();
      document.removeEventListener("focusin", onFoco);
      mq.removeEventListener("change", onMq);
      delete html.dataset.revela;
    };
  }, []);
  return null;
}
