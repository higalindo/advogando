"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronsUpDown, X } from "lucide-react";
import { normalizeBusca } from "@/lib/doc";
import { buscaValida } from "@/components/app/busca-regras";
import { buscarProcessosAction, processoPorIdAction } from "./buscar-processos";

/**
 * Processo para escolher: `label` é o texto curto (número · cliente, como antes); `partes` ("Fulano x Beltrano e outros")
 * e `numero` aparecem em duas linhas na lista. `busca` junta número, cliente e partes para filtrar.
 */
export type ProcessoOpcao = { id: string; label: string; tribunal?: string | null; numero?: string | null; partes?: string | null; busca?: string | null };

const MAX = 60;
/** A lista recebida já tem isso ou mais: não precisa pedir os recentes ao servidor. */
const RECENTES = 20;

/** Processos que já vieram da busca no servidor nesta aba (para achar o escolhido e o tribunal dele). */
const conhecidos = new Map<string, ProcessoOpcao>();
const lembrar = (itens: ProcessoOpcao[]) => { for (const p of itens) conhecidos.set(p.id, p); };

/** Acha o processo na lista recebida ou entre os que vieram da busca no servidor. */
export function acharProcesso(lista: ProcessoOpcao[], id: string | null | undefined): ProcessoOpcao | null {
  if (!id) return null;
  return lista.find((p) => p.id === id) ?? conhecidos.get(id) ?? null;
}

/**
 * Combobox de processo com busca: digite parte, cliente ou número; setas andam, Enter escolhe, Esc fecha a lista.
 * Grava o id num campo oculto (`name`) para o FormData.
 * `buscarNoServidor` (padrão): além da lista recebida, busca em todos os processos do escritório no servidor
 * e, ao abrir sem texto, mostra os mais recentes. Assim a tela não precisa mandar centenas de processos.
 */
export function ProcessoCombobox({ processos, value, onChange, name = "process_id", id, label, obrigatorio = false, placeholderVazio = "Sem processo", error, describedBy, buscarNoServidor = true }: {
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
  buscarNoServidor?: boolean;
}) {
  const auto = useId();
  const inputId = id ?? `${auto}-proc`;
  const listId = `${inputId}-lista`;
  // Mais recentes do escritório (busca vazia no servidor), pedidos na primeira vez que a lista abre.
  const [recentes, setRecentes] = useState<ProcessoOpcao[] | null>(null);
  // Resposta do servidor para o texto `q` (normalizado).
  const [remotos, setRemotos] = useState<{ q: string; itens: ProcessoOpcao[] }>({ q: "", itens: [] });
  const todas = useMemo(() => {
    if (!recentes?.length) return processos;
    const ids = new Set(processos.map((p) => p.id));
    return [...processos, ...recentes.filter((p) => !ids.has(p.id))];
  }, [processos, recentes]);
  // Escolhido fora da lista recebida (ex.: processo antigo de um compromisso aberto na gaveta): vem do servidor pelo id.
  const [porId, setPorId] = useState<ProcessoOpcao | null>(null);
  const tentados = useRef(new Set<string>());
  const escolhido = acharProcesso(todas, value) ?? (porId?.id === value ? porId : null);
  const titulo = (p: ProcessoOpcao) => p.partes || p.label;
  const [texto, setTexto] = useState(escolhido ? titulo(escolhido) : "");
  const [aberto, setAberto] = useState(false);
  // -1 = nada destacado: Enter sem mexer na lista envia o formulário em vez de trocar o processo.
  const [ativo, setAtivo] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  // Valor trocado de fora (rascunho, "Começar de novo"): o texto acompanha.
  const [ultimo, setUltimo] = useState(value);
  if (ultimo !== value) { setUltimo(value); setTexto(escolhido ? titulo(escolhido) : ""); }

  const consulta = normalizeBusca(texto).trim();
  const mostrandoEscolhido = !!escolhido && texto === titulo(escolhido);
  // Texto que pede busca no servidor, e se a resposta para ele ainda não chegou.
  const buscaRemota = buscarNoServidor && !!consulta && !mostrandoEscolhido && buscaValida(texto.trim());
  const buscando = buscaRemota && remotos.q !== consulta;

  const indice = useMemo(() => todas.map((p) => ({ p, n: normalizeBusca(`${p.busca ?? ""} ${p.label} ${p.partes ?? ""} ${p.numero ?? ""}`), d: `${p.numero ?? ""}${p.label}`.replace(/\D/g, "") })), [todas]);
  const filtrados = useMemo(() => {
    if (!consulta || mostrandoEscolhido) return todas.slice(0, MAX);
    const palavras = consulta.split(/\s+/);
    const dig = consulta.replace(/\D/g, "");
    const locais = indice.filter(({ n, d }) => palavras.every((w) => n.includes(w)) || (dig.length >= 4 && d.includes(dig))).map(({ p }) => p);
    if (remotos.q !== consulta || !remotos.itens.length) return locais.slice(0, MAX);
    const ids = new Set(locais.map((p) => p.id));
    return [...locais, ...remotos.itens.filter((p) => !ids.has(p.id))].slice(0, MAX);
  }, [consulta, mostrandoEscolhido, todas, indice, remotos]);

  useEffect(() => {
    if (!buscarNoServidor || !value || escolhido || tentados.current.has(value)) return;
    tentados.current.add(value);
    let vivo = true;
    processoPorIdAction(value)
      .then((p) => {
        if (!vivo || !p) return;
        lembrar([p]);
        setPorId(p);
        setTexto((t) => t || p.partes || p.label);
      })
      .catch(() => {});
    return () => { vivo = false; };
  }, [buscarNoServidor, value, escolhido]);

  // Recentes: uma vez, ao abrir a lista pela primeira vez.
  useEffect(() => {
    if (!buscarNoServidor || !aberto || recentes !== null || processos.length >= RECENTES) return;
    let vivo = true;
    buscarProcessosAction("")
      .then((itens) => { if (vivo) { lembrar(itens); setRecentes(itens); } })
      .catch(() => { if (vivo) setRecentes([]); });
    return () => { vivo = false; };
  }, [buscarNoServidor, aberto, recentes, processos.length]);

  // Busca no servidor enquanto digita (espera 250 ms parado; resposta antiga é ignorada).
  useEffect(() => {
    if (!buscaRemota || !aberto || remotos.q === consulta) return;
    let vivo = true;
    const termo = texto.trim();
    const t = setTimeout(() => {
      buscarProcessosAction(termo)
        .catch(() => [] as ProcessoOpcao[])
        .then((itens) => {
          if (!vivo) return;
          lembrar(itens);
          setRemotos({ q: consulta, itens });
        });
    }, 250);
    return () => { vivo = false; clearTimeout(t); };
  }, [buscaRemota, aberto, consulta, texto, remotos.q]);

  const escolher = (p: ProcessoOpcao | null) => {
    onChange(p?.id ?? "");
    setUltimo(p?.id ?? "");
    setTexto(p ? titulo(p) : "");
    setAberto(false);
  };
  const optId = (i: number) => `${listId}-${i}`;
  // A opção "sem processo" só existe quando o campo é opcional.
  const opcoes: (ProcessoOpcao | null)[] = obrigatorio ? filtrados : [null, ...filtrados];
  const semLista = !buscarNoServidor && !processos.length;

  return (
    <div className="relative">
      <label className="label" htmlFor={inputId}>{label}</label>
      <input type="hidden" name={name} value={value} />
      <div className="relative">
        <input ref={inputRef} id={inputId} className={`input pr-14${error ? " border-danger" : ""}`} role="combobox" autoComplete="off"
          aria-expanded={aberto} aria-controls={listId} aria-autocomplete="list" aria-required={obrigatorio || undefined}
          aria-activedescendant={aberto && ativo >= 0 && opcoes[ativo] !== undefined ? optId(ativo) : undefined}
          aria-invalid={error ? true : undefined} aria-describedby={describedBy} aria-busy={buscando || undefined}
          placeholder={semLista ? "Nenhum processo cadastrado" : obrigatorio ? "Escolha o processo" : placeholderVazio}
          value={texto} disabled={semLista}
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
          <button type="button" className="absolute right-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded text-muted hover:text-ink" aria-label="Tirar o processo"
            onClick={() => { escolher(null); setAberto(true); inputRef.current?.focus(); }}>
            <X size={14} aria-hidden />
          </button>
        ) : (
          <ChevronsUpDown size={14} aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
        )}
      </div>
      {escolhido?.partes && <p className="mt-1 truncate font-mono text-caption text-muted">{escolhido.numero ?? escolhido.label}</p>}
      {aberto && !semLista && (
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
          {buscando && <li className="px-3 py-1.5 text-caption text-muted">Buscando em todos os processos…</li>}
          {!filtrados.length && !buscando && (
            <li className="px-3 py-1.5 text-muted">
              {!consulta || mostrandoEscolhido
                ? (buscarNoServidor && recentes === null && !processos.length ? "Carregando…" : "Nenhum processo cadastrado.")
                : buscarNoServidor && !buscaValida(texto.trim()) ? "Digite ao menos 2 letras ou 4 números."
                  : "Nenhum processo encontrado com esse texto."}
            </li>
          )}
          {filtrados.length >= MAX && <li className="px-3 py-1.5 text-caption text-muted">Mostrando os primeiros {MAX}. Digite mais para achar outro.</li>}
          {!consulta && buscarNoServidor && filtrados.length > 0 && <li className="px-3 py-1.5 text-caption text-muted">Os mais recentes. Digite número, parte ou cliente para achar qualquer outro.</li>}
        </ul>
      )}
      {error && <span role="alert" className="mt-1 block text-small text-danger">{error}</span>}
    </div>
  );
}
