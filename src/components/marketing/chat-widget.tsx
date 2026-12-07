"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ehRotaDoApp, noApp } from "@/lib/dominio";
import { MessageCircle, X, Send } from "lucide-react";
import { track, COOKIE_BANNER_EVENT } from "@/components/tracking";
import { SITE } from "@/lib/site";
import { TRIAL_DAYS } from "@/lib/plans";

type Sugestao = { id: string; pergunta: string };
type Cta = { href: string; rotulo: string };
type Msg = { role: "user" | "assistant"; content: string; cta?: Cta | null; sugestoes?: Sugestao[]; sugestoesTitulo?: string | null };

/** Só caminhos internos do site viram link (a API manda "/comecar"). */
const ctaValido = (c: unknown): Cta | null => {
  const x = c as Partial<Cta> | null;
  return x && typeof x.href === "string" && /^\/[a-z0-9/-]*$/i.test(x.href) && !x.href.startsWith("//") && typeof x.rotulo === "string" ? { href: x.href, rotulo: x.rotulo } : null;
};
const sugestoesValidas = (v: unknown): Sugestao[] =>
  Array.isArray(v) ? v.filter((x): x is Sugestao => !!x && typeof x.id === "string" && typeof x.pergunta === "string").slice(0, 5) : [];

function visitorId() {
  try {
    let v = localStorage.getItem("adv-visitor");
    if (!v) { v = crypto.randomUUID(); localStorage.setItem("adv-visitor", v); }
    return v;
  } catch { return crypto.randomUUID(); }
}

/** Traduz mensagens técnicas (em inglês) que a API possa devolver. */
function friendly(text: string | undefined) {
  if (!text) return `Não consegui responder agora. Tente de novo ou escreva para ${SITE.email}.`;
  if (/[a-z]/i.test(text) && /\b(invalid|string|must|required|expected|error|failed)\b/i.test(text)) return "Não entendi a mensagem. Escreva sua dúvida em até 600 caracteres.";
  return text;
}

const BANNER_SELECTOR = '[role="dialog"][aria-label="Preferências de cookies"]';

export function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([
    { role: "assistant", content: `Oi! Sou o assistente do ${SITE.name}. Posso tirar dúvidas sobre publicações, prazos, planos e o teste grátis.` },
  ]);
  const [suggestions, setSuggestions] = useState<Sugestao[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [bannerUp, setBannerUp] = useState(false);
  const sessionId = useRef<string | undefined>(undefined);
  const sentCount = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (open && !suggestions.length) fetch("/api/chat").then((r) => r.json()).then((d) => setSuggestions(sugestoesValidas(d?.sugestoes))).catch(() => {});
  }, [open, suggestions.length]);
  useEffect(() => {
    const semMovimento = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    endRef.current?.scrollIntoView({ behavior: semMovimento ? "auto" : "smooth", block: "nearest" });
  }, [msgs, loading]);

  // Ao abrir: no computador o cursor já vai para o campo; em tela de toque o foco vai para o painel,
  // sem abrir o teclado por cima das sugestões (a pessoa toca no campo quando quiser escrever).
  // Esc fecha e devolve o foco ao botão.
  useEffect(() => {
    if (!open) return;
    const toque = window.matchMedia("(pointer: coarse)").matches;
    if (toque) panelRef.current?.focus({ preventScroll: true }); else inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); toggleRef.current?.focus(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // Sobe o botão enquanto o aviso de cookies estiver na tela, para não ficar escondido atrás dele
  // (o Tracking avisa por evento e pelo atributo data-cookie-banner do <body>; nada de observar o DOM inteiro)
  useEffect(() => {
    setBannerUp(document.body.hasAttribute("data-cookie-banner") || !!document.querySelector(BANNER_SELECTOR));
    const onBanner = (e: Event) => setBannerUp(!!(e as CustomEvent<boolean>).detail);
    window.addEventListener(COOKIE_BANNER_EVENT, onBanner);
    return () => window.removeEventListener(COOKIE_BANNER_EVENT, onBanner);
  }, []);

  async function send(text: string, perguntaId?: string) {
    const message = text.trim().slice(0, 600);
    if (!message || loading) return;
    setMsgs((m) => [...m, { role: "user", content: message }]);
    setInput("");
    setLoading(true);
    try {
      const r = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visitorId: visitorId(), sessionId: sessionId.current, message, ...(perguntaId ? { perguntaId } : {}) }),
      });
      let d: { sessionId?: string; resposta?: string; error?: string; cta?: unknown; sugestoes?: unknown; sugestoesTitulo?: string | null } = {};
      try { d = await r.json(); } catch { /* resposta sem JSON */ }
      if (d.sessionId) sessionId.current = d.sessionId;
      // 403 = bloqueio de origem (ex.: www x domínio sem www); não mostra a mensagem técnica
      const content = r.status === 403
        ? `Não consegui responder por aqui. Recarregue a página ou escreva para ${SITE.email}.`
        : friendly(d.resposta ?? d.error);
      setMsgs((m) => [...m, {
        role: "assistant", content,
        cta: r.ok ? ctaValido(d.cta) : null,
        sugestoes: r.ok ? sugestoesValidas(d.sugestoes).slice(0, 4) : [],
        sugestoesTitulo: r.ok && typeof d.sugestoesTitulo === "string" ? d.sugestoesTitulo : null,
      }]);
      sentCount.current += 1;
      if (sentCount.current === 1) track("Contact");
    } catch {
      setMsgs((m) => [...m, { role: "assistant", content: "Falhou a conexão. Confira sua internet e tente de novo." }]);
    } finally {
      setLoading(false);
    }
  }

  const bottom = bannerUp ? "bottom-48 sm:bottom-40" : "bottom-4";

  return (
    <>
      <button
        ref={toggleRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="chat-duvidas"
        className={`fixed right-4 z-40 grid h-14 w-14 place-items-center rounded-full bg-ink text-sheet shadow-[var(--shadow-pop)] transition-colors hover:bg-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${bottom}`}
        aria-label={open ? "Fechar chat de dúvidas" : "Abrir chat de dúvidas"}
      >
        {open ? <X aria-hidden /> : <MessageCircle aria-hidden />}
      </button>
      {open && (
        <section
          id="chat-duvidas"
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="false"
          aria-labelledby="chat-titulo"
          className={`fixed right-4 z-40 flex h-[min(560px,70dvh)] outline-none w-[min(380px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-line bg-sheet shadow-[var(--shadow-pop)] ${bannerUp ? "bottom-64 sm:bottom-56" : "bottom-20"}`}
        >
          <header className="border-b border-line bg-ink px-4 py-3 text-sheet">
            <h2 id="chat-titulo" className="text-ui font-semibold">Dúvidas antes de assinar?</h2>
            <p className="text-caption opacity-80">Respostas na hora · {TRIAL_DAYS} dias grátis</p>
          </header>
          <div className="flex-1 space-y-3 overflow-y-auto p-4" role="log" aria-live="polite" aria-relevant="additions" aria-busy={loading}>
            {msgs.map((m, i) => (
              <div key={i} className={m.role === "user" ? "flex justify-end" : ""}>
                <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-small ${m.role === "user" ? "bg-brand-700 text-on-brand" : "bg-sunken text-ink"}`}>
                  <span className="sr-only">{m.role === "user" ? "Você: " : "Assistente: "}</span>
                  <p className="whitespace-pre-wrap">{m.content}</p>
                  {m.cta && (
                    <Link href={ehRotaDoApp(m.cta.href) ? noApp(m.cta.href) : m.cta.href} onClick={() => track("Lead", { source: "chat" })} className="btn-primary mt-2 w-full py-2 text-[0.8125rem]">{m.cta.rotulo}</Link>
                  )}
                </div>
                {/* Chips só depois da última resposta (as anteriores já foram respondidas) */}
                {i === msgs.length - 1 && !loading && m.role === "assistant" && !!m.sugestoes?.length && (
                  <Chips titulo={m.sugestoesTitulo} itens={m.sugestoes} onEscolher={(s) => send(s.pergunta, s.id)} />
                )}
              </div>
            ))}
            {loading && <p className="text-caption text-muted">Digitando…</p>}
            {msgs.length === 1 && suggestions.length > 0 && (
              <Chips titulo="Perguntas frequentes" itens={suggestions} onEscolher={(s) => send(s.pergunta, s.id)} />
            )}
            <div ref={endRef} />
          </div>
          <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="flex gap-2 border-t border-line p-3">
            <label htmlFor="chat-input" className="sr-only">Sua dúvida</label>
            <input id="chat-input" ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} maxLength={600} placeholder="Escreva sua dúvida" className="input py-2" autoComplete="off" />
            <button type="submit" disabled={loading || !input.trim()} className="btn-brand px-3" aria-label="Enviar dúvida"><Send className="size-4" aria-hidden /></button>
          </form>
          <p className="border-t border-line px-3 py-2 text-caption text-muted">As conversas são guardadas para melhorar o atendimento. Não envie dados de clientes. <Link href="/privacidade" className="underline">Privacidade</Link></p>
        </section>
      )}
    </>
  );
}

function Chips({ titulo, itens, onEscolher }: { titulo?: string | null; itens: Sugestao[]; onEscolher: (s: Sugestao) => void }) {
  return (
    <div className="pt-2" role="group" aria-label={titulo ?? "Sugestões de perguntas"}>
      {titulo && <p className="mb-1.5 text-caption text-muted" aria-hidden>{titulo}</p>}
      <div className="flex flex-wrap gap-2">
        {itens.map((s) => (
          <button type="button" key={s.id} onClick={() => onEscolher(s)} className="rounded-lg border border-line-strong/50 bg-sheet px-3 py-1.5 text-left text-small text-ink-2 hover:bg-sunken">{s.pergunta}</button>
        ))}
      </div>
    </div>
  );
}
