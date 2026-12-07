import Link from "@/components/link";
import { Flag, Tag, UserRound, Workflow } from "lucide-react";
import type { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { descreverAcoes, lerAcoes } from "@/lib/regras-caixa";

type Ctx = Awaited<ReturnType<typeof requireOffice>>;

/** Colunas da migração 20261215000200_1 (vêm no select "*" do detalhe; ausentes sem a migração). */
type PubRegras = { id: string; assigned_to?: string | null; assigned_rule_id?: string | null; inbox_labels?: unknown; urgent?: boolean | null };
type Hit = { rule_id: string | null; rule_name: string; actions: unknown; origem: string; created_at: string; reopened_at: string | null };

const ORIGEM: Record<string, string> = { entrada: "ao chegar", leitura: "depois da leitura", pendentes: "ao aplicar às pendentes" };
const minusculaInicial = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const quando = (ts: string) =>
  new Date(ts).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Regras da caixa na publicação (feature 2.2): urgente, etiquetas, responsável e o histórico
 * "Atribuída pela regra X". Some quando nada disso existe (ou sem a migração).
 */
export async function OrigemRegras({ ctx, pub, nomeDe }: { ctx: Ctx; pub: PubRegras; nomeDe: (uid?: string | null) => string | null }) {
  const etiquetas = Array.isArray(pub.inbox_labels) ? (pub.inbox_labels as unknown[]).filter((x): x is string => typeof x === "string") : [];
  const urgente = pub.urgent === true;
  const responsavel = pub.assigned_to ? nomeDe(pub.assigned_to) ?? "Pessoa que saiu da equipe" : null;

  let hits: Hit[] = [];
  const { data, error } = await ctx.supabase.from("publication_rule_hits")
    .select("rule_id, rule_name, actions, origem, created_at, reopened_at")
    .eq("office_id", ctx.office.id).eq("publication_id", pub.id).order("created_at", { ascending: true }).limit(20);
  if (!error) hits = (data ?? []) as Hit[];

  if (!etiquetas.length && !urgente && !responsavel && !hits.length) return null;
  const podeConfigurar = await can(ctx, "caixa.regras");
  const regraDoResponsavel = pub.assigned_rule_id ? hits.find((h) => h.rule_id === pub.assigned_rule_id)?.rule_name : null;

  return (
    <section aria-label="Regras da caixa" className="space-y-2 text-small">
      <div className="flex flex-wrap items-center gap-1.5">
        {urgente && <span className="badge border-danger/30 bg-danger-50 text-danger"><Flag size={11} aria-hidden />Urgente</span>}
        {etiquetas.map((e) => <span key={e} className="badge border-line bg-sunken text-ink-2"><Tag size={11} aria-hidden />{e}</span>)}
        {responsavel && (
          <span className="inline-flex items-center gap-1 text-ink-2">
            <UserRound size={13} aria-hidden className="text-muted" />
            Responsável: <strong className="font-semibold text-ink">{responsavel}</strong>
            {regraDoResponsavel && <span className="text-muted">· pela regra “{regraDoResponsavel}”</span>}
          </span>
        )}
      </div>
      {hits.length > 0 && (
        <details className="group">
          <summary className="inline-flex cursor-pointer items-center gap-1 text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
            <Workflow size={13} aria-hidden />
            {hits.length === 1
              ? `${lerAcoes(hits[0].actions).responsavel ? "Atribuída" : "Marcada"} pela regra “${hits[0].rule_name}”`
              : `${hits.length} regras da caixa mexeram nesta publicação`}
          </summary>
          <ul className="mt-1.5 space-y-1 border-l border-line pl-3">
            {hits.map((h, i) => (
              <li key={`${h.rule_id ?? "x"}-${i}`} className="text-ink-2">
                <span className="text-ink">Regra “{h.rule_name}”</span>{h.rule_id ? "" : " (excluída)"}: {minusculaInicial(descreverAcoes(lerAcoes(h.actions), { pessoa: (id) => nomeDe(id) }))}
                <span className="text-muted"> · {ORIGEM[h.origem] ?? ""}, {quando(h.created_at)}</span>
                {h.reopened_at && <span className="block text-caption text-muted">Voltou para a caixa em {quando(h.reopened_at)}: a leitura achou prazo.</span>}
              </li>
            ))}
          </ul>
          {podeConfigurar && <Link href="/app/escritorio?aba=regras-caixa" className="btn-link mt-1 inline-block text-small">Ver as regras da caixa</Link>}
        </details>
      )}
    </section>
  );
}

