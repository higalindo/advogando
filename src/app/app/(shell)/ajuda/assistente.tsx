"use client";
import Link from "@/components/link";
import { useId, useRef, useState, type MouseEvent } from "react";
import { Send, Sparkles } from "lucide-react";

type Fonte = { id: string; title: string };
type Msg = { q: string; a: string; found: boolean; sources: Fonte[] };

/** Link para abrir o chamado já com a pergunta (assunto e mensagem). */
function chamadoHref(q: string) {
  const assunto = `Dúvida: ${q}`.slice(0, 140);
  return `/app/ajuda/suporte?novo=1&assunto=${encodeURIComponent(assunto)}&mensagem=${encodeURIComponent(q.slice(0, 1000))}`;
}

/**
 * Pergunte à Ajuda: responde só com o que está nos artigos desta página (rota /api/ajuda/assistente).
 * Quando a base não responde, oferece abrir chamado com a pergunta preenchida.
 */
export function Assistente() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();

  // O artigo abre pelo hash (OpenFromHash da página); o Link do Next não dispara "hashchange".
  const abrirArtigo = (artId: string) => (e: MouseEvent<HTMLAnchorElement>) => { e.preventDefault(); window.location.hash = artId; };

  const enviar = async () => {
    const pergunta = q.trim();
    if (pergunta.length < 3) { setErr("Escreva a pergunta (mínimo 3 letras)."); inputRef.current?.focus(); return; }
    setErr(null);
    setPending(true);
    try {
      const res = await fetch("/api/ajuda/assistente", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: pergunta }),
      });
      const j = (await res.json().catch(() => null)) as { answer?: string; found?: boolean; sources?: Fonte[]; error?: string } | null;
      if (!res.ok || !j?.answer) { setErr(j?.error ?? "Não consegui responder agora. Tente de novo."); return; }
      setMsgs((m) => [...m, { q: pergunta, a: j.answer!, found: !!j.found, sources: j.sources ?? [] }].slice(-6));
      setQ("");
    } catch {
      setErr("Não consegui responder agora. Confira a conexão e tente de novo.");
    } finally {
      setPending(false);
      inputRef.current?.focus();
    }
  };

  return (
    <section className="card p-5" aria-labelledby={`${id}-t`}>
      <h2 id={`${id}-t`} className="flex items-center gap-2 text-heading text-ink"><Sparkles size={18} strokeWidth={1.5} className="text-brand-700" aria-hidden />Pergunte à Ajuda</h2>
      <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">Pergunte do seu jeito; eu procuro nos artigos.</p>
      <p className="mt-2 text-sm text-ink-2">Respondo só com o que está nos artigos desta página. Não dou orientação jurídica sobre casos.</p>

      {/* Sempre montado: o leitor de tela anuncia "Buscando resposta…" e a resposta, inclusive a primeira */}
      <p role="status" aria-live="polite" className="sr-only">
        {pending ? "Buscando resposta…" : msgs.length ? `Resposta: ${msgs[msgs.length - 1].a}` : ""}
      </p>

      {msgs.length > 0 && (
        <ol className="mt-4 space-y-4">
          {msgs.map((m, i) => (
            <li key={i} className="space-y-2">
              <p className="ml-auto w-fit max-w-[85%] rounded-[14px] rounded-br-md bg-primary px-3.5 py-2 text-sm text-on-primary shadow-sheet"><span className="sr-only">Você: </span>{m.q}</p>
              <div className="max-w-[95%] rounded-[14px] rounded-bl-md border border-line bg-sunken/70 px-3.5 py-2.5 text-sm">
                <p className="whitespace-pre-line text-ink"><span className="sr-only">Resposta: </span>{m.a}</p>
                {m.sources.length > 0 && (
                  <p className="mt-2 text-small text-muted">
                    {m.found ? "Fonte: " : "Veja também: "}
                    {m.sources.map((s, k) => (
                      <span key={s.id}>{k > 0 && " · "}<a href={`#${s.id}`} onClick={abrirArtigo(s.id)} className="btn-link text-small">{s.title}</a></span>
                    ))}
                  </p>
                )}
                {!m.found && (
                  <Link href={chamadoHref(m.q)} className="btn-ghost mt-2 text-small">Abrir chamado</Link>
                )}
                {m.found && (
                  <p className="mt-2 text-caption text-muted">Não resolveu? <Link href={chamadoHref(m.q)} className="btn-link text-caption">Abrir chamado</Link></p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}

      <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!pending) void enviar(); }}>
        <label htmlFor={`${id}-q`} className="sr-only">Sua pergunta</label>
        <input ref={inputRef} id={`${id}-q`} className="input" maxLength={500} value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Ex.: como o prazo em dobro é contado?" aria-invalid={err ? true : undefined} aria-describedby={err ? `${id}-err` : undefined} />
        <button className="btn-primary shrink-0" disabled={pending} aria-busy={pending || undefined}>
          <Send size={15} aria-hidden /><span className="sr-only sm:not-sr-only">{pending ? "Pensando…" : "Perguntar"}</span>
        </button>
      </form>
      {err && <p id={`${id}-err`} role="alert" className="mt-2 text-sm text-danger">{err}</p>}
    </section>
  );
}
