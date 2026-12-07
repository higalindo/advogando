import { CalendarDays, Gavel, Hourglass, ListTodo, MapPin, MessagesSquare, Microscope, Users, type LucideIcon } from "lucide-react";

/** Tipos de item da Agenda: rótulo, plural, ícone, cor do cartão (etiquetas pastel tag-*, AA no claro e no escuro) e cor do ponto da grade do mês no celular. */
export const TIPOS: Record<string, { label: string; um: string; varios: string; icon: LucideIcon; cls: string; ponto: string }> = {
  prazo: { label: "Prazo", um: "prazo", varios: "prazos", icon: Hourglass, cls: "bg-tag-rose text-tag-rose-ink border-tag-rose-line", ponto: "bg-tag-rose-ink" },
  audiencia: { label: "Audiência", um: "audiência", varios: "audiências", icon: Gavel, cls: "bg-tag-sky text-tag-sky-ink border-tag-sky-line", ponto: "bg-tag-sky-ink" },
  reuniao: { label: "Reunião", um: "reunião", varios: "reuniões", icon: Users, cls: "bg-tag-teal text-tag-teal-ink border-tag-teal-line", ponto: "bg-tag-teal-ink" },
  pericia: { label: "Perícia", um: "perícia", varios: "perícias", icon: Microscope, cls: "bg-tag-violet text-tag-violet-ink border-tag-violet-line", ponto: "bg-tag-violet-ink" },
  atendimento: { label: "Atendimento", um: "atendimento", varios: "atendimentos", icon: MessagesSquare, cls: "bg-tag-lime text-tag-lime-ink border-tag-lime-line", ponto: "bg-tag-lime-ink" },
  diligencia: { label: "Diligência", um: "diligência", varios: "diligências", icon: MapPin, cls: "bg-tag-amber text-tag-amber-ink border-tag-amber-line", ponto: "bg-tag-amber-ink" },
  outro: { label: "Compromisso", um: "outro compromisso", varios: "outros compromissos", icon: CalendarDays, cls: "bg-tag-stone text-tag-stone-ink border-tag-stone-line", ponto: "bg-tag-stone-ink" },
  tarefa: { label: "Tarefa", um: "tarefa", varios: "tarefas", icon: ListTodo, cls: "bg-sheet text-ink-2 border-line", ponto: "bg-muted" },
};

export const tipo = (k: string) => TIPOS[k] ?? TIPOS.outro;

/**
 * Item já cumprido: tira a cor do tipo e risca o texto, sem opacity (o texto continua AA: muted no sunken = 5.2:1
 * no claro, 7:1 no escuro). O risco é o sinal além da cor.
 */
export const FEITO_CLS = "bg-sunken text-muted border-line line-through decoration-muted/70";

export function IconeTipo({ kind, size = 12, className = "" }: { kind: string; size?: number; className?: string }) {
  const t = tipo(kind);
  const Icon = t.icon;
  return <Icon size={size} aria-hidden className={`inline-block shrink-0 ${className}`} />;
}

export const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
