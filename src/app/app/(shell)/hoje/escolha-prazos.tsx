"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { CalendarCheck2, CheckCircle2 } from "lucide-react";
import { escolherModoPrazos } from "@/app/app/_actions/prazo-auto";

/**
 * Pergunta do 1º acesso: como os prazos das publicações entram na Agenda (offices.settings.prazos_publicacao).
 * Modal que não fecha clicando fora nem com Esc: a pessoa escolhe um modo ou "Decidir depois" (vale "confirmar").
 * Só aparece para quem pode escolher (a página confere; a ação confere de novo no servidor).
 */
type Modo = "confirmar" | "automatico";

export function EscolhaPrazos() {
  const router = useRouter();
  const id = useId();
  const caixa = useRef<HTMLDivElement>(null);
  const [modo, setModo] = useState<Modo | null>(null);
  const [entendo, setEntendo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [fechado, setFechado] = useState(false);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (fechado) return;
    const antes = document.activeElement;
    // Foco no primeiro cartão; Tab circula dentro do diálogo; Esc não fecha (a escolha é obrigatória ou "Decidir depois").
    caixa.current?.querySelector<HTMLElement>("input, button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return; }
      if (e.key !== "Tab" || !caixa.current) return;
      const f = [...caixa.current.querySelectorAll<HTMLElement>("input, button, a[href]")].filter((el) => !(el as HTMLButtonElement).disabled);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (!caixa.current.contains(document.activeElement)) { e.preventDefault(); e.stopPropagation(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); e.stopPropagation(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); e.stopPropagation(); first.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = overflow;
      if (antes instanceof HTMLElement && document.contains(antes)) antes.focus();
    };
  }, [fechado]);

  if (fechado) return null;

  const enviar = (input: { modo: Modo; adiado?: boolean; entendo?: boolean; ligarFluxos?: boolean }) => {
    setErro(null);
    start(async () => {
      try {
        const r = await escolherModoPrazos(input);
        if (!r.ok) { setErro(r.error); return; }
        setFechado(true);
        router.refresh();
      } catch {
        setErro("Não foi possível salvar agora. Confira a conexão e tente de novo.");
      }
    });
  };
  const podeSalvar = modo === "confirmar" || (modo === "automatico" && entendo);

  const cartao = (m: Modo) =>
    `flex cursor-pointer gap-3 rounded-[14px] border p-4 text-left transition-quick ${modo === m ? "border-brand bg-brand-50/60 ring-1 ring-brand" : "border-line bg-sheet hover:bg-sunken/60"}`;

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-scrim p-4 sm:pt-[10vh]">
      <div ref={caixa} role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`}
        className="card w-full max-w-[640px] p-6 shadow-overlay sm:p-7">
        <p className="eyebrow">Prazos das publicações</p>
        <h2 id={`${id}-t`} className="mt-1.5 text-title-2 text-ink">Como os prazos entram na Agenda?</h2>
        <p id={`${id}-d`} className="mt-1.5 text-body text-ink-2">A IA lê cada publicação e conta o prazo. Escolha o que acontece depois.</p>

        <fieldset className="mt-5 space-y-3">
          <legend className="sr-only">Modo dos prazos</legend>
          <label className={cartao("confirmar")}>
            <input type="radio" name={`${id}-modo`} value="confirmar" checked={modo === "confirmar"} onChange={() => setModo("confirmar")} className="mt-1 shrink-0" />
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-2">
                <CheckCircle2 size={17} strokeWidth={1.75} aria-hidden className="text-brand" />
                <span className="text-ui font-semibold text-ink">Eu confirmo cada prazo</span>
                <span className="badge border-brand/30 bg-brand-50 text-brand-700">Recomendado para quem quer conferir tudo</span>
              </span>
              <span className="mt-1 block text-small text-ink-2">A IA lê e sugere. Nada entra nos lembretes sem a confirmação de alguém do escritório.</span>
            </span>
          </label>
          <label className={cartao("automatico")}>
            <input type="radio" name={`${id}-modo`} value="automatico" checked={modo === "automatico"} onChange={() => setModo("automatico")} className="mt-1 shrink-0" />
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-2">
                <CalendarCheck2 size={17} strokeWidth={1.75} aria-hidden className="text-brand" />
                <span className="text-ui font-semibold text-ink">Agendar automaticamente</span>
              </span>
              <span className="mt-1 block text-small text-ink-2">Prazos com leitura segura já entram na Agenda com lembretes, marcados &quot;Automático · revisar&quot;. Os incertos continuam esperando confirmação.</span>
              <span className="mt-1 block text-small text-ink-2">Os fluxos de trabalho sugeridos também são ligados: ao manter um prazo, as tarefas (pedir documentos, minutar, revisar, protocolar) vão para o Board. Dá para desligar em Escritório › Fluxos.</span>
            </span>
          </label>
          {modo === "automatico" && (
            <label className="ml-1 flex items-start gap-2 text-small text-ink">
              <input type="checkbox" checked={entendo} onChange={(e) => setEntendo(e.target.checked)} className="mt-0.5 shrink-0" />
              Entendo que devo revisar e descartar os que não se aplicam.
            </label>
          )}
        </fieldset>

        {erro && <p role="alert" className="mt-3 text-sm text-danger">{erro}</p>}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button type="button" className="btn-primary" disabled={pending || !podeSalvar}
            onClick={() => modo && enviar(modo === "automatico" ? { modo, entendo: true, ligarFluxos: true } : { modo })}>
            {pending ? "Salvando…" : "Salvar escolha"}
          </button>
          <button type="button" className="btn-link" disabled={pending} onClick={() => enviar({ modo: "confirmar", adiado: true })}>Decidir depois</button>
        </div>
        <p className="mt-3 text-caption text-muted">Você pode mudar isso depois em Escritório › Preferências.</p>
      </div>
    </div>
  );
}
