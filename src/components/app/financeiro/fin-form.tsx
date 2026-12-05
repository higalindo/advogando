"use client";
import { useRef, useState, useTransition, type ReactNode } from "react";

export type FinResult = { ok: true } | { ok: false; error: string; field?: string };
type OkExtra = string | { warn: string } | void | undefined;

/**
 * Formulário do financeiro ligado a uma server action. Mostra o erro, marca e foca o campo com problema
 * (quando a ação devolve `field`) e limpa ao salvar. `onOk` roda depois do sucesso (ex.: enviar comprovante).
 */
export function FinForm<T extends FinResult>({ action, children, className, submitLabel = "Salvar", okText = "Salvo.", reset = true, onOk, extraButtons }: {
  action: (fd: FormData) => Promise<T>;
  children: ReactNode;
  className?: string;
  submitLabel?: string;
  okText?: string;
  reset?: boolean;
  /** Devolva um texto para trocar a mensagem de sucesso, ou { warn } para um aviso (ex.: anexo não enviado). */
  onOk?: (r: Extract<T, { ok: true }>, fd: FormData) => Promise<OkExtra> | OkExtra;
  extraButtons?: ReactNode;
}) {
  const ref = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const clearInvalid = () => ref.current?.querySelectorAll("[aria-invalid='true']").forEach((el) => el.removeAttribute("aria-invalid"));

  return (
    <form ref={ref} className={className} noValidate={false}
      // Mensagem antiga (erro ou "salvo") some quando a pessoa volta a mexer no formulário.
      onInput={() => { if (msg && !pending) setMsg(null); }}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        clearInvalid();
        setMsg(null);
        start(async () => {
          let r: T;
          try {
            r = await action(fd);
          } catch {
            setMsg({ ok: false, text: "Falha de conexão. Tente de novo." });
            return;
          }
          if (r.ok) {
            const extra = await onOk?.(r as Extract<T, { ok: true }>, fd);
            if (reset) ref.current?.reset();
            if (extra && typeof extra === "object") setMsg({ ok: false, text: extra.warn });
            else setMsg({ ok: true, text: extra || okText });
          } else {
            const fail = r as { ok: false; error: string; field?: string };
            setMsg({ ok: false, text: fail.error });
            if (fail.field) {
              const el = ref.current?.querySelector<HTMLElement>(`[name="${fail.field}"]:not([type=hidden])`)
                ?? ref.current?.querySelector<HTMLElement>(`[data-field="${fail.field}"]`);
              if (el) { el.setAttribute("aria-invalid", "true"); el.focus(); }
            }
          }
        });
      }}>
      {children}
      {/* col-span-full: nos formulários em grade, o rodapé ocupa a linha inteira (senão o botão fica espremido numa coluna) */}
      <div className="col-span-full mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" className="btn-primary" disabled={pending}>{pending ? "Salvando…" : submitLabel}</button>
        {extraButtons}
        <span role="status" aria-live="polite" className={`text-small ${msg?.ok ? "text-brand-700" : "text-danger"}`}>{msg?.text ?? ""}</span>
      </div>
    </form>
  );
}
