import Link from "@/components/link";

/** Abas da Ajuda: a central (artigos, assistente, novidades) e a caixa de conversas com o suporte. */
export function AjudaAbas({ atual, naoVistas = 0 }: { atual: "central" | "conversas"; naoVistas?: number }) {
  const abas = [
    ["central", "Central de ajuda", "/app/ajuda"],
    ["conversas", "Conversas com o suporte", "/app/ajuda/suporte"],
  ] as const;
  return (
    <nav className="mb-6 inline-flex max-w-full gap-1 overflow-x-auto rounded-full border border-line bg-sunken/70 p-1" data-abas="pilula" aria-label="Áreas da ajuda">
      {abas.map(([k, l, h]) => (
        <Link key={k} href={h} aria-current={atual === k ? "page" : undefined}
          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${atual === k ? "bg-sheet text-ink shadow-sheet ring-1 ring-line" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>
          {l}
          {k === "conversas" && naoVistas > 0 && (
            <span className="rounded-full bg-brand px-1.5 font-mono text-[0.6875rem] leading-4 tabular-nums text-on-brand">
              {naoVistas}<span className="sr-only"> {naoVistas === 1 ? "resposta não vista" : "respostas não vistas"}</span>
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}
