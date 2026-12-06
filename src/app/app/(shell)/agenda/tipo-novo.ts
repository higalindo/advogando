// Tipos do "Novo na agenda". Fica fora de novo-dialog.tsx ("use client") para a página (servidor) poder chamar isTipoNovo.
import type { TipoLancamento } from "./event-form";

export type TipoNovo = "prazo" | TipoLancamento | "tarefa";

export const TIPO_NOVO_KEYS: readonly TipoNovo[] = ["prazo", "audiencia", "compromisso", "tarefa", "atendimento", "diligencia"];

export const isTipoNovo = (v: unknown): v is TipoNovo => typeof v === "string" && (TIPO_NOVO_KEYS as readonly string[]).includes(v);
