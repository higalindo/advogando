"use client";
import { useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { marcarPublicacao, desfazerMarcacao, type PubStatus } from "@/app/app/_actions/publicacoes";
import { mostrarToast } from "./toast";

const TEXTO: Record<PubStatus, string> = {
  nova: "Marcada como não lida.",
  lida: "Marcada como lida.",
  arquivada: "Lida, sem providência.",
  descartada: "Publicação descartada.",
};

/** Muda a situação e mostra o aviso com "Desfazer" (que também reabre prazos descartados). */
export async function marcarComDesfazer(id: string, para: PubStatus): Promise<boolean> {
  const r = await marcarPublicacao(id, para);
  if (!r.ok) {
    mostrarToast({ texto: r.error, tom: "erro" });
    return false;
  }
  const n = r.prazosDescartados.length;
  const extra = n ? (n === 1 ? " 1 prazo a confirmar saiu da Agenda." : ` ${n} prazos a confirmar saíram da Agenda.`) : "";
  // Voltar de "Sem providência" ou "Descartada" para a caixa é restaurar, não "marcar como não lida".
  const texto = para === "nova" && (r.anterior === "arquivada" || r.anterior === "descartada") ? "Publicação restaurada para a caixa." : TEXTO[para];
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

/**
 * Ação rápida no cartão da lista: marca como lida sem abrir (com Desfazer).
 * Fica fora do link do cartão (botão dentro de link não é válido), no canto do cartão, e aparece ao passar o mouse ou focar.
 */
export function LidaRapida({ id, titulo }: { id: string; titulo: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} aria-label={`Marcar como lida: ${titulo}`} title="Marcar como lida"
      className="rounded-lg border border-line bg-sheet p-1.5 text-muted opacity-0 shadow-sheet transition-opacity hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-60 [@media(hover:none)]:opacity-100"
      onClick={() => start(async () => { await marcarComDesfazer(id, "lida"); })}>
      <Check size={14} aria-hidden />
    </button>
  );
}

/** Botão de situação (Lida, Sem providência, Restaurar…) com Desfazer; opcionalmente segue para a próxima. */
export function StatusButton({ id, para, children, className = "btn-ghost", proximoHref, title }: {
  id: string; para: PubStatus; children: ReactNode; className?: string; proximoHref?: string | null; title?: string;
}) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button type="button" className={className} disabled={pending} title={title} aria-busy={pending || undefined}
      onClick={() => start(async () => {
        const ok = await marcarComDesfazer(id, para);
        if (ok && proximoHref) router.push(proximoHref);
      })}>
      {pending ? "Salvando…" : children}
    </button>
  );
}
