"use client";
import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Check } from "lucide-react";
import { marcarPublicacao, desfazerMarcacao, definirLeitura, type PubStatus } from "@/app/app/_actions/publicacoes";
import { mostrarToast } from "./toast";
import { Modal } from "./modal";

const TEXTO: Record<PubStatus, string> = {
  nova: "Marcada como não lida.",
  lida: "Marcada como lida.",
  arquivada: "Lida, sem providência.",
  descartada: "Publicação descartada.",
};

/** Muda a situação e mostra o aviso com "Desfazer" (que também reabre prazos descartados). `motivo`: só no descarte. */
export async function marcarComDesfazer(id: string, para: PubStatus, motivo?: string | null): Promise<boolean> {
  const r = await marcarPublicacao(id, para, motivo ?? null);
  if (!r.ok) {
    mostrarToast({ texto: r.error, tom: "erro" });
    return false;
  }
  const n = r.prazosDescartados.length;
  const extra = n ? (n === 1 ? " 1 prazo a confirmar saiu da Agenda." : ` ${n} prazos a confirmar saíram da Agenda.`) : "";
  // Voltar de "Sem providência" ou "Descartada" para a caixa é restaurar, não "marcar como não lida".
  const texto = para === "nova" && (r.anterior === "arquivada" || r.anterior === "descartada") ? "Publicação devolvida à caixa." : TEXTO[para];
  if (r.anterior === para) {
    mostrarToast({ texto: texto + extra });
    return true;
  }
  mostrarToast({
    texto: texto + extra,
    desfazer: async () => {
      const u = await desfazerMarcacao(id, r.anterior, r.prazosDescartados);
      mostrarToast(u.ok ? { texto: "Desfeito." } : { texto: u.error, tom: "erro" });
    },
  });
  return true;
}

/** Lida / não lida como marca à parte (vale também em "Sem providência" e "Descartadas"), com Desfazer. */
export async function leituraComDesfazer(id: string, lida: boolean): Promise<boolean> {
  const r = await definirLeitura(id, lida);
  if (!r.ok) { mostrarToast({ texto: r.error, tom: "erro" }); return false; }
  mostrarToast({
    texto: lida ? "Marcada como lida." : "Marcada como não lida.",
    ...(r.anterior !== lida ? {
      desfazer: async () => {
        const u = await definirLeitura(id, r.anterior);
        mostrarToast(u.ok ? { texto: "Desfeito." } : { texto: u.error, tom: "erro" });
      },
    } : {}),
  });
  return true;
}

/**
 * Ação rápida no cartão da lista: marca como lida sem abrir (com Desfazer).
 * Fica fora do link do cartão (botão dentro de link não é válido), no canto do cartão, e aparece ao passar o mouse ou focar.
 */
export function LidaRapida({ id, titulo }: { id: string; titulo: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} aria-label={`Marcar como lida: ${titulo}`} title="Marcar como lida"
      className="rounded-lg border border-line bg-sheet p-1.5 pointer-coarse:p-2.5 text-muted opacity-0 shadow-sheet transition-opacity hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-60 [@media(hover:none)]:opacity-100"
      onClick={() => start(async () => { await marcarComDesfazer(id, "lida"); })}>
      <Check size={14} aria-hidden />
    </button>
  );
}

/**
 * Botão de situação (Lida, Sem providência, Devolver à caixa…) com Desfazer; opcionalmente segue para a próxima.
 * `confirmar`: pergunta antes (ex.: "Lida, sem providência", que tira da Agenda os prazos a confirmar).
 * `domId`: id do botão (o atalho "a" o aciona).
 */
export function StatusButton({ id, para, children, className = "btn-ghost", proximoHref, title, confirmar, domId }: {
  id: string; para: PubStatus; children: ReactNode; className?: string; proximoHref?: string | null; title?: string;
  confirmar?: { titulo: string; texto: string; botao: string } | null;
  domId?: string;
}) {
  const [pending, start] = useTransition();
  const [perguntando, setPerguntando] = useState(false);
  const router = useRouter();
  const rodar = () => start(async () => {
    const ok = await marcarComDesfazer(id, para);
    if (ok && proximoHref) router.push(proximoHref);
  });
  return (
    <>
      <button type="button" id={domId} className={className} disabled={pending} title={title} aria-busy={pending || undefined}
        aria-haspopup={confirmar ? "dialog" : undefined}
        onClick={() => (confirmar ? setPerguntando(true) : rodar())}>
        {pending ? "Salvando…" : children}
      </button>
      {perguntando && confirmar && (
        <Modal titulo={confirmar.titulo} sub={confirmar.texto} alerta onClose={() => setPerguntando(false)}>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setPerguntando(false)}>Cancelar</button>
            <button type="button" data-autofocus className="btn-primary" onClick={() => { setPerguntando(false); rodar(); }}>{confirmar.botao}</button>
          </div>
        </Modal>
      )}
    </>
  );
}
