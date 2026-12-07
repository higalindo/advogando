"use client";
import { useLayoutEffect, useRef, useState } from "react";

/**
 * Selo de status do prazo na visão rápida. O carimbo (.app-carimbo) bate só no ato de confirmar: quando o mesmo
 * prazo passa de outro status para "confirmado" com o selo já na tela. Abrir um prazo que já estava confirmado, ou
 * passar de um prazo para outro (J/K), não carimba. Na hidratação não anima.
 */
export function SeloStatusPrazo({ id, status, cls, txt }: { id: string; status: string; cls: string; txt: string }) {
  const anterior = useRef({ id, status });
  const [batida, setBatida] = useState(0);

  // Antes da pintura: o selo novo já aparece com a classe do carimbo, sem um quadro parado antes.
  useLayoutEffect(() => {
    const a = anterior.current;
    if (a.id === id && a.status !== "confirmado" && status === "confirmado") setBatida((n) => n + 1);
    anterior.current = { id, status };
  }, [id, status]);

  // key={batida}: cada confirmação monta o selo de novo e o carimbo recomeça do zero.
  return <span key={batida} className={`badge ${cls}${batida && status === "confirmado" ? " app-carimbo" : ""}`}>{txt}</span>;
}
