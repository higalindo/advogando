import "server-only";
/**
 * Fluxos de trabalho (item 3.2) — parte que fala com o banco.
 *
 *  - carregarModelos: modelos do escritório (tolerante à migração 20261215000500_1 ainda não aplicada).
 *  - aplicarFluxoAoConfirmar: chamada logo depois de o prazo virar "confirmado". Escolhe o modelo pelo
 *    tipo do ato e cria as tarefas no Board, ligadas ao prazo (fluxo_tarefas) e ao processo.
 *    Idempotente (uma execução por prazo, índice único) e nunca lança: a confirmação do prazo é o que
 *    importa; se o fluxo falhar, o prazo continua confirmado e nada é criado pela metade.
 *  - feriadosDoTribunal / ancoraDoPrazo: apoio do reajuste (src/app/app/_actions/fluxos.ts).
 * As regras (datas em dias úteis, responsável, checklist) ficam em src/lib/fluxos.ts, sem banco.
 */
import type { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/server";
import { holidaysFor, hojeBR } from "@/lib/sync";
import { logActivity } from "@/lib/auth";
import { sendPush } from "@/lib/push";
import { feriadosSet } from "@/lib/prazos";
import { classificarAto, escolherModelo, lerModelo, montarTarefas, type ModeloFluxo } from "@/lib/fluxos";

type SB = Awaited<ReturnType<typeof createClient>>;
type ErroPg = { code?: string; message?: string } | null | undefined;

/** Tabela ou coluna inexistente: a migração ainda não foi aplicada. */
export const semMigracao = (e: ErroPg) =>
  !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "42703" || e.code === "PGRST204"
    || /relation .* does not exist|could not find the table|column .* does not exist|could not find .* column/i.test(e.message ?? ""));

export type ModeloGravado = ModeloFluxo & { excluido: boolean; atualizadoEm: string | null };

/** Modelos do escritório, na ordem de criação. `semTabela`: migração ainda não aplicada. */
export async function carregarModelos(sb: SB, officeId: string, opts: { incluirExcluidos?: boolean } = {}): Promise<{ modelos: ModeloGravado[]; semTabela: boolean }> {
  let q = sb.from("fluxo_modelos").select("id, nome, ativo, gatilho_ato, gatilho_categoria, ancora, passos, sugestao_key, excluido_em, updated_at")
    .eq("office_id", officeId).order("created_at", { ascending: true }).order("id").limit(200);
  if (!opts.incluirExcluidos) q = q.is("excluido_em", null);
  const { data, error } = await q;
  if (error) {
    if (!semMigracao(error)) console.error("fluxos.carregarModelos", error.code ?? "", error.message);
    return { modelos: [], semTabela: semMigracao(error) };
  }
  return {
    modelos: (data ?? []).map((r) => ({
      ...lerModelo(r),
      excluido: !!(r as { excluido_em?: string | null }).excluido_em,
      atualizadoEm: ((r as { updated_at?: string | null }).updated_at) ?? null,
    })),
    semTabela: false,
  };
}

/** Feriados (conjunto de datas) do tribunal, como o motor de prazos usa. */
export async function feriadosDoTribunal(tribunal: string | null | undefined): Promise<Set<string>> {
  try {
    return feriadosSet(await holidaysFor(tribunal ?? null));
  } catch {
    return new Set();
  }
}

const um = <T,>(v: unknown): T | null => (Array.isArray(v) ? (v[0] as T) ?? null : (v as T) ?? null);

type PrazoLido = {
  id: string; title: string; data_fim: string | null; meta_interna: string | null; status: string;
  assigned_to: string | null; confirmed_by: string | null; process_id: string | null;
  tribunal: string | null; ato: string | null; providencia: string | null; categoria: string | null;
};

async function lerPrazo(sb: SB, officeId: string, deadlineId: string): Promise<PrazoLido | null> {
  const { data } = await sb.from("deadlines")
    .select("id, title, data_fim, meta_interna, status, assigned_to, confirmed_by, process_id, processes(tribunal), publications(tribunal, ai_ato, ai_providencia, categoria)")
    .eq("id", deadlineId).eq("office_id", officeId).maybeSingle();
  if (!data) return null;
  const proc = um<{ tribunal: string | null }>((data as Record<string, unknown>).processes);
  const pub = um<{ tribunal: string | null; ai_ato: string | null; ai_providencia: string | null; categoria: string | null }>((data as Record<string, unknown>).publications);
  return {
    id: String(data.id), title: String(data.title ?? "Prazo"), data_fim: (data.data_fim as string | null) ?? null,
    meta_interna: (data.meta_interna as string | null) ?? null, status: String(data.status),
    assigned_to: (data.assigned_to as string | null) ?? null, confirmed_by: (data.confirmed_by as string | null) ?? null,
    process_id: (data.process_id as string | null) ?? null,
    tribunal: pub?.tribunal ?? proc?.tribunal ?? null,
    ato: pub?.ai_ato ?? null, providencia: pub?.ai_providencia ?? null, categoria: pub?.categoria ?? null,
  };
}

/** Tribunal e datas do prazo, para o reajuste. */
export async function prazoParaReajuste(sb: SB, officeId: string, deadlineId: string) {
  const p = await lerPrazo(sb, officeId, deadlineId);
  return p ? { titulo: p.title, dataFim: p.data_fim, metaInterna: p.meta_interna, status: p.status, tribunal: p.tribunal } : null;
}

export type ResultadoFluxo = { criadas: number; modelo: string | null };
const NADA: ResultadoFluxo = { criadas: 0, modelo: null };

/**
 * Cria as tarefas do fluxo para um prazo que acabou de ser confirmado. Nunca lança.
 * `sb` é o cliente da pessoa que confirmou (RLS do escritório); os avisos saem pela service role.
 */
export async function aplicarFluxoAoConfirmar(sb: SB, i: { officeId: string; deadlineId: string; userId: string }): Promise<ResultadoFluxo> {
  try {
    const { modelos, semTabela } = await carregarModelos(sb, i.officeId);
    if (semTabela || !modelos.some((m) => m.ativo)) return NADA;

    const prazo = await lerPrazo(sb, i.officeId, i.deadlineId);
    if (!prazo || prazo.status !== "confirmado" || !prazo.data_fim) return NADA;

    const ato = classificarAto(prazo.title, prazo.ato, prazo.providencia);
    const modelo = escolherModelo(modelos, { ato, categoria: prazo.categoria });
    if (!modelo || !modelo.id) return NADA;

    // Já existe execução para este prazo (confirmado antes, reaberto e confirmado de novo): não duplica.
    const { data: ja } = await sb.from("fluxo_execucoes").select("id").eq("deadline_id", prazo.id).maybeSingle();
    if (ja) return NADA;

    const ancora = modelo.ancora === "meta" && prazo.meta_interna ? prazo.meta_interna : prazo.data_fim;
    const { data: exec, error: eErr } = await sb.from("fluxo_execucoes").insert({
      office_id: i.officeId, deadline_id: prazo.id, modelo_id: modelo.id, modelo_nome: modelo.nome.slice(0, 80),
      ancora: modelo.ancora, base_data: ancora, criado_por: i.userId,
    }).select("id").single();
    // 23505: outra confirmação simultânea já criou (índice único por prazo)
    if (eErr || !exec) {
      if (eErr && eErr.code !== "23505" && !semMigracao(eErr)) console.error("fluxos.execucao", eErr.code ?? "", eErr.message);
      return NADA;
    }
    const execId = String(exec.id);

    const [{ data: membrosRows }, feriados] = await Promise.all([
      sb.from("office_members").select("user_id").eq("office_id", i.officeId).limit(1000),
      feriadosDoTribunal(prazo.tribunal),
    ]);
    const tarefas = montarTarefas({
      modelo,
      prazo: {
        id: prazo.id, titulo: prazo.title, dataFim: prazo.data_fim, metaInterna: prazo.meta_interna,
        responsavel: prazo.assigned_to, confirmadoPor: prazo.confirmed_by ?? i.userId, processId: prazo.process_id,
      },
      membros: (membrosRows ?? []).map((m) => String(m.user_id)),
      feriados, hoje: hojeBR(), agora: Date.now(),
    });

    const linhas = tarefas.map((t) => ({
      office_id: i.officeId, title: t.title, description: t.description, col: t.col, position: t.position,
      due_date: t.due_date, priority: t.priority, assigned_to: t.assigned_to, process_id: t.process_id,
      created_by: i.userId, requested_by: i.userId, tipo: t.tipo, checklist: t.checklist,
    }));
    let ins = await sb.from("tasks").insert(linhas).select("id, title");
    if (ins.error && semMigracao(ins.error)) {
      // banco antigo (sem tipo/checklist/requested_by): grava o essencial
      ins = await sb.from("tasks").insert(linhas.map(({ tipo: _t, checklist: _c, requested_by: _r, ...resto }) => resto)).select("id, title");
    }
    if (ins.error || !ins.data?.length) {
      console.error("fluxos.tarefas", ins.error?.code ?? "", ins.error?.message ?? "nenhuma linha");
      await sb.from("fluxo_execucoes").delete().eq("id", execId).eq("office_id", i.officeId);
      return NADA;
    }

    // O insert em lote devolve na mesma ordem; o título confere o pareamento.
    const criadas = ins.data as { id: string; title: string }[];
    const ligacoes = criadas.flatMap((row, k) => {
      const t = tarefas[k];
      return t && t.title === row.title ? [{ task_id: String(row.id), office_id: i.officeId, execucao_id: execId, deadline_id: prazo.id, passo: t.passo, dias: t.dias }] : [];
    });
    const { error: lErr } = await sb.from("fluxo_tarefas").insert(ligacoes);
    if (lErr) console.error("fluxos.ligacoes", lErr.code ?? "", lErr.message);

    await logActivity(i.officeId, i.userId, "fluxo.aplicado", "deadline", prazo.id, { modelo: modelo.nome, tarefas: criadas.length });
    await avisarResponsaveis(i.officeId, i.userId, modelo.nome, prazo.title, tarefas.map((t) => t.assigned_to));
    return { criadas: criadas.length, modelo: modelo.nome };
  } catch (e) {
    console.error("fluxos.aplicar", (e as Error).message);
    return NADA;
  }
}

/** Sino + push para quem recebeu tarefa do fluxo (menos quem confirmou). Nunca lança. */
async function avisarResponsaveis(officeId: string, autor: string, modelo: string, prazo: string, ids: (string | null)[]) {
  try {
    const cont = new Map<string, number>();
    for (const id of ids) if (id && id !== autor) cont.set(id, (cont.get(id) ?? 0) + 1);
    if (!cont.size) return;
    const admin = createAdminClient();
    const link = "/app/board?tab=tarefas&meus=1";
    await admin.from("notifications").insert([...cont.entries()].map(([user_id, n]) => ({
      user_id, office_id: officeId, link,
      title: n === 1 ? `Nova tarefa do fluxo "${modelo}"` : `${n} tarefas do fluxo "${modelo}"`,
      body: `Prazo confirmado: ${prazo}`.slice(0, 300),
    })));
    // A preferência "Tarefas" desliga só o push (mesma regra do Board).
    let pushIds = [...cont.keys()];
    const { data: prefs, error } = await admin.from("profiles").select("id, notify_tasks").in("id", pushIds);
    if (!error) pushIds = (prefs ?? []).filter((p) => (p as { notify_tasks?: boolean }).notify_tasks !== false).map((p) => String(p.id));
    if (pushIds.length) await sendPush(pushIds, { title: `Tarefas do fluxo "${modelo}"`, body: `Prazo confirmado: ${prazo}`, url: link });
  } catch (e) {
    console.error("fluxos.avisar", (e as Error).message);
  }
}
