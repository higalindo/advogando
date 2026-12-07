"use client";
import { useEffect } from "react";
import Link from "@/components/link";
import { RotateCcw, Sun } from "lucide-react";
import { Lupa } from "@/components/illustrations";

/**
 * Erro inesperado no app fora das telas do shell (ex.: o próprio menu lateral não carregou, ou o onboarding).
 * Segue o tema escolhido no aparelho (claro ou escuro) e leva para o Hoje, nunca para o site público.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  // Se o shell falhou antes de aplicar o tema, aplica aqui (mesma regra do script do layout do app).
  useEffect(() => {
    try {
      const t = localStorage.getItem("adv-theme");
      if (t === "dark" || (!t && matchMedia("(prefers-color-scheme: dark)").matches)) document.documentElement.classList.add("dark");
    } catch { /* sem localStorage */ }
  }, []);
  return (
    <main id="conteudo" className="flex min-h-dvh w-full flex-col items-center justify-center bg-canvas px-4 py-16 text-center">
      <section role="alert" aria-labelledby="erro-app-titulo" className="mx-auto flex max-w-xl flex-col items-center">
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
    </main>
  );
}
