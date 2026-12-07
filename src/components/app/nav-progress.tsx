"use client";
import { caminhoInterno } from "@/lib/dominio";
import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * Barra fina no topo enquanto a próxima tela do app carrega (no estilo do NProgress, feita à mão).
 * Substitui os loading.tsx: com eles, a resposta chegava em duas partes e a troca só de query
 * (?d=, ?f=, ?card=) não terminava no build de produção.
 *
 * - Liga ao clicar num link interno do app que muda o caminho ou a query (fase de captura, antes do Link do Next).
 * - Avança sozinha, cada vez mais devagar, até ~90% (nada em loop); quando a URL muda, completa e some.
 * - Só aparece se a troca passar de ~120 ms (o atraso fica no CSS, .app-progresso); se terminar antes, nem pisca.
 * - Desiste sozinha depois de 20 s.
 * Visual em globals.css ("Movimento da área logada"). Com "reduzir movimento" a barra só pula de valor, sem deslizar.
 */
const ATRASO_MS = 120;
const SAIDA_MS = 360;
/** Caminhos dos route handlers que devolvem arquivo (exportar, CSV, PDF, documentos, anexos). */
const DOWNLOAD = /\/(exportar(-titular)?|csv|pdf|documentos|anexo)$/;

export function NavProgress() {
  const path = usePathname();
  const sp = useSearchParams();
  const [p, setP] = useState<number | null>(null); // null = oculta
  const [fim, setFim] = useState(false);
  const inicio = useRef(0);
  const timers = useRef<{ passo?: ReturnType<typeof setInterval>; saida?: ReturnType<typeof setTimeout>; limite?: ReturnType<typeof setTimeout> }>({});

  const limpa = () => {
    const t = timers.current;
    if (t.passo) clearInterval(t.passo);
    if (t.saida) clearTimeout(t.saida);
    if (t.limite) clearTimeout(t.limite);
    timers.current = {};
  };

  // A URL mudou: completa a barra e some (ou some na hora, se ela nem chegou a aparecer).
  useEffect(() => {
    if (!inicio.current) return;
    const rapido = performance.now() - inicio.current < ATRASO_MS;
    inicio.current = 0;
    limpa();
    if (rapido) { setP(null); setFim(false); return; }
    setP(1);
    setFim(true);
    timers.current.saida = setTimeout(() => { setP(null); setFim(false); }, SAIDA_MS);
  }, [path, sp]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      // Fase de captura: roda antes do onClick do Link do Next (que chama preventDefault e navega no cliente).
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.defaultPrevented) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(a instanceof HTMLAnchorElement) || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || !caminhoInterno(url.pathname).startsWith("/app")) return;
      if (url.pathname === location.pathname && url.search === location.search) return; // só âncora (#) ou a mesma tela
      // Rotas de download (route handlers): o navegador só baixa o arquivo, a URL não muda e a barra ficaria presa.
      // O `download` não vai nesses links porque, em caso de erro, as rotas de exportar voltam para a tela com
      // ?exportar=<motivo> (com `download`, o navegador baixaria a página de erro em vez de mostrá-la).
      if (DOWNLOAD.test(url.pathname) || url.searchParams.has("baixar") || a.closest("[data-sem-progresso]")) return;
      limpa();
      inicio.current = performance.now();
      setFim(false);
      setP(0.12);
      // Avança uma fração do que falta a cada passo: rápido no começo, quase parando perto de 90%.
      timers.current.passo = setInterval(() => setP((v) => (v == null ? v : Math.min(0.9, v + (0.9 - v) * 0.12))), 300);
      timers.current.limite = setTimeout(() => { limpa(); inicio.current = 0; setP(null); setFim(false); }, 20000);
    };
    document.addEventListener("click", onClick, true);
    return () => { document.removeEventListener("click", onClick, true); limpa(); };
  }, []);

  if (p == null) return null;
  return (
    <div role="progressbar" aria-label="Carregando a tela" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p * 100)}
      className="app-progresso" data-fim={fim || undefined}>
      <div style={{ transform: `scaleX(${p})` }} />
    </div>
  );
}
