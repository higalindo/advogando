import { hojeBR } from "@/lib/sync";
import { carregarModelos } from "@/lib/fluxos-servidor";
import { modelosDaTela, COLUNAS_PASSO } from "@/lib/fluxos";
import { normalizeConfig, labelTaskCol } from "../../board/board-config";
import { FluxosLista, type ModeloTela } from "../fluxos-client";
import type { EscCtx } from "./types";

/**
 * Escritório › Fluxos de trabalho (item 3.2). Todos veem o que é automático; criar, ligar e mudar
 * exige "fluxos.editar" (sócio por padrão). Sem a migração 20261215000500_1, mostra o aviso e para.
 */
export async function FluxosTab({ ctx }: { ctx: EscCtx }) {
  const { supabase, office, perms } = ctx;
  const podeEditar = perms.has("fluxos.editar");
  const [{ modelos, semTabela }, { data: cfgRow }, { data: membrosRows }, { data: usosRows }] = await Promise.all([
    carregarModelos(supabase, office.id, { incluirExcluidos: true }),
    supabase.from("board_settings").select("config").eq("office_id", office.id).maybeSingle(),
    supabase.from("office_members").select("user_id").eq("office_id", office.id).limit(1000),
    supabase.from("fluxo_execucoes").select("modelo_id").eq("office_id", office.id).not("modelo_id", "is", null).limit(5000),
  ]);

  if (semTabela) {
    return (
      <div className="card p-5 text-sm text-ink-2" role="status">
        <h2 className="text-heading text-ink">Fluxos de trabalho</h2>
        <p className="mt-1">Esta parte ainda está sendo preparada para o seu escritório. Volte mais tarde.</p>
      </div>
    );
  }

  const ids = (membrosRows ?? []).map((m) => String(m.user_id));
  const pessoas: { id: string; nome: string }[] = [];
  if (ids.length) {
    const { data: perfis } = await supabase.from("profiles").select("id, full_name, email").in("id", ids);
    for (const p of perfis ?? []) {
      pessoas.push({ id: String(p.id), nome: (p.full_name as string | null)?.trim() || (p.email as string | null) || "Sem nome" });
    }
    pessoas.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }
  const usos = new Map<string, number>();
  for (const u of usosRows ?? []) usos.set(String(u.modelo_id), (usos.get(String(u.modelo_id)) ?? 0) + 1);
  const cfg = normalizeConfig(cfgRow?.config);
  const colunas = COLUNAS_PASSO.map((key) => ({ key, label: labelTaskCol(cfg, key) }));
  const lista: ModeloTela[] = modelosDaTela(modelos).map((m) => ({ ...m, usos: m.id ? usos.get(m.id) ?? 0 : 0 }));
  const ligados = lista.filter((m) => m.ativo).length;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <section aria-labelledby="fluxos-titulo" className="min-w-0">
        <h2 id="fluxos-titulo" className="text-heading text-ink">Fluxos de trabalho</h2>
        <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">Prazo confirmado, tarefas no Board.</p>
        <p className="mt-2 mb-4 max-w-[68ch] text-sm text-ink-2">
          Quando alguém confirma um prazo do tipo escolhido, o fluxo cria as tarefas no Board, ligadas ao prazo e ao processo,
          com responsável e data contada em dias úteis antes do vencimento. A IA só ajuda a reconhecer o tipo do prazo:
          o fluxo só roda depois que uma pessoa confirma.
          {ligados === 0 && " Os modelos sugeridos vêm desligados: ajuste e ligue os que fizerem sentido."}
        </p>
        <FluxosLista modelos={lista} podeEditar={podeEditar} pessoas={pessoas} colunas={colunas} hoje={hojeBR()} />
      </section>
      <aside className="card h-fit p-5 text-sm">
        <p className="eyebrow">Como funciona</p>
        <ul className="mt-2 list-disc space-y-1.5 pl-4 text-ink-2">
          <li>Vale um fluxo por prazo: o mais específico (tipo do prazo e da publicação) ganha.</li>
          <li>Prazos já confirmados não mudam quando você liga ou edita um fluxo.</li>
          <li>Se o prazo mudar de data ou for dispensado, o Board pergunta o que fazer com as tarefas ainda abertas.</li>
          <li>As tarefas são normais: dá para mover, editar, passar para outra pessoa ou arquivar.</li>
        </ul>
        {!podeEditar && <p className="mt-3 text-small text-muted">Sua função só vê os fluxos. Para mudar, fale com um(a) sócio(a).</p>}
      </aside>
    </div>
  );
}
