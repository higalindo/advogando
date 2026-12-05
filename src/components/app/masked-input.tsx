"use client";
import { useState, type InputHTMLAttributes } from "react";
import { maskDoc, maskPhone } from "@/lib/doc";
import { maskCNJInput } from "@/lib/cnj";

export type MaskKind = "doc" | "phone" | "cnj";

const MASKS: Record<MaskKind, (s: string) => string> = {
  doc: (s) => maskDoc(s),
  phone: (s) => maskPhone(s),
  cnj: (s) => maskCNJInput(s),
};

/** Aplica a máscara a um valor qualquer (útil para valores iniciais vindos do banco). */
export function applyMask(kind: MaskKind, value: string | null | undefined) {
  return MASKS[kind](String(value ?? ""));
}

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange"> & {
  mask: MaskKind;
  defaultValue?: string | null;
  /** Recebe o valor já mascarado a cada digitação. */
  onValueChange?: (v: string) => void;
  /** Mensagem de erro do campo: marca aria-invalid e mostra abaixo do campo. */
  error?: string | null;
};

/**
 * Campo de texto com máscara progressiva (CPF/CNPJ, celular ou número CNJ).
 * Envia o valor mascarado no FormData; o servidor normaliza.
 */
export function MaskedInput({ mask, defaultValue, onValueChange, error, id, name, className = "input", ...rest }: Props) {
  const [v, setV] = useState(() => applyMask(mask, defaultValue));
  const fieldId = id ?? (name ? `f-${name}` : undefined);
  const errId = fieldId ? `${fieldId}-erro` : undefined;
  return (
    <>
      <input
        {...rest}
        id={fieldId}
        name={name}
        className={`${className}${error ? " border-danger" : ""}`}
        value={v}
        inputMode={rest.inputMode ?? (mask === "doc" ? "text" : mask === "phone" ? "tel" : "numeric")}
        autoComplete={rest.autoComplete ?? "off"}
        aria-invalid={error ? true : undefined}
        aria-describedby={error && errId ? errId : rest["aria-describedby"]}
        onChange={(e) => {
          const next = MASKS[mask](e.target.value);
          setV(next);
          onValueChange?.(next);
        }}
      />
      {error && <span id={errId} role="alert" className="mt-1 block text-xs text-danger">{error}</span>}
    </>
  );
}
