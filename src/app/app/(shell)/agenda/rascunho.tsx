"use client";
import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";

/** Rascunho guardado no navegador por até 7 dias. */
const VALIDADE_MS = 7 * 86_400_000;

export const chaveRascunho = (userId: string, grupo: string) => `advogando:agenda:rascunho:${userId}:${grupo}`;

/**
 * Guarda no navegador (localStorage) o que foi digitado num formulário da Agenda e devolve na próxima vez.
 * Só grava depois que a pessoa mexe (`sujo`); `aplicar` recebe o rascunho salvo ao montar.
 * `limpar` apaga o rascunho (depois de salvar ou em "Começar de novo").
 */
export function useRascunho<T extends object>(chave: string | null, estado: T, sujo: boolean, aplicar: (v: Partial<T>) => void) {
  const [retomado, setRetomado] = useState(false);
  const aplicarRef = useRef(aplicar);
  aplicarRef.current = aplicar;
  const carregado = useRef(false);
  const serial = JSON.stringify(estado);

  useEffect(() => {
    carregado.current = false;
    if (!chave) return;
    try {
      const raw = window.localStorage.getItem(chave);
      if (raw) {
        const v = JSON.parse(raw) as { t?: number; d?: Partial<T> } | null;
        if (v && typeof v.t === "number" && Date.now() - v.t < VALIDADE_MS && v.d && typeof v.d === "object") {
          aplicarRef.current(v.d);
          setRetomado(true);
        } else window.localStorage.removeItem(chave);
      }
    } catch { /* navegador sem localStorage (modo privado): segue sem rascunho */ }
    carregado.current = true;
  }, [chave]);

  useEffect(() => {
    if (!chave || !sujo || !carregado.current) return;
    const t = setTimeout(() => {
      try { window.localStorage.setItem(chave, JSON.stringify({ t: Date.now(), d: JSON.parse(serial) })); } catch { /* cota cheia: ignora */ }
    }, 250);
    return () => clearTimeout(t);
  }, [chave, sujo, serial]);

  const limpar = () => {
    if (chave) { try { window.localStorage.removeItem(chave); } catch { /* ignora */ } }
    setRetomado(false);
  };
  return { retomado, limpar };
}

/** Linha "retomei o rascunho" com o botão que zera o formulário. */
export function AvisoRascunho({ onReset, className = "" }: { onReset: () => void; className?: string }) {
  return (
    <p role="status" className={`flex flex-wrap items-center gap-2 rounded-lg border border-line bg-sunken px-3 py-2 text-small text-ink-2 ${className}`}>
      <span className="min-w-0 flex-1">Recuperei o que você tinha deixado preenchido.</span>
      <button type="button" className="btn-link inline-flex items-center gap-1 text-small" onClick={onReset}>
        <RotateCcw size={13} aria-hidden />Começar de novo
      </button>
    </p>
  );
}
