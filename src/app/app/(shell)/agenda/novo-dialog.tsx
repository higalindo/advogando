"use client";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import type { Template } from "../board/board-config";
import type { FeriadoDia } from "@/components/app/date-picker";
import { EventForm, type Opcao, type TipoLancamento } from "./event-form";
import { PrazoForm } from "./prazo-form";
import { TarefaForm, type EtiquetaOpcao } from "./tarefa-form";
import type { ProcessoOpcao } from "./processo-combobox";
import { IconeTipo } from "./tipos";

export type TipoNovo = "prazo" | TipoLancamento | "tarefa";

/** Os seis tipos de lançamento, na ordem do seletor. `icone` usa os ícones de tipos.tsx. */
const TIPOS: { k: TipoNovo; label: string; titulo: string; icone: string }[] = [
  { k: "prazo", label: "Prazo", titulo: "Novo prazo", icone: "prazo" },
  { k: "audiencia", label: "Audiência", titulo: "Nova audiência", icone: "audiencia" },
  { k: "compromisso", label: "Compromisso", titulo: "Novo compromisso", icone: "reuniao" },
  { k: "tarefa", label: "Tarefa", titulo: "Nova tarefa", icone: "tarefa" },
  { k: "atendimento", label: "Atendimento", titulo: "Novo atendimento ao cliente", icone: "atendimento" },
  { k: "diligencia", label: "Diligência", titulo: "Nova diligência", icone: "diligencia" },
];
const TIPO_KEYS = TIPOS.map((t) => t.k) as string[];
export const isTipoNovo = (v: unknown): v is TipoNovo => typeof v === "string" && TIPO_KEYS.includes(v);
const chaveUltimo = (userId: string) => `advogando:agenda:ultimo-tipo:${userId}`;

/**
 * Diálogo "Novo na agenda": seletor de tipo (Prazo, Audiência, Compromisso, Tarefa, Atendimento, Diligência) e o formulário
 * do tipo. Fecha no X, em Cancelar, em Esc ou clicando fora, sem salvar; o que foi digitado fica guardado como rascunho.
 * Sem tipo na URL (?novo=1), abre no último tipo usado (ou Compromisso).
 */
export function NovoDialog({ tipoInicial, kindInicial, userId, closeHref, doneBase, processos, membros, clientes, socio, feriados, hoje, amanha, etiquetas, modelos, defaults }: {
  /** tipo pedido na URL; null = usar o último tipo escolhido */
  tipoInicial: TipoNovo | null;
  /** subtipo de compromisso pedido na URL (reuniao, pericia, outro) */
  kindInicial?: string | null;
  userId: string;
  closeHref: string;
  doneBase: string;
  processos: ProcessoOpcao[];
  membros: Opcao[];
  clientes: Opcao[] | null;
  socio: boolean;
  feriados: FeriadoDia[];
  hoje: string;
  amanha: string;
  etiquetas: EtiquetaOpcao[];
  modelos: Template[];
  defaults: { date: string; time?: string; processId?: string | null };
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const tituloId = useId();
  const [tipo, setTipo] = useState<TipoNovo>(tipoInicial ?? "compromisso");
  // Tipo trocado por navegação (ex.: atalho do menu "+ Novo" com o diálogo já aberto).
  const [pedido, setPedido] = useState(tipoInicial);
  if (pedido !== tipoInicial) { setPedido(tipoInicial); if (tipoInicial) setTipo(tipoInicial); }

  useEffect(() => {
    if (tipoInicial) return;
    try {
      const salvo = window.localStorage.getItem(chaveUltimo(userId));
      if (isTipoNovo(salvo)) setTipo(salvo);
    } catch { /* sem localStorage */ }
  }, [tipoInicial, userId]);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // Evita a rolagem da página por trás do diálogo.
    const antes = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => { document.documentElement.style.overflow = antes; };
  }, []);

  // Fechar uma vez só: o X, o Cancelar, o Esc e o fechamento pelo próprio navegador (onClose) caem aqui.
  const fechado = useRef(false);
  const fechar = () => {
    if (fechado.current) return;
    fechado.current = true;
    if (ref.current?.open) ref.current.close();
    router.push(closeHref, { scroll: false });
  };
  // Clique no fundo fecha só se começou e terminou fora do cartão (arrastar a seleção de um campo para fora não fecha).
  const desceuFora = useRef(false);
  const escolher = (k: TipoNovo) => {
    setTipo(k);
    try { window.localStorage.setItem(chaveUltimo(userId), k); } catch { /* ignora */ }
  };
  const atual = TIPOS.find((t) => t.k === tipo) ?? TIPOS[2];

  return (
    <dialog ref={ref} aria-labelledby={tituloId}
      onCancel={(e) => { e.preventDefault(); fechar(); }}
      onClose={fechar}
      onMouseDown={(e) => { desceuFora.current = e.target === ref.current; }}
      onClick={(e) => { if (e.target === ref.current && desceuFora.current) fechar(); desceuFora.current = false; }}
      className={`card m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] overflow-y-auto p-0 text-left text-ink shadow-overlay backdrop:bg-ink/40 ${tipo === "prazo" ? "max-w-[960px]" : "max-w-[720px]"}`}>
      <div className="p-5 sm:p-6">
        <div className="mb-1 flex items-start gap-3">
          <h2 id={tituloId} className="text-title-2 text-ink">{atual.titulo}</h2>
          <button type="button" className="-mr-1 ml-auto rounded-md p-1 text-muted hover:bg-sunken hover:text-ink" aria-label="Fechar" onClick={fechar}><X size={18} /></button>
        </div>
        <p className="mb-4 text-small text-ink-2">Fica na agenda de quem for o responsável. Se fechar sem salvar, o que você digitou continua aqui na próxima vez.</p>

        <fieldset className="mb-5">
          <legend className="label">Tipo de lançamento</legend>
          <div role="radiogroup" aria-label="Tipo de lançamento" className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
            {TIPOS.map((t) => {
              const on = t.k === tipo;
              return (
                <label key={t.k}
                  className={`transition-quick flex cursor-pointer flex-col items-center gap-1 rounded-lg border px-2 py-2.5 text-center text-ui has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/50 ${on ? "border-ink bg-sunken text-ink" : "border-line bg-sheet text-ink-2 hover:border-line-strong/60 hover:text-ink"}`}>
                  <input type="radio" name="tipo_lancamento" value={t.k} className="sr-only" checked={on} onChange={() => escolher(t.k)} />
                  <IconeTipo kind={t.icone} size={18} />
                  <span>{t.label}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        {tipo === "prazo" ? (
          <PrazoForm key="prazo" processos={processos} membros={membros} userId={userId} socio={socio} feriados={feriados}
            defaults={{ processId: defaults.processId ?? null }} doneBase={doneBase} onCancel={fechar} />
        ) : tipo === "tarefa" ? (
          <TarefaForm key="tarefa" userId={userId} hoje={hoje} amanha={amanha} membros={membros} processos={processos} clientes={clientes}
            etiquetas={etiquetas} modelos={modelos} feriados={feriados} defaults={{ due: defaults.date, processId: defaults.processId ?? null }}
            doneBase={doneBase} onCancel={fechar} />
        ) : (
          <EventForm key="evento" tipo={tipo} processos={processos} membros={membros} clientes={clientes} userId={userId} feriados={feriados}
            cancelHref={closeHref} doneBase={doneBase} onCancel={fechar}
            defaults={{ kind: kindInicial ?? undefined, date: defaults.date, time: defaults.time, processId: defaults.processId ?? null }} />
        )}
      </div>
    </dialog>
  );
}
