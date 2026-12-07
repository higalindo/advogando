import "server-only";
import type { requireOffice } from "@/lib/auth";
import { hojeBR } from "@/lib/sync";
import { colunaAutoAusente } from "@/lib/prazos-modo";
import {
  addDias, calcularIndicadores, intervalo, lerIndicadoresDoBanco,
  type ConfirmadoParaIndicador, type Indicadores, type OabParaIndicador, type Periodo, type PrazoComOrigem, type PubParaIndicador,
} from "@/lib/indicadores";

type Ctx = Awaited<ReturnType<typeof requireOffice>>;
type DbErr = { code?: string; message?: string } | null | undefined;

/** Teto de linhas por consulta no cálculo sem a função do banco (migração pendente). */
const LIMITE = 5000;

/**
 * Indicadores do período. Usa a função do banco (agregação no Postgres, RLS da sessão);
 * sem a migração 20261215000400_1, refaz o cálculo aqui com as mesmas regras e teto de linhas.
 * `pessoa` = visão "só eu" (sempre permitida); null = equipe (exige indicadores.ver, conferida antes).
 *
 * Prazo agendado automaticamente (auto_agendado, migração 20261217000100_1) nasce com confirmed_at no instante da
 * leitura e sem pessoa: a função do banco ainda o conta como confirmação. Quando há automáticos no período, o
 * "tempo até confirmar" é refeito aqui só com a confirmação humana (confirmacaoHumana: revisado_em/revisado_por,
 * e fora enquanto ninguém revisou). A função do banco na versão 2 (migração 20261218000200_1) já faz isso: aí o
 * ajuste não roda.
 */
export async function carregarIndicadores(ctx: Ctx, opts: { dias: Periodo; pessoa: string | null }): Promise<{ dados: Indicadores | null; erro: string | null }> {
  const hoje = hojeBR();
  const { desde, ate } = intervalo(hoje, opts.dias);
  const r = await ctx.supabase.rpc("indicadores_prazos", { p_office: ctx.office.id, p_desde: desde, p_ate: ate, p_pessoa: opts.pessoa });
  if (!r.error) {
    const d = lerIndicadoresDoBanco(r.data);
    const versao = Number((r.data as { versao?: unknown } | null)?.versao ?? 1);
    if (d) return { dados: versao >= 2 ? d : await semConfirmacaoAutomatica(ctx, d, { desde, ate, hoje, pessoa: opts.pessoa }), erro: null };
  }
  if (r.error?.code === "42501") return { dados: null, erro: "Sua função não permite ver os indicadores da equipe." };
  if (r.error && !semFuncao(r.error)) console.error("indicadores.rpc", r.error.code, (r.error.message ?? "").slice(0, 120));
  try {
    return { dados: await calcularNoServidor(ctx, { desde, ate, hoje, pessoa: opts.pessoa }), erro: null };
  } catch (e) {
    console.error("indicadores.servidor", (e as Error)?.message?.slice(0, 120));
    return { dados: null, erro: "Não foi possível calcular os indicadores agora. Tente de novo em instantes." };
  }
}

const semFuncao = (e: DbErr) => !!e && (e.code === "PGRST202" || e.code === "42883" || e.code === "42P01" || /could not find the function|does not exist/i.test(e.message ?? ""));

type Emb = { tribunal?: string | null; created_at?: string } | { tribunal?: string | null; created_at?: string }[] | null | undefined;
const um = (v: Emb) => (Array.isArray(v) ? v[0] ?? null : v ?? null);
const janela = (p: { desde: string; ate: string }) => ({ ini: `${p.desde}T00:00:00-03:00`, fim: `${addDias(p.ate, 1)}T00:00:00-03:00` });

/**
 * Prazos confirmados de publicações que chegaram no período, com as colunas do automático quando existem.
 * Sem a migração 20261217000100_1, lê sem elas (tudo conta como confirmação humana, como antes).
 */
async function lerConfirmados(ctx: Ctx, p: { desde: string; ate: string }): Promise<{ linhas: ConfirmadoParaIndicador[]; erro: boolean; cheio: boolean }> {
  const { ini, fim } = janela(p);
  const q = (extra: string) => ctx.supabase.from("deadlines").select(`confirmed_by, confirmed_at${extra}, publications!inner(created_at, tribunal)`).eq("office_id", ctx.office.id)
    .not("confirmed_at", "is", null).gte("publications.created_at", ini).lt("publications.created_at", fim).limit(LIMITE);
  let r = await q(", auto_agendado, revisado_em, revisado_por");
  if (r.error && colunaAutoAusente(r.error)) r = await q("");
  if (r.error) return { linhas: [], erro: true, cheio: false };
  const dados = (r.data ?? []) as unknown as (Omit<ConfirmadoParaIndicador, "pub_created_at" | "tribunal"> & { publications: Emb })[];
  const linhas = dados
    .map((c) => ({
      confirmed_by: c.confirmed_by, confirmed_at: c.confirmed_at, pub_created_at: um(c.publications)?.created_at ?? "", tribunal: um(c.publications)?.tribunal ?? null,
      auto_agendado: c.auto_agendado ?? null, revisado_em: c.revisado_em ?? null, revisado_por: c.revisado_por ?? null,
    }))
    .filter((c) => c.pub_created_at);
  return { linhas, erro: false, cheio: dados.length >= LIMITE };
}

/** Resultado da função do banco com o "tempo até confirmar" refeito sem os automáticos (só se houver algum no período). */
async function semConfirmacaoAutomatica(ctx: Ctx, d: Indicadores, p: { desde: string; ate: string; hoje: string; pessoa: string | null }): Promise<Indicadores> {
  try {
    const { ini, fim } = janela(p);
    const { count, error } = await ctx.supabase.from("deadlines").select("id, publications!inner(created_at)", { count: "exact", head: true })
      .eq("office_id", ctx.office.id).eq("auto_agendado", true).not("confirmed_at", "is", null)
      .gte("publications.created_at", ini).lt("publications.created_at", fim);
    if (error || !count) return d; // sem a coluna (migração pendente) ou sem automáticos: o número do banco já está certo
    const conf = await lerConfirmados(ctx, p);
    if (conf.erro) return d;
    const c = calcularIndicadores({
      desde: p.desde, ate: p.ate, hoje: p.hoje, pubsPeriodo: [], pendentes: [], prazos: [], aConfirmar: [], oabs: [],
      confirmados: conf.linhas, pessoa: p.pessoa,
    });
    return {
      ...d, confirmacao: c.confirmacao, confirmacaoPorPessoa: c.confirmacaoPorPessoa, confirmacaoPorTribunal: c.confirmacaoPorTribunal,
      parcial: d.parcial || conf.cheio,
    };
  } catch (e) {
    console.error("indicadores.automaticos", (e as Error)?.message?.slice(0, 120));
    return d;
  }
}

async function calcularNoServidor(ctx: Ctx, p: { desde: string; ate: string; hoje: string; pessoa: string | null }): Promise<Indicadores> {
  const sb = ctx.supabase;
  const oid = ctx.office.id;
  const { ini, fim } = janela(p);

  // Publicações do período (discarded_* vêm de 20261210000200_1; sem elas, só a leitura)
  const pubsQ = (cols: string) => sb.from("publications").select(cols).eq("office_id", oid).gte("created_at", ini).lt("created_at", fim)
    .order("created_at", { ascending: false }).limit(LIMITE);
  let pubsR = await pubsQ("id, tribunal, oab_id, created_at, status, ativo, read_at, read_by, discarded_at, discarded_by");
  if (pubsR.error) pubsR = await pubsQ("id, tribunal, oab_id, created_at, status, read_at, read_by");
  if (pubsR.error) throw new Error(pubsR.error.message);

  const prazosQ = (cols: string) => sb.from("deadlines").select(cols).eq("office_id", oid).gte("data_fim", p.desde).lte("data_fim", p.ate).limit(LIMITE);
  const PRAZO = "status, data_fim, meta_interna, done_at, publication_id, assigned_to, confirmed_by, confirmed_at";

  const [pendR, prazosR0, conf, aConfR, oabsR0] = await Promise.all([
    sb.from("publications").select("created_at, oab_id").eq("office_id", oid).eq("status", "nova").order("created_at").limit(LIMITE),
    prazosQ(`${PRAZO}, publications!deadlines_publication_id_fkey(tribunal), processes!deadlines_process_id_fkey(tribunal)`),
    lerConfirmados(ctx, p),
    sb.from("deadlines").select("assigned_to, publications!inner(created_at)").eq("office_id", oid).eq("status", "sugerido")
      .gte("publications.created_at", ini).lt("publications.created_at", fim).limit(LIMITE),
    sb.from("oabs").select("id, uf, number, holder_name, owner_id").eq("office_id", oid).limit(500),
  ]);
  const prazosR = prazosR0.error ? await prazosQ(PRAZO) : prazosR0;
  const oabsR = oabsR0.error ? await sb.from("oabs").select("id, uf, number, holder_name").eq("office_id", oid).limit(500) : oabsR0;

  const prazos: PrazoComOrigem[] = ((prazosR.data ?? []) as unknown as (PrazoComOrigem & { publications?: Emb; processes?: Emb })[]).map((d) => ({
    ...d, tribunal: um(d.publications)?.tribunal ?? um(d.processes)?.tribunal ?? null,
  }));
  const listas = [pubsR.data, pendR.data, prazosR.data, aConfR.data];
  return calcularIndicadores({
    desde: p.desde, ate: p.ate, hoje: p.hoje,
    pubsPeriodo: (pubsR.data ?? []) as unknown as PubParaIndicador[],
    pendentes: (pendR.error ? [] : pendR.data ?? []) as { created_at: string; oab_id: string | null }[],
    prazos,
    confirmados: conf.linhas,
    aConfirmar: (aConfR.error ? [] : aConfR.data ?? []) as { assigned_to: string | null }[],
    oabs: (oabsR.data ?? []) as OabParaIndicador[],
    pessoa: p.pessoa,
    parcial: conf.cheio || listas.some((l) => (l?.length ?? 0) >= LIMITE),
  });
}
