import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { fetchDjenPage, RetryLater, type DjenItem } from "@/lib/djen";
import { buscarProcessoDatajud, datajudDisponivel, resumoDatajud, statusDoResultado } from "@/lib/datajud";
import { escritorioComCaptura, oabsDentroDoLimite, type EscritorioCaptura } from "@/lib/djen-acesso";
import { planOabLimit } from "@/lib/plans";
import { hojeBR, notificarEscritorio } from "@/lib/sync";
import {
  CARTEIRA_DIAS, CARTEIRA_MAX_TENTATIVAS, CARTEIRA_PAGINA, CARTEIRA_TETO_DATAJUD, CARTEIRA_TETO_DJEN,
  agregarComunicacoes, janelasCarteira, mesclarCandidato, novaListaPermitida, passoDoTrecho, somarDias,
  type Candidato, type JobResumo, type ParteCarteira, type Trecho,
} from "@/lib/carteira-regras";
import type { Polo } from "@/lib/djen-regras";

/**
 * "Trazer a carteira pela OAB": monta, em segundo plano, a lista dos processos que aparecem nas publicações
 * do DJEN da OAB nos últimos 90 dias, completada pelo DataJud (classe, assunto, órgão julgador).
 * A pessoa revisa e confirma o que importar (src/app/app/_actions/carteira.ts) — nada entra sozinho.
 *
 *  - Job em tabela (carteira_jobs) com a fila de trechos que faltam: cada página lida é gravada antes de seguir,
 *    então o job retoma de onde parou se a função cair, o DJEN pedir pausa (429) ou o tempo acabar.
 *  - Quem processa segura o job com um "lease" (lease_ate); o cron /api/cron/carteira retoma os soltos.
 *  - Custo controlado: teto de chamadas ao DJEN e ao DataJud por lista, uma lista por OAB por vez e
 *    no máximo uma nova a cada 24 h (carteira-regras.ts); o throttle único do DJEN (src/lib/djen.ts) vale aqui.
 *  - Só OAB ativa que cabe no plano, de escritório com captura liberada (djen-acesso.ts: assinatura ou teste
 *    com cartão; o teste reservado sem cartão já tem a sua busca inicial de 30 dias).
 * Nunca lança: devolve { ok:false, motivo } ou registra o erro no job.
 */

type SB = ReturnType<typeof createAdminClient>;

export type JobCarteira = {
  id: string; office_id: string; oab_id: string | null; oab_uf: string; oab_numero: string; origem: string;
  status: "montando" | "pronta" | "concluida" | "erro" | "cancelada"; fase: "djen" | "datajud" | "fim";
  dias: number; desde: string; ate: string; fila: Trecho[];
  chamadas_djen: number; chamadas_datajud: number; teto_djen: number; teto_datajud: number;
  comunicacoes: number; processos: number; truncado: boolean; aviso: string | null; erro: string | null;
  tentativas: number; lease_ate: string | null; created_by: string | null; created_at: string; updated_at: string;
  concluido_em: string | null; importado_em: string | null;
};

/** Tabela ausente (migração 20261215000600_1 ainda não aplicada). */
export const carteiraSemTabela = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "42703" || e.code === "PGRST204" || /does not exist|schema cache|could not find/i.test(e.message ?? ""));
export const CARTEIRA_MIGRACAO = "Esta função fica disponível depois da atualização do banco.";

const agoraIso = () => new Date().toISOString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const msgErro = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 200);

// ---------------------------------------------------------------------
// Criar a lista
// ---------------------------------------------------------------------

export type CriarResultado =
  | { ok: true; jobId: string }
  | { ok: false; motivo: string; jobId?: string; migracao?: boolean };

/**
 * Cria a lista da OAB (sem processar: chame avancarCarteira em after() e o cron retoma).
 * Confere escritório com captura, OAB ativa dentro do plano, DJEN ligado e a regra de uma lista por vez / 24 h.
 */
export async function criarListaCarteira(input: {
  officeId: string; oabId: string; userId: string | null; origem: "manual" | "oab_incluida"; sb?: SB;
}): Promise<CriarResultado> {
  try {
    const sb = input.sb ?? createAdminClient();
    const { data: office } = await sb.from("offices").select("status, trial_ends_at, plan, extra_oabs").eq("id", input.officeId).maybeSingle();
    if (!office) return { ok: false, motivo: "Escritório não encontrado." };
    if (!escritorioComCaptura(office as EscritorioCaptura)) {
      return { ok: false, motivo: "Disponível com a assinatura ou o teste grátis com cartão ativos." };
    }
    const { data: cfg } = await sb.from("site_settings").select("value").eq("key", "djen").maybeSingle();
    if ((cfg?.value as { enabled?: boolean } | null)?.enabled === false) return { ok: false, motivo: "A consulta ao DJEN está pausada pela plataforma. Tente mais tarde." };

    const { data: oabs } = await sb.from("oabs").select("id, uf, number, active, created_at")
      .eq("office_id", input.officeId).eq("active", true).order("created_at", { ascending: true }).order("id").limit(1000);
    const ativas = (oabs ?? []) as { id: string; uf: string; number: string; active: boolean; created_at: string | null }[];
    const oab = ativas.find((o) => o.id === input.oabId);
    if (!oab) return { ok: false, motivo: "OAB não encontrada ou pausada." };
    const f = office as { plan?: string | null; extra_oabs?: number | null };
    const noPlano = oabsDentroDoLimite(ativas, planOabLimit(f.plan ?? "", f.extra_oabs ?? 0));
    if (!noPlano.some((o) => o.id === oab.id)) return { ok: false, motivo: "Esta OAB está fora do limite do plano. Troque de plano para incluí-la na captura." };

    const numero = String(oab.number).replace(/\D/g, "").replace(/^0+/, "");
    if (!numero) return { ok: false, motivo: "Número da OAB inválido." };

    const { data: jobs, error: eJobs } = await sb.from("carteira_jobs").select("id, status, created_at")
      .eq("office_id", input.officeId).eq("oab_id", oab.id).order("created_at", { ascending: false }).limit(10);
    if (eJobs) return carteiraSemTabela(eJobs) ? { ok: false, motivo: CARTEIRA_MIGRACAO, migracao: true } : { ok: false, motivo: "Não foi possível começar agora. Tente de novo." };
    const regra = novaListaPermitida((jobs ?? []) as JobResumo[]);
    if (!regra.ok) return { ok: false, motivo: regra.motivo, jobId: regra.jobId };

    const hoje = hojeBR();
    const fila = janelasCarteira(hoje, CARTEIRA_DIAS);
    const { data: job, error } = await sb.from("carteira_jobs").insert({
      office_id: input.officeId, oab_id: oab.id, oab_uf: oab.uf.toUpperCase(), oab_numero: numero, origem: input.origem,
      status: "montando", fase: "djen", dias: CARTEIRA_DIAS, desde: somarDias(hoje, -(CARTEIRA_DIAS - 1)), ate: hoje, fila,
      teto_djen: CARTEIRA_TETO_DJEN, teto_datajud: CARTEIRA_TETO_DATAJUD, created_by: input.userId,
    }).select("id").single();
    if (error || !job) {
      if (carteiraSemTabela(error)) return { ok: false, motivo: CARTEIRA_MIGRACAO, migracao: true };
      console.error("carteira: criar", error?.message);
      return { ok: false, motivo: "Não foi possível começar agora. Tente de novo." };
    }
    return { ok: true, jobId: String(job.id) };
  } catch (e) {
    console.error("carteira: criar", msgErro(e));
    return { ok: false, motivo: "Não foi possível começar agora. Tente de novo." };
  }
}

// ---------------------------------------------------------------------
// Processar (retomável)
// ---------------------------------------------------------------------

type LinhaItem = {
  numero: string; numero_mask: string | null; tribunal: string | null; classe: string | null; orgao: string | null;
  partes: ParteCarteira[] | null; polos: string[] | null; ultima_pub: string | null; primeira_pub: string | null; hashes: string[] | null;
};

const paraCandidato = (r: LinhaItem): Candidato => ({
  numero: r.numero, numero_mask: r.numero_mask ?? "", tribunal: r.tribunal, classe: r.classe, orgao: r.orgao,
  partes: Array.isArray(r.partes) ? r.partes : [], polos: (r.polos ?? []).filter((p): p is Polo => p === "ativo" || p === "passivo" || p === "terceiro"),
  ultima_pub: r.ultima_pub, primeira_pub: r.primeira_pub, hashes: r.hashes ?? [],
});

/** Grava a página: mescla com o que já existe (idempotente) e devolve quantas comunicações novas entraram. */
async function gravarPagina(sb: SB, job: JobCarteira, itens: DjenItem[]): Promise<number> {
  const mapa = agregarComunicacoes(itens, job.oab_uf, job.oab_numero);
  if (!mapa.size) return 0;
  const numeros = [...mapa.keys()];
  const existentes = new Map<string, LinhaItem>();
  for (let i = 0; i < numeros.length; i += 100) {
    const { data, error } = await sb.from("carteira_itens")
      .select("numero, numero_mask, tribunal, classe, orgao, partes, polos, ultima_pub, primeira_pub, hashes")
      .eq("job_id", job.id).in("numero", numeros.slice(i, i + 100));
    if (error) throw new Error(`Falha ao ler a lista: ${error.message}`);
    for (const r of (data ?? []) as LinhaItem[]) existentes.set(r.numero, r);
  }
  let novas = 0;
  const linhas = numeros.map((n) => {
    const ex = existentes.get(n);
    const c = ex ? mesclarCandidato(paraCandidato(ex), mapa.get(n)!) : mapa.get(n)!;
    novas += c.hashes.length - (ex?.hashes?.length ?? 0);
    return {
      job_id: job.id, office_id: job.office_id, numero: c.numero, numero_mask: c.numero_mask, tribunal: c.tribunal,
      classe: c.classe, orgao: c.orgao, partes: c.partes, polos: c.polos, ultima_pub: c.ultima_pub, primeira_pub: c.primeira_pub,
      hashes: c.hashes, qtd_pubs: c.hashes.length, updated_at: agoraIso(),
    };
  });
  for (let i = 0; i < linhas.length; i += 200) {
    const { error } = await sb.from("carteira_itens").upsert(linhas.slice(i, i + 200), { onConflict: "job_id,numero" });
    if (error) throw new Error(`Falha ao gravar a lista: ${error.message}`);
  }
  return Math.max(0, novas);
}

async function salvar(sb: SB, job: JobCarteira, patch: Partial<JobCarteira>) {
  Object.assign(job, patch);
  const { error } = await sb.from("carteira_jobs").update({ ...patch, updated_at: agoraIso() }).eq("id", job.id);
  if (error) throw new Error(`Falha ao salvar o andamento da lista: ${error.message}`);
}

/** Fase 1: lê o DJEN trecho a trecho até a fila acabar, o teto de chamadas ou o tempo. */
async function faseDjen(sb: SB, job: JobCarteira, deadline: number): Promise<"seguir" | "pausa" | "tempo" | "erro"> {
  while (Date.now() < deadline - 8_000) {
    if (job.chamadas_djen >= job.teto_djen && job.fila.length) {
      await salvar(sb, job, {
        fila: [], truncado: true, fase: "datajud",
        aviso: "A OAB tem muitas publicações no período: lemos até o limite desta lista. Os processos mais recentes vieram primeiro.",
      });
      return "seguir";
    }
    const t = job.fila[0];
    if (!t) { await salvar(sb, job, { fase: "datajud" }); return "seguir"; }
    let r: Awaited<ReturnType<typeof fetchDjenPage>>;
    try {
      r = await fetchDjenPage(
        { numeroOab: job.oab_numero, ufOab: job.oab_uf, dataInicio: t.a, dataFim: t.b, pagina: t.p, itensPorPagina: CARTEIRA_PAGINA },
        { deadline: deadline - 5_000 },
      );
    } catch (e) {
      if (e instanceof RetryLater) return "pausa";
      const tentativas = job.tentativas + 1;
      const fim = tentativas >= CARTEIRA_MAX_TENTATIVAS;
      await salvar(sb, job, {
        tentativas, erro: fim ? "O DJEN não respondeu depois de várias tentativas. Tente montar a lista de novo mais tarde." : null,
        ...(fim ? { status: "erro" as const, lease_ate: null } : {}),
      });
      console.error("carteira: djen", job.id, msgErro(e));
      return "erro";
    }
    const passo = passoDoTrecho(t, { count: r.count, lidos: r.rawLength });
    const resto = job.fila.slice(1);
    if (passo.acao === "dividir") {
      await salvar(sb, job, { fila: [...passo.trechos, ...resto], chamadas_djen: job.chamadas_djen + 1, tentativas: 0 });
      continue;
    }
    const novas = await gravarPagina(sb, job, r.items);
    const avisoTeto = t.p === 1 && r.count >= 10_000 && !passo.proximo
      ? "Um dos dias tinha mais de 10.000 publicações e o DJEN só devolve as 10.000 primeiras."
      : null;
    await salvar(sb, job, {
      fila: passo.proximo ? [passo.proximo, ...resto] : resto,
      chamadas_djen: job.chamadas_djen + 1, comunicacoes: job.comunicacoes + novas, tentativas: 0, erro: null,
      ...(avisoTeto ? { aviso: avisoTeto, truncado: true } : {}),
    });
  }
  return "tempo";
}

/** Fase 2: completa cada processo pelo DataJud (classe, assunto, órgão julgador), com teto de consultas. */
async function faseDatajud(sb: SB, job: JobCarteira, deadline: number): Promise<"seguir" | "tempo"> {
  const pularResto = async (aviso?: string) => {
    await sb.from("carteira_itens").update({ datajud_status: "pulado", updated_at: agoraIso() }).eq("job_id", job.id).is("datajud_status", null);
    await salvar(sb, job, { fase: "fim", ...(aviso ? { aviso: job.aviso ? `${job.aviso} ${aviso}` : aviso } : {}) });
    return "seguir" as const;
  };
  if (!datajudDisponivel()) return pularResto();
  while (Date.now() < deadline - 10_000) {
    if (job.chamadas_datajud >= job.teto_datajud) return pularResto("Os dados do DataJud vieram só para os processos mais recentes da lista.");
    const { data, error } = await sb.from("carteira_itens").select("id, numero, tribunal, classe, orgao")
      .eq("job_id", job.id).is("datajud_status", null).order("ultima_pub", { ascending: false, nullsFirst: false })
      .limit(Math.min(9, job.teto_datajud - job.chamadas_datajud));
    if (error) throw new Error(`Falha ao ler a lista: ${error.message}`);
    const lote = (data ?? []) as { id: string; numero: string; tribunal: string | null; classe: string | null; orgao: string | null }[];
    if (!lote.length) { await salvar(sb, job, { fase: "fim" }); return "seguir"; }
    let parar = null as string | null;
    let chamadas = 0;
    // 3 de cada vez, com ritmo gentil (como o rodízio de andamentos)
    for (let i = 0; i < lote.length && !parar; i += 3) {
      await Promise.all(lote.slice(i, i + 3).map(async (it) => {
        const r = await buscarProcessoDatajud(it.numero, it.tribunal, { timeoutMs: 15_000 });
        if (!r.ok && r.parar) { parar = r.error; return; }
        const status = statusDoResultado(r);
        if (status !== "sem_indice") chamadas++;
        const patch: Record<string, unknown> = { datajud_status: status, updated_at: agoraIso() };
        if (r.ok && r.processos.length) {
          const res = resumoDatajud(r.processos);
          if (res.classe && !it.classe) patch.classe = res.classe.slice(0, 200);
          if (res.orgao) patch.orgao = res.orgao.slice(0, 200); // o órgão julgador do DataJud é o nome oficial
          if (res.assunto) patch.assunto = res.assunto.slice(0, 200);
        }
        await sb.from("carteira_itens").update(patch).eq("id", it.id).eq("job_id", job.id);
      }));
      await sleep(250);
    }
    await salvar(sb, job, { chamadas_datajud: job.chamadas_datajud + chamadas });
    if (parar) return pularResto("O DataJud pediu uma pausa; alguns processos ficaram sem classe e assunto.");
  }
  return "tempo";
}

async function finalizar(sb: SB, job: JobCarteira) {
  const { count } = await sb.from("carteira_itens").select("id", { count: "exact", head: true }).eq("job_id", job.id);
  const n = count ?? 0;
  await salvar(sb, job, { status: "pronta", fase: "fim", processos: n, concluido_em: agoraIso(), lease_ate: null });
  const oab = `${job.oab_uf} ${job.oab_numero}`;
  const titulo = n ? `Carteira da OAB ${oab}: ${n} ${n === 1 ? "processo encontrado" : "processos encontrados"}` : `Carteira da OAB ${oab}: nenhum processo nos últimos ${job.dias} dias`;
  const corpo = n ? "Confira a lista e escolha o que importar." : "Não achamos publicações desta OAB no DJEN no período.";
  try {
    await notificarEscritorio(sb, job.office_id, titulo, corpo, `/app/processos/carteira?lista=${job.id}`, "carteira", false, ["processo.criar"]);
  } catch (e) {
    console.error("carteira: aviso", msgErro(e));
  }
}

/**
 * Avança a lista até acabar ou o tempo terminar. Segura o job (lease) para não rodar em dobro; se outro
 * processo já está nele, sai sem fazer nada. Nunca lança.
 */
export async function avancarCarteira(jobId: string, opts?: { budgetMs?: number }): Promise<{ estado: "pronta" | "andando" | "ocupado" | "pausa" | "erro" | "fora" }> {
  const inicio = Date.now();
  const budget = Math.max(20_000, Math.min(opts?.budgetMs ?? 90_000, 280_000));
  const deadline = inicio + budget;
  const sb = createAdminClient();
  try {
    const agora = agoraIso();
    const { data, error } = await sb.from("carteira_jobs")
      .update({ lease_ate: new Date(deadline + 60_000).toISOString(), updated_at: agora })
      .eq("id", jobId).eq("status", "montando").or(`lease_ate.is.null,lease_ate.lt.${agora}`)
      .select("*").maybeSingle();
    if (error) return { estado: "erro" };
    if (!data) return { estado: "ocupado" };
    const job = data as JobCarteira;
    job.fila = Array.isArray(job.fila) ? job.fila : [];

    // Escritório perdeu o acesso no meio do caminho: para sem gastar chamadas
    const { data: office } = await sb.from("offices").select("status, trial_ends_at").eq("id", job.office_id).maybeSingle();
    if (!office || !escritorioComCaptura(office as EscritorioCaptura)) {
      await salvar(sb, job, { status: "erro", erro: "O escritório está sem acesso à captura. Assine um plano e monte a lista de novo.", lease_ate: null });
      return { estado: "fora" };
    }

    if (job.fase === "djen") {
      const r = await faseDjen(sb, job, deadline);
      if (r === "pausa" || r === "tempo" || r === "erro") {
        if (job.status === "montando") await salvar(sb, job, { lease_ate: null });
        return { estado: r === "pausa" ? "pausa" : r === "erro" ? (job.status === "erro" ? "erro" : "andando") : "andando" };
      }
    }
    if (job.fase === "datajud") {
      const r = await faseDatajud(sb, job, deadline);
      if (r === "tempo") { await salvar(sb, job, { lease_ate: null }); return { estado: "andando" }; }
    }
    await finalizar(sb, job);
    return { estado: "pronta" };
  } catch (e) {
    console.error("carteira: avançar", jobId, msgErro(e));
    // Solta o job para a próxima rodada (conta como tentativa)
    try {
      const { data } = await sb.from("carteira_jobs").select("tentativas").eq("id", jobId).maybeSingle();
      const t = Number(data?.tentativas ?? 0) + 1;
      await sb.from("carteira_jobs").update({
        lease_ate: null, tentativas: t, updated_at: agoraIso(),
        ...(t >= CARTEIRA_MAX_TENTATIVAS ? { status: "erro", erro: "Não foi possível terminar a lista. Tente montar de novo mais tarde." } : {}),
      }).eq("id", jobId).eq("status", "montando");
    } catch { /* a próxima rodada tenta de novo */ }
    return { estado: "erro" };
  }
}

/** Cron: retoma as listas soltas (sem lease ou com lease vencido), as mais antigas primeiro. Nunca lança. */
export async function retomarCarteiras(opts: { budgetMs: number }) {
  const inicio = Date.now();
  try {
    const sb = createAdminClient();
    const agora = agoraIso();
    const { data, error } = await sb.from("carteira_jobs").select("id")
      .eq("status", "montando").or(`lease_ate.is.null,lease_ate.lt.${agora}`)
      .order("updated_at", { ascending: true }).limit(10);
    if (error) return carteiraSemTabela(error) ? { skipped: true as const, motivo: "migração pendente" } : { listas: 0, error: error.message.slice(0, 200) };
    let feitas = 0, prontas = 0;
    for (const j of (data ?? []) as { id: string }[]) {
      const resta = opts.budgetMs - (Date.now() - inicio);
      if (resta < 30_000) break;
      const r = await avancarCarteira(j.id, { budgetMs: resta - 10_000 });
      feitas++;
      if (r.estado === "pronta") prontas++;
      if (r.estado === "pausa") break; // o DJEN pediu pausa: as outras ficam para a próxima rodada
    }
    return { listas: feitas, prontas };
  } catch (e) {
    console.error("carteira: cron", msgErro(e));
    return { listas: 0, error: "falha" };
  }
}

/**
 * Gatilho ao incluir uma OAB (Escritório › Captura): começa a lista da carteira dos últimos 90 dias e processa
 * o primeiro trecho em segundo plano (after). Devolve o aviso para a tela, ou null quando não se aplica
 * (escritório sem captura liberada, OAB fora do plano, migração pendente). Nunca lança.
 */
export async function iniciarCarteiraDaOabIncluida(officeId: string, uf: string, numero: string, userId: string | null): Promise<string | null> {
  try {
    const sb = createAdminClient();
    const { data: oab } = await sb.from("oabs").select("id").eq("office_id", officeId).eq("uf", uf.toUpperCase()).eq("number", numero).maybeSingle();
    if (!oab?.id) return null;
    const r = await criarListaCarteira({ officeId, oabId: String(oab.id), userId, origem: "oab_incluida", sb });
    if (!r.ok) return null;
    const { after } = await import("next/server");
    after(() => avancarCarteira(r.jobId, { budgetMs: 90_000 }));
    return "Estamos montando a lista dos processos desta OAB nos últimos 90 dias. Quando ficar pronta, você escolhe o que importar em Processos › Trazer pela OAB.";
  } catch (e) {
    console.error("carteira: gatilho da OAB", msgErro(e));
    return null;
  }
}
