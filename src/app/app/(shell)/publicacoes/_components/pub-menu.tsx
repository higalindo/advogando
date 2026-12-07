"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { MoreHorizontal, MailOpen, ListPlus, MessageCircle, Trash2, RotateCcw } from "lucide-react";
import type { PubStatus } from "@/app/app/_actions/publicacoes";
import { marcarComDesfazer, leituraComDesfazer } from "./status-button";
import { useFitPanel } from "@/components/app/fit-panel";
import { TarefaDialog } from "./tarefa-dialog";
import { DescartarDialog } from "./descartar-dialog";
import { AvisarDialog, type AvisoCliente } from "./avisar-dialog";

export { TarefaDialog } from "./tarefa-dialog";

type Membro = { id: string; nome: string };

/**
 * Menu "…" (Mais ações) do detalhe: criar tarefa, marcar como não lida, avisar o cliente e descartar (com motivo).
 * Publicação descartada: só criar tarefa e avisar o cliente (a faixa "Publicação descartada" tem o "Devolver à caixa").
 */
export function PubMenu({ id, status, lida, tituloSugerido, pubRotulo, membros, eu, aviso, processo, proximoHref }: {
  id: string;
  status: PubStatus;
  /** read_at preenchido (lida é marca à parte da situação) */
  lida: boolean;
  tituloSugerido: string;
  pubRotulo: string;
  membros: Membro[];
  eu: string;
  aviso: AvisoCliente;
  processo: { id: string; nome: string } | null;
  proximoHref: string | null;
}) {
  const [aberto, setAberto] = useState(false);
  const [modal, setModal] = useState<"tarefa" | "descartar" | "avisar" | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const menuRef = useRef<HTMLDivElement>(null);
  const botaoRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const painelRef = useRef<HTMLDivElement>(null);
  // No celular o botão fica à esquerda: o menu ancorado à direita saía da tela.
  useFitPanel(painelRef, aberto);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setAberto(false); botaoRef.current?.focus(); } };
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc, true);
    menuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => { document.removeEventListener("mousedown", fora); document.removeEventListener("keydown", esc, true); };
  }, [aberto]);

  const abrir = (m: "tarefa" | "descartar" | "avisar") => { setAberto(false); setModal(m); };
  const descartada = status === "descartada";
  const item = "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-ui text-ink hover:bg-sunken focus:bg-sunken focus:outline-none disabled:opacity-50";

  return (
    <div className="relative" ref={menuRef}>
      <button ref={botaoRef} type="button" className="btn-ghost px-2.5" aria-haspopup="menu" aria-expanded={aberto} aria-controls={menuId}
        aria-label="Mais ações" disabled={pending} onClick={() => setAberto((a) => !a)}>
        <MoreHorizontal size={17} aria-hidden />
      </button>
      {aberto && (
        <div ref={painelRef} id={menuId} role="menu" aria-label="Mais ações" className="card absolute right-0 z-40 mt-2 w-64 p-1.5 shadow-raised"
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const els = [...(menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
            const i = els.indexOf(document.activeElement as HTMLElement);
            els[(i + (e.key === "ArrowDown" ? 1 : els.length - 1)) % els.length]?.focus();
          }}>
          <button type="button" role="menuitem" className={item} onClick={() => abrir("tarefa")}><ListPlus size={15} aria-hidden />Criar tarefa</button>
          {!descartada && lida && (
            <button type="button" role="menuitem" className={item}
              onClick={() => { setAberto(false); start(async () => { await leituraComDesfazer(id, false); }); }}>
              <MailOpen size={15} aria-hidden />Marcar como não lida
            </button>
          )}
          {/* Sem providência marcada como não lida: o botão "Marcar como lida" do topo só existe em "Para ler" */}
          {!descartada && !lida && status !== "nova" && (
            <button type="button" role="menuitem" className={item}
              onClick={() => { setAberto(false); start(async () => { await leituraComDesfazer(id, true); }); }}>
              <MailOpen size={15} aria-hidden />Marcar como lida
            </button>
          )}
          <button type="button" role="menuitem" className={item} onClick={() => abrir("avisar")}><MessageCircle size={15} aria-hidden />Avisar o cliente</button>
          {!descartada && (
            <>
              <div className="my-1 border-t border-line" />
              {status === "arquivada" && (
                <button type="button" role="menuitem" className={item}
                  onClick={() => { setAberto(false); start(async () => { await marcarComDesfazer(id, "nova"); }); }}>
                  <RotateCcw size={15} aria-hidden />Devolver à caixa
                </button>
              )}
              <button type="button" role="menuitem" className={`${item} text-danger`} onClick={() => abrir("descartar")}><Trash2 size={15} aria-hidden />Descartar publicação</button>
            </>
          )}
        </div>
      )}
      {modal === "tarefa" && (
        <TarefaDialog pubId={id} pubRotulo={pubRotulo} tituloSugerido={tituloSugerido} membros={membros} eu={eu} processo={processo}
          onClose={() => setModal(null)} />
      )}
      {modal === "descartar" && (
        <DescartarDialog titulo={pubRotulo} onClose={() => setModal(null)}
          onConfirmar={async (motivo) => {
            const ok = await marcarComDesfazer(id, "descartada", motivo);
            if (ok && proximoHref) router.push(proximoHref);
            return ok;
          }} />
      )}
      {modal === "avisar" && <AvisarDialog aviso={aviso} onClose={() => setModal(null)} />}
    </div>
  );
}
