/**
 * Board × Fluxos de trabalho (item 3.2), lado do servidor:
 *  - vinculosDeFluxo: para cada tarefa criada por um fluxo, o prazo de origem (selo no cartão);
 *  - FluxosPendentes: aviso no topo quando um prazo com tarefas de fluxo mudou de data ou foi dispensado.
 * Sem a migração 20261215000500_1, não mostra nada.
 */
import Link from "@/components/link";
import type { createClient } from "@/lib/supabase/server";
import { rotuloCurto } from "@/lib/fluxos";
import { FluxoDecisao } from "./fluxos-pendentes-client";

type SB = Awaited<ReturnType<typeof createClient>>;
export type VinculoFluxo = { rotulo: string; titulo: string; href: string };

const um = <T,>(v: unknown): T | null => (Array.isArray(v) ? (v[0] as T) ?? null : (v as T) ?? null);
const dm = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10).split("-").reverse().slice(0, 2).join("/") : "");

/** Tarefa → prazo de origem do fluxo. Em lotes de 200 ids (limite prático da URL do PostgREST). */
export async function vinculosDeFluxo(sb: SB, officeId: string, taskIds: string[], hrefPrazo: (deadlineId: string) => string): Promise<Map<string, VinculoFluxo>> {
  const out = new Map<string, VinculoFluxo>();
  for (let i = 0; i < taskIds.length; i += 200) {
    const { data, error } = await sb.from("fluxo_tarefas")
      .select("task_id, deadline_id, dias, fluxo_execucoes(modelo_nome), deadlines(title, data_fim)")
      .eq("office_id", officeId).in("task_id", taskIds.slice(i, i + 200));
    if (error) return out; // migração não aplicada ou falha de leitura: cartão sem selo
    for (const r of data ?? []) {
      const ex = um<{ modelo_nome: string }>(r.fluxo_execucoes);
      const dl = um<{ title: string; data_fim: string | null }>(r.deadlines);
      out.set(String(r.task_id), {
        rotulo: `${rotuloCurto(Number(r.dias))} · ${dl?.title ?? "prazo"}${dl?.data_fim ? ` (vence ${dm(dl.data_fim)})` : ""}`,
        titulo: `Criada pelo fluxo "${ex?.modelo_nome ?? "de trabalho"}". Abrir o prazo de origem.`,
        href: hrefPrazo(String(r.deadline_id)),
      });
    }
  }
  return out;
}

/**
 * Prazos que mudaram depois de o fluxo criar as tarefas. Quem pode mexer em tarefas de outras pessoas
 * decide; os demais só veem o aviso.
 */
export async function FluxosPendentes({ sb, officeId, podeDecidir, hrefPrazo }: {
  sb: SB; officeId: string; podeDecidir: boolean; hrefPrazo: (deadlineId: string) => string;
}) {
  const { data, error } = await sb.from("fluxo_execucoes")
    .select("id, deadline_id, modelo_nome, pendente, base_data, ancora, deadlines(title, data_fim, meta_interna, status)")
    .eq("office_id", officeId).not("pendente", "is", null).order("pendente_desde", { ascending: true }).limit(20);
  if (error || !data?.length) return null;
  const itens = data.map((r) => {
    const dl = um<{ title: string; data_fim: string | null; meta_interna: string | null; status: string }>(r.deadlines);
    const nova = r.ancora === "meta" ? dl?.meta_interna ?? dl?.data_fim : dl?.data_fim;
    return {
      id: String(r.id), pendente: r.pendente === "dispensa" ? "dispensa" as const : "reajuste" as const,
      modelo: String(r.modelo_nome), prazo: dl?.title ?? "Prazo", href: hrefPrazo(String(r.deadline_id)),
      de: dm(r.base_data as string | null), para: dm(nova ?? null), ancora: r.ancora === "meta" ? "meta interna" : "vencimento",
    };
  });
  return (
    <section aria-labelledby="fluxos-pendentes-titulo" className="card mb-4 border-warn/40 bg-warn-50 px-4 py-3">
      <h2 id="fluxos-pendentes-titulo" className="text-ui text-ink">
        {itens.length === 1 ? "Um prazo com tarefas de fluxo mudou" : `${itens.length} prazos com tarefas de fluxo mudaram`}
      </h2>
      <ul className="mt-2 divide-y divide-warn/30">
        {itens.map((i) => (
          <li key={i.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center">
            <p className="min-w-0 flex-1 text-small text-ink">
              <Link href={i.href} scroll={false} className="font-semibold underline-offset-2 hover:underline">{i.prazo}</Link>
              {i.pendente === "dispensa"
                ? <> foi dispensado. O que fazer com as tarefas abertas do fluxo &quot;{i.modelo}&quot;?</>
                : <>: o {i.ancora} mudou{i.de && i.para ? <> de <span className="mono">{i.de}</span> para <span className="mono">{i.para}</span></> : null}. Ajustar as datas das tarefas abertas do fluxo &quot;{i.modelo}&quot;?</>}
            </p>
            {podeDecidir
              ? <FluxoDecisao id={i.id} pendente={i.pendente} prazo={i.prazo} />
              : <span className="text-small text-muted">Quem cuida do prazo decide.</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
