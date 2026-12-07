"use client";
import { useEffect } from "react";

/** Largura mínima da busca para valer a pena centralizar (abaixo disso ela fica à esquerda, em linha). */
const BUSCA_MIN = 360;

/**
 * Mede o topo do app e decide se a busca pode ficar no centro: as duas laterais precisam ter a largura do grupo da
 * direita (Novo, ADMIN, ajuda, sino, conta) para o meio ficar exatamente centralizado. Grava em [data-topo]:
 *  - --topo-lado: largura do grupo da direita (as duas laterais da grade usam esse mínimo);
 *  - data-centro="1" quando sobra espaço para a busca ter pelo menos BUSCA_MIN px; senão "0" (topo em linha).
 */
export function TopoCentro() {
  useEffect(() => {
    const topo = document.querySelector<HTMLElement>("[data-topo]");
    const dir = topo?.querySelector<HTMLElement>("[data-topo-dir]");
    if (!topo || !dir) return;
    const medir = () => {
      const cs = getComputedStyle(topo);
      const util = topo.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const lado = Math.ceil(dir.getBoundingClientRect().width);
      const gap = parseFloat(cs.columnGap) || 12;
      const meio = util - 2 * lado - 2 * gap;
      topo.style.setProperty("--topo-lado", `${lado}px`);
      topo.dataset.centro = meio >= BUSCA_MIN ? "1" : "0";
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(topo);
    ro.observe(dir);
    return () => ro.disconnect();
  }, []);
  return null;
}
