"use client";
import { useRef, useState } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Wrench, Square } from "lucide-react";
import { repararTextosLote } from "../actions-djen";
import { confirmar } from "@/components/app/confirmar";

/** Repara os textos antigos em lotes de 100, até acabar ou até o admin parar. */
export function RepararTextos({ pendentes }: { pendentes: number }) {
  const router = useRouter();
  const [rodando, setRodando] = useState(false);
  const [msg, setMsg] = useState<{ tom: "ok" | "erro" | "info"; texto: string } | null>(null);
  const [total, setTotal] = useState({ verificadas: 0, pelo_original: 0, reparadas: 0, restantes: pendentes });
  const parar = useRef(false);
  const emCurso = useRef(false);

  async function iniciar() {
    if (emCurso.current) return;
    if (!(await confirmar(`Reparar ${pendentes} texto(s) antigo(s)? Roda em lotes de 100 e consulta o DJEN quando possível.`))) return;
    // Clique duplo: as duas chamadas recebem a mesma resposta do diálogo; só a primeira segue.
    if (emCurso.current) return;
    emCurso.current = true;
    parar.current = false;
    setRodando(true);
    setMsg({ tom: "info", texto: "Reparando…" });
    let acc = { verificadas: 0, pelo_original: 0, reparadas: 0, restantes: pendentes };
    let semProgresso = 0;
    let anterior = Number.POSITIVE_INFINITY;
    try {
      while (!parar.current) {
        const r = await repararTextosLote();
        if (!r.ok) { setMsg({ tom: "erro", texto: r.error }); break; }
        acc = {
          verificadas: acc.verificadas + r.verificadas,
          pelo_original: acc.pelo_original + r.pelo_original,
          reparadas: acc.reparadas + r.reparadas,
          restantes: r.restantes,
        };
        setTotal(acc);
        if (r.restantes === 0) { setMsg({ tom: "ok", texto: "Pronto: todos os textos antigos foram reparados." }); break; }
        // Sem avanço (nada verificado, ou o total pendente não caiu) por 2 lotes: para em vez de girar sem fim
        semProgresso = r.verificadas === 0 || r.restantes >= anterior ? semProgresso + 1 : 0;
        anterior = r.restantes;
        if (semProgresso >= 2) {
          setMsg({ tom: "erro", texto: r.verificadas === 0 ? "O DJEN pediu uma pausa. Tente de novo em alguns minutos." : `O total pendente não diminuiu (faltam ${r.restantes}). Tente de novo mais tarde.` });
          break;
        }
        setMsg({ tom: "info", texto: `Reparando… faltam ${r.restantes}.` });
      }
      if (parar.current) setMsg({ tom: "info", texto: `Parado. Faltam ${acc.restantes}.` });
    } catch {
      setMsg({ tom: "erro", texto: "A conexão caiu no meio do lote. Tente de novo." });
    } finally {
      emCurso.current = false;
      setRodando(false);
      router.refresh();
    }
  }

  return (
    <div className="card p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-ui font-semibold text-ink">Textos antigos</p>
          <p className="mt-0.5 text-small text-muted">
            {pendentes === 0 && total.restantes === 0
              ? "Nenhum texto antigo para reparar."
              : `${total.restantes} publicação(ões) gravada(s) antes da limpeza nova (acentos como "&Atilde;", CSS no início).`}
          </p>
        </div>
        {rodando ? (
          <button type="button" className="btn-ghost" onClick={() => { parar.current = true; }}>
            <Square className="size-4" aria-hidden />Parar após este lote
          </button>
        ) : (
          <button type="button" className="btn-primary" disabled={pendentes === 0} onClick={iniciar}>
            <Wrench className="size-4" aria-hidden />Reparar textos antigos
          </button>
        )}
      </div>
      <div role="status" aria-live="polite" className="mt-2 text-small">
        {msg && <p className={msg.tom === "erro" ? "text-danger" : msg.tom === "ok" ? "text-brand-700" : "text-ink-2"}>{msg.texto}</p>}
        {total.verificadas > 0 && (
          <p className="mt-1 text-caption tabular text-muted">
            Verificadas: {total.verificadas} · pelo original do DJEN: {total.pelo_original} · reparadas no texto gravado: {total.reparadas}
          </p>
        )}
      </div>
    </div>
  );
}
