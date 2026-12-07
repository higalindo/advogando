"use client";
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

/** Aviso curto no rodapé com "Desfazer" (no lugar de confirm()). */
export type ToastMsg = { texto: string; tom?: "ok" | "erro"; desfazer?: () => Promise<void> | void };

const EVT = "advogando:pub-toast";

export function mostrarToast(m: ToastMsg) {
  window.dispatchEvent(new CustomEvent<ToastMsg>(EVT, { detail: m }));
}

export function Toaster() {
  const [msg, setMsg] = useState<(ToastMsg & { k: number }) | null>(null);
  const [desfazendo, setDesfazendo] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  // Saída suave: o aviso desce e some em 160 ms (.app-toast-sai) antes de sair da tela.
  const [saindo, setSaindo] = useState<number | null>(null);
  const fechar = (k: number) => setSaindo(k);

  useEffect(() => {
    const on = (e: Event) => {
      const m = (e as CustomEvent<ToastMsg>).detail;
      if (!m?.texto) return;
      setDesfazendo(false);
      setSaindo(null);
      seq.current += 1;
      setMsg({ ...m, k: seq.current });
    };
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);

  useEffect(() => {
    if (!msg) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => fechar(msg.k), msg.desfazer ? 8000 : 5000);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [msg]);

  useEffect(() => {
    if (saindo == null) return;
    const t = setTimeout(() => { setMsg((cur) => (cur && cur.k === saindo ? null : cur)); setSaindo(null); }, 160);
    return () => clearTimeout(t);
  }, [saindo]);

  return (
    <div aria-live="polite" role="status" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4">
      {msg && (
        <div key={msg.k} className={`${saindo === msg.k ? "app-toast-sai" : "app-toast"} pointer-events-auto flex max-w-md items-center gap-3 rounded-[14px] px-4 py-3 text-ui shadow-overlay ${msg.tom === "erro" ? "bg-danger text-on-danger" : "bg-ink text-sheet"}`}>
          <span>{msg.texto}</span>
          {msg.desfazer && (
            <button type="button" className="font-semibold underline underline-offset-4 disabled:opacity-60" disabled={desfazendo}
              onClick={async () => {
                const k = msg.k;
                setDesfazendo(true);
                // desfazer() mostra o próprio aviso ("Desfeito." ou o erro): só some com este se nada novo chegou
                try { await msg.desfazer?.(); } catch { mostrarToast({ texto: "Não foi possível desfazer.", tom: "erro" }); } finally {
                  setDesfazendo(false);
                  setMsg((cur) => (cur && cur.k === k ? null : cur));
                }
              }}>
              {desfazendo ? "Desfazendo…" : "Desfazer"}
            </button>
          )}
          <button type="button" aria-label="Fechar aviso" className="opacity-70 hover:opacity-100" onClick={() => fechar(msg.k)}><X size={14} /></button>
        </div>
      )}
    </div>
  );
}
