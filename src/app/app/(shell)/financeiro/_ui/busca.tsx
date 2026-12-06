"use client";
import { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { searchFinTargets, type FinOption } from "@/app/app/_actions/financeiro";

/**
 * Campo de busca de cliente ou processo (padrão ARIA combobox + listbox), com:
 *  - `emptyOption`: primeira opção da lista que deixa o campo vazio (ex.: "Sem processo");
 *  - `clientId`: só processos deste cliente (undefined = todos; null = nenhum cliente escolhido);
 *  - `disabled`: campo travado (ex.: processo antes de escolher o cliente), mostrando `disabledText`.
 * Envia o id escolhido num input oculto `name`. Setas navegam, Enter escolhe, Esc fecha.
 */
export function FinBusca({ name, kind, label, defaultValue, required = false, placeholder, onPick, hint, emptyOption, clientId, disabled = false, disabledText }: {
  name: string;
  kind: "clients" | "processes";
  label: string;
  defaultValue?: FinOption | null;
  required?: boolean;
  placeholder?: string;
  onPick?: (opt: FinOption | null) => void;
  hint?: string;
  emptyOption?: string;
  clientId?: string | null;
  disabled?: boolean;
  disabledText?: string;
}) {
  const uid = useId();
  const inputId = `${uid}-input`, listId = `${uid}-list`, hintId = `${uid}-hint`;
  const [picked, setPicked] = useState<FinOption | null>(defaultValue ?? null);
  const [q, setQ] = useState(defaultValue?.label ?? "");
  const [open, setOpen] = useState(false);
  const [opts, setOpts] = useState<FinOption[]>([]);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const hidden = useRef<HTMLInputElement>(null);
  const offset = emptyOption ? 1 : 0; // a opção vazia ocupa o índice 0
  const total = opts.length + offset;

  useEffect(() => {
    if (!open || disabled) return;
    const my = ++seq.current;
    setLoading(true);
    const t = setTimeout(async () => {
      const termo = picked && q === picked.label ? "" : q;
      const r = await searchFinTargets(kind, termo, kind === "processes" && clientId !== undefined ? { clientId: clientId ?? "" } : undefined);
      if (my !== seq.current) return;
      setOpts(r);
      setActive(r.length || offset ? 0 : -1);
      setLoading(false);
    }, 200);
    return () => clearTimeout(t);
  }, [q, open, kind, picked, clientId, disabled, offset]);

  // Trocou o cliente: o processo escolhido de outro cliente sai.
  useEffect(() => {
    if (kind !== "processes" || clientId === undefined) return;
    if (picked && picked.clientId && picked.clientId !== clientId) { setPicked(null); setQ(""); onPick?.(null); }
    if (!clientId && picked) { setPicked(null); setQ(""); onPick?.(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  // Limpa junto com o formulário
  useEffect(() => {
    const form = hidden.current?.form;
    if (!form) return;
    const onReset = () => { setPicked(defaultValue ?? null); setQ(defaultValue?.label ?? ""); };
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [defaultValue]);

  const choose = (o: FinOption | null) => {
    setPicked(o);
    setQ(o?.label ?? "");
    setOpen(false);
    onPick?.(o);
  };
  const escolherIndice = (i: number) => {
    if (emptyOption && i === 0) choose(null);
    else if (opts[i - offset]) choose(opts[i - offset]);
  };

  return (
    <div ref={box} className="relative">
      <label htmlFor={inputId} className="text-sm text-ink">{label}{required && <span className="text-danger"> *</span>}</label>
      <input ref={hidden} type="hidden" name={name} value={disabled ? "" : picked?.id ?? ""} />
      <div className="relative mt-1">
        <input
          id={inputId}
          data-field={name}
          className="input pr-8 disabled:cursor-not-allowed disabled:bg-sunken disabled:text-muted"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          aria-describedby={hint ? hintId : undefined}
          aria-required={required || undefined}
          disabled={disabled}
          placeholder={disabled ? disabledText ?? emptyOption ?? "" : placeholder ?? (picked === null && emptyOption && !q ? emptyOption : kind === "clients" ? "Busque pelo nome" : "Digite o número ou a classe")}
          autoComplete="off"
          value={disabled ? "" : q}
          onClick={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            if (picked) { setPicked(null); onPick?.(null); }
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, total - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter" && open && active >= 0 && active < total) { e.preventDefault(); escolherIndice(active); }
            else if (e.key === "Escape" && open) { e.stopPropagation(); e.preventDefault(); setOpen(false); }
          }}
        />
        {!disabled && (picked || q) && (
          <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-ink" aria-label={`Limpar ${label.toLowerCase()}`}
            onClick={() => choose(null)}>
            <X size={14} />
          </button>
        )}
      </div>
      {hint && <p id={hintId} className="hint mt-1">{hint}</p>}
      {open && !disabled && (
        <ul id={listId} role="listbox" aria-label={label} className="absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-line bg-sheet p-1 shadow-raised"
          onMouseDown={(e) => e.preventDefault() /* rolar a lista não tira o foco do campo */}>
          {emptyOption && (
            <li id={`${listId}-0`} role="option" aria-selected={active === 0}
              className={`cursor-pointer rounded-md px-3 py-2 text-sm text-ink-2 ${active === 0 ? "bg-brand-50 ring-1 ring-brand ring-inset" : ""}`}
              onMouseEnter={() => setActive(0)} onMouseDown={(e) => { e.preventDefault(); choose(null); }}>
              {emptyOption}
            </li>
          )}
          {loading && !opts.length && <li className="px-3 py-2 text-small text-muted">Buscando…</li>}
          {!loading && !opts.length && <li className="px-3 py-2 text-small text-muted">{kind === "processes" && clientId ? "Este cliente não tem processos com essa busca." : "Nada encontrado."}</li>}
          {opts.map((o, i) => (
            <li key={o.id} id={`${listId}-${i + offset}`} role="option" aria-selected={i + offset === active}
              className={`cursor-pointer rounded-md px-3 py-2 text-sm text-ink ${i + offset === active ? "bg-brand-50 ring-1 ring-brand ring-inset" : ""}`}
              onMouseEnter={() => setActive(i + offset)}
              onMouseDown={(e) => { e.preventDefault(); choose(o); }}>
              <span className={kind === "processes" ? "text-data" : ""}>{o.label}</span>
              {o.sub && <span className="block text-caption text-muted">{o.sub}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
