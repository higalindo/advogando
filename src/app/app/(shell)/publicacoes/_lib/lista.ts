import { rotuloOab } from "@/lib/oab-formato";
import "server-only";
import type { requireOffice } from "@/lib/auth";
import { hojeBR } from "@/lib/sync";
import { escoposDe, addDiasISO, diaBR, partesResumo } from "@/components/app/bits";
import { normalizarNome } from "@/lib/text";
import { completarFeriados, anosEntre } from "@/lib/prazos";
import { isCategoria, type Categoria } from "./categorias";
import { abaDaSituacao, catDaCategoria, passouRecesso } from "./paridade";
import { ehPublicacaoExterna, lerExterna, rotuloOrigemExterna } from "@/lib/intimacao-externa";
import { lerTriagem } from "@/lib/djen-triagem";

type Ctx = Awaited<ReturnType<typeof requireOffice>>;
type Supa = Ctx["supabase"];

/* ---------- Filtros na URL ---------- */

/**
 * "todas" = caixa aberta (para ler e lidas, sem arquivadas e descartadas), como "Todas" nas outras caixas de publicação.
 * "tudo" (em Mais) = tudo, inclusive sem providência e descartadas (era o "Todas" de antes).
 */
export type Aba = "novas" | "prazo" | "decidir" | "lidas" | "todas" | "ciencia" | "confirmadas" | "arquivadas" | "descartadas" | "tudo";
export const ABAS_PRINCIPAIS: [Aba, string][] = [["novas", "Para ler"], ["prazo", "A confirmar"], ["decidir", "Leia e decida"], ["lidas", "Lidas"], ["todas", "Todas"]];
export const ABAS_MAIS: [Aba, string][] = [["ciencia", "Só ciência"], ["confirmadas", "Com prazo confirmado"], ["arquivadas", "Sem providência"], ["descartadas", "Descartadas"], ["tudo", "Tudo, inclusive arquivadas"]];
const TODAS_ABAS = [...ABAS_PRINCIPAIS, ...ABAS_MAIS].map(([k]) => k);
export const ROTULO_ABA: Record<Aba, string> = Object.fromEntries([...ABAS_PRINCIPAIS, ...ABAS_MAIS]) as Record<Aba, string>;

/** Ordem da lista (?ordem=). Vazio = padrão da aba: "A confirmar" pela data fatal, as demais pelas mais recentes. */
export type Ordem = "recentes" | "fatal" | "tribunal";
export const ORDENS: [Ordem, string][] = [["recentes", "Mais recentes"], ["fatal", "Data fatal mais próxima"], ["tribunal", "Tribunal"]];
export const ordemPadrao = (f: Aba): Ordem => (f === "prazo" ? "fatal" : "recentes");
export const ordemEfetiva = (f: { f: Aba; ordem: Ordem | "" }): Ordem => f.ordem || ordemPadrao(f.f);

/** "Leia e decida": além de leia_decida, os atos que pedem decisão do advogado. */
export const CATEGORIAS_DECIDIR: Categoria[] = ["leia_decida", "sentenca", "decisao", "despacho", "acordao", "citacao", "edital", "pagamento"];

/** ?oab=nenhuma: publicações captadas sem OAB do escritório (pelo número do processo ou pelo nome). */
export const SEM_OAB = "nenhuma";

export type Filtros = { f: Aba; q: string; trib: string; cat: Categoria | ""; oab: string; org: string; ordem: Ordem | ""; p: number };
export const PAGINA = 30;

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORG_ID_RE = /^id:(\d{1,15})$/;

/** O termo tem ao menos uma letra ou número? (sem isso não há o que buscar) */
export const temLetraOuNumero = (s: string) => /[\p{L}\p{N}]/u.test(s);

export function lerFiltros(sp: Record<string, string | string[] | undefined>): Filtros {
  // Aliases: ?situacao= (awareness, confirmed, archived, dismissed…) e ?categoria=. Valor desconhecido é ignorado.
  const f = um(sp.f) || abaDaSituacao(um(sp.situacao));
  const cat = um(sp.cat) || catDaCategoria(um(sp.categoria));
  const oab = um(sp.oab);
  const ordem = um(sp.ordem);
  const trib = um(sp.trib).toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12);
  // Vara/órgão: "id:123" (id do DJEN) ou o nome exatamente como gravado (sem trim: o filtro compara igual)
  const org = um(sp.org).slice(0, 500);
  return {
    f: (TODAS_ABAS as string[]).includes(f) ? (f as Aba) : "novas",
    // Busca só com sinais (ex.: "%%", "---"): conta como vazia (a caixa avisa "Digite letras ou números").
    q: temLetraOuNumero(um(sp.q)) ? um(sp.q).trim().slice(0, 80) : "",
    trib,
    cat: isCategoria(cat) ? cat : "",
    oab: UUID_RE.test(oab) || oab === SEM_OAB ? oab : "",
    org: temLetraOuNumero(org) ? org : "",
    ordem: ORDENS.some(([k]) => k === ordem) ? (ordem as Ordem) : "",
    p: Math.min(1000, Math.max(1, Math.trunc(Number(um(sp.p))) || 1)),
  };
}

/** Query string dos filtros (sem página 1 e sem valores vazios). */
export function qsDe(f: Filtros, extra: Partial<Record<keyof Filtros, string | number>> = {}): string {
  const all: Record<string, string> = {};
  const src = { ...f, ...extra } as Record<string, string | number>;
  for (const k of ["f", "q", "trib", "cat", "oab", "org", "ordem", "p"] as const) {
    const v = src[k];
    if (v === undefined || v === null || v === "") continue;
    if (k === "f" && v === "novas") continue;
    if (k === "p" && Number(v) <= 1) continue;
    all[k] = String(v);
  }
  return new URLSearchParams(all).toString();
}

export const temFiltro = (f: Filtros) => !!(f.q || f.trib || f.cat || f.oab || f.org);

/** Termo de busca: número do processo (só dígitos) ou texto limpo para ilike/or do PostgREST. */
export function termoBusca(q: string): { digits: string | null; texto: string | null } {
  const t = q.trim().slice(0, 80);
  if (!t) return { digits: null, texto: null };
  const digits = t.replace(/\D/g, "");
  if (digits.length >= 7 && digits.length === t.replace(/[.\-\s/]/g, "").length) return { digits, texto: null };
  const limpo = t.replace(/[%_\\(),"'*:;{}[\]]/g, " ").replace(/\s+/g, " ").trim();
  return { digits: null, texto: limpo.length >= 2 ? limpo : null };
}

/** Filtro de órgão: id do DJEN ("id:123") ou nome exato. */
export function orgaoDoFiltro(org: string): { id: number | null; nome: string | null } {
  if (!org) return { id: null, nome: null };
  const m = ORG_ID_RE.exec(org);
  return m ? { id: Number(m[1]), nome: null } : { id: null, nome: org };
}

/** `partes`: busca também nas partes (publications.partes_busca, migração 20261210000200_1). */
const orBusca = (t: string, partes = true) => ["ai_title", "ai_ato", "tipo_comunicacao", "orgao", "numero_processo_mask", "texto", ...(partes ? ["partes_busca"] : [])]
  .map((c) => `${c}.ilike."%${t}%"`).join(",");

/* ---------- Itens ---------- */

export type PubItem = {
  id: string;
  titulo: string;
  resumo: string | null;
  aiStatus: string;
  urgencia: string | null;
  tribunal: string | null;
  orgao: string | null;
  numero: string | null;
  data: string;
  status: string;
  processId: string | null;
  ativo: boolean;
  edital: boolean;
  categoria: Categoria | null;
  partes: string | null;
  anteriorMonitoramento: boolean;
  /** Intimação colada pelo usuário (item 2.1): selo e data informada (ciência ou Diário) no lugar da do DJEN. */
  externa: { rotulo: string; modo: "ciencia" | "diario"; data: string } | null;
  /** Lida ou não lida é uma marca à parte (read_at), também em arquivadas e descartadas. */
  naoLida: boolean;
  /**
   * Primeira captura: o prazo já estava vencido quando o escritório entrou e a publicação foi direto para "Lidas"
   * (src/lib/djen-triagem.ts). Data fatal calculada (AAAA-MM-DD). Some se a pessoa reabrir ou lançar um prazo.
   */
  vencidoNaEntrada: string | null;
  /** `recesso`: a contagem passou pelo recesso forense e o vencimento caiu depois dele. */
  prazo: { status: "sugerido" | "confirmado" | "cumprido"; fim: string | null; meta: string | null; recesso: boolean } | null;
  /**
   * Audiência lida na publicação (audiencias_sugeridas, migração opcional 20261215000100_1): a que espera
   * confirmação ou, sem pendente, a que já foi para a agenda. Sem a tabela ou em falha, fica null.
   */
  audiencia: { status: "sugerida" | "confirmada"; data: string; hora: string | null } | null;
};

export type Contagens = Partial<Record<Aba | "canceladas", number>>;

export type Lista = {
  itens: PubItem[];
  total: number;
  /** Página mostrada: a pedida (filtros.p), limitada à última que existe. */
  pagina: number;
  contagens: Contagens | null;
  tribunais: { tribunal: string; n: number }[];
  oabs: { id: string; label: string }[];
  /** Varas/órgãos da caixa (filtro). `valor` vai para ?org= */
  orgaos: { valor: string; label: string; n: number }[];
  /** Equipe (responsável da tarefa criada pelo menu do cartão). */
  membros: { id: string; nome: string }[];
  feriadosRows: { day: string; scope: string | null }[];
  /** A lista está ordenada pela data fatal a partir dos prazos: só aparecem publicações com prazo em aberto. */
  soComPrazo: boolean;
  erro: boolean;
};

/**
 * `oabs!publications_oab_id_fkey`: com publication_oabs (20261206000008) há dois caminhos publications→oabs
 * (a FK oab_id e a tabela de ligação). Sem a dica, o PostgREST recusa o embed (PGRST201) e a lista inteira falha.
 */
const COLS_BASE = "id, read_at, ai_title, ai_summary, ai_urgencia, ai_status, tribunal, orgao, numero_processo_mask, tipo_comunicacao, data_disponibilizacao, status, process_id, ativo, meio, oab_id, destinatarios, partes:ai_json->partes, hash, externa:ai_json->externa, triagem:ai_json->triagem, oabs!publications_oab_id_fkey(created_at)";
const COLS_NOVAS = `${COLS_BASE}, categoria`;

type Row = Record<string, unknown>;
type Dl = { status?: string; data_fim?: string | null; meta_interna?: string | null; data_inicio?: string | null };

function paraItem(r: Row, dls: Dl[]): PubItem {
  const destinatarios = Array.isArray(r.destinatarios)
    ? (r.destinatarios as { nome?: string; polo?: string }[]).map((d) => ({ ...d, nome: normalizarNome(d?.nome) }))
    : [];
  const partesIA = Array.isArray(r.partes) ? (r.partes as unknown[]).map((p) => (typeof p === "string" ? normalizarNome(p) : p)) : [];
  const oab = r.oabs as { created_at?: string } | null;
  const data = String(r.data_disponibilizacao ?? "").slice(0, 10);
  const sug = dls.find((d) => d.status === "sugerido");
  const conf = dls.find((d) => d.status === "confirmado") ?? dls.find((d) => d.status === "cumprido");
  const dl = sug ?? conf;
  const ext = ehPublicacaoExterna(r) ? lerExterna({ externa: r.externa }) : null;
  const triagem = r.status === "lida" && !dl ? lerTriagem(r.triagem) : null;
  return {
    id: String(r.id),
    titulo: String(r.ai_title ?? r.tipo_comunicacao ?? "Publicação"),
    resumo: (r.ai_summary as string | null) ?? null,
    aiStatus: String(r.ai_status ?? "pending"),
    urgencia: (r.ai_urgencia as string | null) ?? null,
    tribunal: (r.tribunal as string | null) ?? null,
    orgao: (r.orgao as string | null) ?? null,
    numero: (r.numero_processo_mask as string | null) ?? null,
    data,
    status: String(r.status ?? "nova"),
    processId: (r.process_id as string | null) ?? null,
    ativo: r.ativo !== false,
    edital: r.meio === "E",
    categoria: isCategoria(r.categoria) ? r.categoria : null,
    partes: partesResumo(destinatarios, partesIA),
    anteriorMonitoramento: !!(oab?.created_at && data && data < diaBR(oab.created_at)),
    externa: ehPublicacaoExterna(r) ? { rotulo: rotuloOrigemExterna(ext?.fonte), modo: ext?.modo ?? "ciencia", data: ext?.data_informada ?? data } : null,
    naoLida: r.read_at == null && r.ativo !== false,
    vencidoNaEntrada: triagem?.data_fim ?? null,
    prazo: dl ? {
      status: dl.status as "sugerido" | "confirmado" | "cumprido", fim: dl.data_fim ?? null, meta: dl.meta_interna ?? null,
      recesso: passouRecesso(dl.data_inicio ?? data, dl.data_fim),
    } : null,
    audiencia: null,
  };
}

/** PostgREST: offset além do total (PGRST103 / HTTP 416). Não é falha: a página só está vazia. */
const foraDoFim = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "PGRST103" || /range not satisfiable|requested range/i.test(e.message ?? ""));

/** Situações de prazo listadas quando a lista sai dos prazos (aba "A confirmar" ou ordem pela data fatal). */
function statusDosPrazos(f: Aba): string[] {
  if (f === "prazo") return ["sugerido"];
  if (f === "confirmadas") return ["confirmado", "cumprido"];
  return ["sugerido", "confirmado"];
}

/**
 * Contadores de antes da migração 20261210000200_1: "todas" contava tudo e não havia "tudo".
 * Ajusta ao significado novo (caixa aberta = para ler + lidas) para o número bater com a lista.
 */
function ajustarTodas(c: Contagens): Contagens {
  if (c.tudo !== undefined) return c;
  return { ...c, tudo: c.todas, todas: (c.novas ?? 0) + (c.lidas ?? 0) };
}

/* Builder do PostgREST: tipado como "qualquer filtro encadeável" para reusar entre as duas consultas. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Q = any;

/** Lista paginada + contadores por aba + dados dos filtros. Nunca lança: em erro devolve lista vazia com `erro`. */
export async function carregarLista(ctx: Ctx, f: Filtros): Promise<Lista> {
  const sb: Supa = ctx.supabase;
  const officeId = ctx.office.id;
  const busca = termoBusca(f.q);
  const org = orgaoDoFiltro(f.org);
  const ordem = ordemEfetiva(f);
  const pelosPrazos = f.f === "prazo" || ordem === "fatal";

  /** Filtros da aba e dos campos sobre a publicação. `pre` = "publications." quando a consulta parte de deadlines. */
  const filtrosPub = (q0: Q, pre: string, comCategoria: boolean, pivot: boolean): Q => {
    let q = q0;
    const c = (col: string) => `${pre}${col}`;
    switch (f.f) {
      case "prazo": q = q.eq(c("ativo"), true); break;
      case "novas": q = q.eq(c("status"), "nova").eq(c("ativo"), true); break;
      case "decidir": q = q.eq(c("status"), "nova").eq(c("ativo"), true); if (comCategoria) q = q.in(c("categoria"), CATEGORIAS_DECIDIR); break;
      case "lidas": q = q.eq(c("status"), "lida").eq(c("ativo"), true); break;
      case "arquivadas": q = q.eq(c("status"), "arquivada").eq(c("ativo"), true); break;
      case "descartadas": q = q.eq(c("status"), "descartada").eq(c("ativo"), true); break;
      case "ciencia": q = q.neq(c("status"), "descartada").eq(c("ativo"), true); if (comCategoria) q = q.eq(c("categoria"), "so_ciencia"); break;
      case "confirmadas": q = q.eq(c("ativo"), true); break;
      case "todas": q = q.in(c("status"), ["nova", "lida"]).eq(c("ativo"), true); break;
      case "tudo": break;
    }
    if (f.trib) q = q.eq(c("tribunal"), f.trib);
    if (f.cat && comCategoria) q = q.eq(c("categoria"), f.cat);
    if (org.id != null) q = q.eq(c("id_orgao"), org.id);
    if (org.nome) q = q.eq(c("orgao"), org.nome);
    if (f.oab === SEM_OAB) q = q.is(c("oab_id"), null);
    else if (f.oab) q = pivot ? q.eq(c("publication_oabs.oab_id"), f.oab) : q.eq(c("oab_id"), f.oab);
    if (busca.digits) q = q.like(c("numero_processo"), `%${busca.digits}%`);
    return q;
  };

  /**
   * `viaPivot`: filtro de OAB por publication_oabs (todas as OABs do escritório citadas na comunicação,
   * migração 20261206000008). Sem a tabela, cai para publications.oab_id (a OAB que capturou).
   */
  const rodar = async (cols: string, comCategoria: boolean, viaPivot: boolean, pagina: number, partes = true) => {
    const de = (pagina - 1) * PAGINA, ate = pagina * PAGINA - 1;
    const pivot = !!f.oab && f.oab !== SEM_OAB && viaPivot;
    const colsPub = pivot ? `${cols}, publication_oabs!inner(oab_id)` : cols;

    if (pelosPrazos) {
      // Centrado no prazo, paginado por PUBLICAÇÃO: cada publicação aparece uma vez, no prazo mais próximo.
      // 1) lê só (id do prazo, id da publicação) na ordem da lista, em blocos, e tira as repetidas;
      // 2) fatia a página sobre as publicações distintas (o total bate com o contador da aba);
      // 3) busca as linhas completas só dos prazos da página.
      const montar = (sel: string) => {
        let q: Q = sb.from("deadlines").select(sel as "*").eq("office_id", officeId).in("status", statusDosPrazos(f.f));
        q = filtrosPub(q, "publications.", comCategoria, pivot);
        if (busca.texto) q = q.or(orBusca(busca.texto, partes), { referencedTable: "publications" });
        return q;
      };
      // Desempate final pelo id (único): sem ele, linhas empatadas mudam de ordem entre um bloco e outro.
      const ordenar = (q: Q, tentarRelacionada: boolean): Q => {
        if (ordem === "recentes") return q.order("created_at", { ascending: false }).order("id", { ascending: false });
        if (ordem === "tribunal" && tentarRelacionada) return q.order("publications(tribunal)", { ascending: true }).order("data_fim", { ascending: true, nullsFirst: false }).order("id", { ascending: true });
        return q.order("data_fim", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true }).order("id", { ascending: true });
      };
      const leve = pivot ? "id, publication_id, publications!inner(id, publication_oabs!inner(oab_id))" : "id, publication_id, publications!inner(id)";
      const BLOCO = 1000, LIMITE = 20000;
      const lerTodos = async (tentarRelacionada: boolean) => {
        const vistos = new Set<string>();
        const ordemIds: string[] = [];
        for (let de0 = 0; de0 < LIMITE; de0 += BLOCO) {
          const b = await ordenar(montar(leve), tentarRelacionada).range(de0, de0 + BLOCO - 1);
          if (b.error) return { error: b.error, ids: [] as string[] };
          const linhas = (b.data ?? []) as Row[];
          for (const d of linhas) {
            const pid = String(d.publication_id ?? (d.publications as Row | null)?.id ?? "");
            if (!pid || vistos.has(pid)) continue;
            vistos.add(pid);
            ordemIds.push(String(d.id));
          }
          if (linhas.length < BLOCO) break;
        }
        return { error: null, ids: ordemIds };
      };
      let todos = await lerTodos(true);
      // Ordenar pela coluna da publicação depende da versão do PostgREST: sem suporte, cai para a data fatal.
      if (todos.error && ordem === "tribunal") todos = await lerTodos(false);
      if (todos.error) return { error: todos.error, itens: [] as PubItem[], total: 0 };
      const total = todos.ids.length;
      const daPagina = todos.ids.slice(de, ate + 1);
      // Página além do fim: lista vazia com o total real (a tela oferece voltar), não erro.
      if (!daPagina.length) return { error: null, itens: [] as PubItem[], total };
      const r = await sb.from("deadlines")
        .select(`id, status, data_fim, data_inicio, meta_interna, publications!inner(${colsPub})` as "*")
        .eq("office_id", officeId).in("id", daPagina);
      if (r.error) return { error: r.error, itens: [] as PubItem[], total: 0 };
      const porId = new Map(((r.data ?? []) as Row[]).map((d) => [String(d.id), d]));
      const itens: PubItem[] = [];
      for (const id of daPagina) {
        const d = porId.get(id);
        const pub = d?.publications as Row | null | undefined;
        if (!d || !pub) continue;
        itens.push(paraItem(pub, [{ status: String(d.status), data_fim: d.data_fim as string | null, meta_interna: d.meta_interna as string | null, data_inicio: d.data_inicio as string | null }]));
      }
      return { error: null, itens, total };
    }

    const emb = f.f === "confirmadas" ? "deadlines!inner(status, data_fim, data_inicio, meta_interna)" : "deadlines(status, data_fim, data_inicio, meta_interna)";
    const montar = () => {
      let q: Q = sb.from("publications").select(`${colsPub}, ${emb}` as "*", { count: "exact" }).eq("office_id", officeId);
      q = filtrosPub(q, "", comCategoria, pivot);
      if (f.f === "confirmadas") q = q.in("deadlines.status", ["confirmado", "cumprido"]);
      if (busca.texto) q = q.or(orBusca(busca.texto, partes));
      return q;
    };
    const ordenar = (q: Q): Q => {
      if (ordem === "tribunal") q = q.order("tribunal", { ascending: true, nullsFirst: false });
      // id no fim: a captura grava centenas de linhas com o mesmo created_at; sem desempate único,
      // LIMIT/OFFSET pode repetir ou pular publicações entre páginas.
      return q.order("data_disponibilizacao", { ascending: false }).order("created_at", { ascending: false }).order("id", { ascending: false });
    };
    const r = await ordenar(montar()).range(de, ate);
    if (r.error && foraDoFim(r.error)) { const c = await montar().range(0, 0); return { error: c.error, itens: [] as PubItem[], total: c.count ?? 0 }; }
    if (r.error) return { error: r.error, itens: [] as PubItem[], total: 0 };
    const itens = ((r.data ?? []) as Row[]).map((p) => paraItem(p, (Array.isArray(p.deadlines) ? p.deadlines : []) as Dl[]));
    return { error: null, itens, total: (r.count as number | null) ?? 0 };
  };

  // Contadores: pub_contagens (20261208000300_1, com órgão); sem ela, pub_counts (sem o filtro de órgão: aí não mostra números).
  // "Nenhuma OAB do escritório": p_sem_oab só vai quando ligado (antes da migração 20261210000200_1 a função não tem o parâmetro).
  const semOab = f.oab === SEM_OAB;
  const argsBase = { p_office: officeId, p_q: busca.texto, p_digits: busca.digits, p_trib: f.trib || null, p_cat: f.cat || null, p_oab: f.oab && !semOab ? f.oab : null };
  const contagensP = sb.rpc("pub_contagens", { ...argsBase, p_orgao: org.nome, p_id_orgao: org.id, ...(semOab ? { p_sem_oab: true } : {}) })
    .then(async (r) => {
      if (!r.error && r.data) return ajustarTodas(r.data as Contagens);
      if (org.id != null || org.nome || semOab) return null;
      const v = await sb.rpc("pub_counts", argsBase);
      return v.error || !v.data ? null : ajustarTodas(v.data as Contagens);
    }, () => null);
  const tribunaisP = sb.rpc("pub_tribunais", { p_office: officeId })
    .then((r) => (r.error || !Array.isArray(r.data) ? [] : (r.data as { tribunal: string; n: number }[])), () => []);
  const oabsP = sb.from("oabs").select("id, uf, number, holder_name").eq("office_id", officeId).order("created_at")
    .then((r) => ((r.data ?? []) as { id: string; uf: string; number: string; holder_name: string | null }[])
      .map((o) => ({ id: o.id, label: `${rotuloOab(o.uf, o.number)}${o.holder_name ? ` · ${normalizarNome(o.holder_name)}` : ""}` })), () => []);
  const orgaosP = carregarOrgaos(sb, officeId);
  const membrosP = sb.from("office_members").select("user_id, profiles(full_name, email)").eq("office_id", officeId).order("created_at").limit(200)
    .then((r) => ((r.data ?? []) as unknown as { user_id: string; profiles: { full_name?: string | null; email?: string | null } | null }[])
      .map((m) => ({ id: String(m.user_id), nome: m.profiles?.full_name?.trim() || m.profiles?.email || "Membro da equipe" })), () => []);

  // Categoria vem da migração 20261206000003; sem ela, refaz sem a coluna (a lista continua funcionando).
  // publication_oabs vem da 20261206000008; sem ela, o filtro de OAB usa publications.oab_id.
  // partes_busca vem da 20261210000200_1; sem ela, a busca refaz sem as partes.
  const carregar = async (pagina: number) => {
    let r = await rodar(COLS_NOVAS, true, true, pagina);
    if (r.error && busca.texto) r = await rodar(COLS_NOVAS, true, true, pagina, false);
    if (r.error && f.oab) r = await rodar(COLS_NOVAS, true, false, pagina, false);
    if (r.error) r = await rodar(COLS_BASE, false, false, pagina, false);
    return r;
  };
  let pagina = f.p;
  let res = await carregar(pagina);
  // Página além do fim (ex.: ?p=9999): limita à última página que existe (nada de "Página 1000 de 2").
  if (!res.error && !res.itens.length && pagina > 1) {
    const ultima = Math.max(1, Math.ceil(res.total / PAGINA));
    if (ultima < pagina) { pagina = ultima; res = await carregar(pagina); }
  }
  if (res.error) console.error("publicacoes.lista", res.error.message);

  // Audiência sugerida/confirmada das publicações da página (só leitura). Sem a tabela ou em erro: mapa vazio.
  // Publicação cancelada no DJEN ou descartada fica fora do fluxo (como em gravarSugestoes): não cobra audiência.
  const idsPagina = res.itens.filter((i) => i.ativo && i.status !== "descartada").map((i) => i.id);
  const hojeAud = hojeBR();
  type Aud = NonNullable<PubItem["audiencia"]>;
  const audienciasP: PromiseLike<Map<string, Aud>> = idsPagina.length
    ? sb.from("audiencias_sugeridas").select("publication_id, data, hora, status").eq("office_id", officeId)
      .in("publication_id", idsPagina).in("status", ["sugerida", "confirmada"]).order("data").order("hora", { nullsFirst: false }).limit(500)
      .then((r: { data: unknown; error: unknown }) => {
        const m = new Map<string, Aud>();
        if (r.error || !Array.isArray(r.data)) return m;
        for (const x of r.data as { publication_id?: string | null; data?: string | null; hora?: string | null; status?: string | null }[]) {
          const pid = String(x.publication_id ?? "");
          const dia = String(x.data ?? "").slice(0, 10);
          if (!pid || !dia || (x.status !== "sugerida" && x.status !== "confirmada")) continue;
          // Pendente com data passada não pede mais ação (a Agenda também só lista de hoje em diante).
          if (x.status === "sugerida" && dia < hojeAud) continue;
          const cur = m.get(pid);
          // Linhas em ordem crescente de data. A pendente mais próxima (de hoje em diante) vence a que já está
          // na agenda: é a que pede ação. Entre as confirmadas, a próxima futura; sem futura, a passada mais recente.
          if (cur?.status === "sugerida") continue;
          if (cur && x.status === "confirmada" && cur.data >= hojeAud) continue;
          m.set(pid, { status: x.status, data: dia, hora: x.hora ? String(x.hora).slice(0, 5) : null });
        }
        return m;
      }, () => new Map<string, Aud>())
    : Promise.resolve(new Map<string, Aud>());

  const [contagens, tribunais, oabs, orgaos, membros, audiencias] = await Promise.all([contagensP, tribunaisP, oabsP, orgaosP, membrosP, audienciasP]);
  if (audiencias.size) for (const i of res.itens) i.audiencia = i.ativo && i.status !== "descartada" ? audiencias.get(i.id) ?? null : null;

  // Feriados para "faltam N dias úteis" nos cartões com prazo
  const tribs = [...new Set(res.itens.filter((i) => i.prazo?.fim).map((i) => i.tribunal))];
  let feriadosRows: { day: string; scope: string | null }[] = [];
  if (tribs.length) {
    const hoje = hojeBR();
    const { data } = await sb.from("holidays").select("day, scope").in("scope", escoposDe(tribs))
      .gte("day", addDiasISO(hoje, -90)).lte("day", addDiasISO(hoje, 400)).limit(1000);
    // Anos ainda sem feriado nacional cadastrado: nacionais por regra (mesmo plano B de holidaysFor)
    const lidos = ((data ?? []) as { day: string; scope: string | null }[]).map((h) => ({ day: h.day, name: "", scope: h.scope ?? undefined }));
    const ano = Number(hoje.slice(0, 4));
    feriadosRows = completarFeriados(lidos, anosEntre(ano - 1, ano + 2)).map((h) => ({ day: h.day, scope: h.scope ?? null }));
  }

  return {
    itens: res.itens, total: res.total, pagina, contagens, tribunais, oabs, orgaos, membros, feriadosRows,
    soComPrazo: pelosPrazos && f.f !== "prazo" && f.f !== "confirmadas", erro: !!res.error,
  };
}

/**
 * Varas/órgãos da caixa: RPC pub_orgaos (20261208000300_1). Sem ela, agrega as últimas 1.500 publicações aqui.
 * Com id do DJEN (id_orgao), o filtro usa o id; senão, o nome.
 */
async function carregarOrgaos(sb: Supa, officeId: string): Promise<Lista["orgaos"]> {
  type O = { orgao: string; id_orgao: number | null; n: number };
  let rows: O[] = [];
  try {
    const r = await sb.rpc("pub_orgaos", { p_office: officeId });
    if (!r.error && Array.isArray(r.data)) rows = r.data as O[];
    else {
      const { data } = await sb.from("publications").select("orgao, id_orgao").eq("office_id", officeId).not("orgao", "is", null)
        .order("data_disponibilizacao", { ascending: false }).limit(1500);
      // id do DJEN só quando todas as publicações daquele órgão têm o mesmo id (as antigas podem não ter)
      const m = new Map<string, O & { ids: Set<number | null> }>();
      for (const x of (data ?? []) as { orgao: string | null; id_orgao: number | null }[]) {
        const nome = x.orgao ?? "";
        if (!nome.trim()) continue;
        const cur = m.get(nome) ?? { orgao: nome, id_orgao: null, n: 0, ids: new Set<number | null>() };
        cur.n += 1;
        cur.ids.add(x.id_orgao ?? null);
        m.set(nome, cur);
      }
      rows = [...m.values()].map((o) => {
        const unico = o.ids.size === 1 ? [...o.ids][0] : null;
        return { orgao: o.orgao, id_orgao: unico ?? null, n: o.n };
      }).sort((a, b) => b.n - a.n || a.orgao.localeCompare(b.orgao)).slice(0, 300);
    }
  } catch { rows = []; }
  // Mesmo id do DJEN com nomes diferentes: um item só (soma)
  const porValor = new Map<string, Lista["orgaos"][number]>();
  for (const o of rows) {
    const valor = o.id_orgao != null ? `id:${o.id_orgao}` : o.orgao;
    const cur = porValor.get(valor);
    if (cur) cur.n += o.n; else porValor.set(valor, { valor, label: o.orgao.trim(), n: o.n });
  }
  return [...porValor.values()];
}
