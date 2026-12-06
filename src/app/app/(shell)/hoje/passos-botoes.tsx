"use client";
/**
 * Botões do Hoje que abrem a gaveta de Primeiros passos do shell (SideNav escuta o evento):
 * "Ver como instalar" abre direto no painel do celular; "Ver todos" abre a lista.
 */
import { ListChecks, Smartphone } from "lucide-react";
import { openSteps } from "@/lib/use-hotkeys";
import { openInstalar } from "@/components/app/nav";

export function VerComoInstalar({ className = "btn-ghost" }: { className?: string }) {
  return (
    <button type="button" className={className} aria-haspopup="dialog" onClick={() => openInstalar()}>
      <Smartphone size={15} strokeWidth={1.75} aria-hidden />Ver como instalar
    </button>
  );
}

export function VerTodosPassos({ className = "btn-link text-small" }: { className?: string }) {
  return (
    <button type="button" className={className} aria-haspopup="dialog" onClick={() => openSteps()}>
      <ListChecks size={14} strokeWidth={1.75} aria-hidden className="mr-1 inline align-[-0.125em]" />Ver todos
    </button>
  );
}
