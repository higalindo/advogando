/**
 * Histórico de movimentação na gaveta do Board (lido de activity_log).
 * A lista de ações precisa bater com a política "atividade: membros leem o histórico do board"
 * da migração 20261206000005_board.sql: membros leem só estas ações; sócios leem tudo.
 */
export const ACOES_HISTORICO = [
  "task.created", "task.updated", "task.moved", "task.archived", "task.restored",
  "deadline.manual", "deadline.confirmed", "deadline.etapa", "deadline.done", "deadline.assigned",
  "deadline.conferencia_ok", "deadline.conferencia_devolvida", "deadline.conferido", "deadline.conferido_desfeito", "deadline.recalculated",
  "process.etapa", "process.area",
];

export type HistoricoItem = { id: string; quando: string; quem: string; texto: string };

const FMT = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });

export function Historico({ itens }: { itens: HistoricoItem[] }) {
  return (
    <section className="mt-8 border-t border-line pt-4" aria-labelledby="hist-titulo">
      <h3 id="hist-titulo" className="eyebrow mb-2">Histórico</h3>
      {itens.length === 0 ? (
        <p className="text-sm text-muted">Nenhuma movimentação registrada ainda.</p>
      ) : (
        <ol className="space-y-2">
          {itens.map((h) => {
            const d = new Date(h.quando);
            return (
              <li key={h.id} className="text-sm">
                <time dateTime={h.quando} className="text-data mr-2 text-muted">{Number.isNaN(d.getTime()) ? "" : FMT.format(d)}</time>
                <span className="font-semibold">{h.quem}</span> {h.texto}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
