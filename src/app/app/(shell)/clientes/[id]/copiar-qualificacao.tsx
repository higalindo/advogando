"use client";
import { useState } from "react";
import { Copy } from "lucide-react";
import { camposFaltando, qualificacaoTexto, type ClienteQualificavel } from "../qualificacao";

/** Copia o parágrafo de qualificação (petição) e avisa o que falta no cadastro. */
export function CopiarQualificacao({ cliente }: { cliente: ClienteQualificavel }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [aberto, setAberto] = useState(false);
  const texto = qualificacaoTexto(cliente);
  const falta = camposFaltando(cliente);

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      setMsg(falta.length ? `Copiado. Falta no cadastro: ${falta.join(", ")}.` : "Qualificação copiada.");
    } catch {
      setAberto(true);
      setMsg("Não deu para copiar sozinho. Selecione o texto abaixo e copie.");
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-ghost inline-flex items-center gap-1.5" onClick={copiar}>
          <Copy size={14} aria-hidden />Copiar qualificação
        </button>
        <button type="button" className="btn-link text-sm" aria-expanded={aberto} onClick={() => setAberto((a) => !a)}>
          {aberto ? "Esconder texto" : "Ver texto"}
        </button>
      </div>
      {msg && <p role="status" className="text-small text-ink-2">{msg}</p>}
      {aberto && (
        <p className="select-all rounded-lg border border-line bg-sunken p-4 font-serif text-[0.9375rem] leading-relaxed text-ink" aria-label="Qualificação para petição">{texto}</p>
      )}
    </div>
  );
}
