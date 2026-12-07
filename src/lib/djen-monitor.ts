import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import {
  fetchDjenAll, fetchDjenPage, fetchDjenTribunais, fetchDjenCaderno, cleanDjenText, isCancelada, isValidCNJ,
  RetryLater, DJEN_PAGE_SIZE, type DjenItem,
} from "@/lib/djen";
import {
  hojeBR, holidaysFor, gravarItens, cacheMapaOabs, oabsDoEscritorioNoItem, notificarEscritorio, addDaysISO, chunk,
  type PubInserida,
} from "@/lib/sync";
import {
  cadernoMudou, chaveOabDjen, diasUteisEntre, inicioJanela, itemCitaAdvogado, itemSoComoParte, itemTemOab,
  nomeBuscavel, nomePerfilCompativel, normalizarNome, oabsDoNomeComoAdvogado,
} from "@/lib/djen-regras";

/**
 * Monitoramento do DJEN além da OAB (todas as chamadas a /comunicacao passam pelo throttle único de djen.ts):
 *  - processos cadastrados à mão (sem publicação vinda de OAB do escritório): consulta diária por número;
 *  - possíveis publicações por nome do advogado (OAB digitada errado pelo tribunal) e por nome do cliente;
 *  - último envio por tribunal (/comunicacao/tribunal) e versão do caderno (/caderno) para reprocessamentos.
 * Nada aqui lança para o cron: devolve { error } ou { skipped }.
 */

type SB = ReturnType<typeof createAdminClient>;
type Erro = { code?: string; message?: string } | null | undefined;

/** Tabela ou coluna ainda não criada (migração 20261208000700_1 pendente). */
export const faltaMigracao = (e: Erro) =>
  !!e && (["42P01", "42703", "PGRST204", "PGRST205"].includes(e.code ?? "") ||
    /does not exist|could not find/i.test(e.message ?? ""));

const MIGRACAO = "Migração 20261208000700_1_djen_monitoramento.sql ainda não aplicada.";

function escritorioAtivo(f: unknown, agora = Date.now()) {
  const o = f as { status?: string; trial_ends_at?: string | null } | null;
  if (!o) return false;
  return o.status === "active" || o.status === "past_due" ||
    (o.status === "trialing" && !!o.trial_ends_at && new Date(o.trial_ends_at).getTime() > agora);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// =====================================================================
// 1. Processos cadastrados à mão: consulta diária por número
// =====================================================================

const MONITOR_INTERVALO_H = 20;

/**
 * Processos ativos que não têm nenhuma publicação vinda de OAB do escritório (cadastrados à mão, ou de
 * advogado sem OAB cadastrada) são consultados no DJEN pelo número, os há mais tempo sem consulta primeiro.
 * As comunicações novas entram pelo mesmo pipeline da captura (vínculo, partes, polo, cancelamentos, IA).
 */
export async function monitorarProcessosManuais(opts?: { budgetMs?: number; limite?: number }) {
  const sb = createAdminClient();
  const deadline = Date.now() + (opts?.budgetMs ?? 250_000);
  const limite = Math.max(1, Math.min(opts?.limite ?? 60, 300));
  const hoje = hojeBR();
  try {
    const corte = new Date(Date.now() - MONITOR_INTERVALO_H * 3_600_000).toISOString();
    const { data, error } = await sb.from("processes")
      .select("id, office_id, numero, djen_monitor_checked_at, offices!inner(status, trial_ends_at)")
      .in("offices.status", ["active", "past_due", "trialing"])
      .not("status", "in", "(encerrado,arquivado,baixado)")
      .or(`djen_monitor_checked_at.is.null,djen_monitor_checked_at.lt.${corte}`)
      .order("djen_monitor_checked_at", { ascending: true, nullsFirst: true })
      .order("id")
      .limit(limite * 5);
    if (error) return faltaMigracao(error) ? { skipped: true as const, motivo: MIGRACAO } : { skipped: false as const, error: error.message.slice(0, 300) };

    type Row = { id: string; office_id: string; numero: string; djen_monitor_checked_at: string | null; offices: unknown };
    const linhas = (data ?? []) as Row[];
    const candidatos = linhas.filter((p) => escritorioAtivo(p.offices) && isValidCNJ(p.numero ?? ""));
    const agora = () => new Date().toISOString();
    // Fora do filtro (teste vencido, número inválido): carimba para sair da frente da fila e não travar o rodízio.
    const okIds = new Set(candidatos.map((p) => p.id));
    const fora = linhas.filter((p) => !okIds.has(p.id)).map((p) => p.id);
    for (const parte of chunk(fora, 200)) {
      await sb.from("processes").update({ djen_monitor_checked_at: agora() }).in("id", parte);
    }

    // Tem publicação vinda de OAB do escritório? Então a captura por OAB já cobre o processo.
    // Um processo com muitas publicações não pode esconder os outros: reconsulta só os que faltam
    // (cada volta tira pelo menos um processo do conjunto, então termina).
    const comOab = new Set<string>();
    for (const parte of chunk(candidatos.map((p) => p.id), 50)) {
      const falta = new Set(parte);
      while (falta.size) {
        const { data: pubs, error: eP } = await sb.from("publications").select("process_id")
          .in("process_id", [...falta]).not("oab_id", "is", null).limit(1000);
        if (eP || !pubs?.length) break;
        for (const r of pubs as { process_id: string }[]) { comOab.add(r.process_id); falta.delete(r.process_id); }
        if (pubs.length < 1000) break;
      }
    }
    const cobertos = candidatos.filter((p) => comOab.has(p.id)).map((p) => p.id);
    for (const parte of chunk(cobertos, 200)) {
      await sb.from("processes").update({ djen_monitor_checked_at: agora() }).in("id", parte);
    }

    const fila = candidatos.filter((p) => !comOab.has(p.id)).slice(0, limite);
    const mapas = cacheMapaOabs(sb);
    const novas = new Map<string, PubInserida[]>();
    let verificados = 0, inseridas = 0, erros = 0;
    let parada: string | null = null;

    for (const p of fila) {
      if (Date.now() > deadline - 8_000) break;
      try {
        const desde = inicioJanela(p.djen_monitor_checked_at, hoje, 3, 30);
        const { items } = await fetchDjenAll({ numeroProcesso: p.numero, dataInicio: desde, dataFim: hoje }, { deadline });
        if (items.length) {
          const mapa = await mapas(p.office_id);
          const r = await gravarItens(sb, p.office_id, (it) => oabsDoEscritorioNoItem(it, mapa)[0] ?? null, items, mapa);
          inseridas += r.inseridas.length;
          // 1ª consulta traz o histórico recente: não é "novidade"
          if (r.inseridas.length && p.djen_monitor_checked_at) {
            novas.set(p.office_id, [...(novas.get(p.office_id) ?? []), ...r.inseridas]);
          }
        }
        verificados++;
        await sb.from("processes").update({ djen_monitor_checked_at: agora() }).eq("id", p.id).eq("office_id", p.office_id);
      } catch (e) {
        if (e instanceof RetryLater) { parada = e.message; break; }
        erros++;
        console.error("monitor processo", p.id, (e as Error).message);
        await sb.from("processes").update({ djen_monitor_checked_at: agora() }).eq("id", p.id).eq("office_id", p.office_id);
      }
    }

    for (const [officeId, pubs] of novas) {
      const title = pubs.length === 1
        ? `Nova publicação · ${pubs[0].numero_processo_mask ?? pubs[0].tribunal ?? "DJEN"}`
        : `${pubs.length} novas publicações em processos acompanhados`;
      await notificarEscritorio(sb, officeId, title, "Achamos pelo número do processo. Abra para ver o resumo e o prazo sugerido.",
        "/app/publicacoes", "publicacao", true, ["pub.ver"]);
    }
    return { skipped: false as const, verificados, inseridas, erros, cobertosPorOab: cobertos.length, pendentes: Math.max(0, fila.length - verificados - erros), parada };
  } catch (e) {
    return { skipped: false as const, error: (e as Error).message.slice(0, 300) };
  }
}

// =====================================================================
// 2. Possíveis publicações por nome (advogado e cliente)
// =====================================================================

const NOMES_INTERVALO_DIAS = 7;       // cada nome é buscado no máximo 1 vez por semana
const NOMES_MAX_RESULTADOS = 400;     // mais que isso para um nome exato: homônimos demais, ignora
const NOMES_ADV_JANELA_DIAS = 90;     // nome de cliente que é de advogado: olha os últimos 90 dias
const TRECHO_MAX = 600;
const ITEM_TEXTO_MAX = 120_000;

type Alvo = { office_id: string; oab_id?: string | null; client_id?: string | null; nomeCliente?: string };
type Busca = { tipo: "advogado" | "cliente"; nome: string; norm: string; alvos: Alvo[]; ultima: string | null };

/**
 * OABs do escritório (chaves do DJEN), para separar o que a captura por OAB já pega.
 * `soAtivas`: só as OABs ativas (as pausadas pelo limite do plano não são capturadas; o aviso de "inclua a OAB" vale para elas).
 */
function cacheChaves(sb: SB, soAtivas = false) {
  const cache = new Map<string, Promise<Set<string>>>();
  return (officeId: string) => {
    let p = cache.get(officeId);
    if (!p) {
      p = (async () => {
        let q = sb.from("oabs").select("uf, number").eq("office_id", officeId);
        if (soAtivas) q = q.eq("active", true);
        const { data } = await q;
        return new Set((data ?? []).map((o: { uf: string; number: string }) => chaveOabDjen(o.uf, o.number)));
      })();
      cache.set(officeId, p);
    }
    return p;
  };
}

async function montarBuscas(sb: SB): Promise<Busca[] | { error: string; migracao?: boolean }> {
  const buscas = new Map<string, Busca>();
  const add = (tipo: Busca["tipo"], nome: string | null | undefined, alvo: Alvo) => {
    if (!nome || !nomeBuscavel(nome)) return;
    const norm = normalizarNome(nome);
    const k = `${tipo}|${norm}`;
    const b = buscas.get(k) ?? { tipo, nome: nome.replace(/\s+/g, " ").trim(), norm, alvos: [], ultima: null };
    if (!b.alvos.some((a) => a.office_id === alvo.office_id && a.client_id === alvo.client_id)) b.alvos.push(alvo);
    buscas.set(k, b);
  };

  // Advogados: titular da OAB (holder_name) e o perfil dono da OAB (owner_id)
  type OabR = { id: string; office_id: string; holder_name: string | null; owner_id: string | null; offices: unknown };
  const oabs: OabR[] = [];
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error: eO } = await sb.from("oabs")
      .select("id, office_id, holder_name, owner_id, offices!inner(status, trial_ends_at)").eq("active", true)
      .order("id").range(from, from + 999);
    if (eO) return { error: eO.message };
    oabs.push(...((data ?? []) as OabR[]));
    if (!data || data.length < 1000) break;
  }
  const ativas = oabs.filter((o) => escritorioAtivo(o.offices));
  const donos = [...new Set(ativas.map((o) => o.owner_id).filter((x): x is string => !!x))];
  const nomeDono = new Map<string, string>();
  for (const parte of chunk(donos, 200)) {
    const { data } = await sb.from("profiles").select("id, full_name").in("id", parte);
    for (const p of (data ?? []) as { id: string; full_name: string | null }[]) if (p.full_name) nomeDono.set(p.id, p.full_name);
  }
  for (const o of ativas) {
    add("advogado", o.holder_name, { office_id: o.office_id, oab_id: o.id });
    // Nome do perfil só quando é uma forma do titular conferido da OAB: o perfil é editável, e trocá-lo pelo nome
    // de outro advogado daria as publicações dele sem cadastrar (e pagar) a OAB.
    const doDono = o.owner_id ? nomeDono.get(o.owner_id) : null;
    if (doDono && nomePerfilCompativel(doDono, o.holder_name)) add("advogado", doDono, { office_id: o.office_id, oab_id: o.id });
  }

  // Clientes: os marcados para vigiar e os que ainda não têm processo
  type CliR = { id: string; office_id: string; name: string; vigiar_nome: boolean | null; offices: unknown };
  const clientes: CliR[] = [];
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await sb.from("clients")
      .select("id, office_id, name, vigiar_nome, offices!inner(status, trial_ends_at)")
      .order("id").range(from, from + 999);
    if (error) return { error: error.message, migracao: faltaMigracao(error) };
    clientes.push(...((data ?? []) as CliR[]));
    if (!data || data.length < 1000) break;
  }
  const ativosCli = clientes.filter((c) => escritorioAtivo(c.offices) && nomeBuscavel(c.name));
  const comProcesso = new Set<string>();
  // Reconsulta só os clientes que faltam: o teto de 1000 linhas por resposta não pode esconder ninguém.
  for (const parte of chunk(ativosCli.filter((c) => !c.vigiar_nome).map((c) => c.id), 150)) {
    for (const tabela of ["processes", "process_parties"] as const) {
      const falta = new Set(parte.filter((id) => !comProcesso.has(id)));
      while (falta.size) {
        const { data, error } = await sb.from(tabela).select("client_id").in("client_id", [...falta]).limit(1000);
        if (error || !data?.length) break;
        for (const r of data as { client_id: string | null }[]) if (r.client_id) { comProcesso.add(r.client_id); falta.delete(r.client_id); }
        if (data.length < 1000) break;
      }
    }
  }
  for (const c of ativosCli) {
    if (c.vigiar_nome || !comProcesso.has(c.id)) add("cliente", c.name, { office_id: c.office_id, client_id: c.id, nomeCliente: c.name });
  }

  // Rodízio: última busca de cada nome
  const lista = [...buscas.values()];
  for (const tipo of ["advogado", "cliente"] as const) {
    const normas = lista.filter((b) => b.tipo === tipo).map((b) => b.norm);
    for (const parte of chunk(normas, 150)) {
      const { data, error } = await sb.from("djen_name_watch").select("nome_norm, last_checked_at").eq("tipo", tipo).in("nome_norm", parte);
      if (error) return { error: error.message, migracao: faltaMigracao(error) };
      const m = new Map((data ?? []).map((r: { nome_norm: string; last_checked_at: string | null }) => [r.nome_norm, r.last_checked_at] as [string, string | null]));
      for (const b of lista) if (b.tipo === tipo && m.has(b.norm)) b.ultima = m.get(b.norm) ?? null;
    }
  }
  return lista;
}

/**
 * Busca semanal por nome exato:
 *  - advogado (nomeAdvogado): comunicações que citam o advogado mas NÃO trazem OAB do escritório
 *    (o tribunal digitou a OAB errado) → possível publicação para o escritório confirmar;
 *  - cliente (nomeParte): comunicações com o cliente entre os destinatários → aviso "Possível citação".
 * Cada nome é consultado uma vez para todos os escritórios que o acompanham.
 */
export async function buscarPossiveisPorNome(opts?: { budgetMs?: number; limite?: number }) {
  const sb = createAdminClient();
  const deadline = Date.now() + (opts?.budgetMs ?? 250_000);
  const limite = Math.max(1, Math.min(opts?.limite ?? 60, 300));
  const hoje = hojeBR();
  try {
    const { error: eT } = await sb.from("possible_publications").select("id").limit(1);
    if (eT) return faltaMigracao(eT) ? { skipped: true as const, motivo: MIGRACAO } : { skipped: false as const, error: eT.message.slice(0, 300) };

    const montadas = await montarBuscas(sb);
    if (!Array.isArray(montadas)) {
      return montadas.migracao ? { skipped: true as const, motivo: MIGRACAO } : { skipped: false as const, error: montadas.error.slice(0, 300) };
    }
    const corte = Date.now() - (NOMES_INTERVALO_DIAS - 0.5) * 86_400_000;
    const devidas = montadas
      .filter((b) => !b.ultima || Date.parse(b.ultima) < corte)
      .sort((a, b) => (a.tipo === b.tipo ? (a.ultima ?? "").localeCompare(b.ultima ?? "") : a.tipo === "advogado" ? -1 : 1))
      .slice(0, limite);

    const chaves = cacheChaves(sb);
    const chavesAtivas = cacheChaves(sb, true);
    const porEscritorioAdv = new Map<string, number>();
    let consultados = 0, novas = 0, ignorados = 0;
    let parada: string | null = null;

    for (const b of devidas) {
      if (Date.now() > deadline - 8_000) break;
      try {
        const q = {
          ...(b.tipo === "advogado" ? { nomeAdvogado: b.nome } : { nomeParte: b.nome }),
          dataInicio: inicioJanela(b.ultima, hoje, NOMES_INTERVALO_DIAS, 14),
          dataFim: hoje,
        };
        const p1 = await fetchDjenPage({ ...q, pagina: 1, itensPorPagina: DJEN_PAGE_SIZE }, { deadline });
        let items: DjenItem[] = [];
        if (p1.count > NOMES_MAX_RESULTADOS) {
          ignorados++;
        } else {
          items = p1.rawLength < DJEN_PAGE_SIZE ? p1.items : (await fetchDjenAll(q, { deadline, primeiraPagina: p1 })).items;
        }
        items = items.filter((it) => !isCancelada(it));
        let achados = 0;

        // Nome de cliente que é de advogado: a busca por parte não traz as publicações dele como advogado
        // (essas só pela OAB, dentro do limite do plano). Uma consulta curta pelo nome do advogado só para
        // avisar o escritório (Possíveis publicações) e oferecer incluir a OAB ou trocar de plano.
        let comoAdvogado: DjenItem[] = [];
        let advConferido = false;
        let paradaDepois: string | null = null;
        if (b.tipo === "cliente" && Date.now() < deadline - 15_000) {
          try {
            const pa = await fetchDjenPage({ nomeAdvogado: b.nome, dataInicio: addDaysISO(hoje, -NOMES_ADV_JANELA_DIAS), dataFim: hoje, pagina: 1, itensPorPagina: 10 }, { deadline });
            comoAdvogado = pa.items.filter((it) => !isCancelada(it) && itemCitaAdvogado(it, b.nome));
            advConferido = true;
          } catch (e) {
            // Consulta só do aviso: limite do DJEN aqui não perde a busca principal deste nome (já feita).
            // Grava o que achou e encerra a rodada depois deste nome.
            if (e instanceof RetryLater) paradaDepois = e.message;
            else console.error("busca por nome (advogado do cliente)", (e as Error).message);
          }
        }

        for (const alvo of b.alvos) {
          const minhas = await chaves(alvo.office_id);
          if (b.tipo === "cliente" && alvo.client_id && advConferido) {
            await marcarNomeDeAdvogado(sb, alvo, [...items, ...comoAdvogado], b.nome, await chavesAtivas(alvo.office_id));
          }
          const deste = items.filter((it) => b.tipo === "advogado"
            ? itemCitaAdvogado(it, b.nome) && !itemTemOab(it, minhas)
            : itemSoComoParte(it, b.nome));
          if (!deste.length) continue;
          // Já capturada pelo escritório (por OAB ou por número): não é "possível"
          const hashes = deste.map((it) => it.hash ?? String(it.id));
          const ja = new Set<string>();
          for (const parte of chunk(hashes, 100)) {
            const { data } = await sb.from("publications").select("hash").eq("office_id", alvo.office_id).in("hash", parte);
            for (const r of (data ?? []) as { hash: string }[]) ja.add(r.hash);
          }
          const linhas = deste.filter((it) => !ja.has(it.hash ?? String(it.id))).map((it) => linhaPossivel(it, b, alvo));
          if (!linhas.length) continue;
          const { data: ins, error } = await sb.from("possible_publications")
            .upsert(linhas, { onConflict: "office_id,hash", ignoreDuplicates: true }).select("id");
          if (error) { console.error("possible_publications", error.message); continue; }
          const n = ins?.length ?? 0;
          if (!n) continue;
          novas += n;
          achados += n;
          if (b.tipo === "advogado") {
            porEscritorioAdv.set(alvo.office_id, (porEscritorioAdv.get(alvo.office_id) ?? 0) + n);
          } else {
            await notificarEscritorio(sb, alvo.office_id, `Possível citação de ${(alvo.nomeCliente ?? b.nome).slice(0, 80)}`,
              n === 1 ? "Uma comunicação no DJEN cita o nome do cliente. Confira e aceite ou descarte."
                : `${n} comunicações no DJEN citam o nome do cliente. Confira e aceite ou descarte.`,
              // O título traz o nome do cliente: só quem vê publicações e clientes recebe.
              "/app/publicacoes/possiveis", "publicacao", false, ["pub.ver", "cliente.ver"]);
          }
        }
        consultados++;
        await sb.from("djen_name_watch").upsert({
          tipo: b.tipo, nome_norm: b.norm, last_checked_at: new Date().toISOString(), last_found: achados, updated_at: new Date().toISOString(),
        }, { onConflict: "tipo,nome_norm" });
        if (paradaDepois) { parada = paradaDepois; break; }
      } catch (e) {
        if (e instanceof RetryLater) { parada = e.message; break; }
        console.error("busca por nome", b.tipo, (e as Error).message);
      }
    }

    for (const [officeId, n] of porEscritorioAdv) {
      await notificarEscritorio(sb, officeId,
        n === 1 ? "1 possível publicação pelo nome do advogado" : `${n} possíveis publicações pelo nome do advogado`,
        "O DJEN trouxe comunicações com o nome, mas sem a OAB cadastrada. Confira se são do escritório.",
        "/app/publicacoes/possiveis", "publicacao", false, ["pub.ver"]);
    }
    return { skipped: false as const, nomes: montadas.length, consultados, novas, ignorados, pendentes: Math.max(0, devidas.length - consultados), parada };
  } catch (e) {
    return { skipped: false as const, error: (e as Error).message.slice(0, 300) };
  }
}

/**
 * Grava no cliente que o nome dele aparece como advogado no DJEN (fora das OABs ATIVAS do escritório), com a OAB vista.
 * Só marca quando o nome leva a UMA única OAB: várias OABs para o mesmo nome são homônimos, e o aviso não pode
 * sugerir cadastrar a OAB de um estranho. Sem achado (ou ambíguo), limpa a marca e o aviso some.
 * Coluna ausente (migração 20261218000100_1 pendente): ignora.
 */
async function marcarNomeDeAdvogado(sb: SB, alvo: Alvo, items: DjenItem[], nome: string, ativas: Set<string>) {
  const achados = items.map((it) => oabsDoNomeComoAdvogado(it, nome, ativas)).filter((x) => x.length);
  const distintas = new Set(achados.flat().filter(Boolean));
  const oab = distintas.size === 1 ? [...distintas][0] : null;
  const marcar = achados.length > 0 && distintas.size <= 1;
  const { error } = await sb.from("clients")
    .update(marcar
      ? { nome_como_advogado_em: new Date().toISOString(), nome_como_advogado_oab: oab }
      : { nome_como_advogado_em: null, nome_como_advogado_oab: null })
    .eq("id", alvo.client_id!).eq("office_id", alvo.office_id);
  if (error && !faltaMigracao(error)) console.error("clients.nome_como_advogado", error.message);
}

function linhaPossivel(it: DjenItem, b: Busca, alvo: Alvo) {
  const numero = (it.numero_processo ?? "").replace(/\D/g, "");
  const item = { ...it, texto: (it.texto ?? "").slice(0, ITEM_TEXTO_MAX) };
  return {
    office_id: alvo.office_id,
    origem: b.tipo,
    status: "pendente",
    nome_buscado: b.nome.slice(0, 200),
    client_id: alvo.client_id ?? null,
    oab_id: alvo.oab_id ?? null,
    hash: it.hash ?? String(it.id),
    djen_id: it.id ?? null,
    tribunal: it.siglaTribunal ?? null,
    orgao: it.nomeOrgao ?? null,
    id_orgao: it.idOrgao ?? null,
    tipo_comunicacao: it.tipoComunicacao ?? null,
    numero_processo: numero || null,
    numero_processo_mask: it.numeroprocessocommascara || null,
    data_disponibilizacao: it.data_disponibilizacao ? String(it.data_disponibilizacao).slice(0, 10) : null,
    trecho: cleanDjenText(it.texto).slice(0, TRECHO_MAX) || null,
    item,
  };
}

/**
 * Aceitar: importa a comunicação para as publicações do escritório pelo pipeline normal
 * (vínculo ao processo, partes, polo, fila de IA). Quem chama já conferiu sessão e permissão.
 */
export async function importarPossivel(officeId: string, possivelId: string, userId: string):
  Promise<{ ok: true; publicationId: string | null } | { ok: false; error: string }> {
  const sb = createAdminClient();
  const { data: row, error } = await sb.from("possible_publications")
    .select("id, status, hash, oab_id, item").eq("id", possivelId).eq("office_id", officeId).maybeSingle();
  if (error) return { ok: false, error: faltaMigracao(error) ? "Recurso ainda não ativado neste ambiente." : "Não foi possível abrir." };
  if (!row) return { ok: false, error: "Possível publicação não encontrada." };
  if (row.status !== "pendente") return { ok: false, error: "Esta possível publicação já foi tratada." };
  const item = row.item as DjenItem;
  if (!item || (!item.hash && !item.id) || !item.data_disponibilizacao) return { ok: false, error: "Dados da comunicação incompletos." };
  if (isCancelada(item)) return { ok: false, error: "O tribunal cancelou esta comunicação." };

  // Reserva a decisão antes de importar (só se ainda pendente): um descarte simultâneo não é sobrescrito.
  const decididoEm = new Date().toISOString();
  const { data: reservada, error: eR } = await sb.from("possible_publications")
    .update({ status: "aceita", decided_by: userId, decided_at: decididoEm })
    .eq("id", possivelId).eq("office_id", officeId).eq("status", "pendente").select("id");
  if (eR) return { ok: false, error: "Não foi possível salvar. Tente de novo." };
  if (!reservada?.length) return { ok: false, error: "Esta possível publicação já foi tratada." };
  const devolver = () => sb.from("possible_publications")
    .update({ status: "pendente", decided_by: null, decided_at: null })
    .eq("id", possivelId).eq("office_id", officeId).eq("status", "aceita").is("publication_id", null);

  try {
    const mapa = await cacheMapaOabs(sb)(officeId);
    // Só a OAB que está de fato no item. A OAB do escritório que foi buscada pelo nome NÃO entra:
    // com ela o processo pareceria "coberto pela captura por OAB" e sairia do monitor por número.
    await gravarItens(sb, officeId, (it) => oabsDoEscritorioNoItem(it, mapa)[0] ?? null, [item], mapa);
    const hash = item.hash ?? String(item.id);
    const { data: pub } = await sb.from("publications").select("id").eq("office_id", officeId).eq("hash", hash).maybeSingle();
    const publicationId = (pub as { id: string } | null)?.id ?? null;
    if (!publicationId) {
      await devolver();
      return { ok: false, error: "Não foi possível importar agora. Tente de novo." };
    }
    await sb.from("possible_publications").update({ publication_id: publicationId })
      .eq("id", possivelId).eq("office_id", officeId);
    return { ok: true, publicationId };
  } catch (e) {
    await devolver();
    throw e;
  }
}

// =====================================================================
// 3. Último envio por tribunal (/comunicacao/tribunal)
// =====================================================================

/** Atualiza o cache diário de tribunais (djen_tribunais). */
export async function atualizarTribunaisDjen() {
  const sb = createAdminClient();
  try {
    const lista = await fetchDjenTribunais();
    if (!lista.length) return { ok: false as const, error: "Resposta vazia do DJEN." };
    const agora = new Date().toISOString();
    for (const parte of chunk(lista, 200)) {
      const { error } = await sb.from("djen_tribunais").upsert(parte.map((t) => ({
        sigla: t.sigla, nome: t.nome, uf: t.uf, data_ultimo_envio: t.dataUltimoEnvio, ativo: t.ativo, updated_at: agora,
      })), { onConflict: "sigla" });
      if (error) return faltaMigracao(error) ? { ok: false as const, skipped: true, motivo: MIGRACAO } : { ok: false as const, error: error.message.slice(0, 300) };
    }
    return { ok: true as const, tribunais: lista.length };
  } catch (e) {
    return { ok: false as const, error: (e as Error).message.slice(0, 300) };
  }
}

export type TribunalSemPublicar = { sigla: string; nome: string | null; ultimo: string; diasUteis: number };

/**
 * Tribunais que não publicam no DJEN há mais de `limite` dias úteis (até ontem; feriados do tribunal contam).
 * Lê o cache diário (djen_tribunais). Sem cache ou sem migração → lista vazia. Não lança.
 */
export async function tribunaisSemPublicar(siglas: string[], limite = 3): Promise<TribunalSemPublicar[]> {
  const lista = [...new Set(siglas.map((s) => (s ?? "").trim().toUpperCase()).filter((s) => /^[A-Z0-9-]{2,20}$/.test(s)))].slice(0, 60);
  if (!lista.length) return [];
  try {
    const sb = createAdminClient();
    const { data, error } = await sb.from("djen_tribunais").select("sigla, nome, data_ultimo_envio").in("sigla", lista);
    if (error || !data?.length) return [];
    const ontem = addDaysISO(hojeBR(), -1);
    const out: TribunalSemPublicar[] = [];
    for (const r of data as { sigla: string; nome: string | null; data_ultimo_envio: string | null }[]) {
      if (!r.data_ultimo_envio) continue;
      const ultimo = String(r.data_ultimo_envio).slice(0, 10);
      if (ultimo >= ontem) continue;
      const feriados = new Set((await holidaysFor(r.sigla)).map((h) => String(h.day).slice(0, 10)));
      const diasUteis = diasUteisEntre(ultimo, ontem, feriados);
      if (diasUteis > limite) out.push({ sigla: r.sigla, nome: r.nome, ultimo, diasUteis });
    }
    return out.sort((a, b) => a.ultimo.localeCompare(b.ultimo));
  } catch {
    return [];
  }
}

/** Um tribunal: devolve o atraso (mais de 3 dias úteis sem publicar) ou null. Para usar em qualquer tela. */
export async function getTribunalSemPublicar(sigla: string | null | undefined): Promise<TribunalSemPublicar | null> {
  if (!sigla) return null;
  return (await tribunaisSemPublicar([sigla]))[0] ?? null;
}

/** Texto curto do aviso: "TJSP não publica desde 02/12". */
export const avisoSemPublicar = (t: TribunalSemPublicar) =>
  `${t.sigla} não publica desde ${t.ultimo.slice(8, 10)}/${t.ultimo.slice(5, 7)}`;

/** Tribunais com publicação do escritório nos últimos 30 dias (para o cabeçalho das telas). */
export async function tribunaisDoEscritorio(officeId: string): Promise<string[]> {
  try {
    const sb = createAdminClient();
    const desde = addDaysISO(hojeBR(), -30);
    const { data } = await sb.from("publications").select("tribunal").eq("office_id", officeId)
      .gte("data_disponibilizacao", desde).not("tribunal", "is", null).limit(2000);
    return [...new Set(((data ?? []) as { tribunal: string | null }[]).map((r) => (r.tribunal ?? "").toUpperCase()).filter(Boolean))];
  } catch {
    return [];
  }
}

// =====================================================================
// 4. Caderno: reprocessamento do dia (versão mudou) → reconsulta as OABs
// =====================================================================

const CADERNO_DIAS = 3;          // confere os últimos 3 dias
const CADERNO_MAX_TRIBUNAIS = 40;
const CADERNO_PENDENTE_DIAS = 10; // reconsulta pendente de dias mais antigos que isso é abandonada

/**
 * Para cada tribunal com publicação recente de algum escritório, confere a versão do caderno dos últimos dias.
 * Se a versão (ou o hash) mudou desde a última conferência, o tribunal reprocessou o dia: reconsulta o dia,
 * naquele tribunal, para as OABs dos escritórios que recebem publicações dele (pega inclusões e cancelamentos).
 */
export async function conferirCadernos(opts?: { budgetMs?: number }) {
  const sb = createAdminClient();
  const deadline = Date.now() + (opts?.budgetMs ?? 200_000);
  const hoje = hojeBR();
  try {
    const { error: eT } = await sb.from("djen_cadernos").select("sigla").limit(1);
    if (eT) return faltaMigracao(eT) ? { skipped: true as const, motivo: MIGRACAO } : { skipped: false as const, error: eT.message.slice(0, 300) };

    // Tribunais em uso (e quais escritórios recebem de cada um)
    const desde = addDaysISO(hoje, -30);
    const escritoriosPorTribunal = new Map<string, Set<string>>();
    for (let from = 0; from < 20_000; from += 1000) {
      const { data, error } = await sb.from("publications").select("tribunal, office_id")
        .gte("data_disponibilizacao", desde).not("tribunal", "is", null).order("id").range(from, from + 999);
      if (error) return { skipped: false as const, error: error.message.slice(0, 300) };
      for (const r of (data ?? []) as { tribunal: string; office_id: string }[]) {
        const t = r.tribunal.toUpperCase();
        if (!escritoriosPorTribunal.has(t)) escritoriosPorTribunal.set(t, new Set());
        escritoriosPorTribunal.get(t)!.add(r.office_id);
      }
      if (!data || data.length < 1000) break;
    }
    const tribunais = [...escritoriosPorTribunal.keys()].filter((t) => /^[A-Z0-9-]{2,20}$/.test(t)).sort().slice(0, CADERNO_MAX_TRIBUNAIS);
    const dias = Array.from({ length: CADERNO_DIAS }, (_, i) => addDaysISO(hoje, -(i + 1)));

    // Dias com reprocessamento detectado antes e reconsulta ainda não concluída (corte, 429, erro).
    const reprocessar: { sigla: string; dia: string }[] = [];
    const chaveRep = new Set<string>();
    const marcar = (sigla: string, dia: string) => {
      const k = `${sigla}|${dia}`;
      if (!chaveRep.has(k)) { chaveRep.add(k); reprocessar.push({ sigla, dia }); }
    };
    let comFlag = true;
    {
      const { data: pend, error: eP } = await sb.from("djen_cadernos").select("sigla, dia")
        .eq("meio", "D").eq("pendente_reconsulta", true).gte("dia", addDaysISO(hoje, -CADERNO_PENDENTE_DIAS)).limit(200);
      if (eP) comFlag = false;
      for (const r of (pend ?? []) as { sigla: string; dia: string }[]) marcar(r.sigla, String(r.dia).slice(0, 10));
    }

    let conferidos = 0;
    let parada: string | null = null;
    tribunaisLoop:
    for (const sigla of tribunais) {
      const { data: antes } = await sb.from("djen_cadernos").select("dia, versao, status, total, hash")
        .eq("sigla", sigla).eq("meio", "D").in("dia", dias);
      const anterior = new Map(((antes ?? []) as { dia: string; versao: string | null; status: string | null; total: number | null; hash: string | null }[])
        .map((r) => [String(r.dia).slice(0, 10), r] as const));
      for (const dia of dias) {
        if (Date.now() > deadline - 60_000) break tribunaisLoop;
        const wd = new Date(`${dia}T12:00:00Z`).getUTCDay();
        if (wd === 0 || wd === 6) continue;
        let cad;
        try {
          cad = await fetchDjenCaderno(sigla, dia, "D");
        } catch (e) {
          // IP limitado: para tudo (não insiste em outros tribunais nem reconsulta agora).
          if (e instanceof RetryLater) { parada = e.message; break tribunaisLoop; }
          console.error("caderno", sigla, dia, (e as Error).message);
          continue;
        } finally {
          await sleep(600); // sem cabeçalho de limite: ritmo gentil
        }
        conferidos++;
        if (!cad) continue;
        const mudou = cadernoMudou(anterior.get(dia), cad);
        if (mudou) marcar(sigla, dia);
        const linha = {
          sigla, dia, meio: "D", versao: cad.versao, status: cad.status, total: cad.total, hash: cad.hash,
          checked_at: new Date().toISOString(),
          ...(mudou ? { reprocessado_em: new Date().toISOString(), ...(comFlag ? { pendente_reconsulta: true } : {}) } : {}),
        };
        // A versão nova só é gravada junto com a marca de pendência: se a reconsulta não terminar,
        // a próxima execução retoma o dia (a comparação de versão já não detectaria a mudança).
        await sb.from("djen_cadernos").upsert(linha, { onConflict: "sigla,dia,meio" });
      }
    }

    // Reconsulta os dias reprocessados para as OABs dos escritórios que recebem daquele tribunal
    let reconsultas = 0, inseridas = 0, canceladas = 0;
    const mapas = cacheMapaOabs(sb);
    const novasPorEscritorio = new Map<string, number>();
    for (const { sigla, dia } of reprocessar) {
      if (parada || Date.now() > deadline - 10_000) break;
      const escritorios = [...(escritoriosPorTribunal.get(sigla) ?? [])];
      const grupos = new Map<string, { id: string; office_id: string }[]>();
      let completo = true;
      if (escritorios.length) {
        const { data: oabs, error: eO } = await sb.from("oabs").select("id, office_id, uf, number").eq("active", true).in("office_id", escritorios.slice(0, 500));
        if (eO) completo = false;
        for (const o of (oabs ?? []) as { id: string; office_id: string; uf: string; number: string }[]) {
          const k = chaveOabDjen(o.uf, o.number);
          grupos.set(k, [...(grupos.get(k) ?? []), { id: o.id, office_id: o.office_id }]);
        }
      }
      for (const [k, lista] of grupos) {
        if (Date.now() > deadline - 10_000) { completo = false; break; }
        const [uf, numero] = k.split(":");
        if (!numero) continue;
        try {
          const { items } = await fetchDjenAll({ numeroOab: numero, ufOab: uf, siglaTribunal: sigla, dataInicio: dia, dataFim: dia }, { deadline });
          reconsultas++;
          if (!items.length) continue;
          for (const o of lista) {
            const r = await gravarItens(sb, o.office_id, o.id, items, await mapas(o.office_id));
            inseridas += r.inseridas.length;
            canceladas += r.canceladas;
            if (r.inseridas.length) novasPorEscritorio.set(o.office_id, (novasPorEscritorio.get(o.office_id) ?? 0) + r.inseridas.length);
          }
        } catch (e) {
          completo = false;
          if (e instanceof RetryLater) { parada = e.message; break; }
          console.error("caderno reconsulta", sigla, dia, (e as Error).message);
        }
      }
      // Só limpa a pendência quando todas as OABs do dia foram reconsultadas.
      if (completo && comFlag) {
        await sb.from("djen_cadernos").update({ pendente_reconsulta: false }).eq("sigla", sigla).eq("dia", dia).eq("meio", "D");
      }
    }
    for (const [officeId, n] of novasPorEscritorio) {
      await notificarEscritorio(sb, officeId, n === 1 ? "Nova publicação após republicação do diário" : `${n} novas publicações após republicação do diário`,
        "O tribunal reprocessou o diário e conferimos o dia de novo.", "/app/publicacoes", "publicacao", true, ["pub.ver"]);
    }
    return { skipped: false as const, tribunais: tribunais.length, conferidos, reprocessados: reprocessar.length, reconsultas, inseridas, canceladas, parada };
  } catch (e) {
    return { skipped: false as const, error: (e as Error).message.slice(0, 300) };
  }
}
