"use client";
import Link from "@/components/link";
import { useEffect, useId, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { searchArticles } from "@/lib/help-articles";

/** Busca instantânea na base de conhecimento; os resultados levam à âncora do artigo. */
export function KbSearch() {
  const [q, setQ] = useState("");
  const id = useId();
  const hits = useMemo(() => searchArticles(q, 6), [q]);
  const term = q.trim();
  return (
    <div className="card p-5" role="search">
      <label htmlFor={id} className="mb-2 block text-overline text-ink-2">Buscar na ajuda</label>
      <div className="relative">
        <Search size={18} strokeWidth={1.5} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
        <input id={id} type="search" className="input rounded-full bg-canvas pl-10" placeholder="Ex.: recesso, prazo em dobro, feriado, celular"
          value={q} onChange={(e) => setQ(e.target.value)} aria-describedby={`${id}-st`} autoComplete="off" />
      </div>
      <p id={`${id}-st`} className="sr-only" aria-live="polite">
        {term.length >= 2 ? (hits.length ? `${hits.length} artigos encontrados.` : "Nenhum artigo encontrado.") : ""}
      </p>
      {term.length >= 2 && (
        hits.length ? (
          <ul className="mt-3 divide-y divide-line">
            {hits.map((a) => (
              <li key={a.id}>
                <Link href={`#${a.id}`} className="-mx-2 block rounded-lg px-2 py-2.5 transition-quick hover:bg-sunken/60" onClick={() => {
                  const el = document.getElementById(a.id);
                  if (el instanceof HTMLDetailsElement) el.open = true;
                }}>
                  <span className="text-sm font-semibold text-ink">{a.title}</span>
                  <span className="block text-small font-normal text-muted">{a.summary}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted">
            Nada sobre “{term}”. <Link href={`/app/ajuda/suporte?novo=1&assunto=${encodeURIComponent(term.slice(0, 100))}`} className="btn-link">Perguntar ao suporte</Link>
          </p>
        )
      )}
    </div>
  );
}

/** Abre o artigo quando a página carrega com #âncora (vindo do Ctrl K ou de um link). */
export function OpenFromHash() {
  useEffect(() => {
    const open = () => {
      let h = "";
      try { h = decodeURIComponent(window.location.hash.slice(1)); } catch { /* ok */ }
      const el = h ? document.getElementById(h) : null;
      if (el instanceof HTMLDetailsElement) { el.open = true; el.scrollIntoView({ block: "start" }); el.querySelector("summary")?.focus(); }
    };
    const t = setTimeout(open, 50);
    window.addEventListener("hashchange", open);
    return () => { clearTimeout(t); window.removeEventListener("hashchange", open); };
  }, []);
  return null;
}
