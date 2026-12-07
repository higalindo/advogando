"use client";
import Link from "@/components/link";
import { useRouter } from "@/lib/nav-painel";
import { useId, useRef, useState, useTransition } from "react";
import { Paperclip, Send, X } from "lucide-react";
import { addTicketAttachments, createTicket, replyTicket, setTicketResolved } from "@/app/app/_actions/shell";
import { SUPORTE_PRAZO_RESPOSTA } from "@/lib/suporte";
import { ANEXO_ACCEPT, ANEXO_MAX_ARQUIVOS, ANEXO_MAX_BYTES, ANEXO_MIMES, CATEGORIAS, categoriaInicial, tamanho, type Anexo } from "./status";

type Field = "subject" | "category" | "body";

/** Envia os arquivos um a um para /app/ajuda/suporte/anexo (o servidor confere o tipo pelo conteúdo). */
async function enviarArquivos(ticketId: string, files: File[]): Promise<{ ok: true; anexos: Anexo[] } | { ok: false; error: string }> {
  const anexos: Anexo[] = [];
  for (const f of files) {
    const fd = new FormData();
    fd.append("file", f);
    try {
      const res = await fetch(`/app/ajuda/suporte/anexo?chamado=${encodeURIComponent(ticketId)}`, { method: "POST", body: fd });
      const j = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; anexo?: Anexo } | null;
      if (!res.ok || !j?.ok || !j.anexo) return { ok: false, error: j?.error ?? `Não foi possível enviar ${f.name}.` };
      anexos.push(j.anexo);
    } catch {
      return { ok: false, error: `Não foi possível enviar ${f.name}. Confira a conexão.` };
    }
  }
  return { ok: true, anexos };
}

/** Escolha de arquivos com conferência local de tipo, tamanho e quantidade. */
function FilePicker({ files, setFiles, disabled }: { files: File[]; setFiles: (f: File[]) => void; disabled?: boolean }) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className={`btn-ghost cursor-pointer px-3 py-1.5 text-small focus-within:ring-4 focus-within:ring-brand/15 ${disabled || files.length >= ANEXO_MAX_ARQUIVOS ? "pointer-events-none opacity-50" : ""}`}>
          <Paperclip size={14} aria-hidden />Anexar arquivo
        <input id={id} ref={inputRef} type="file" multiple accept={ANEXO_ACCEPT} className="sr-only" aria-describedby={`${id}-h`}
          disabled={disabled || files.length >= ANEXO_MAX_ARQUIVOS}
          onChange={(e) => {
            const novos = [...(e.currentTarget.files ?? [])];
            e.currentTarget.value = "";
            setErr(null);
            const ok: File[] = [];
            for (const f of novos) {
              if (!(ANEXO_MIMES as readonly string[]).includes(f.type)) { setErr(`${f.name}: envie PNG, JPG, WEBP ou PDF.`); continue; }
              if (f.size > ANEXO_MAX_BYTES) { setErr(`${f.name} tem mais de 4 MB.`); continue; }
              ok.push(f);
            }
            const total = [...files, ...ok];
            if (total.length > ANEXO_MAX_ARQUIVOS) setErr(`No máximo ${ANEXO_MAX_ARQUIVOS} arquivos por mensagem.`);
            setFiles(total.slice(0, ANEXO_MAX_ARQUIVOS));
          }} />
        </label>
        <span id={`${id}-h`} className="hint mt-0">Até {ANEXO_MAX_ARQUIVOS} arquivos de 4 MB. Cubra dados de clientes antes de enviar.</span>
      </div>
      {files.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2" aria-label="Arquivos escolhidos">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="badge border-line bg-sunken text-xs">
              <span className="max-w-[12rem] truncate" title={f.name}>{f.name}</span><span className="font-mono text-muted">{tamanho(f.size)}</span>
              <button type="button" className="rounded p-0.5 hover:bg-line" aria-label={`Tirar ${f.name}`} disabled={disabled}
                onClick={() => { setFiles(files.filter((_, k) => k !== i)); inputRef.current?.focus(); }}>
                <X size={12} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {err && <p role="alert" className="mt-1 text-small text-danger">{err}</p>}
    </div>
  );
}

/**
 * Nova conversa com o suporte. O contexto (tela e item de origem) vai junto, sem o usuário precisar copiar.
 * `cancelHref`: para onde o "Cancelar" volta (a caixa de conversas). `base`: endereço da caixa, para abrir a conversa criada.
 */
export function TicketForm({ defaults, cancelHref, base = "/app/ajuda/suporte" }: {
  defaults: { subject?: string; body?: string; category?: string; ref?: string; page?: string };
  cancelHref?: string; base?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [len, setLen] = useState(defaults.body?.length ?? 0);
  const [files, setFiles] = useState<File[]>([]);
  const cat = categoriaInicial(defaults.category);
  const err = (f: Field) => errors[f] ? <span id={`tk-${f}-erro`} role="alert" className="mt-1 block text-small text-danger">{errors[f]}</span> : null;
  const aria = (f: Field) => (errors[f] ? { "aria-invalid": true as const, "aria-describedby": `tk-${f}-erro` } : {});
  return (
    <form className="grid gap-3" noValidate data-dirty={files.length ? "1" : undefined} onReset={() => setFiles([])} onSubmit={(e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const local: Partial<Record<Field, string>> = {};
      if (String(fd.get("subject") ?? "").trim().length < 3) local.subject = "Escreva um assunto (mínimo 3 letras).";
      if (String(fd.get("body") ?? "").trim().length < 10) local.body = "Conte um pouco mais (mínimo 10 caracteres).";
      setErrors(local);
      if (Object.keys(local).length) return;
      setMsg(null);
      start(async () => {
        const r = await createTicket(fd);
        if (!r.ok) {
          if (r.field === "subject" || r.field === "category" || r.field === "body") setErrors({ [r.field]: r.error });
          else setMsg(r.error);
          return;
        }
        let aviso = "";
        if (files.length) {
          const up = await enviarArquivos(r.id, files);
          const at = up.ok ? await addTicketAttachments(r.id, up.anexos) : up;
          if (!at.ok) aviso = "&anexo=falhou";
        }
        router.push(`${base}${base.includes("?") ? "&" : "?"}conversa=${r.id}&criado=1${aviso}`);
      });
    }}>
      {defaults.ref && <input type="hidden" name="ref" value={defaults.ref} />}
      {defaults.page && <input type="hidden" name="page" value={defaults.page} />}
      <label className="text-sm font-medium text-ink" htmlFor="tk-subject">Assunto
        <input id="tk-subject" name="subject" className="input mt-1" maxLength={140} required defaultValue={defaults.subject ?? ""} aria-describedby={errors.subject ? "tk-subject-erro" : "tk-subject-hint"} aria-invalid={errors.subject ? true : undefined} />
        <span id="tk-subject-hint" className="hint block font-normal">Em poucas palavras.</span>
        {err("subject")}
      </label>
      <label className="text-sm font-medium text-ink" htmlFor="tk-category">Sobre o quê
        <select id="tk-category" name="category" className="input mt-1" defaultValue={cat} {...aria("category")}>
          {CATEGORIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        {err("category")}
      </label>
      <label className="text-sm font-medium text-ink" htmlFor="tk-body">Mensagem
        <textarea id="tk-body" name="body" rows={6} maxLength={5000} required className="input mt-1"
          placeholder="O que aconteceu, onde e o que você esperava. Se for um prazo, diga o número do processo."
          defaultValue={defaults.body ?? ""} onChange={(e) => setLen(e.target.value.length)} {...aria("body")} />
        <span className="hint block text-right font-mono tabular-nums">{len}/5.000</span>
        {err("body")}
      </label>
      <FilePicker files={files} setFiles={setFiles} disabled={pending} />
      {defaults.ref && <p className="hint">Vamos anexar o item de onde você veio, para o suporte não precisar perguntar.</p>}
      <p className="rounded-lg border border-line bg-sunken/70 p-3 text-small text-ink-2">
        Envie só o necessário. Evite CPF, dados de saúde ou detalhes sigilosos de clientes; se precisarmos, pedimos.
        A conversa fica visível para você, para os sócios do escritório e para a equipe do Advogando (LGPD).
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}><Send size={15} aria-hidden />{pending ? (files.length ? "Enviando arquivos…" : "Enviando…") : "Enviar mensagem"}</button>
        {cancelHref && <Link href={cancelHref} className="btn-ghost">Cancelar</Link>}
        <span className="hint mt-0">{SUPORTE_PRAZO_RESPOSTA}</span>
        {msg && <span role="alert" className="text-sm text-danger">{msg}</span>}
      </div>
    </form>
  );
}

export function ReplyForm({ id, resolvido }: { id: string; resolvido: boolean }) {
  const router = useRouter();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  return (
    <form className="card p-5" data-dirty={files.length ? "1" : undefined} onReset={() => setFiles([])} onSubmit={(e) => {
      e.preventDefault();
      const body = ref.current?.value ?? "";
      if (!body.trim() && !files.length) { setMsg({ ok: false, text: "Escreva a mensagem ou anexe um arquivo." }); ref.current?.focus(); return; }
      setMsg(null);
      start(async () => {
        let anexos: Anexo[] = [];
        if (files.length) {
          const up = await enviarArquivos(id, files);
          if (!up.ok) { setMsg({ ok: false, text: up.error }); return; }
          anexos = up.anexos;
        }
        const r = await replyTicket(id, body, anexos);
        if (r.ok) {
          if (ref.current) ref.current.value = "";
          setFiles([]);
          setMsg({ ok: true, text: "Mensagem enviada." });
          router.refresh();
        } else setMsg({ ok: false, text: r.error });
      });
    }}>
      <label htmlFor="tk-reply" className="label">{resolvido ? "Responder e reabrir a conversa" : "Responder"}</label>
      <textarea id="tk-reply" ref={ref} rows={4} maxLength={5000} className="input" placeholder="Escreva aqui"
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit(); }} />
      <div className="mt-3"><FilePicker files={files} setFiles={setFiles} disabled={pending} /></div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}><Send size={15} aria-hidden />{pending ? "Enviando…" : "Enviar"}</button>
        <span className="hint mt-0">Ctrl + Enter envia.</span>
        {msg && <span role="status" className={`text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}

export function ResolveButton({ id, resolvido }: { id: string; resolvido: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col">
      <button type="button" className="btn-ghost" disabled={pending}
        onClick={() => start(async () => {
          setErr(null);
          const r = await setTicketResolved(id, !resolvido);
          if (r.ok) router.refresh(); else setErr(r.error);
        })}>
        {pending ? "…" : resolvido ? "Reabrir conversa" : "Marcar como resolvido"}
      </button>
      {err && <span role="alert" className="mt-1 text-small text-danger">{err}</span>}
    </span>
  );
}
