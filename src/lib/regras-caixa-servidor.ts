import "server-only";
/**
 * Execução das regras da caixa no servidor (feature 2.2). A decisão é das funções puras de
 * src/lib/regras-caixa.ts; aqui só se lê e grava no banco.
 *
 * Pontos de entrada:
 *  - aplicarRegrasNaEntrada: no sync, logo depois de gravar as publicações novas (src/lib/sync.ts#gravarItens).
 *    Vale só para regras que não dependem da leitura (categoria/ato).
 *  - aplicarRegrasAposLeitura: no fim da fila da IA (src/lib/sync.ts#processAiQueue). Vale para as regras de
 *    categoria/ato e devolve à caixa a publicação que uma regra mandou para "Sem providência" mas ganhou prazo.
 *  - aplicarRegrasAsPendentes: botão "Aplicar às pendentes" (todas as regras, publicações "Para ler").
 *
 * Nunca lança: sem a migração 20261215000200_1, ou com qualquer falha, a captura segue como antes.
 * Nada do texto das publicações vai para log.
 */
import type { createAdminClient } from "@/lib/supabase/server";
import {
  leituraSemProvidencia, lerRegra, planejarAplicacao, regraCasa, regrasDaFase,
  type CondicoesRegra, type EstadoPub, type Fase, type PubParaRegra, type RegraCaixa,
} from "@/lib/regras-caixa";

type SB = ReturnType<typeof createAdminClient>;
type DbErr = { code?: string; message?: string } | null | undefined;
type Origem = "entrada" | "leitura" | "pendentes";

const pedacos = <T,>(arr: T[], n: number) => {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};

/** Tabela ou coluna desta migração ainda não existe. */
export const semMigracao = (e: DbErr) =>
  !!e && (["42P01", "42703", "PGRST204", "PGRST205"].includes(e.code ?? "") || /does not exist|could not find|schema cache/i.test(e.message ?? ""));

const logErro = (onde: string, e: DbErr) => {
  if (e && !semMigracao(e)) console.error(`[regras-caixa] ${onde}`, e.code ?? "", (e.message ?? "").slice(0, 160));
};
/** Gravação depois de ler as regras (a tabela existe): até "coluna não existe" é registrado, para não sumir. */
const logErroGravacao = (onde: string, e: DbErr) => {
  if (e) console.error(`[regras-caixa] ${onde}`, e.code ?? "", (e.message ?? "").slice(0, 160));
};

/** Regras do escritório, na ordem. null = tabela ainda não existe (ou falha de leitura). */
export async function carregarRegras(sb: SB, officeId: string): Promise<RegraCaixa[] | null> {
  const { data, error } = await sb.from("inbox_rules")
    .select("id, name, position, active, conditions, actions")
    .eq("office_id", officeId).order("position", { ascending: true }).order("created_at", { ascending: true }).limit(200);
  if (error) { logErro("carregarRegras", error); return null; }
  return (data ?? []).map(lerRegra).filter((r): r is RegraCaixa => !!r);
}

const COLS_PUB = "id, office_id, status, tribunal, orgao, texto, categoria, tipo_comunicacao, tipo_documento, ai_ato, ai_status, ai_json, oab_id, process_id, assigned_to, assigned_rule_id, inbox_labels, urgent";

type LinhaPub = {
  id: string; office_id: string; status: string; tribunal: string | null; orgao: string | null; texto: string | null;
  categoria: string | null; tipo_comunicacao: string | null; tipo_documento: string | null; ai_ato: string | null; ai_status: string | null;
  ai_json?: unknown; oab_id: string | null; process_id: string | null; assigned_to: string | null; assigned_rule_id: string | null;
  inbox_labels: string[] | null; urgent: boolean | null;
};

/** OABs (publication_oabs + a OAB da captura) e cliente (pelo processo) de cada publicação. */
async function complementos(sb: SB, officeId: string, pubs: { id: string; oab_id: string | null; process_id: string | null }[], precisa: { oabs: boolean; clientes: boolean }) {
  const oabsPorPub = new Map<string, Set<string>>();
  for (const p of pubs) oabsPorPub.set(p.id, new Set(p.oab_id ? [p.oab_id] : []));
  if (precisa.oabs) {
    for (const parte of pedacos(pubs.map((p) => p.id), 200)) {
      const { data, error } = await sb.from("publication_oabs").select("publication_id, oab_id").eq("office_id", officeId).in("publication_id", parte);
      if (error) { logErro("publication_oabs", error); break; }
      for (const r of (data ?? []) as { publication_id: string; oab_id: string }[]) oabsPorPub.get(r.publication_id)?.add(r.oab_id);
    }
  }
  const clientePorProcesso = new Map<string, string | null>();
  if (precisa.clientes) {
    const procs = [...new Set(pubs.map((p) => p.process_id).filter((x): x is string => !!x))];
    for (const parte of pedacos(procs, 200)) {
      const { data, error } = await sb.from("processes").select("id, client_id").eq("office_id", officeId).in("id", parte);
      if (error) { logErro("processes", error); break; }
      for (const r of (data ?? []) as { id: string; client_id: string | null }[]) clientePorProcesso.set(r.id, r.client_id);
    }
  }
  return { oabsPorPub, clientePorProcesso };
}

const paraRegra = (p: Omit<LinhaPub, "office_id" | "status" | "ai_status" | "ai_json" | "assigned_to" | "assigned_rule_id" | "inbox_labels" | "urgent">, oabs: Set<string> | undefined, cliente: string | null | undefined): PubParaRegra => ({
  tribunal: p.tribunal, orgao: p.orgao, texto: p.texto, categoria: p.categoria,
  tipo_comunicacao: p.tipo_comunicacao, tipo_documento: p.tipo_documento, ai_ato: p.ai_ato,
  oab_ids: [...(oabs ?? [])], process_id: p.process_id, client_id: cliente ?? null,
});

export type ResumoAplicacao = {
  avaliadas: number; alteradas: number; atribuidas: number; etiquetadas: number; urgentes: number;
  semProvidencia: number; semProvidenciaBloqueadas: number; semRegras?: boolean; indisponivel?: boolean;
};
const resumoVazio = (): ResumoAplicacao => ({ avaliadas: 0, alteradas: 0, atribuidas: 0, etiquetadas: 0, urgentes: 0, semProvidencia: 0, semProvidenciaBloqueadas: 0 });

/**
 * Aplica as regras às publicações dadas (todas do mesmo escritório).
 * `regras`: já carregadas (evita ler de novo). `userId`: quem pediu (pendentes) ou null (automático).
 */
async function aplicar(sb: SB, officeId: string, pubIds: string[], regras: RegraCaixa[], fase: Fase, origem: Origem, userId: string | null): Promise<ResumoAplicacao> {
  const resumo = resumoVazio();
  const daFase = regrasDaFase(regras, fase);
  if (!daFase.length || !pubIds.length) return resumo;
  const precisa = {
    oabs: daFase.some((r) => r.condicoes.oabs.length > 0),
    clientes: daFase.some((r) => r.condicoes.clientes.length > 0),
  };

  // Pessoas da equipe (responsável que saiu não recebe nada) e donos das OABs (para repassar prazos sugeridos)
  const [{ data: membros }, { data: oabs }] = await Promise.all([
    sb.from("office_members").select("user_id").eq("office_id", officeId),
    sb.from("oabs").select("id, owner_id").eq("office_id", officeId),
  ]);
  const equipe = new Set(((membros ?? []) as { user_id: string }[]).map((m) => m.user_id));
  const donoDaOab = new Map(((oabs ?? []) as { id: string; owner_id: string | null }[]).map((o) => [o.id, o.owner_id] as const));

  for (const parte of pedacos([...new Set(pubIds)], 100)) {
    const { data: lidas, error } = await sb.from("publications").select(COLS_PUB).eq("office_id", officeId).eq("ativo", true).in("id", parte);
    if (error) { logErro("publications", error); if (semMigracao(error)) resumo.indisponivel = true; break; }
    let pubs = (lidas ?? []) as LinhaPub[];
    if (fase === "leitura") {
      // Só depois de lida (ou dispensada da leitura). Erro com tentativa sobrando volta na próxima rodada.
      pubs = pubs.filter((p) => p.ai_status !== "pending" && p.ai_status !== "processing" && !(p.ai_status === "error" && !p.categoria));
    }
    if (!pubs.length) continue;
    const ids = pubs.map((p) => p.id);

    const [{ oabsPorPub, clientePorProcesso }, hits, prazos] = await Promise.all([
      complementos(sb, officeId, pubs, precisa),
      sb.from("publication_rule_hits").select("publication_id, rule_id").eq("office_id", officeId).in("publication_id", ids),
      sb.from("deadlines").select("publication_id").eq("office_id", officeId).in("publication_id", ids).in("status", ["sugerido", "confirmado"]),
    ]);
    if (hits.error) { logErro("hits", hits.error); if (semMigracao(hits.error)) { resumo.indisponivel = true; break; } }
    const aplicadas = new Map<string, Set<string>>();
    for (const h of (hits.data ?? []) as { publication_id: string; rule_id: string | null }[]) {
      if (!h.rule_id) continue;
      if (!aplicadas.has(h.publication_id)) aplicadas.set(h.publication_id, new Set());
      aplicadas.get(h.publication_id)!.add(h.rule_id);
    }
    const comPrazo = new Set(((prazos.data ?? []) as { publication_id: string }[]).map((d) => d.publication_id));

    for (const p of pubs) {
      resumo.avaliadas++;
      const estado: EstadoPub = {
        status: String(p.status), assigned_to: p.assigned_to, assigned_rule_id: p.assigned_rule_id,
        labels: Array.isArray(p.inbox_labels) ? p.inbox_labels : [], urgent: !!p.urgent, temPrazo: comPrazo.has(p.id),
        leituraSemProvidencia: leituraSemProvidencia(p),
      };
      const plano = planejarAplicacao(regras, paraRegra(p, oabsPorPub.get(p.id), p.process_id ? clientePorProcesso.get(p.process_id) : null), estado, {
        fase, jaAplicadas: aplicadas.get(p.id), responsavelValido: (uid) => equipe.has(uid),
      });
      if (plano.semProvidenciaBloqueada) resumo.semProvidenciaBloqueadas++;
      if (!plano.acertos.length) continue;

      const { status, ...resto } = plano.patch;
      let acertos = plano.acertos;
      let mudou = false;
      if (Object.keys(resto).length) {
        const { error: eUpd } = await sb.from("publications").update(resto).eq("id", p.id).eq("office_id", officeId);
        if (eUpd) { logErroGravacao("update", eUpd); continue; }
        mudou = true;
      }
      if (status === "arquivada") {
        // Só se ainda estiver "para ler" (alguém pode ter mexido nela neste meio-tempo)
        const { data: arq, error: eArq } = await sb.from("publications")
          .update({ status: "arquivada", read_at: new Date().toISOString(), read_by: null })
          .eq("id", p.id).eq("office_id", officeId).eq("status", "nova").select("id");
        if (eArq || !arq?.length) {
          logErro("arquivar", eArq);
          acertos = acertos.map((a) => ({ ...a, acoes: { ...a.acoes, sem_providencia: undefined } }))
            .filter((a) => a.acoes.responsavel || a.acoes.etiquetas?.length || a.acoes.urgente);
        } else { resumo.semProvidencia++; mudou = true; }
      }
      if (!mudou) continue;

      // Responsável novo: prazos ainda a confirmar que estavam com o dono da OAB (ou sem ninguém) passam junto
      if (resto.assigned_to) {
        resumo.atribuidas++;
        const antigos = [p.assigned_to, ...[...(oabsPorPub.get(p.id) ?? [])].map((o) => donoDaOab.get(o))].filter((x): x is string => !!x && x !== resto.assigned_to);
        await repassarPrazosSugeridos(sb, officeId, p.id, resto.assigned_to, antigos);
      }
      if (resto.inbox_labels) resumo.etiquetadas++;
      if (resto.urgent) resumo.urgentes++;
      resumo.alteradas++;

      if (acertos.length) {
        const { error: eHit } = await sb.from("publication_rule_hits").upsert(
          acertos.map((a) => ({
            office_id: officeId, publication_id: p.id, rule_id: a.regraId, rule_name: a.nome,
            actions: Object.fromEntries(Object.entries(a.acoes).filter(([, v]) => v !== undefined)), origem, applied_by: userId,
          })),
          { onConflict: "publication_id,rule_id", ignoreDuplicates: true },
        );
        if (eHit) logErro("hits.upsert", eHit);
      }
    }
  }
  return resumo;
}

/** Prazo "a confirmar" (ou agendado automaticamente e não revisado) da publicação passa para o novo responsável (só se estava sem ninguém ou com quem era o padrão). */
async function repassarPrazosSugeridos(sb: SB, officeId: string, pubId: string, novo: string, antigos: string[]) {
  try {
    const { data: dls } = await sb.from("deadlines").select("id, assigned_to").eq("office_id", officeId).eq("publication_id", pubId).eq("status", "sugerido");
    // Agendado automaticamente e ainda não revisado: também segue a regra (os lembretes vão para o novo responsável).
    const auto = await sb.from("deadlines").select("id, assigned_to").eq("office_id", officeId).eq("publication_id", pubId)
      .eq("status", "confirmado").eq("auto_agendado", true).is("revisado_em", null);
    const todos = [...(dls ?? []), ...(auto.error ? [] : auto.data ?? [])];
    const alvo = (todos as { id: string; assigned_to: string | null }[])
      .filter((d) => !d.assigned_to || antigos.includes(d.assigned_to)).map((d) => d.id);
    if (!alvo.length) return;
    await sb.from("deadlines").update({ assigned_to: novo }).eq("office_id", officeId).in("id", alvo);
    await sb.from("events").update({ assigned_to: novo }).eq("office_id", officeId).in("deadline_id", alvo);
  } catch (e) {
    console.error("[regras-caixa] repassar prazos", (e as Error).message?.slice(0, 160));
  }
}

async function registrarAuditoria(sb: SB, officeId: string, userId: string | null, action: string, meta: Record<string, unknown>) {
  const { error } = await sb.from("activity_log").insert({ office_id: officeId, user_id: userId, action, entity: "inbox_rule", meta });
  if (error) logErro("activity_log", error);
}

/** No sync: publicações que acabaram de entrar. Nunca lança. */
export async function aplicarRegrasNaEntrada(sb: SB, officeId: string, pubIds: string[]): Promise<ResumoAplicacao | null> {
  try {
    if (!pubIds.length) return null;
    const regras = await carregarRegras(sb, officeId);
    if (!regras || !regrasDaFase(regras, "entrada").length) return null;
    const r = await aplicar(sb, officeId, pubIds, regras, "entrada", "entrada", null);
    if (r.alteradas) await registrarAuditoria(sb, officeId, null, "inbox_rule.auto", { momento: "entrada", ...r });
    return r;
  } catch (e) {
    console.error("[regras-caixa] entrada", (e as Error).message?.slice(0, 160));
    return null;
  }
}

/**
 * No fim da fila da IA: (1) devolve à caixa o que uma regra mandou para "Sem providência" e ganhou prazo
 * na leitura; (2) aplica as regras de categoria/ato. Nunca lança.
 */
export async function aplicarRegrasAposLeitura(sb: SB, pubIds: string[]): Promise<void> {
  try {
    const ids = [...new Set(pubIds)];
    if (!ids.length) return;
    const porEscritorio = new Map<string, string[]>();
    for (const parte of pedacos(ids, 200)) {
      const { data, error } = await sb.from("publications").select("id, office_id").in("id", parte);
      if (error) { logErro("leitura", error); return; }
      for (const r of (data ?? []) as { id: string; office_id: string }[]) {
        if (!porEscritorio.has(r.office_id)) porEscritorio.set(r.office_id, []);
        porEscritorio.get(r.office_id)!.push(r.id);
      }
    }
    for (const [officeId, doEscritorio] of porEscritorio) {
      const regras = await carregarRegras(sb, officeId);
      if (!regras) continue; // sem a migração
      await devolverSeGanhouPrazo(sb, officeId, doEscritorio);
      if (!regrasDaFase(regras, "leitura").length) continue;
      const r = await aplicar(sb, officeId, doEscritorio, regras, "leitura", "leitura", null);
      if (r.alteradas) await registrarAuditoria(sb, officeId, null, "inbox_rule.auto", { momento: "leitura", ...r });
    }
  } catch (e) {
    console.error("[regras-caixa] leitura", (e as Error).message?.slice(0, 160));
  }
}

/** Rede de segurança: regra mandou para "Sem providência", mas a leitura achou prazo → volta para "Para ler". */
async function devolverSeGanhouPrazo(sb: SB, officeId: string, ids: string[]) {
  const { data: hits, error } = await sb.from("publication_rule_hits")
    .select("id, publication_id").eq("office_id", officeId).in("publication_id", ids)
    .is("reopened_at", null).eq("actions->>sem_providencia", "true");
  if (error) { logErro("devolver.hits", error); return; }
  const arquivadas = [...new Set(((hits ?? []) as { publication_id: string }[]).map((h) => h.publication_id))];
  if (!arquivadas.length) return;
  const { data: dls } = await sb.from("deadlines").select("publication_id").eq("office_id", officeId).in("publication_id", arquivadas).in("status", ["sugerido", "confirmado"]);
  const comPrazo = [...new Set(((dls ?? []) as { publication_id: string }[]).map((d) => d.publication_id))];
  if (!comPrazo.length) return;
  // read_by vazio = arquivada pela regra (uma pessoa que arquivou depois grava o próprio id): não desfaz decisão humana
  const { data: voltaram, error: eUpd } = await sb.from("publications")
    .update({ status: "nova", read_at: null, read_by: null })
    .eq("office_id", officeId).in("id", comPrazo).eq("status", "arquivada").is("read_by", null).select("id");
  if (eUpd) { logErro("devolver", eUpd); return; }
  const v = ((voltaram ?? []) as { id: string }[]).map((r) => r.id);
  if (!v.length) return;
  await sb.from("publication_rule_hits").update({ reopened_at: new Date().toISOString() })
    .eq("office_id", officeId).in("publication_id", v).is("reopened_at", null).eq("actions->>sem_providencia", "true");
  await registrarAuditoria(sb, officeId, null, "inbox_rule.reopened", { publicacoes: v.length });
}

/** Limite de publicações "Para ler" avaliadas por clique em "Aplicar às pendentes". */
export const LIMITE_PENDENTES = 1000;

/** Botão "Aplicar às pendentes": todas as regras ativas nas publicações "Para ler" (as mais recentes primeiro). */
export async function aplicarRegrasAsPendentes(sb: SB, officeId: string, userId: string): Promise<ResumoAplicacao & { limitado: boolean }> {
  const regras = await carregarRegras(sb, officeId);
  if (!regras) return { ...resumoVazio(), indisponivel: true, limitado: false };
  if (!regrasDaFase(regras, "todas").length) return { ...resumoVazio(), semRegras: true, limitado: false };
  const ids: string[] = [];
  for (let de = 0; de < LIMITE_PENDENTES; de += 500) {
    const { data, error } = await sb.from("publications").select("id")
      .eq("office_id", officeId).eq("ativo", true).eq("status", "nova")
      .order("data_disponibilizacao", { ascending: false }).order("id", { ascending: true })
      .range(de, Math.min(de + 499, LIMITE_PENDENTES - 1));
    if (error) { logErro("pendentes", error); break; }
    const lote = ((data ?? []) as { id: string }[]).map((r) => r.id);
    ids.push(...lote);
    if (lote.length < 500) break;
  }
  const r = await aplicar(sb, officeId, ids, regras, "todas", "pendentes", userId);
  await registrarAuditoria(sb, officeId, userId, "inbox_rule.applied", { ...r });
  return { ...r, limitado: ids.length >= LIMITE_PENDENTES };
}

/* ---------------- "Testar a regra" ---------------- */

export type ResultadoTeste = {
  casariam: number; total: number; limitado: boolean; dias: number;
  exemplos: { id: string; titulo: string; data: string; tribunal: string | null }[];
};

const LIMITE_TESTE = 3000;

/**
 * Quantas publicações dos últimos `dias` dias casariam com as condições (independente de fase e de ações).
 * `sb` é o cliente da sessão (respeita o RLS de quem testa). Não grava nada.
 */
export async function testarCondicoes(sb: SB, officeId: string, condicoes: CondicoesRegra, hoje: string, dias = 30): Promise<ResultadoTeste> {
  const desde = new Date(Date.parse(`${hoje}T12:00:00Z`) - dias * 86_400_000).toISOString().slice(0, 10);
  const linhas: (LinhaPub & { ai_title: string | null; data_disponibilizacao: string })[] = [];
  let limitado = false;
  for (let de = 0; de < LIMITE_TESTE; de += 1000) {
    let q = sb.from("publications")
      .select("id, tribunal, orgao, texto, categoria, tipo_comunicacao, tipo_documento, ai_ato, oab_id, process_id, ai_title, data_disponibilizacao")
      .eq("office_id", officeId).eq("ativo", true).gte("data_disponibilizacao", desde);
    // filtros que o banco já resolve (menos texto trafegando)
    if (condicoes.tribunais.length) q = q.in("tribunal", condicoes.tribunais);
    if (condicoes.processos.length) q = q.in("process_id", condicoes.processos);
    if (condicoes.categorias.length) q = q.in("categoria", condicoes.categorias);
    const { data, error } = await q.order("data_disponibilizacao", { ascending: false }).order("id", { ascending: true }).range(de, de + 999);
    if (error) throw new Error("Não foi possível ler as publicações agora.");
    const lote = (data ?? []) as typeof linhas;
    linhas.push(...lote);
    if (lote.length < 1000) break;
    if (de + 1000 >= LIMITE_TESTE) limitado = true;
  }
  const { oabsPorPub, clientePorProcesso } = await complementos(sb, officeId, linhas, {
    oabs: condicoes.oabs.length > 0, clientes: condicoes.clientes.length > 0,
  });
  const casaram = linhas.filter((p) => regraCasa(condicoes, paraRegra(p, oabsPorPub.get(p.id), p.process_id ? clientePorProcesso.get(p.process_id) : null)));
  // total = todas do período (sem os filtros de banco), para dar a proporção
  let total = linhas.length;
  if (condicoes.tribunais.length || condicoes.processos.length || condicoes.categorias.length) {
    const { count } = await sb.from("publications").select("id", { count: "exact", head: true })
      .eq("office_id", officeId).eq("ativo", true).gte("data_disponibilizacao", desde);
    total = count ?? total;
  }
  return {
    casariam: casaram.length, total, limitado, dias,
    exemplos: casaram.slice(0, 5).map((p) => ({
      id: p.id, titulo: p.ai_title || [p.tipo_comunicacao, p.tipo_documento].filter(Boolean).join(" · ") || "Publicação",
      data: String(p.data_disponibilizacao).slice(0, 10), tribunal: p.tribunal,
    })),
  };
}
