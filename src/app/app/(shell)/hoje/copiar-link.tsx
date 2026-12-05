"use client";
import { useEffect, useState } from "react";
import { Check, Copy, Share2 } from "lucide-react";

/** Link do app para abrir no celular: copiar ou compartilhar (WhatsApp, e-mail) pelo menu do aparelho. */
export function CopiarLink({ url }: { url: string }) {
  const [ok, setOk] = useState(false);
  const [podeCompartilhar, setPode] = useState(false);
  useEffect(() => { setPode(typeof navigator.share === "function"); }, []);
  return (
    <div className="flex flex-wrap gap-2">
      <input readOnly value={url} aria-label="Endereço do app" className="input mono min-w-0 flex-1 text-xs" onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="btn-ghost" onClick={async () => { try { await navigator.clipboard.writeText(url); setOk(true); } catch { setOk(false); } }}>
        {ok ? <><Check size={15} aria-hidden />Copiado</> : <><Copy size={15} aria-hidden />Copiar</>}
      </button>
      {podeCompartilhar && (
        <button type="button" className="btn-ghost" onClick={() => { navigator.share({ title: "Advogando", url }).catch(() => {}); }}>
          <Share2 size={15} aria-hidden />Enviar
        </button>
      )}
    </div>
  );
}
