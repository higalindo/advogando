"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Search, X } from "lucide-react";

/** O termo tem ao menos uma letra ou número? (o mesmo critério de lerFiltros em _lib/lista.ts) */
const temLetraOuNumero = (s: string) => /[\p{L}\p{N}]/u.test(s);

/**
 * Busca instantânea da caixa (item 64): título, ato, órgão, texto e número do processo.
 * Atualiza a URL 300 ms depois de parar de digitar (mantém os outros filtros, volta para a página 1).
 */
export function PubSearch({ inicial, params }: { inicial: string; params: Record<string, string> }) {
  const router = useRouter();
  const [v, setV] = useState(inicial);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ultimo = useRef(inicial);
  const inputRef = useRef<HTMLInputElement>(null);

  // Navegação externa (limpar filtros, voltar) muda o termo: acompanha se o campo não estiver em uso
  useEffect(() => {
    if (document.activeElement !== inputRef.current) { setV(inicial); ultimo.current = inicial; }
  }, [inicial]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  // Texto digitado antes da hidratação: o React reporia o valor inicial e a busca se perderia.
  // Ao montar, se o campo já tem outro texto, assume esse texto e aplica a busca.
  useEffect(() => {
    const atual = inputRef.current?.value ?? "";
    if (atual !== inicial) {
      setV(atual);
      timer.current = setTimeout(() => aplicar(atual), 300);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const aplicar = (termo: string) => {
    // Só sinais (ex.: "%%", "---"): não há o que buscar; vale como busca vazia (o aviso abaixo explica).
    const t = temLetraOuNumero(termo) ? termo.trim() : "";
    if (t === ultimo.current) return;
    ultimo.current = t;
    const sp = new URLSearchParams(params);
    sp.delete("p");
    if (t) sp.set("q", t); else sp.delete("q");
    const qs = sp.toString();
    start(() => router.replace(`/app/publicacoes${qs ? `?${qs}` : ""}`, { scroll: false }));
  };

  const semTermo = !!v.trim() && !temLetraOuNumero(v);

  return (
    <>
    {/* action/name/hidden: antes da hidratação, Enter faz a busca pelo envio normal do formulário (GET). */}
    <form role="search" className="relative" action="/app/publicacoes" onSubmit={(e) => { e.preventDefault(); if (timer.current) clearTimeout(timer.current); aplicar(inputRef.current?.value ?? v); }}>
      {Object.entries(params).filter(([k]) => k !== "q" && k !== "p").map(([k, val]) => <input key={k} type="hidden" name={k} value={val} />)}
      <label htmlFor="pub-busca" className="sr-only">Buscar publicações</label>
      <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <input id="pub-busca" ref={inputRef} type="search" name="q" autoComplete="off" value={v} maxLength={80}
        className="input pl-9 pr-9" placeholder="Buscar por número, parte, título ou palavra  ( / )"
        aria-describedby={semTermo ? "pub-busca-dica pub-busca-aviso" : "pub-busca-dica"}
        onChange={(e) => {
          const nv = e.target.value;
          setV(nv);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => aplicar(nv), 300);
        }}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); if (v) { setV(""); aplicar(""); } else inputRef.current?.blur(); } }} />
      <span id="pub-busca-dica" className="sr-only">Os resultados aparecem enquanto você digita.</span>
      {v && (
        <button type="button" aria-label="Limpar busca" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted hover:bg-sunken"
          onClick={() => { setV(""); aplicar(""); inputRef.current?.focus(); }}>
          <X size={14} />
        </button>
      )}
      {pending && <span className="sr-only" role="status">Buscando…</span>}
    </form>
    {/* Fora do form: dentro dele, o aviso tiraria os ícones (top-1/2) do centro do campo.
        A região role=status fica sempre no DOM (só o texto muda), para o leitor de tela anunciar o aviso. */}
    <p id="pub-busca-aviso" role="status" className={semTermo ? "mt-1 text-caption text-muted" : "sr-only"}>{semTermo ? "Digite letras ou números para buscar." : ""}</p>
    </>
  );
}
