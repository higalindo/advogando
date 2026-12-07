import { Info, TriangleAlert } from "lucide-react";
import type { AvisoDatajud } from "@/lib/datajud-regras";

/**
 * Aviso de "processo sem dados" na ficha: por que o DataJud não trouxe andamentos (motivo provável),
 * quando foi a última tentativa e quando tentamos de novo. Só apresentação (o cálculo está em datajud-regras.ts).
 */

const dataHora = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} às ${d.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}`;
};

export function AvisoDatajudCard({ aviso, compacto = false }: { aviso: AvisoDatajud; compacto?: boolean }) {
  const Icone = aviso.tom === "warn" ? TriangleAlert : Info;
  const cor = aviso.tom === "warn" ? "border-warn/40 bg-warn-50" : "border-info/30 bg-info-50";
  return (
    <section role="status" aria-labelledby="aviso-datajud-t" className={`mb-3 rounded-[14px] border ${cor} px-4 py-3 text-small text-ink`}>
      <div className="flex items-start gap-2.5">
        <Icone size={16} aria-hidden className={`mt-0.5 shrink-0 ${aviso.tom === "warn" ? "text-warn" : "text-info"}`} />
        <div className="min-w-0 space-y-1">
          <h3 id="aviso-datajud-t" className="text-ui font-semibold text-ink">{aviso.titulo}</h3>
          <p className="text-ink-2"><span className="font-medium text-ink">Motivo provável: </span>{aviso.motivo}</p>
          {!compacto
            ? <p className="text-ink-2">{aviso.dica}</p>
            : <p className="text-ink-2">{/DJEN/.test(aviso.dica) ? aviso.dica : "As publicações do DJEN continuam chegando normalmente."}</p>}
          <p className="text-caption text-muted">
            {aviso.ultimaEm ? <>Última tentativa em <span className="font-mono tabular-nums">{dataHora(aviso.ultimaEm)}</span>. </> : "Ainda não consultamos este processo. "}
            {aviso.proximaEm
              ? <>Próxima tentativa por volta de <span className="font-mono tabular-nums">{dataHora(aviso.proximaEm)}</span>.</>
              : "Não há nova tentativa automática para esta situação."}
          </p>
        </div>
      </div>
    </section>
  );
}

/** Rótulo curto para "Dados do tribunal". */
export const ROTULO_STATUS_DATAJUD: Record<AvisoDatajud["status"], string> = {
  ok: "Com andamentos",
  vazio: "Encontrado, sem andamentos",
  nao_encontrado: "Não encontrado",
  sem_indice: "Fora da cobertura",
  fonte_indisponivel: "Fonte indisponível",
};
