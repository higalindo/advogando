"use client";
import { useEffect, useId, useRef, useState } from "react";
import { CalendarPlus, X } from "lucide-react";
import { IcsCard, type FeedInfo } from "./ics-card";

/**
 * Botão "Conectar calendário" do cabeçalho da Agenda: abre um diálogo com a explicação da assinatura
 * (o que vai, de quando a quando, mão única, demora de atualização) e a gestão dos links (IcsCard).
 * `abrirJa`: abre ao carregar (link ?calendario=1, ex.: vindo das preferências ou da ajuda).
 */
export function CalendarioDialog({ feeds, socio, disponivel, abrirJa = false }: { feeds: FeedInfo[]; socio: boolean; disponivel: boolean; abrirJa?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const [aberto, setAberto] = useState(abrirJa);
  const tituloId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (aberto && !d.open) d.showModal();
    if (!aberto && d.open) d.close();
  }, [aberto]);

  const fechar = () => { setAberto(false); botao.current?.focus(); };
  // Fecha clicando no fundo só se o clique começou e terminou fora do cartão (arrastar a seleção de texto não fecha).
  const desceuFora = useRef(false);
  return (
    <>
      <button ref={botao} type="button" className="btn-ghost" aria-haspopup="dialog" onClick={() => setAberto(true)}>
        <CalendarPlus size={16} aria-hidden />Conectar calendário
      </button>
      <dialog ref={ref} aria-labelledby={tituloId} onClose={() => setAberto(false)}
        onMouseDown={(e) => { desceuFora.current = e.target === ref.current; }}
        onClick={(e) => { if (e.target === ref.current && desceuFora.current) fechar(); desceuFora.current = false; }}
        className="card m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-[600px] overflow-y-auto p-0 text-left text-ink shadow-overlay backdrop:bg-scrim">
        {/* Sempre montado: o link recém-gerado (mostrado uma vez só) não some se o diálogo for fechado e reaberto. */}
        <div className="p-6">
            <div className="mb-3 flex items-start gap-3">
              <h2 id={tituloId} className="text-title-2 text-ink">Ver a agenda no seu calendário</h2>
              <button type="button" className="-my-2 -mr-2 ml-auto grid size-11 shrink-0 place-items-center rounded-md text-muted hover:bg-sunken hover:text-ink sm:-my-1 sm:-mr-1.5 sm:size-9" aria-label="Fechar" onClick={fechar}><X size={18} /></button>
            </div>
            <ul className="mb-4 list-disc space-y-1.5 pl-5 text-small text-ink-2">
              <li>Gera um endereço de assinatura para o Google Agenda, o Outlook ou o iPhone/Mac.</li>
              <li>Entram os itens dos últimos 30 dias até um ano à frente. No link da sua agenda, só o que está com você.</li>
              <li>O caminho é de ida: mudar o evento no Google ou no Outlook não altera nada aqui.</li>
              <li>Cada aplicativo busca novidades no seu ritmo (o Google pode levar de horas a um dia; o Outlook costuma ser mais rápido). Para o que é urgente, conte com o aviso do Advogando.</li>
              <li>Observações dos compromissos ficam só no Advogando.</li>
            </ul>
            <IcsCard feeds={feeds} socio={socio} disponivel={disponivel} compacto />
            <div className="mt-5 flex justify-end">
              <button type="button" className="btn-ghost" onClick={fechar}>Fechar</button>
            </div>
        </div>
      </dialog>
    </>
  );
}
