"use client";
import { useId, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { normalizeBusca } from "@/lib/doc";

type Cliente = { id: string; name: string };

/**
 * Escolha de cliente já cadastrado com busca: digite para filtrar, setas para andar, Enter para escolher,
 * Esc para fechar a lista. Grava o id num campo oculto (name) para o FormData.
 */
export function ClienteCombobox({ clients, value, onChange, name = "client_id", id, label = "Cliente", error, describedBy }: {
  clients: Cliente[];
  value: string;
  onChange: (id: string) => void;
  name?: string;
  id?: string;
  label?: string;
  error?: string;
  describedBy?: string;
}) {
  const auto = useId();
  const inputId = id ?? `${auto}-cli`;
  const listId = `${inputId}-lista`;
  const escolhido = clients.find((c) => c.id === value) ?? null;
  const [texto, setTexto] = useState(escolhido?.name ?? "");
  const [aberto, setAberto] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtrados = useMemo(() => {
    const q = normalizeBusca(texto).trim();
    // Com um cliente escolhido e o texto igual ao nome dele, mostra a lista toda ao abrir.
    if (!q || (escolhido && texto === escolhido.name)) return clients.slice(0, 50);
    const palavras = q.split(/\s+/);
    return clients.filter((c) => { const n = normalizeBusca(c.name); return palavras.every((p) => n.includes(p)); }).slice(0, 50);
  }, [texto, clients, escolhido]);

  const escolher = (c: Cliente) => {
    onChange(c.id);
    setTexto(c.name);
    setAberto(false);
  };
  const optId = (i: number) => `${listId}-${i}`;

  return (
    <div className="relative">
      <label className="text-sm font-medium text-ink" htmlFor={inputId}>{label}</label>
      <input type="hidden" name={name} value={value} />
      <div className="relative mt-1">
        <input ref={inputRef} id={inputId} className={`input pr-8${error ? " border-danger" : ""}`} role="combobox" autoComplete="off"
          aria-expanded={aberto} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={aberto && filtrados[ativo] ? optId(ativo) : undefined}
          aria-invalid={error ? true : undefined} aria-describedby={describedBy}
          placeholder={clients.length ? "Digite para buscar o cliente" : "Nenhum cliente cadastrado"}
          value={texto} disabled={!clients.length}
          onChange={(e) => { setTexto(e.target.value); setAberto(true); setAtivo(0); if (value) onChange(""); }}
          onFocus={() => setAberto(true)}
          onBlur={() => setTimeout(() => setAberto(false), 120)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setAberto(true); setAtivo((a) => Math.min(a + 1, Math.max(0, filtrados.length - 1))); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setAtivo((a) => Math.max(0, a - 1)); }
            else if (e.key === "Enter") { if (aberto && filtrados[ativo]) { e.preventDefault(); escolher(filtrados[ativo]); } }
            else if (e.key === "Escape") { if (aberto) { e.preventDefault(); e.stopPropagation(); setAberto(false); } }
          }} />
        {(texto || value) && (
          <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-ink" aria-label="Limpar cliente"
            onClick={() => { setTexto(""); onChange(""); setAberto(true); inputRef.current?.focus(); }}>
            <X size={14} aria-hidden />
          </button>
        )}
      </div>
      {aberto && (
        <ul id={listId} role="listbox" aria-label="Clientes" className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-xl border border-line bg-sheet py-1 text-sm shadow-[var(--shadow-pop)]">
          {filtrados.map((c, i) => (
            <li key={c.id} id={optId(i)} role="option" aria-selected={c.id === value}
              className={`cursor-pointer px-3 py-1.5 ${i === ativo ? "bg-sunken" : ""} ${c.id === value ? "font-semibold" : ""}`}
              onMouseDown={(e) => { e.preventDefault(); escolher(c); }} onMouseEnter={() => setAtivo(i)}>
              {c.name}
            </li>
          ))}
          {!filtrados.length && <li className="px-3 py-1.5 text-muted">Nenhum cliente com esse nome.</li>}
        </ul>
      )}
      {error && <span role="alert" className="mt-1 block text-small text-danger">{error}</span>}
    </div>
  );
}
