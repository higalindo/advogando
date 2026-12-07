"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, Check, MailOpen, ListPlus, Trash2, RotateCcw } from "lucide-react";
import type { PubStatus } from "@/app/app/_actions/publicacoes";
import { marcarComDesfazer, leituraComDesfazer } from "./status-button";
import { TarefaDialog } from "./tarefa-dialog";
import { DescartarDialog } from "./descartar-dialog";

type Membro = { id: string; nome: string };

/**
 * Menu "…" do cartão da lista (Mais ações da publicação): lida / não lida (marca à parte da situação), criar tarefa
 * e descartar com motivo (ou devolver à caixa), sem abrir a publicação.
 * Só é montado para quem tem "pub.triar". O painel vai para o body (a lista tem overflow escondido).
 */
export function CartaoMenu({ id, titulo, status, ativo, naoLida, processo, membros, eu }: {
  id: string; titulo: string; status: PubStatus; ativo: boolean; naoLida: boolean; processo: { id: string; nome: string } | null; membros: Membro[]; eu: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [tarefa, setTarefa] = useState(false);
  const [descartar, setDescartar] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [pending, start] = useTransition();
  const botao = useRef<HTMLButtonElement>(null);
  const painel = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const posicionar = () => {
    const b = botao.current?.getBoundingClientRect();
    if (!b) return;
    const largura = 224;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    const alto = painel.current?.offsetHeight ?? 200;
    const left = Math.max(8, Math.min(b.right - largura, vw - largura - 8));
    const top = b.bottom + 6 + alto > vh - 8 ? Math.max(8, b.top - 6 - alto) : b.bottom + 6;
    setPos({ top, left });
  };

  useLayoutEffect(() => { if (aberto) posicionar(); }, [aberto]);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!painel.current?.contains(t) && !botao.current?.contains(t)) setAberto(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setAberto(false); botao.current?.focus(); } };
    const fechar = () => setAberto(false);
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc, true);
    window.addEventListener("resize", fechar);
    // Depois de posicionado: foca o 1º item sem rolar a página e só então fecha ao rolar
    const raf = requestAnimationFrame(() => {
      painel.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
      window.addEventListener("scroll", fechar, true);
    });
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("mousedown", fora);
      document.removeEventListener("keydown", esc, true);
      window.removeEventListener("resize", fechar);
      window.removeEventListener("scroll", fechar, true);
    };
  }, [aberto]);

  const mudar = (para: PubStatus) => {
    setAberto(false);
    start(async () => { await marcarComDesfazer(id, para); });
  };

  const item = "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-ui text-ink hover:bg-sunken focus:bg-sunken focus:outline-none";
  const fora = status === "descartada" || status === "arquivada";
  const ler = (lida: boolean) => { setAberto(false); start(async () => { await leituraComDesfazer(id, lida); }); };

  return (
    <>
      <button ref={botao} type="button" disabled={pending} aria-haspopup="menu" aria-expanded={aberto} aria-controls={aberto ? menuId : undefined}
        aria-label={`Mais ações da publicação: ${titulo}`} title="Mais ações da publicação"
        className={`rounded-lg border border-line bg-sheet p-1.5 pointer-coarse:p-2.5 text-muted shadow-sheet transition-opacity hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-60 [@media(hover:none)]:opacity-100 ${aberto ? "opacity-100" : "opacity-0"}`}
        onClick={() => setAberto((a) => !a)}>
        <MoreHorizontal size={14} aria-hidden />
      </button>
      {aberto && createPortal(
        <div ref={painel} id={menuId} role="menu" aria-label={`Ações: ${titulo}`}
          style={{ position: "fixed", top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: 224 }}
          className="card z-50 p-1.5 shadow-raised"
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const els = [...(painel.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
            const i = els.indexOf(document.activeElement as HTMLElement);
            els[(i + (e.key === "ArrowDown" ? 1 : els.length - 1)) % els.length]?.focus();
          }}>
          {naoLida && ativo && <button type="button" role="menuitem" className={item} onClick={() => (status === "nova" ? mudar("lida") : ler(true))}><Check size={15} aria-hidden />Marcar como lida</button>}
          {!naoLida && ativo && <button type="button" role="menuitem" className={item} onClick={() => ler(false)}><MailOpen size={15} aria-hidden />Marcar como não lida</button>}
          <button type="button" role="menuitem" className={item} onClick={() => { setAberto(false); setTarefa(true); }}><ListPlus size={15} aria-hidden />Criar tarefa</button>
          <div className="my-1 border-t border-line" />
          {fora ? (
            <button type="button" role="menuitem" className={item} onClick={() => mudar("nova")}><RotateCcw size={15} aria-hidden />Devolver à caixa</button>
          ) : (
            <button type="button" role="menuitem" className={`${item} text-danger`} onClick={() => { setAberto(false); setDescartar(true); }}><Trash2 size={15} aria-hidden />Descartar</button>
          )}
        </div>,
        document.body,
      )}
      {tarefa && <TarefaDialog pubId={id} pubRotulo={titulo} tituloSugerido={titulo} membros={membros} eu={eu} processo={processo} onClose={() => setTarefa(false)} />}
      {descartar && (
        <DescartarDialog titulo={titulo} onClose={() => setDescartar(false)}
          onConfirmar={(motivo) => marcarComDesfazer(id, "descartada", motivo)} />
      )}
    </>
  );
}
