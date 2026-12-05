"use client";
import { useEffect, useId, useRef, useState, type InputHTMLAttributes } from "react";

/** Formata centavos como "1.234,56". */
const fmt = (cents: number) => (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Digitação "de caixa registradora": cada dígito entra pela direita (1 → 0,01 → 0,12 → 1,23). */
const fromTyped = (s: string) => {
  const d = s.replace(/\D/g, "").replace(/^0+/, "").slice(0, 13);
  return d ? Number(d) : 0;
};

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "type"> & {
  name: string;
  /** Valor inicial em centavos. */
  defaultCents?: number | null;
  /** Valor controlado em centavos (opcional). */
  cents?: number | null;
  onCents?: (cents: number) => void;
};

/**
 * Campo de valor em reais com máscara (R$ 1.234,56). Envia o texto formatado; o servidor lê com parseMoney.
 * Vazio continua vazio (campo opcional).
 */
export function MoneyInput({ name, defaultCents, cents, onCents, className = "input", id, ...rest }: Props) {
  const autoId = useId(); // único por instância (vários formulários na mesma página)
  const [v, setV] = useState(() => (defaultCents ? fmt(defaultCents) : ""));
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (cents === undefined) return;
    setV(cents ? fmt(cents) : "");
  }, [cents]);
  // form.reset() não mexe no estado do React: sem `cents` (não controlado), volta ao valor inicial.
  // Com `cents`, quem controla é o componente pai.
  const controlled = cents !== undefined;
  useEffect(() => {
    const form = ref.current?.form;
    if (!form || controlled) return;
    const onReset = () => setV(defaultCents ? fmt(defaultCents) : "");
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [defaultCents, controlled]);
  return (
    <span className="relative block">
      <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted">R$</span>
      <input
        {...rest}
        ref={ref}
        id={id ?? autoId}
        name={name}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className={`${className} mono pl-9 text-right`}
        value={v}
        onChange={(e) => {
          const c = fromTyped(e.target.value);
          setV(c ? fmt(c) : "");
          onCents?.(c);
        }}
      />
    </span>
  );
}
