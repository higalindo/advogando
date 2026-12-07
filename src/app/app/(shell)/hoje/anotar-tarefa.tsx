"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Plus } from "lucide-react";
import { createTaskV2 } from "@/app/app/_actions/board";
import { TIPO_PADRAO } from "../board/board-config";

/** Mesmo limite de validarTarefa (src/app/app/_actions/board.ts). */
const MAX_TITULO = 200;

/** Hoje (YYYY-MM-DD) em Brasília, mesma conta de hojeBR() (src/lib/sync.ts, que é só de servidor). */
const hojeBrasilia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

/**
 * "Anotar uma tarefa para hoje", no cartão "Seu dia": cria uma tarefa do Board (createTaskV2) com
 * vencimento hoje, para a própria pessoa, em "A fazer". "Hoje" é a data de Brasília na hora do envio
 * (não a da renderização: a tela pode ficar aberta e atravessar a meia-noite); `hoje` (do servidor) só
 * serve de reserva se o navegador não souber o fuso.
 * Só é montado para quem tem "tarefa.editar" (a ação confere de novo).
 */
export function AnotarTarefa({ hoje, userId }: { hoje: string; userId: string }) {
  const router = useRouter();
  const campo = useRef<HTMLInputElement>(null);
  const [titulo, setTitulo] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const limpo = titulo.trim();

  const enviar = () => {
    if (!limpo || pending) return;
    let dia = hoje;
    try { const d = hojeBrasilia(); if (/^\d{4}-\d{2}-\d{2}$/.test(d)) dia = d; } catch { /* fica a data do servidor */ }
    const fd = new FormData();
    fd.set("title", limpo);
    fd.set("due_date", dia);
    fd.set("assigned_to", userId);
    fd.set("tipo", TIPO_PADRAO);
    setMsg(null);
    start(async () => {
      let r: Awaited<ReturnType<typeof createTaskV2>>;
      try { r = await createTaskV2(fd); } catch { r = { ok: false, error: "Não foi possível criar. Confira a conexão e tente de novo." }; }
      if (!r.ok) { setMsg({ ok: false, text: r.error }); campo.current?.focus(); return; }
      // só limpa se o campo ainda tem o que foi enviado (a pessoa pode já estar digitando a próxima)
      setTitulo((cur) => (cur.trim() === limpo ? "" : cur));
      setMsg({ ok: true, text: "Tarefa criada para hoje. Ela também está no Board, em A fazer." });
      campo.current?.focus();
      router.refresh();
    });
  };

  return (
    <form className="mt-3" noValidate onSubmit={(e) => { e.preventDefault(); enviar(); }}>
      {/* rótulo visível: o texto não cabe como placeholder ao lado do botão (coluna de 320px e celular) */}
      <label htmlFor="hoje-nova-tarefa" className="mb-1 block text-caption text-muted">Anotar uma tarefa para hoje</label>
      <div className="flex items-center gap-2">
        <input ref={campo} id="hoje-nova-tarefa" className="input h-10 min-w-0 flex-1"
          value={titulo} maxLength={MAX_TITULO} autoComplete="off" enterKeyHint="done" aria-busy={pending || undefined}
          aria-invalid={msg && !msg.ok ? true : undefined} aria-describedby={msg ? "hoje-nova-tarefa-msg" : undefined}
          onChange={(e) => { setTitulo(e.target.value); if (msg && !pending) setMsg(null); }} />
        <button type="submit" className="btn-ghost h-10 shrink-0" disabled={!limpo || pending}>
          <Plus size={16} strokeWidth={1.5} aria-hidden />{pending ? "Salvando…" : "Adicionar"}
        </button>
      </div>
      {msg && <p id="hoje-nova-tarefa-msg" role={msg.ok ? "status" : "alert"} className={`mt-1.5 text-caption ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</p>}
    </form>
  );
}
