"use client";
import { useState } from "react";
import { ProcessoCombobox, type ProcessoOpcao } from "./processo-combobox";

/**
 * Campo "Processo" de "Mais filtros" da Agenda: busca em todos os processos do escritório (no servidor)
 * e manda o id escolhido como `proc` no formulário GET. Vazio = todos.
 */
export function FiltroProcesso({ inicial }: { inicial: ProcessoOpcao | null }) {
  const [valor, setValor] = useState(inicial?.id ?? "");
  return (
    <ProcessoCombobox processos={inicial ? [inicial] : []} value={valor} onChange={setValor} name="proc" label="Processo" placeholderVazio="Todos" />
  );
}
