"use client";
import { useEffect, useRef } from "react";
import { markTicketSeen } from "@/app/app/_actions/shell";

/** Ao abrir um chamado com resposta não vista, avisa o servidor uma vez (o número da Ajuda na lateral some). */
export function MarkTicketSeen({ id }: { id: string }) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    markTicketSeen(id).catch(() => {});
  }, [id]);
  return null;
}
