"use client";
import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * Barra fina no topo enquanto a próxima tela do app carrega.
 * Substitui os loading.tsx: com eles, a resposta chegava em duas partes e a troca só de query
 * (?d=, ?f=, ?card=) não terminava no build de produção.
 * Aparece ao clicar num link interno que muda o caminho ou a query; some quando a URL muda (ou após 20 s).
 */
export function NavProgress() {
  const path = usePathname();
  const sp = useSearchParams();
  const [ativo, setAtivo] = useState(false);

  useEffect(() => { setAtivo(false); }, [path, sp]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      // Fase de captura: roda antes do onClick do Link do Next (que chama preventDefault e navega no cliente).
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(a instanceof HTMLAnchorElement) || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || !url.pathname.startsWith("/app")) return;
      if (url.pathname === location.pathname && url.search === location.search) return; // só âncora (#) ou a mesma tela
      setAtivo(true);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => {
    if (!ativo) return;
    const t = setTimeout(() => setAtivo(false), 20000);
    return () => clearTimeout(t);
  }, [ativo]);

  if (!ativo) return null;
  return (
    <div role="progressbar" aria-label="Carregando a tela" className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden">
      <div className="h-full w-1/3 animate-[nav-progress_1.1s_ease-in-out_infinite] bg-brand-600" />
    </div>
  );
}
