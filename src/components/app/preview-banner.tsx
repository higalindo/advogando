"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Eye } from "lucide-react";
import { sairDaVisualizacao } from "@/app/app/_actions/visualizacao";

/**
 * Faixa fixa enquanto um(a) sócio(a) vê o app como outra função (Escritório › Funções).
 * Montada pelo layout do app quando requireOffice devolve `preview`.
 */
export function PreviewBanner({ name, expiresAt }: { name: string; expiresAt: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const ate = new Date(expiresAt).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

  // Ao vencer (30 min), recarrega: o servidor já ignora o cookie vencido.
  useEffect(() => {
    const ms = new Date(expiresAt).getTime() - Date.now();
    if (!Number.isFinite(ms)) return;
    const t = setTimeout(() => router.refresh(), Math.max(1_000, ms + 1_000));
    return () => clearTimeout(t);
  }, [expiresAt, router]);

  // O espaço para a faixa fixa não cobrir o último conteúdo fica no layout do app (pb-16 na coluna do conteúdo, que estica
  // até a altura mínima da tela e conta o padding dentro dela). O antigo padding-bottom no body somava 4rem à página inteira e deixava
  // rolar além do fim mesmo em telas curtas.

  const sair = () => start(async () => {
    setErro(null);
    const r = await sairDaVisualizacao();
    if (!r.ok) { setErro(r.error); return; }
    router.push("/app/escritorio?parte=funcoes");
    router.refresh();
  });

  return (
    <>
      <div role="region" aria-label="Visualização como função"
        className="fixed inset-x-0 bottom-0 z-50 border-t border-info/40 bg-info-50 px-4 py-2.5 text-sm text-ink shadow-overlay">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1">
          <Eye size={16} className="shrink-0 text-info" aria-hidden />
          <p className="min-w-0 flex-1">
            <strong>Visualizando como {name}</strong>
            <span className="text-ink-2"> · nada é salvo enquanto isso · termina às {ate}</span>
          </p>
          {erro && <span role="alert" className="text-small text-danger">{erro}</span>}
          <button type="button" className="btn-primary px-3 py-1.5 text-small" onClick={sair} disabled={pending}>
            {pending ? "Saindo…" : "Sair da visualização"}
          </button>
        </div>
      </div>
    </>
  );
}
