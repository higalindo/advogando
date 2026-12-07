"use client";
import { useId, useRef, useState } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Upload } from "lucide-react";
import { ACEITA_COMPROVANTE, MAX_COMPROVANTE, enviarComprovante } from "./upload";

/** Anexa (ou troca) o comprovante de uma despesa já lançada (PDF ou imagem, até 10 MB). */
export function ComprovanteUpload({ expenseId, label = "Anexar" }: { expenseId: string; label?: string }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; err: string | null }>({ busy: false, err: null });

  return (
    <span className="inline-flex flex-col items-end">
      <label htmlFor={id} className={`btn-ghost cursor-pointer px-2 py-1 text-xs ${state.busy ? "pointer-events-none opacity-60" : ""}`}>
        <Upload size={12} aria-hidden className="shrink-0" />{state.busy ? "Enviando…" : label}
      </label>
      <input id={id} ref={input} type="file" className="sr-only" accept={ACEITA_COMPROVANTE} disabled={state.busy}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          if (f.size > MAX_COMPROVANTE) { setState({ busy: false, err: "Arquivo maior que 10 MB." }); e.target.value = ""; return; }
          setState({ busy: true, err: null });
          const erro = await enviarComprovante(expenseId, f);
          setState({ busy: false, err: erro });
          if (!erro) router.refresh();
          if (input.current) input.current.value = "";
        }} />
      {state.err && <span role="alert" className="mt-1 text-caption text-danger">{state.err}</span>}
    </span>
  );
}
