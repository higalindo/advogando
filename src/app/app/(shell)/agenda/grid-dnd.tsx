"use client";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { moveEventAction } from "../../_actions/agenda";

/**
 * Arrastar para remarcar compromissos na grade (nunca prazos).
 * Itens arrastáveis têm data-move-id; destinos têm data-slot-date (e data-slot-hour nas horas).
 * Quem não usa mouse remarca pelo formulário "Editar" da visão rápida.
 */
export function GridDnd({ children, className = "" }: { children: ReactNode; className?: string }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const dragId = useRef<string | null>(null);
  // Minutos do horário de quem está sendo arrastado ("14:30" no texto do cartão): soltar às 10h vira 10:30.
  const dragMin = useRef("00");
  const over = useRef<HTMLElement | null>(null);
  const raiz = useRef<HTMLDivElement>(null);

  /**
   * Durante o arraste, os cartões da grade deixam de receber o ponteiro: assim dá para soltar
   * num horário que está "embaixo" de outro compromisso (os cartões ficam por cima das horas).
   */
  const cartoesPassivos = (sim: boolean) => {
    raiz.current?.querySelectorAll<HTMLElement>("[data-grid-item]").forEach((el) => { el.style.pointerEvents = sim ? "none" : ""; });
  };
  const limpar = () => {
    if (over.current) over.current.style.boxShadow = "";
    over.current = null;
  };
  const alvo = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>("[data-slot-date]") : null);

  return (
    <div ref={raiz} className={className} aria-busy={pending || undefined}
      onDragStart={(e) => {
        const el = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-move-id]") : null;
        const moveId = el?.dataset.moveId;
        if (!el || !moveId) { dragId.current = null; return; }
        dragId.current = moveId;
        dragMin.current = /(?:^| · )\d{2}:(\d{2})(?: · |$)/.exec(el.dataset.moveTitle ?? "")?.[1] ?? "00";
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", el.dataset.moveTitle ?? "");
        setMsg(null);
        // depois de o navegador "pegar" o cartão (mudar já no dragstart cancela o arraste em alguns navegadores)
        setTimeout(() => { if (dragId.current) cartoesPassivos(true); }, 0);
      }}
      onDragEnd={() => { dragId.current = null; limpar(); cartoesPassivos(false); }}
      onDragOver={(e) => {
        if (!dragId.current) return;
        const t = alvo(e.target);
        if (!t) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (over.current !== t) {
          limpar();
          over.current = t;
          t.style.boxShadow = "inset 0 0 0 2px var(--color-brand)";
        }
      }}
      onDrop={(e) => {
        const id = dragId.current;
        const t = alvo(e.target);
        const date = t?.dataset.slotDate;
        if (!id || !t || !date) return;
        e.preventDefault();
        limpar();
        cartoesPassivos(false);
        dragId.current = null;
        const horaRaw = t.dataset.slotHour;
        const hora = horaRaw ? Number(horaRaw) : null;
        start(async () => {
          try {
            const r = await moveEventAction(id, date, hora);
            const dia = date.slice(8, 10) + "/" + date.slice(5, 7);
            const quando = hora !== null ? `${dia} às ${String(hora).padStart(2, "0")}:${dragMin.current}` : dia;
            setMsg(r.ok ? { ok: true, text: `Compromisso remarcado para ${quando}.` } : { ok: false, text: r.error });
          } catch {
            setMsg({ ok: false, text: "Não foi possível remarcar. Confira a conexão e tente de novo." });
          }
        });
      }}>
      {children}
      <p role="status" aria-live="polite" className={`px-4 text-small ${msg ? "py-2" : ""} ${msg?.ok ? "text-brand-700" : "text-danger"}`}>
        {pending ? "Remarcando…" : msg?.text}
      </p>
    </div>
  );
}
