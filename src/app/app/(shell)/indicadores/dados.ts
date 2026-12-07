import "server-only";
import type { requireOffice } from "@/lib/auth";
import { hojeBR } from "@/lib/sync";
import {
  addDias, calcularIndicadores, intervalo, lerIndicadoresDoBanco,
  type Indicadores, type OabParaIndicador, type Periodo, type PrazoComOrigem, type PubParaIndicador,
} from "@/lib/indicadores";

type Ctx = Awaited<ReturnType<typeof requireOffice>>;
type DbErr = { code?: string; message?: string } | null | undefined;

/** Teto de linhas por consulta no cálculo sem a função do banco (migração pendente). */
const LIMITE = 5000;

/**
 * Indicadores do período. Usa a função do banco (agregação no Postgres, RLS da sessão);
 * sem a migração 20261215000400_1, refaz o cálculo aqui com as mesmas regras e teto de linhas.
 * `pessoa` = visão "só eu" (sempre permitida); null = equipe (exige indicadores.ver, conferida antes).
 */
export async function carregarIndicadores(ctx: Ctx, opts: { dias: Periodo; pessoa: string | null }): Promise<{ dados: Indicadores | null; erro: string | null }> {
  const hoje = hojeBR();
  const { desde, ate } = intervalo(hoje, opts.dias);
  const r = await ctx.supabase.rpc("indicadores_prazos", { p_office: ctx.office.id, p_desde: desde, p_ate: ate, p_pessoa: opts.pessoa });
  if (!r.error) {
    const d = lerIndicadoresDoBanco(r.data);
    if (d) return { dados: d, erro: null };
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

async function calcularNoServidor(ctx: Ctx, p: { desde: string; ate: string; hoje: string; pessoa: string | null }): Promise<Indicadores> {
  const sb = ctx.supabase;
  const oid = ctx.office.id;
  const ini = `${p.desde}T00:00:00-03:00`;
  const fim = `${addDias(p.ate, 1)}T00:00:00-03:00`;

  // Publicações do período (discarded_* vêm de 20261210000200_1; sem elas, só a leitura)
  const pubsQ = (cols: string) => sb.from("publications").select(cols).eq("office_id", oid).gte("created_at", ini).lt("created_at", fim)
    .order("created_at", { ascending: false }).limit(LIMITE);
  let pubsR = await pubsQ("id, tribunal, oab_id, created_at, status, ativo, read_at, read_by, discarded_at, discarded_by");
  if (pubsR.error) pubsR = await pubsQ("id, tribunal, oab_id, created_at, status, read_at, read_by");
  if (pubsR.error) throw new Error(pubsR.error.message);

  const prazosQ = (cols: string) => sb.from("deadlines").select(cols).eq("office_id", oid).gte("data_fim", p.desde).lte("data_fim", p.ate).limit(LIMITE);
  const PRAZO = "status, data_fim, meta_interna, done_at, publication_id, assigned_to, confirmed_by, confirmed_at";

  const [pendR, prazosR0, confR, aConfR, oabsR0] = await Promise.all([
    sb.from("publications").select("created_at, oab_id").eq("office_id", oid).eq("status", "nova").order("created_at").limit(LIMITE),
    prazosQ(`${PRAZO}, publications!deadlines_publication_id_fkey(tribunal), processes!deadlines_process_id_fkey(tribunal)`),
    sb.from("deadlines").select("confirmed_by, confirmed_at, publications!inner(created_at, tribunal)").eq("office_id", oid)
      .not("confirmed_at", "is", null).gte("publications.created_at", ini).lt("publications.created_at", fim).limit(LIMITE),
    sb.from("deadlines").select("assigned_to, publications!inner(created_at)").eq("office_id", oid).eq("status", "sugerido")
      .gte("publications.created_at", ini).lt("publications.created_at", fim).limit(LIMITE),
    sb.from("oabs").select("id, uf, number, holder_name, owner_id").eq("office_id", oid).limit(500),
  ]);
  const prazosR = prazosR0.error ? await prazosQ(PRAZO) : prazosR0;
  const oabsR = oabsR0.error ? await sb.from("oabs").select("id, uf, number, holder_name").eq("office_id", oid).limit(500) : oabsR0;

  type Emb = { tribunal?: string | null; created_at?: string } | { tribunal?: string | null; created_at?: string }[] | null | undefined;
  const um = (v: Emb) => (Array.isArray(v) ? v[0] ?? null : v ?? null);

  const prazos: PrazoComOrigem[] = ((prazosR.data ?? []) as unknown as (PrazoComOrigem & { publications?: Emb; processes?: Emb })[]).map((d) => ({
    ...d, tribunal: um(d.publications)?.tribunal ?? um(d.processes)?.tribunal ?? null,
  }));
  const confirmados = ((confR.error ? [] : confR.data ?? []) as unknown as { confirmed_by: string | null; confirmed_at: string; publications: Emb }[])
    .map((c) => ({ confirmed_by: c.confirmed_by, confirmed_at: c.confirmed_at, pub_created_at: um(c.publications)?.created_at ?? "", tribunal: um(c.publications)?.tribunal ?? null }))
    .filter((c) => c.pub_created_at);
  const listas = [pubsR.data, pendR.data, prazosR.data, confR.data, aConfR.data];
  return calcularIndicadores({
    desde: p.desde, ate: p.ate, hoje: p.hoje,
    pubsPeriodo: (pubsR.data ?? []) as unknown as PubParaIndicador[],
    pendentes: (pendR.error ? [] : pendR.data ?? []) as { created_at: string; oab_id: string | null }[],
    prazos,
    confirmados,
    aConfirmar: (aConfR.error ? [] : aConfR.data ?? []) as { assigned_to: string | null }[],
    oabs: (oabsR.data ?? []) as OabParaIndicador[],
    pessoa: p.pessoa,
    parcial: listas.some((l) => (l?.length ?? 0) >= LIMITE),
  });
}
