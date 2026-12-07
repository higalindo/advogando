"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useFitPanel } from "@/components/app/fit-panel";

/**
 * Menu suspenso da barra da Agenda (Tipo, Exibição): botão + painel. Fecha com Esc, clique fora
 * ou quando a URL muda (as opções são links que aplicam na hora). Setas andam entre as opções.
 */
export function MenuBarra({ botao, rotulo, titulo, children, alinhar = "left", ativo = false }: {
  /** conteúdo do botão */
  botao: ReactNode;
  /** aria-label do botão (quando o conteúdo é só ícone ou precisa de mais contexto) */
  rotulo?: string;
  /** título do painel (lido por leitor de tela) */
  titulo: string;
  children: ReactNode;
  alinhar?: "left" | "right";
  /** destaca o botão (filtro aplicado) */
  ativo?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const painel = useRef<HTMLDivElement>(null);
  useFitPanel(painel, aberto);
  const painelId = useId();
  const pathname = usePathname();
  const sp = useSearchParams();
  const url = `${pathname}?${sp.toString()}`;
  const [ultimaUrl, setUltimaUrl] = useState(url);
  if (ultimaUrl !== url) { setUltimaUrl(url); setAberto(false); }

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: PointerEvent) => { if (caixa.current && !caixa.current.contains(e.target as Node)) setAberto(false); };
    document.addEventListener("pointerdown", fora);
    (caixa.current?.querySelector<HTMLElement>("[data-menu-item][aria-checked=true]") ?? caixa.current?.querySelector<HTMLElement>("[data-menu-item]"))?.focus();
    return () => document.removeEventListener("pointerdown", fora);
  }, [aberto]);

  return (
    <div ref={caixa} className="relative"
      onKeyDown={(e) => {
        if (!aberto) return;
        if (e.key === "Escape") { e.preventDefault(); setAberto(false); btn.current?.focus(); return; }
        if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !(e.target as HTMLElement).closest("select, input, textarea")) {
          const itens = [...(caixa.current?.querySelectorAll<HTMLElement>("[data-menu-item]") ?? [])];
          if (!itens.length) return;
          e.preventDefault();
          const i = itens.indexOf(document.activeElement as HTMLElement);
          const n = e.key === "ArrowDown" ? (i + 1) % itens.length : (i - 1 + itens.length) % itens.length;
          itens[n].focus();
        }
      }}>
      <button ref={btn} type="button" aria-haspopup="true" aria-expanded={aberto} aria-controls={painelId} aria-label={rotulo}
        className={`btn-ghost ${ativo ? "border-ink bg-sunken text-ink" : ""}`} onClick={() => setAberto((a) => !a)}>
        {botao}
      </button>
      {aberto && (
        <div ref={painel} id={painelId} role="group" aria-label={titulo}
          className={`absolute z-40 mt-1 min-w-60 rounded-xl border border-line bg-sheet p-1.5 shadow-overlay ${alinhar === "right" ? "right-0" : "left-0"}`}>
          {children}
        </div>
      )}
    </div>
  );
}
