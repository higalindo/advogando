"use client";
import { useState } from "react";
import { Check, Copy, Plus } from "lucide-react";
import { TarefaDialog } from "./tarefa-dialog";

/** Rodapé da gaveta do processo: "+ Criar tarefa" (já ligada ao processo e ao cliente) e "Copiar número". */
export function ProcessoGavetaAcoes({ processo, cliente, numero, membros, eu, podeTarefa }: {
  processo: { id: string; nome: string };
  cliente: { id: string; nome: string } | null;
  numero: string | null;
  membros: { id: string; nome: string }[];
  eu: string;
  podeTarefa: boolean;
}) {
  const [tarefa, setTarefa] = useState(false);
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="flex flex-wrap gap-2 border-t border-line pt-4">
      {podeTarefa && <button type="button" className="btn-primary" onClick={() => setTarefa(true)}><Plus size={16} aria-hidden />Criar tarefa</button>}
      {numero && (
        <button type="button" className="btn-ghost" onClick={async () => {
          try { await navigator.clipboard.writeText(numero); setCopiado(true); setTimeout(() => setCopiado(false), 1500); } catch { /* sem permissão: ignora */ }
        }}>
          {copiado ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}{copiado ? "Número copiado" : "Copiar número"}
        </button>
      )}
      {copiado && <span role="status" className="sr-only">Número copiado.</span>}
      {tarefa && (
        <TarefaDialog pubId={null} tituloSugerido="" membros={membros} eu={eu} processo={processo} cliente={cliente} onClose={() => setTarefa(false)} />
      )}
    </div>
  );
}
