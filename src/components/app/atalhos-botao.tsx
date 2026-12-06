"use client";
import { Keyboard } from "lucide-react";
import { openShortcuts } from "@/lib/use-hotkeys";

/** Botão "Atalhos ?" do cabeçalho de uma tela: abre o modal de atalhos (com a seção "Nesta tela"). */
export function AtalhosBotao({ className = "btn-ghost py-2" }: { className?: string }) {
  return (
    <button type="button" className={className} onClick={openShortcuts} aria-haspopup="dialog" title="Atalhos de teclado (?)">
      <Keyboard size={16} strokeWidth={1.5} aria-hidden />Atalhos
      <kbd className="mono rounded-sm border border-line bg-sunken px-1.5 text-[11px] text-muted" aria-hidden>?</kbd>
    </button>
  );
}
