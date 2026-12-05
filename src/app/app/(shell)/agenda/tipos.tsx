import { CalendarDays, Gavel, Hourglass, ListTodo, MapPin, MessagesSquare, Microscope, Users, type LucideIcon } from "lucide-react";

/** Tipos de item da Agenda: rótulo, plural, ícone e cor do cartão. */
export const TIPOS: Record<string, { label: string; um: string; varios: string; icon: LucideIcon; cls: string }> = {
  prazo: { label: "Prazo", um: "prazo", varios: "prazos", icon: Hourglass, cls: "bg-danger-50 text-danger border-danger/30" },
  audiencia: { label: "Audiência", um: "audiência", varios: "audiências", icon: Gavel, cls: "bg-info-50 text-info border-info/30" },
  reuniao: { label: "Reunião", um: "reunião", varios: "reuniões", icon: Users, cls: "bg-brand-50 text-brand-700 border-brand/30" },
  pericia: { label: "Perícia", um: "perícia", varios: "perícias", icon: Microscope, cls: "bg-warn-50 text-ink border-warn/40" },
  atendimento: { label: "Atendimento", um: "atendimento", varios: "atendimentos", icon: MessagesSquare, cls: "bg-brand-50 text-ink border-brand/30" },
  diligencia: { label: "Diligência", um: "diligência", varios: "diligências", icon: MapPin, cls: "bg-sunken text-ink border-ink/20" },
  outro: { label: "Compromisso", um: "outro compromisso", varios: "outros compromissos", icon: CalendarDays, cls: "bg-sunken text-ink-2 border-line" },
  tarefa: { label: "Tarefa", um: "tarefa", varios: "tarefas", icon: ListTodo, cls: "bg-sheet text-ink-2 border-line" },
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
