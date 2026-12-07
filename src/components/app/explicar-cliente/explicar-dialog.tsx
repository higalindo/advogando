"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "@/components/link";
import { useRouter } from "@/lib/nav-painel";
import { Check, Copy, Mail, MessageCircle, RefreshCw, Sparkles, TriangleAlert, Info } from "lucide-react";
import { Modal } from "@/app/app/(shell)/publicacoes/_components/modal";
import { gerarExplicacao, aprovarExplicacao, registrarEnvio, type AlvoExplicacao } from "@/app/app/_actions/explicar-cliente";
import { alertasDoTexto, motivoSemCanal, EXPLICACAO_MAX, type CanalEnvio, type ContatoExplicacao } from "@/lib/explicar-cliente";

type Etapa =
  | { fase: "carregando" }
  | { fase: "erro"; erro: string }
  | { fase: "editar"; origem: "ia" | "modelo"; sugerido: string; aviso: string | null; contato: ContatoExplicacao }
  | { fase: "aprovado"; id: string | null; registrado: boolean; aprovadoEm: string; contato: ContatoExplicacao; texto: string };

const horaBR = (ts: string) => new Date(ts).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/**
 * Botão "Explicar ao cliente" + janela: a IA sugere um texto simples (ou um modelo, sem IA),
 * a pessoa edita e aprova; depois envia pelo WhatsApp/e-mail (abre com o texto pronto) ou copia.
 * O envio é sempre da pessoa: nada sai do Advogando sozinho.
 */
export function ExplicarClienteBotao({ alvo, numero, className = "btn-ghost", rotulo = "Explicar ao cliente" }: {
  alvo: AlvoExplicacao; numero?: string | null; className?: string; rotulo?: string;
}) {
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <button type="button" className={`${className} inline-flex items-center gap-1.5`} onClick={() => setAberto(true)} aria-haspopup="dialog">
        <Sparkles size={15} aria-hidden />{rotulo}
      </button>
      {aberto && <ExplicarDialog alvo={alvo} numero={numero ?? null} onClose={() => setAberto(false)} />}
    </>
  );
}

function ExplicarDialog({ alvo, numero, onClose }: { alvo: AlvoExplicacao; numero: string | null; onClose: () => void }) {
  const uid = useId();
  const router = useRouter();
  const [etapa, setEtapa] = useState<Etapa>({ fase: "carregando" });
  const [texto, setTexto] = useState("");
  const [revisei, setRevisei] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [pending, start] = useTransition();
  const pedido = useRef(0);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const aprovadoRef = useRef<HTMLParagraphElement>(null);

  const gerar = () => {
    const n = ++pedido.current;
    setEtapa({ fase: "carregando" });
    setErro(null);
    gerarExplicacao(alvo)
      .then((r) => {
        if (n !== pedido.current) return;
        if (!r.ok) { setEtapa({ fase: "erro", erro: r.error }); return; }
        setTexto(r.texto);
        setRevisei(false);
        setEtapa({ fase: "editar", origem: r.origem, sugerido: r.texto, aviso: r.aviso, contato: r.contato });
      })
      .catch(() => { if (n === pedido.current) setEtapa({ fase: "erro", erro: "Falha de conexão. Tente de novo." }); });
  };
  // Gera ao abrir (uma vez por abertura)
  useEffect(() => { gerar(); return () => { pedido.current++; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // O foco acompanha a etapa: o texto para editar e, depois, a confirmação da aprovação
  useEffect(() => {
    if (etapa.fase === "editar") taRef.current?.focus();
    if (etapa.fase === "aprovado") aprovadoRef.current?.focus();
  }, [etapa.fase]);

  const aprovar = () => {
    if (etapa.fase !== "editar") return;
    setErro(null);
    start(async () => {
      const r = await aprovarExplicacao({
        publicationId: alvo.publicationId ?? null, processId: alvo.processId ?? null,
        texto, sugerido: etapa.sugerido, origem: etapa.origem,
      }).catch(() => ({ ok: false as const, error: "Falha de conexão. Tente de novo." }));
      if (!r.ok) { setErro(r.error); return; }
      setEtapa({ fase: "aprovado", id: r.id, registrado: r.registrado, aprovadoEm: r.aprovadoEm, contato: r.contato, texto: texto.trim() });
      router.refresh();
    });
  };

  const marcar = (id: string | null, canal: CanalEnvio) => {
    if (!id) return;
    void registrarEnvio(id, canal).then(() => router.refresh(), () => null);
  };

  const copiar = async (t: string, id: string | null) => {
    try {
      await navigator.clipboard.writeText(t);
    } catch {
      // Navegadores sem a API: seleciona um campo temporário
      const ta = document.createElement("textarea");
      ta.value = t; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } finally { ta.remove(); }
    }
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2500);
    marcar(id, "copiado");
  };

  const alertas = etapa.fase === "editar" ? alertasDoTexto(texto) : [];
  const nome = etapa.fase === "editar" || etapa.fase === "aprovado" ? etapa.contato.clienteNome : null;

  return (
    <Modal titulo="Explicar ao cliente" sub={nome ? `Para ${nome}` : numero ? `Processo ${numero}` : undefined} onClose={onClose} largura="max-w-xl">
      {etapa.fase === "carregando" && (
        <div role="status" aria-live="polite" className="space-y-3 py-2">
          <p className="flex items-center gap-2 text-small text-ink-2"><Sparkles size={15} aria-hidden className="animate-pulse text-brand" />Escrevendo um rascunho em linguagem simples…</p>
          <div aria-hidden className="space-y-2">
            <div className="h-3 w-11/12 animate-pulse rounded bg-sunken" />
            <div className="h-3 w-10/12 animate-pulse rounded bg-sunken" />
            <div className="h-3 w-8/12 animate-pulse rounded bg-sunken" />
          </div>
        </div>
      )}

      {etapa.fase === "erro" && (
        <div className="space-y-4">
          <p role="alert" className="flex gap-2 rounded-lg border border-danger/30 bg-danger-50 p-3 text-small text-ink">
            <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0 text-danger" />{etapa.erro}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={onClose}>Fechar</button>
            <button type="button" className="btn-primary" onClick={gerar}><RefreshCw size={15} aria-hidden />Tentar de novo</button>
          </div>
        </div>
      )}

      {etapa.fase === "editar" && (
        <form onSubmit={(e) => { e.preventDefault(); if (revisei && !pending) aprovar(); }} className="space-y-3">
          <p className="flex flex-wrap items-center gap-2 text-small text-ink-2">
            {etapa.origem === "ia"
              ? <span className="badge border-brand/30 bg-brand-50 text-brand-700"><Sparkles size={11} aria-hidden />Sugestão da IA</span>
              : <span className="badge border-line bg-sunken text-muted">Modelo para completar</span>}
            <span>A IA só sugere. Você revisa, edita e aprova antes de ir para o cliente.</span>
          </p>
          {etapa.aviso && (
            <p role="status" className="flex gap-2 rounded-lg border border-line bg-sunken p-3 text-small text-ink-2">
              <Info size={15} aria-hidden className="mt-0.5 shrink-0" />{etapa.aviso}
            </p>
          )}
          <div>
            <label className="label" htmlFor={`${uid}-t`}>Texto para o cliente</label>
            <textarea ref={taRef} id={`${uid}-t`} data-autofocus rows={9} maxLength={EXPLICACAO_MAX + 200} className="input" value={texto}
              onChange={(e) => { setTexto(e.target.value); setRevisei(false); }} aria-describedby={`${uid}-h ${alertas.length ? `${uid}-a` : ""}`.trim()} />
            <p id={`${uid}-h`} className="hint flex flex-wrap justify-between gap-2">
              <span>Sem juridiquês, sem prometer resultado e sem dados de outras pessoas.</span>
              <span className={`font-mono tabular-nums ${texto.trim().length > EXPLICACAO_MAX ? "text-danger" : ""}`}>{texto.trim().length}/{EXPLICACAO_MAX}</span>
            </p>
          </div>
          {alertas.length > 0 && (
            <ul id={`${uid}-a`} aria-live="polite" className="space-y-1.5 rounded-lg border border-warn/40 bg-warn-50 p-3 text-small text-ink">
              {alertas.map((a) => (
                <li key={a.tipo} className="flex gap-2"><TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0 text-warn" />{a.texto}</li>
              ))}
            </ul>
          )}
          <label className="flex items-start gap-2 text-small text-ink" htmlFor={`${uid}-ok`}>
            <input id={`${uid}-ok`} type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand)]" checked={revisei} onChange={(e) => setRevisei(e.target.checked)} />
            <span>Li o texto e aprovo o envio ao cliente. Fica registrado no histórico com meu nome.</span>
          </label>
          {erro && <p role="alert" className="text-small text-danger">{erro}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {etapa.origem === "ia" || etapa.aviso
              ? <button type="button" className="btn-link inline-flex items-center gap-1 text-small" onClick={gerar} disabled={pending}><RefreshCw size={13} aria-hidden />Gerar outro rascunho</button>
              : <span />}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={onClose}>Cancelar</button>
              <button type="submit" className="btn-primary" disabled={!revisei || pending || !texto.trim()} aria-disabled={!revisei || pending}>
                <Check size={15} aria-hidden />{pending ? "Aprovando…" : "Aprovar texto"}
              </button>
            </div>
          </div>
        </form>
      )}

      {etapa.fase === "aprovado" && (() => {
        const c = etapa.contato;
        const motivo = motivoSemCanal(c);
        const assunto = numero ? `Seu processo ${numero}` : "Seu processo";
        return (
          <div className="space-y-4">
            <p ref={aprovadoRef} tabIndex={-1} role="status" className="flex gap-2 rounded-lg border border-success/40 focus:outline-none bg-success-50 p-3 text-small text-success-700">
              <Check size={16} aria-hidden className="mt-0.5 shrink-0" />
              <span>
                Aprovado por você em <span className="font-mono tabular-nums">{horaBR(etapa.aprovadoEm)}</span>.
                {etapa.registrado ? " Ficou no histórico do processo e do cliente." : " O histórico fica disponível depois da atualização do banco."}
              </span>
            </p>
            <blockquote className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg border border-line bg-sunken p-3 text-small text-ink">{etapa.texto}</blockquote>
            {motivo && (
              <p role="note" className="flex gap-2 rounded-lg border border-warn/40 bg-warn-50 p-3 text-small text-ink">
                <TriangleAlert size={15} aria-hidden className="mt-0.5 shrink-0 text-warn" />
                <span>{motivo}{c.clienteId && c.verCliente ? <> <Link href={`/app/clientes/${c.clienteId}?aba=privacidade`} className="btn-link">Abrir o cliente</Link></> : null}</span>
              </p>
            )}
            <p className="hint">O WhatsApp e o e-mail abrem com o texto pronto. Quem envia é você.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => void copiar(etapa.texto, etapa.id)} aria-live="polite">
                {copiado ? <><Check size={15} aria-hidden />Copiado</> : <><Copy size={15} aria-hidden />Copiar texto</>}
              </button>
              {c.email && (
                <a className="btn-ghost" href={`mailto:${c.email}?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(etapa.texto)}`}
                  onClick={() => marcar(etapa.id, "email")}>
                  <Mail size={15} aria-hidden />Enviar por e-mail
                </a>
              )}
              {c.whatsapp && (
                <a className="btn-primary" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${c.whatsapp}?text=${encodeURIComponent(etapa.texto)}`}
                  onClick={() => marcar(etapa.id, "whatsapp")} aria-label="Abrir o WhatsApp com o texto (abre em nova aba)">
                  <MessageCircle size={15} aria-hidden />Abrir o WhatsApp
                </a>
              )}
              <button type="button" className="btn-link" onClick={onClose}>Fechar</button>
            </div>
          </div>
        );
      })()}
    </Modal>
  );
}
