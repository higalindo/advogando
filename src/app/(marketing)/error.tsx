"use client";
import { useEffect } from "react";
import Link from "next/link";
import { SITE } from "@/lib/site";

/** Erro inesperado numa página pública: mantém header/footer (vêm do layout) e oferece saídas. */
export default function MarketingError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="mx-auto max-w-2xl px-4 py-24 text-center">
      <p className="eyebrow">Algo deu errado</p>
      <h1 className="mt-3 font-display text-5xl">Não conseguimos carregar esta página</h1>
      <p className="mt-4 text-lg text-ink-2">Pode ter sido uma falha momentânea. Tente de novo; se continuar, escreva para {SITE.email}.</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <button type="button" onClick={reset} className="btn-primary px-6 py-3">Tentar de novo</button>
        <Link href="/" className="btn-ghost px-6 py-3">Ir para o início</Link>
      </div>
      {error.digest && <p className="mt-6 text-xs text-muted">Código do erro: {error.digest}</p>}
    </div>
  );
}
