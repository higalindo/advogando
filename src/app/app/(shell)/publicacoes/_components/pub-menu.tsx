"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreHorizontal, MailOpen, ListPlus, MessageCircle, Trash2, RotateCcw, X } from "lucide-react";
import { criarTarefaDaPublicacao, type PubStatus } from "@/app/app/_actions/publicacoes";
import { marcarComDesfazer } from "./status-button";
import { mostrarToast } from "./toast";
import { useFitPanel } from "@/components/app/fit-panel";

type Membro = { id: string; nome: string };

/**
 * Menu "…" do detalhe (item 93): não lida, criar tarefa, avisar o cliente (WhatsApp, você envia) e descartar/restaurar.
 */
export function PubMenu({ id, status, tituloSugerido, membros, eu, whatsapp, proximoHref }: {
  id: string;
  status: PubStatus;
  tituloSugerido: string;
  membros: Membro[];
  eu: string;
  whatsapp: { href: string; cliente: string } | null;
  proximoHref: string | null;
}) {
  const [aberto, setAberto] = useState(false);
  const [tarefa, setTarefa] = useState(false);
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

  const mudar = (para: PubStatus, seguir = false) => {
    setAberto(false);
    start(async () => {
      const ok = await marcarComDesfazer(id, para);
      if (ok && seguir && proximoHref) router.push(proximoHref);
    });
  };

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
          {status !== "nova" && status !== "descartada" && (
            <button type="button" role="menuitem" className={item} onClick={() => mudar("nova")}><MailOpen size={15} aria-hidden />Marcar como não lida</button>
          )}
          <button type="button" role="menuitem" className={item} onClick={() => { setAberto(false); setTarefa(true); }}><ListPlus size={15} aria-hidden />Criar tarefa</button>
          {whatsapp ? (
            <a role="menuitem" className={item} href={whatsapp.href} target="_blank" rel="noopener noreferrer" onClick={() => setAberto(false)}>
              <MessageCircle size={15} aria-hidden />Avisar {whatsapp.cliente} no WhatsApp
            </a>
          ) : (
            <span role="menuitem" aria-disabled="true" tabIndex={-1} className={`${item} cursor-not-allowed text-muted`} title="Cadastre o telefone do cliente do processo">
              <MessageCircle size={15} aria-hidden />Avisar o cliente (sem telefone)
            </span>
          )}
          <div className="my-1 border-t border-line" />
          {status === "descartada" || status === "arquivada" ? (
            <button type="button" role="menuitem" className={item} onClick={() => mudar("nova")}><RotateCcw size={15} aria-hidden />Restaurar para “Para ler”</button>
          ) : (
            <button type="button" role="menuitem" className={`${item} text-danger`} onClick={() => mudar("descartada", true)}><Trash2 size={15} aria-hidden />Descartar publicação</button>
          )}
        </div>
      )}
      {/* Portal: o detalhe é um @container; o modal fica no body para cobrir a tela inteira em qualquer navegador */}
      {tarefa && createPortal(
        <TarefaDialog pubId={id} tituloSugerido={tituloSugerido} membros={membros} eu={eu} onClose={() => { setTarefa(false); botaoRef.current?.focus(); }} />,
        document.body,
      )}
    </div>
  );
}

export function TarefaDialog({ pubId, tituloSugerido, membros, eu, onClose }: { pubId: string; tituloSugerido: string; membros: Membro[]; eu: string; onClose: () => void }) {
  const [titulo, setTitulo] = useState(tituloSugerido.slice(0, 200));
  const [data, setData] = useState("");
  const [quem, setQuem] = useState(eu);
  const [err, setErr] = useState<{ text: string; field?: string } | null>(null);
  const [pending, start] = useTransition();
  const uid = useId();
  const primeiro = useRef<HTMLInputElement>(null);
  const fechar = useRef(onClose);
  fechar.current = onClose;

  useEffect(() => {
    primeiro.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); fechar.current(); } };
    document.addEventListener("keydown", esc, true);
    return () => document.removeEventListener("keydown", esc, true);
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink/30 p-4 pt-[12vh] backdrop-blur-[1px]" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby={`${uid}-t`} className="card w-full max-w-md rounded-[20px] p-6 shadow-overlay" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 id={`${uid}-t`} className="text-title-3 text-ink">Criar tarefa</h2>
          <button type="button" className="btn-ghost px-2 py-1" aria-label="Fechar" onClick={onClose}><X size={16} /></button>
        </div>
        <form className="mt-3 space-y-3" onSubmit={(e) => {
          e.preventDefault();
          setErr(null);
          start(async () => {
            const r = await criarTarefaDaPublicacao(pubId, { title: titulo, due_date: data || null, assigned_to: quem || null });
            if (!r.ok) { setErr({ text: r.error, field: r.field }); return; }
            mostrarToast({ texto: "Tarefa criada no Board." });
            onClose();
          });
        }}>
          <div>
            <label className="label" htmlFor={`${uid}-titulo`}>O que fazer</label>
            <input ref={primeiro} id={`${uid}-titulo`} className="input" value={titulo} maxLength={200} required
              aria-invalid={err?.field === "title" || undefined} aria-describedby={err?.field === "title" ? `${uid}-err` : undefined}
              onChange={(e) => setTitulo(e.target.value)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor={`${uid}-data`}>Para quando</label>
              <input id={`${uid}-data`} type="date" className="input" value={data} onChange={(e) => setData(e.target.value)}
                aria-invalid={err?.field === "due_date" || undefined} />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-quem`}>Responsável</label>
              <select id={`${uid}-quem`} className="input" value={quem} onChange={(e) => setQuem(e.target.value)}>
                {membros.map((m) => <option key={m.id} value={m.id}>{m.id === eu ? `${m.nome} (você)` : m.nome}</option>)}
                {!membros.some((m) => m.id === eu) && <option value={eu}>Você</option>}
              </select>
            </div>
          </div>
          {err && <p id={`${uid}-err`} role="alert" className="text-small text-danger">{err.text}</p>}
          <div className="flex items-center justify-end gap-2">
            <Link href="/app/board" className="btn-link mr-auto text-small">Abrir o Board</Link>
            <button type="button" className="btn-ghost" onClick={onClose}>Cancelar</button>
            <button className="btn-primary" disabled={pending}>{pending ? "Criando…" : "Criar tarefa"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
