"use client";
import { useEffect } from "react";
import Link from "@/components/link";
import { RotateCcw, Sun } from "lucide-react";
import { Lupa } from "@/components/illustrations";

/**
 * Erro inesperado numa tela do app (Agenda, Hoje, Processos…). Fica dentro do shell: o menu lateral
 * continua ali e as cores seguem o tema (claro ou escuro). "Tentar de novo" refaz a tela; "Ir para Hoje" sai dela.
 */
export default function AppShellError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <section role="alert" aria-labelledby="erro-app-titulo" className="mx-auto flex max-w-xl flex-col items-center px-4 py-16 text-center">
      <Lupa size={120} className="mx-auto text-ink-2" />
      <p className="mt-6 text-overline text-muted">Algo deu errado</p>
      <h1 id="erro-app-titulo" className="mt-3 text-title-1 text-balance text-ink">Não conseguimos abrir esta tela</h1>
      <p className="mt-3 text-body text-ink-2">Pode ter sido uma falha momentânea. Nada do que você já salvou se perdeu. Tente de novo em alguns segundos.</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <button type="button" onClick={reset} className="btn-primary"><RotateCcw size={16} aria-hidden />Tentar de novo</button>
        <Link href="/app/hoje" className="btn-ghost"><Sun size={16} aria-hidden />Ir para Hoje</Link>
      </div>
      {error.digest && <p className="mt-6 text-caption text-muted">Código do erro: <span className="mono">{error.digest}</span></p>}
    </section>
  );
}
