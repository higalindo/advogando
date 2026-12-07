import "server-only";
/**
 * Audiências sugeridas (item 3.1) — leitura e gravação no banco.
 * As sugestões nascem das publicações do próprio escritório (service role, com office_id conferido aqui):
 *  - na hora em que a intimação colada é lida (rota /api/intimacao-externa);
 *  - ao abrir a publicação (detalhe) e ao abrir a Agenda (varredura das publicações recentes de audiência/pauta).
 * Sem a tabela (migração 20261215000100_1 pendente), tudo devolve vazio e as telas seguem sem a seção.
 */
import { createAdminClient } from "@/lib/supabase/server";
import { hojeBR } from "@/lib/sync";
import { ehPublicacaoDeAudiencia, ehRedesignacao, sugestaoDaPublicacao, type Modalidade, type PubParaAudiencia } from "@/lib/audiencia-sugerida";

export type AudienciaSugerida = {
  id: string;
  publication_id: string;
  process_id: string | null;
  data: string;
  hora: string | null;
  tipo: string;
  modalidade: Modalidade | null;
  link: string | null;
  local: string | null;
  partes: string[];
  trecho: string | null;
  origem: "ia" | "texto";
  status: "sugerida" | "confirmada" | "descartada";
  event_id: string | null;
  decidido_por: string | null;
  decidido_em: string | null;
  /** Embeds (quando pedidos) */
  publications?: { id: string; ai_title: string | null; numero_processo_mask: string | null; data_disponibilizacao: string | null; tribunal: string | null } | null;
  processes?: { id: string; numero_mask: string | null } | null;
};

export const COLS_SUGESTAO = "id, publication_id, process_id, data, hora, tipo, modalidade, link, local, partes, trecho, origem, status, event_id, decidido_por, decidido_em";

type Erro = { code?: string; message?: string } | null | undefined;
/** Tabela ainda não criada (migração pendente). */
export const semTabela = (e: Erro) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /relation .* does not exist|could not find the table/i.test(e.message ?? ""));

export type PubComOffice = PubParaAudiencia & { office_id: string; process_id?: string | null; ativo?: boolean | null; status?: string | null };

/** Dia e hora (Brasília) de um timestamptz. */
function diaHoraBR(ts: string): { dia: string; hora: string } | null {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  const b = new Date(d.getTime() - 3 * 3_600_000);
  return { dia: b.toISOString().slice(0, 10), hora: b.toISOString().slice(11, 16) };
}

/**
 * Grava as sugestões das publicações dadas (todas do escritório `officeId`). Não grava:
 *  - a que já existe (mesma publicação + data/hora: unique office_id, chave);
 *  - a do processo que já tem audiência na agenda nesse dia, ou outra sugestão nesse dia
 *    (a mesma audiência intimada para duas partes vira uma sugestão só).
 * Devolve quantas novas foram gravadas. Nunca lança.
 */
export async function gravarSugestoes(officeId: string, pubs: PubComOffice[]): Promise<number> {
  try {
    const hoje = hojeBR();
    const cands = pubs
      .filter((p) => p.office_id === officeId && p.ativo !== false && p.status !== "descartada")
      .map((p) => ({ p, s: sugestaoDaPublicacao(p, hoje) }))
      .filter((x): x is { p: PubComOffice; s: NonNullable<ReturnType<typeof sugestaoDaPublicacao>> } => !!x.s);
    if (!cands.length) return 0;
    const sb = createAdminClient();

    const ocupado = new Set<string>();
    const procIds = [...new Set(cands.map((c) => c.p.process_id).filter((x): x is string => !!x))];
    if (procIds.length) {
      const datas = cands.map((c) => c.s.data).sort();
      const [ev, sug] = await Promise.all([
        sb.from("events").select("process_id, starts_at").eq("office_id", officeId).eq("kind", "audiencia").in("process_id", procIds)
          .gte("starts_at", `${datas[0]}T00:00:00-03:00`).lte("starts_at", `${datas[datas.length - 1]}T23:59:59-03:00`).limit(500),
        sb.from("audiencias_sugeridas").select("process_id, data").eq("office_id", officeId).in("process_id", procIds)
          .gte("data", datas[0]).lte("data", datas[datas.length - 1]).limit(500),
      ]);
      if (semTabela(sug.error)) return 0;
      for (const e of (ev.data ?? []) as { process_id: string; starts_at: string }[]) {
        const dh = diaHoraBR(e.starts_at);
        if (dh) ocupado.add(`${e.process_id}|${dh.dia}`);
      }
      for (const s of (sug.data ?? []) as { process_id: string; data: string }[]) ocupado.add(`${s.process_id}|${String(s.data).slice(0, 10)}`);
    }

    const rows: Record<string, unknown>[] = [];
    for (const { p, s } of cands) {
      const k = p.process_id ? `${p.process_id}|${s.data}` : null;
      if (k && ocupado.has(k)) continue;
      if (k) ocupado.add(k);
      rows.push({
        office_id: officeId, publication_id: p.id, process_id: p.process_id ?? null, chave: s.chave,
        data: s.data, hora: s.hora, tipo: s.tipo.slice(0, 120), modalidade: s.modalidade, link: s.link,
        local: s.local ? s.local.slice(0, 300) : null, partes: s.partes, trecho: s.trecho ? s.trecho.slice(0, 400) : null, origem: s.origem,
      });
    }
    if (!rows.length) return 0;
    const { data, error } = await sb.from("audiencias_sugeridas").upsert(rows, { onConflict: "office_id,chave", ignoreDuplicates: true })
      .select("id, publication_id, process_id, data");
    if (error) {
      if (!semTabela(error)) console.error("[audiencias-sugeridas] gravar", error.code, error.message?.slice(0, 160));
      return 0;
    }
    // Redesignação: a sugestão nova substitui as ainda pendentes do mesmo processo vindas de outras publicações
    // (senão a data antiga continua "Sugerida" e alguém pode confirmar uma audiência que não existe mais).
    // Só na hora em que a sugestão nova nasce; quem quiser a antiga de volta usa "Desfazer".
    const textoDe = new Map(cands.map((c) => [c.p.id, c.p.texto] as const));
    for (const n of (data ?? []) as { id: string; publication_id: string; process_id: string | null; data: string }[]) {
      if (!n.process_id || !ehRedesignacao(textoDe.get(n.publication_id))) continue;
      const { error: eDesc } = await sb.from("audiencias_sugeridas")
        .update({ status: "descartada", decidido_em: new Date().toISOString(), decidido_por: null })
        .eq("office_id", officeId).eq("process_id", n.process_id).eq("status", "sugerida")
        .neq("publication_id", n.publication_id).neq("data", n.data);
      if (eDesc) console.error("[audiencias-sugeridas] redesignação", eDesc.code, eDesc.message?.slice(0, 160));
    }
    return data?.length ?? 0;
  } catch (e) {
    console.error("[audiencias-sugeridas] gravar", (e as Error).message);
    return 0;
  }
}

const COLS_PUB = "id, office_id, process_id, categoria, texto, ai_json, data_disponibilizacao, destinatarios, ativo, status";
/** Varredura da Agenda: no máximo uma a cada 5 minutos por escritório (nesta instância do servidor). */
const ultimaVarredura = new Map<string, number>();
const INTERVALO_MS = 5 * 60_000;

/**
 * Procura audiências nas publicações recentes (até 45 dias) de audiência ou pauta, ou com audiência lida pela
 * IA, que ainda não têm sugestão. Barata e silenciosa: nunca lança.
 */
export async function garantirSugestoesRecentes(officeId: string): Promise<void> {
  const agora = Date.now();
  if ((ultimaVarredura.get(officeId) ?? 0) > agora - INTERVALO_MS) return;
  ultimaVarredura.set(officeId, agora);
  try {
    const sb = createAdminClient();
    const desde = new Date(agora - 45 * 86_400_000).toISOString();
    const base = () => sb.from("publications").select(COLS_PUB).eq("office_id", officeId).eq("ativo", true).gte("created_at", desde)
      .order("created_at", { ascending: false }).limit(80);
    const [porCategoria, porLeitura] = await Promise.all([base().in("categoria", ["audiencia", "pauta"]), base().not("ai_json->>audiencia", "is", null)]);
    const vistos = new Map<string, PubComOffice>();
    for (const r of [...(porCategoria.data ?? []), ...(porLeitura.data ?? [])] as PubComOffice[]) vistos.set(r.id, r);
    if (!vistos.size) return;
    const ids = [...vistos.keys()];
    const { data: ja, error } = await sb.from("audiencias_sugeridas").select("publication_id").eq("office_id", officeId).in("publication_id", ids);
    if (error) return; // sem a tabela: nada a fazer
    for (const r of (ja ?? []) as { publication_id: string }[]) vistos.delete(r.publication_id);
    if (vistos.size) await gravarSugestoes(officeId, [...vistos.values()]);
  } catch (e) {
    console.error("[audiencias-sugeridas] varredura", (e as Error).message);
  }
}

/**
 * Sugestões de uma publicação (para o detalhe). Se ainda não houver e a publicação for de audiência ou
 * tiver audiência lida, tenta criar agora. `null` = tabela ausente (a tela não mostra nada).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function sugestoesDaPublicacao(sbUsuario: any, pub: PubComOffice): Promise<AudienciaSugerida[] | null> {
  const ler = () => sbUsuario.from("audiencias_sugeridas").select(COLS_SUGESTAO).eq("office_id", pub.office_id).eq("publication_id", pub.id)
    .order("data").limit(5) as PromiseLike<{ data: AudienciaSugerida[] | null; error: Erro }>;
  let r = await ler();
  if (r.error) return semTabela(r.error) ? null : [];
  if (!r.data?.length && ehPublicacaoDeAudiencia(pub)) {
    if (await gravarSugestoes(pub.office_id, [pub])) r = await ler();
  }
  return r.data ?? [];
}

/** Sugestões pendentes de hoje em diante (Agenda). `null` = tabela ausente. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function sugestoesPendentes(sbUsuario: any, officeId: string, limite = 30): Promise<AudienciaSugerida[] | null> {
  const r = await (sbUsuario.from("audiencias_sugeridas")
    .select(`${COLS_SUGESTAO}, publications(id, ai_title, numero_processo_mask, data_disponibilizacao, tribunal), processes(id, numero_mask)`)
    .eq("office_id", officeId).eq("status", "sugerida").gte("data", hojeBR())
    .order("data").order("hora", { nullsFirst: false }).limit(limite) as PromiseLike<{ data: AudienciaSugerida[] | null; error: Erro }>);
  if (r.error) {
    if (!semTabela(r.error)) console.error("[audiencias-sugeridas] pendentes", r.error.code, r.error.message?.slice(0, 160));
    return semTabela(r.error) ? null : [];
  }
  return r.data ?? [];
}
