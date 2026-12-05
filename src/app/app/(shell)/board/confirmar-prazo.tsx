"use client";
import type { ReactNode } from "react";
import { ActionButton } from "@/components/app/action";
import { confirmDeadline, createProcessAndConfirmDeadline } from "../../actions";

/**
 * Confirmar um prazo "a confirmar" sem sair do Board (mesma ação e permissão "prazo.confirmar" da Publicação e de Hoje).
 * `modo`: "confirmar" (o prazo já tem processo) ou "cadastrar" (cadastra o processo da publicação e confirma).
 * Pede confirmação antes, citando a data fatal: quem confirma assume a data.
 */
export function ConfirmarPrazoButton({ id, fatal, modo, className = "btn-primary", children }: {
  id: string; fatal: string | null; modo: "confirmar" | "cadastrar"; className?: string; children?: ReactNode;
}) {
  const data = fatal ? fatal.slice(0, 10).split("-").reverse().join("/") : null;
  const pergunta = modo === "cadastrar"
    ? `Cadastrar o processo da publicação e confirmar o prazo${data ? ` com data fatal em ${data}` : ""}? Ele passa a andar no quadro e fica firme na Agenda.`
    : `Confirmar o prazo${data ? ` com data fatal em ${data}` : ""}? Ele passa a andar no quadro e fica firme na Agenda.`;
  return (
    <ActionButton action={() => (modo === "cadastrar" ? createProcessAndConfirmDeadline(id) : confirmDeadline(id))}
      className={className} confirm={pergunta} doneText="Prazo confirmado.">
      {children ?? (modo === "cadastrar" ? "Cadastrar processo e confirmar" : "Confirmar")}
    </ActionButton>
  );
}
