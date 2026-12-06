"use client";
import { useId, useMemo, useRef, useState } from "react";
import { ChevronsUpDown, X } from "lucide-react";
import { normalizeBusca } from "@/lib/doc";

/**
 * Processo para escolher: `label` é o texto curto (número · cliente, como antes); `partes` ("Fulano x Beltrano e outros")
 * e `numero` aparecem em duas linhas na lista. `busca` junta número, cliente e partes para filtrar.
 */
export type ProcessoOpcao = { id: string; label: string; tribunal?: string | null; numero?: string | null; partes?: string | null; busca?: string | null };

const MAX = 60;

/**
 * Combobox de processo com busca: digite parte, cliente ou número; setas andam, Enter escolhe, Esc fecha a lista.
 * Grava o id num campo oculto (`name`) para o FormData.
 */
export function ProcessoCombobox({ processos, value, onChange, name = "process_id", id, label, obrigatorio = false, placeholderVazio = "Sem processo", error, describedBy }: {
  processos: ProcessoOpcao[];
  value: string;
  onChange: (id: string) => void;
  name?: string;
  id?: string;
  label: string;
  obrigatorio?: boolean;
  /** texto quando nada está escolhido e a lista está fechada */
  placeholderVazio?: string;
  error?: string;
  describedBy?: string;
}) {
  const auto = useId();
  const inputId = id ?? `${auto}-proc`;
  const listId = `${inputId}-lista`;
  const escolhido = processos.find((p) => p.id === value) ?? null;
  const titulo = (p: ProcessoOpcao) => p.partes || p.label;
  const [texto, setTexto] = useState(escolhido ? titulo(escolhido) : "");
  const [aberto, setAberto] = useState(false);
  // -1 = nada destacado: Enter sem mexer na lista envia o formulário em vez de trocar o processo.
  const [ativo, setAtivo] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  // Valor trocado de fora (rascunho, "Começar de novo"): o texto acompanha.
  const [ultimo, setUltimo] = useState(value);
  if (ultimo !== value) { setUltimo(value); setTexto(escolhido ? titulo(escolhido) : ""); }

  const indice = useMemo(() => processos.map((p) => ({ p, n: normalizeBusca(`${p.busca ?? ""} ${p.label} ${p.partes ?? ""} ${p.numero ?? ""}`), d: `${p.numero ?? ""}${p.label}`.replace(/\D/g, "") })), [processos]);
  const filtrados = useMemo(() => {
    const q = normalizeBusca(texto).trim();
    if (!q || (escolhido && texto === titulo(escolhido))) return processos.slice(0, MAX);
    const palavras = q.split(/\s+/);
    const dig = q.replace(/\D/g, "");
    return indice.filter(({ n, d }) => palavras.every((w) => n.includes(w)) || (dig.length >= 4 && d.includes(dig))).slice(0, MAX).map(({ p }) => p);
  }, [texto, processos, indice, escolhido]);

  const escolher = (p: ProcessoOpcao | null) => {
    onChange(p?.id ?? "");
    setUltimo(p?.id ?? "");
    setTexto(p ? titulo(p) : "");
    setAberto(false);
  };
  const optId = (i: number) => `${listId}-${i}`;
  // A opção "sem processo" só existe quando o campo é opcional.
  const opcoes: (ProcessoOpcao | null)[] = obrigatorio ? filtrados : [null, ...filtrados];

  return (
    <div className="relative">
      <label className="label" htmlFor={inputId}>{label}</label>
      <input type="hidden" name={name} value={value} />
      <div className="relative">
        <input ref={inputRef} id={inputId} className={`input pr-14${error ? " border-danger" : ""}`} role="combobox" autoComplete="off"
          aria-expanded={aberto} aria-controls={listId} aria-autocomplete="list" aria-required={obrigatorio || undefined}
          aria-activedescendant={aberto && ativo >= 0 && opcoes[ativo] !== undefined ? optId(ativo) : undefined}
          aria-invalid={error ? true : undefined} aria-describedby={describedBy}
          placeholder={processos.length ? (obrigatorio ? "Escolha o processo" : placeholderVazio) : "Nenhum processo cadastrado"}
          value={texto} disabled={!processos.length}
          onChange={(e) => { setTexto(e.target.value); setAberto(true); setAtivo(0); if (value) { onChange(""); setUltimo(""); } }}
          onFocus={() => { setAberto(true); setAtivo(-1); }}
          onBlur={() => setTimeout(() => { setAberto(false); if (!value) setTexto(""); }, 150)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setAberto(true); setAtivo((a) => Math.min(a + 1, Math.max(0, opcoes.length - 1))); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setAtivo((a) => Math.max(0, a - 1)); }
            else if (e.key === "Enter") { if (aberto && ativo >= 0 && opcoes[ativo] !== undefined) { e.preventDefault(); escolher(opcoes[ativo]); } }
            else if (e.key === "Escape") { if (aberto) { e.preventDefault(); e.stopPropagation(); setAberto(false); } }
          }} />
        {value ? (
          <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-ink" aria-label="Tirar o processo"
            onClick={() => { escolher(null); setAberto(true); inputRef.current?.focus(); }}>
            <X size={14} aria-hidden />
          </button>
        ) : (
          <ChevronsUpDown size={14} aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
        )}
      </div>
      {escolhido?.partes && <p className="mt-1 truncate font-mono text-caption text-muted">{escolhido.numero ?? escolhido.label}</p>}
      {aberto && processos.length > 0 && (
        <ul id={listId} role="listbox" aria-label="Processos" className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-line bg-sheet py-1 text-small shadow-overlay">
          {opcoes.map((p, i) => (
            <li key={p?.id ?? "nenhum"} id={optId(i)} role="option" aria-selected={(p?.id ?? "") === value}
              className={`cursor-pointer px-3 py-1.5 ${i === ativo ? "bg-sunken" : ""}`}
              onMouseDown={(e) => { e.preventDefault(); escolher(p); }} onMouseEnter={() => setAtivo(i)}>
              {p ? (
                <>
                  <span className={`block truncate text-ink ${p.id === value ? "font-semibold" : ""}`}>{titulo(p)}</span>
                  {(p.partes ? p.numero ?? p.label : null) && <span className="block truncate font-mono text-caption text-muted">{p.numero ?? p.label}</span>}
                </>
              ) : <span className="text-muted">{placeholderVazio}</span>}
            </li>
          ))}
          {!filtrados.length && <li className="px-3 py-1.5 text-muted">Nenhum processo encontrado com esse texto.</li>}
          {filtrados.length >= MAX && <li className="px-3 py-1.5 text-caption text-muted">Mostrando os primeiros {MAX}. Digite mais para achar outro.</li>}
        </ul>
      )}
      {error && <span role="alert" className="mt-1 block text-small text-danger">{error}</span>}
    </div>
  );
}
