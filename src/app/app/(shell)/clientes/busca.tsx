"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { useRouter } from "@/lib/nav-painel";
import { Search, X } from "lucide-react";

/**
 * Busca da lista de clientes: filtra enquanto digita (espera 300 ms e troca a URL, sem empilhar histórico),
 * com X para apagar. Enter busca na hora. Sem JavaScript, o formulário GET continua funcionando.
 */
export function BuscaClientes({ q, filtro }: { q: string; filtro: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [valor, setValor] = useState(q);
  const [pending, start] = useTransition();
  const ultimo = useRef(q);
  const input = useRef<HTMLInputElement>(null);

  // Mudança vinda de fora (link "Limpar busca", voltar do navegador): acompanha a URL.
  useEffect(() => {
    if (q !== ultimo.current) { ultimo.current = q; setValor(q); }
  }, [q]);

  const ir = (texto: string) => {
    const t = texto.trim().slice(0, 60);
    if (t === ultimo.current) return;
    ultimo.current = t;
    const u = new URLSearchParams();
    if (t) u.set("q", t);
    if (filtro !== "todos") u.set("f", filtro);
    const s = u.toString();
    start(() => router.replace(`${pathname}${s ? `?${s}` : ""}`, { scroll: false }));
  };

  useEffect(() => {
    const t = setTimeout(() => ir(valor), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valor]);

  return (
    <form className="card mb-3 flex flex-wrap items-center gap-2 p-3.5" action="/clientes" role="search" aria-busy={pending || undefined}
      onSubmit={(e) => { e.preventDefault(); ir(valor); }}>
      <div className="relative w-96 max-w-full">
        <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input ref={input} name="q" type="search" value={valor} onChange={(e) => setValor(e.target.value)}
          className="input w-full pl-9 pr-9 max-sm:pr-10 [&::-webkit-search-cancel-button]:hidden" placeholder="Nome, CPF/CNPJ, telefone ou e-mail" aria-label="Buscar cliente"
          onKeyDown={(e) => { if (e.key === "Escape" && valor) { e.preventDefault(); setValor(""); } }} />
        {valor && (
          <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted hover:bg-sunken hover:text-ink max-sm:right-0 max-sm:grid max-sm:size-10 max-sm:place-items-center max-sm:p-0" aria-label="Apagar texto da busca"
            onClick={() => { setValor(""); ir(""); input.current?.focus(); }}>
            <X size={15} aria-hidden />
          </button>
        )}
      </div>
      {filtro !== "todos" && <input type="hidden" name="f" value={filtro} />}
      <noscript><button className="btn-ghost">Buscar</button></noscript>
      {pending && <span role="status" className="text-small text-muted">Buscando…</span>}
    </form>
  );
}
