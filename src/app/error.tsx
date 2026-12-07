"use client";
import { useEffect } from "react";
import Link from "@/components/link";
import { Lupa } from "@/components/illustrations";

/** Erro inesperado fora do site público e do app (que têm telas próprias). Fica fora do índice. */
export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <main className="force-light mx-auto flex min-h-dvh max-w-xl flex-col items-center justify-center px-4 text-center">
      <meta name="robots" content="noindex" />
      <Lupa size={140} className="mx-auto text-ink-2" />
      <p className="overline-rule mt-6 justify-center text-overline text-muted">Algo deu errado</p>
      <h1 className="mt-5 font-display text-[2.25rem] leading-[1.06] font-semibold tracking-[-0.03em] text-balance text-ink sm:text-[2.75rem]">Não conseguimos abrir esta página</h1>
      <p className="mt-4 text-body text-ink-2">Pode ter sido uma falha momentânea. Tente de novo em alguns segundos.</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <button type="button" onClick={reset} className="btn-primary px-5 py-3">Tentar de novo</button>
        <Link href="/" className="btn-ghost px-5 py-3">Ir para o início</Link>
      </div>
      {error.digest && <p className="mt-6 text-caption text-muted">Código do erro: <span className="mono">{error.digest}</span></p>}
    </main>
  );
}
