"use client";
import { useEffect } from "react";

/**
 * Indicador que desliza entre as abas do app. Um único script para a área logada (montado no layout):
 * cada barra de abas marcada com data-abas="linha" | "pilula" | "tinta" (no HTML do servidor) ganha um indicador
 * (::after, em globals.css) posicionado sobre a aba atual (aria-current). Quando a aba atual muda (troca de ?tab=,
 * que não remonta a página), o indicador desliza até a nova em 240 ms.
 *
 * - Sem JS, nada muda: a aba atual mantém o próprio fundo/borda; o CSS só troca para o indicador depois que
 *   este script mede a aba e marca data-abas-pronto.
 * - A primeira medida não desliza (data-abas-pronto="fixo"); só as mudanças seguintes.
 * - Mede de novo quando a barra ou qualquer aba muda de tamanho (fonte carregada, tela girada, contagem que muda
 *   dentro da aba depois de revalidar, selo de pendentes que aparece ou some) e quando uma barra ou aba nova aparece.
 * - Com "reduzir movimento", a regra global tira a transição: o indicador só pula para a aba nova.
 * O estado fica em atributos data-* e variáveis CSS, que o React não regrava ao renderizar de novo.
 */
const SEL = "[data-abas]";
const ATUAL = ':scope > [aria-current]:not([aria-current="false"])';

export function AbasDeslizantes() {
  useEffect(() => {
    if (!("ResizeObserver" in window) || !("MutationObserver" in window)) return;

    function posiciona(nav: HTMLElement) {
      const a = nav.querySelector<HTMLElement>(ATUAL);
      if (!a || !a.offsetWidth) { delete nav.dataset.abasPronto; return; }
      nav.style.setProperty("--abas-x", `${a.offsetLeft}px`);
      nav.style.setProperty("--abas-y", `${a.offsetTop}px`);
      nav.style.setProperty("--abas-w", `${a.offsetWidth}px`);
      nav.style.setProperty("--abas-h", `${a.offsetHeight}px`);
      if (nav.dataset.abasPronto) return;
      nav.dataset.abasPronto = "fixo";
      // Dois quadros depois da primeira pintura, libera a transição para as próximas trocas.
      requestAnimationFrame(() => requestAnimationFrame(() => { if (nav.dataset.abasPronto === "fixo") nav.dataset.abasPronto = "sim"; }));
    }

    // Observa a barra e cada aba: numa barra de largura total, a largura de uma aba muda sem a barra mudar.
    // Várias entradas da mesma barra no mesmo quadro viram uma medida só.
    const ro = new ResizeObserver((es) => {
      const navs = new Set<HTMLElement>();
      es.forEach((e) => { const n = (e.target as HTMLElement).closest<HTMLElement>(SEL); if (n) navs.add(n); });
      navs.forEach(posiciona);
    });
    const observados = new Set<HTMLElement>();
    const abas = new Map<HTMLElement, Set<Element>>(); // abas observadas de cada barra
    const observaAbas = (nav: HTMLElement) => {
      const antes = abas.get(nav) ?? new Set<Element>();
      const agora = new Set<Element>(Array.from(nav.children));
      antes.forEach((c) => { if (!agora.has(c)) ro.unobserve(c); });
      agora.forEach((c) => { if (!antes.has(c)) ro.observe(c); });
      abas.set(nav, agora);
    };
    const observa = (nav: HTMLElement) => {
      observaAbas(nav);
      if (observados.has(nav)) { posiciona(nav); return; }
      observados.add(nav);
      ro.observe(nav); // o ResizeObserver mede na primeira observação
    };
    const solta = (nav: HTMLElement) => {
      ro.unobserve(nav);
      abas.get(nav)?.forEach((c) => ro.unobserve(c));
      abas.delete(nav);
      observados.delete(nav);
    };
    document.querySelectorAll<HTMLElement>(SEL).forEach(observa);

    // Mudanças agrupadas por quadro: aria-current trocado, barras novas (troca de tela) e abas que entram ou saem.
    const pendentes = new Set<HTMLElement>();
    let raf = 0;
    const agenda = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        pendentes.forEach((nav) => { if (nav.isConnected) observa(nav); });
        pendentes.clear();
        observados.forEach((nav) => { if (!nav.isConnected) solta(nav); });
      });
    };
    const mo = new MutationObserver((recs) => {
      for (const r of recs) {
        if (r.type === "attributes") {
          const nav = (r.target as Element).parentElement?.closest<HTMLElement>(SEL);
          if (nav && (r.target as Element).parentElement === nav) pendentes.add(nav);
          continue;
        }
        r.addedNodes.forEach((n) => {
          if (!(n instanceof HTMLElement)) return;
          if (n.matches(SEL)) pendentes.add(n);
          n.querySelectorAll<HTMLElement>(SEL).forEach((x) => pendentes.add(x));
        });
        // Nó que entrou ou saiu dentro de uma barra (aba nova ou selo dentro de uma aba): mede de novo e
        // atualiza as abas observadas.
        const dentro = (r.target as Element).closest?.<HTMLElement>(SEL);
        if (dentro) pendentes.add(dentro);
        if (r.removedNodes.length) agenda();
      }
      if (pendentes.size) agenda();
    });
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-current"] });

    return () => {
      mo.disconnect();
      ro.disconnect();
      cancelAnimationFrame(raf);
      observados.forEach((nav) => { delete nav.dataset.abasPronto; });
    };
  }, []);
  return null;
}
