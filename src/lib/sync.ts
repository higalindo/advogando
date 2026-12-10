import { corrigirCaixaAlta } from "@/lib/texto-caixa";
import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import {
  fetchDjenAll, fetchDjenPage, cleanDjenText, repararTextoAntigo, maskCNJ, isValidCNJ, isCancelada,
  RetryLater, DJEN_MAX_RESULTS, DJEN_PAGE_SIZE, type DjenItem,
} from "@/lib/djen";
import { analisarPublicacao } from "@/lib/ai-publicacao";
import { cortarNaPalavra, diasCitados } from "@/lib/ai-guard";
import {
  calcularPrazo, dataPublicacaoDJEN, fromISO, toISO, preClassificarPublicacao, categoriaPelaLeitura,
  isParaQuem, regraDobro, ehJuizado, type Holiday,
  completarFeriados, anosEntre, diasUteisAte, feriadosSet, datasNoTexto,
} from "@/lib/prazos";
import { ATOS_RECURSO, avisoPrazoTabela } from "@/lib/prazos-legais";
import { sendPush } from "@/lib/push";
import { planOabLimit } from "@/lib/plans";
import { META_DIAS_PADRAO } from "@/lib/meta-interna";
import { resolvePerms, funcaoPadrao, defaultFunctionKey, type MemberRole, type Perm } from "@/lib/permissions";
import { buscarProcessoDatajud, datajudDisponivel, normalizarAndamentos, resumoDatajud } from "@/lib/datajud";
import { tribunalFromCNJ } from "@/lib/cnj";
import { MOTOR_VERSAO } from "@/app/app/(shell)/publicacoes/_lib/dobro";
import { consolidarPolo, inferirPoloRepresentado, normalizarNome, poloDeCodigo } from "@/lib/djen-regras";
import { escritorioComCaptura, testeReservadoSemCartao } from "@/lib/djen-acesso";
import { aplicarRegrasNaEntrada, aplicarRegrasAposLeitura } from "@/lib/regras-caixa-servidor";
import { modoEfetivo, motivoNaoAuto, colunaAutoAusente, avisoPedeConferencia } from "@/lib/prazos-modo";
import { PREFIXO_HASH, avisoPossivelDuplicata, janelaDuplicidade, lerExterna } from "@/lib/intimacao-externa";
import {
  triarPublicacao, duvidasDoVencimento, diaDeReferencia, ehCargaInicial, marcasDaCarga, aiJsonDaCargaInicial, montarTriagem,
  lerTriagem, textoResumoCarga, MARCA_CARGA_INICIAL, CHAVE_AVISO_CARGA, type DecisaoTriagem,
} from "@/lib/djen-triagem";

type SB = ReturnType<typeof createAdminClient>;

const DAY = 86_400_000;
export const addDaysISO = (s: string, n: number) => toISO(new Date(fromISO(s).getTime() + n * DAY));
const minISO = (a: string, b: string) => (a < b ? a : b);
const maxISO = (a: string, b: string) => (a > b ? a : b);
export const chunk = <T,>(arr: T[], n: number) => {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};

/** Data de hoje no fuso de Brasília. */
export function hojeBR() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}
/** Data (YYYY-MM-DD) de um timestamp no fuso de Brasília. */
const dataBR = (ts: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(ts));
/** Como dataBR, mas devolve null quando o timestamp falta ou é inválido (nunca lança). */
const dataBRouNull = (ts: unknown): string | null => {
  if (typeof ts !== "string" || !ts || !Number.isFinite(Date.parse(ts))) return null;
  try { return dataBR(ts); } catch { return null; }
};

// ---------------------------------------------------------------------
// Parâmetros da captura
// ---------------------------------------------------------------------
const INCREMENTAL_MIN_DIAS = 3;   // janela mínima (cobre fim de semana e itens que chegam atrasados)
const INCREMENTAL_MAX_DIAS = 60;  // teto quando o cron ficou parado
const TRECHO_MAX_DIAS = 31;       // cada consulta cobre no máximo ~1 mês
const DIVIDIR_ACIMA_DE = 1000;    // mais que isso numa consulta: divide o período ao meio (até 1 dia)
const PRESA_MAX_RODADAS = 3;      // rodadas interrompidas no mesmo dia antes de pular o dia (com aviso)
const PRESA_MIN_PAGINAS = 10;     // páginas lidas na rodada para ela contar como "presa" no dia

const dmyBR = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
/** Chave da OAB como o DJEN enxerga: UF + dígitos sem zeros à esquerda. */
const chaveOab = (uf?: string | null, numero?: string | null) =>
  `${(uf ?? "").trim().toUpperCase()}:${(numero ?? "").replace(/\D/g, "").replace(/^0+/, "")}`;

export type SyncTrigger = "cron" | "manual" | "admin" | "onboarding";
export type SyncOpts = {
  oabId?: string; officeId?: string; budgetMs?: number;
  /**
   * Aceita também escritório com o teste grátis reservado e sem cartão (busca inicial após o cadastro e as
   * buscas dos 3 primeiros dias: ver src/lib/djen-inicial.ts). Só vale com oabId.
   */
  semCartao?: boolean;
  /**
   * Busca diária (cron): só as OABs que ainda não concluíram uma busca desde este instante (ISO; 9h de Brasília
   * do dia) ou que ainda não fizeram a carga inicial. As rodadas seguintes do dia retomam só o que faltou ou falhou.
   */
  pendentesDesde?: string;
};

type OabRow = {
  id: string;
  office_id: string;
  uf: string;
  number: string;
  first_backfill_done: boolean;
  last_synced_at: string | null;
  synced_until: string | null;
  djen_stuck_day: string | null;
  djen_stuck_runs: number | null;
  djen_stuck_page: number | null;
  djen_dias_pulados: string[] | null;
  created_at?: string | null;
  offices: unknown;
};

/** OABs de cada escritório (chave do DJEN → id), para preencher publication_oabs. */
export type MapaOabs = Map<string, string>;
export function cacheMapaOabs(sb: SB) {
  const cache = new Map<string, Promise<MapaOabs>>();
  return (officeId: string) => {
    let p = cache.get(officeId);
    if (!p) {
      p = (async () => {
        const { data } = await sb.from("oabs").select("id, uf, number").eq("office_id", officeId);
        return new Map((data ?? []).map((o: { id: string; uf: string; number: string }) => [chaveOab(o.uf, o.number), o.id] as [string, string]));
      })();
      cache.set(officeId, p);
    }
    return p;
  };
}

export type PubInserida = {
  id: string;
  hash?: string;
  numero_processo: string | null;
  numero_processo_mask: string | null;
  tribunal: string | null;
  classe: string | null;
  orgao: string | null;
};

/** Primeiro dia que precisa ser (re)consultado para esta OAB. */
function inicioDaJanela(o: OabRow, hoje: string, backfillDias: number) {
  if (!o.first_backfill_done) {
    const piso = addDaysISO(hoje, -backfillDias);
    return o.synced_until ? maxISO(addDaysISO(o.synced_until, -1), piso) : piso;
  }
  let ini = o.synced_until
    ? addDaysISO(o.synced_until, -1)
    : o.last_synced_at ? addDaysISO(dataBR(o.last_synced_at), -1) : addDaysISO(hoje, -INCREMENTAL_MIN_DIAS);
  ini = minISO(ini, addDaysISO(hoje, -(INCREMENTAL_MIN_DIAS - 1)));
  ini = maxISO(ini, addDaysISO(hoje, -INCREMENTAL_MAX_DIAS));
  return ini;
}

/**
 * Sincroniza as OABs ativas de escritórios com acesso.
 * Consulta UMA vez cada par (UF, número) e distribui para todos os escritórios que monitoram aquela OAB.
 * - Janela: do último dia conferido (`synced_until` − 1) até hoje (mín. 3, teto 60 dias); 1ª vez, `backfill_days`.
 * - Períodos grandes viram trechos; trecho com mais de 1.000 itens é dividido até 1 dia; nada é truncado.
 * - `synced_until` avança a cada trecho gravado; se o tempo ou o limite do DJEN acabar, a próxima rodada continua dali.
 * - Comunicações canceladas no DJEN atualizam a publicação, cancelam prazos e apagam eventos e tarefas abertas.
 * - Dia gigante (mais páginas do que cabe numa rodada): grava página a página e retoma da página em que parou.
 *   Se 3 rodadas seguidas pararem no mesmo dia, o dia é pulado com aviso (`last_sync_error`) para a OAB não travar.
 * - Cada publicação fica ligada (publication_oabs) a todas as OABs do escritório que aparecem nela.
 *
 * Compatível com a chamada antiga `syncDjen(trigger, oabId)`.
 */
export async function syncDjen(trigger: SyncTrigger, opts?: SyncOpts | string) {
  const o: SyncOpts = typeof opts === "string" ? { oabId: opts } : (opts ?? {});
  const sb = createAdminClient();
  const startedAt = Date.now();
  const budget = o.budgetMs ?? (trigger === "cron" || trigger === "admin" ? 250_000 : 45_000);
  const deadline = startedAt + budget; // a função de cron tem até 300s; o restante fica para a próxima rodada

  const { data: run } = await sb.from("djen_sync_runs").insert({ trigger }).select("id").single();
  const finish = async (patch: Record<string, unknown>) => {
    if (run) await sb.from("djen_sync_runs").update({ finished_at: new Date().toISOString(), ...patch }).eq("id", run.id);
  };

  const { data: cfg } = await sb.from("site_settings").select("value").eq("key", "djen").maybeSingle();
  const settings = (cfg?.value ?? {}) as { enabled?: boolean; backfill_days?: number };
  if (settings.enabled === false && !o.oabId && !o.officeId) {
    await finish({});
    return { skipped: true as const };
  }
  const backfillDias = Math.max(1, Math.min(30, Number(settings.backfill_days ?? 30) || 30));

  // OABs ativas (paginando: PostgREST devolve no máximo 1000 linhas)
  const oabs: OabRow[] = [];
  for (let from = 0; ; from += 1000) {
    let q = sb.from("oabs")
      .select("id, office_id, uf, number, first_backfill_done, last_synced_at, synced_until, djen_stuck_day, djen_stuck_runs, djen_stuck_page, djen_dias_pulados, created_at, offices!inner(status, trial_ends_at, plan, extra_oabs)")
      .eq("active", true);
    if (o.oabId) q = q.eq("id", o.oabId);
    if (o.officeId) q = q.eq("office_id", o.officeId);
    const { data, error } = await q.order("id").range(from, from + 999);
    if (error) {
      await finish({ errors: [{ oab: "*", error: error.message.slice(0, 300) }] });
      return { oabs: 0, pending: 0, created: 0, canceled: 0, errors: 1 };
    }
    oabs.push(...((data ?? []) as OabRow[]));
    if (!data || data.length < 1000) break;
  }

  const now = Date.now();
  const ativos = oabs.filter((x) => {
    const f = x.offices as { status: string; trial_ends_at: string | null };
    return escritorioComCaptura(f, now) || (!!o.semCartao && !!o.oabId && testeReservadoSemCartao(f));
  });
  // Limite do plano (downgrade sem pausar as OABs a mais): por escritório, só as mais antigas que cabem no plano.
  // Mesma ordem de enforceOabLimit (src/lib/billing.ts). Com oabId (sincronizar uma OAB), vale o mesmo corte.
  const porEscritorio = new Map<string, OabRow[]>();
  for (const x of ativos) porEscritorio.set(x.office_id, [...(porEscritorio.get(x.office_id) ?? []), x]);
  let valid = ativos;
  if (o.oabId) {
    const alvo = ativos[0];
    if (alvo) {
      const f = alvo.offices as { plan?: string | null; extra_oabs?: number | null };
      const { data: todas } = await sb.from("oabs").select("id, created_at").eq("office_id", alvo.office_id).eq("active", true)
        .order("created_at", { ascending: true }).order("id", { ascending: true }).limit(1000);
      const permitidas = ((todas ?? []) as { id: string }[]).slice(0, planOabLimit(f.plan ?? "", f.extra_oabs ?? 0)).map((r) => r.id);
      if (todas && !permitidas.includes(alvo.id)) valid = [];
    }
  } else {
    valid = [...porEscritorio.values()].flatMap((lista) => {
      const f = lista[0].offices as { plan?: string | null; extra_oabs?: number | null };
      const limite = planOabLimit(f.plan ?? "", f.extra_oabs ?? 0);
      if (lista.length <= limite) return lista;
      return [...lista].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id)).slice(0, limite);
    });
  }

  // Agrupa por OAB (UF + dígitos sem zeros à esquerda: o DJEN ignora os zeros)
  const groups = new Map<string, OabRow[]>();
  for (const x of valid) {
    const k = chaveOab(x.uf, x.number);
    groups.set(k, [...(groups.get(k) ?? []), x]);
  }
  const mapaOabs = cacheMapaOabs(sb);

  // As OABs há mais tempo sem conferência vão primeiro
  const lastOf = (l: OabRow[]) => Math.min(...l.map((x) => (x.last_synced_at ? Date.parse(x.last_synced_at) : 0)));
  const desde = o.pendentesDesde ? Date.parse(o.pendentesDesde) : NaN;
  const pendente = (l: OabRow[]) => !Number.isFinite(desde)
    || l.some((x) => !x.first_backfill_done || !x.last_synced_at || Date.parse(x.last_synced_at) < desde);
  const ordered = [...groups.entries()].filter(([, l]) => pendente(l)).sort((a, b) => lastOf(a[1]) - lastOf(b[1]));

  const hoje = hojeBR();
  const errors: { oab: string; error: string }[] = [];
  const novasPorEscritorio = new Map<string, PubInserida[]>();
  let created = 0, canceled = 0, checked = 0, completed = 0;
  let pausa = false;

  for (const [key, list] of ordered) {
    if (pausa || Date.now() > deadline - 5_000) break;
    checked++;
    const [uf, numero] = key.split(":");
    const ids = list.map((x) => x.id);
    let inicio = hoje;
    for (const x of list) inicio = minISO(inicio, inicioDaJanela(x, hoje, backfillDias));

    // Estado de "presa num dia" (igual para o grupo; usa o registro que tiver)
    const pulados = new Set<string>(list.flatMap((x) => (x.djen_dias_pulados ?? []).map((d) => String(d).slice(0, 10))));
    const presa = list.find((x) => x.djen_stuck_day) ?? null;
    let stuckDay: string | null = presa?.djen_stuck_day ? String(presa.djen_stuck_day).slice(0, 10) : null;
    const stuckRuns = Number(presa?.djen_stuck_runs ?? 0) || 0;
    const stuckPage = Number(presa?.djen_stuck_page ?? 0) || 0;

    // Escape: 3 rodadas paradas no mesmo dia → pula o dia (o que já foi lido fica gravado) e avisa
    if (stuckDay && stuckRuns >= PRESA_MAX_RODADAS) {
      const aviso = `Dia ${dmyBR(stuckDay)} com volume muito grande no DJEN: após ${stuckRuns} rodadas sem concluir, seguimos para os dias seguintes. Parte das comunicações desse dia pode faltar; confira no tribunal.`;
      errors.push({ oab: key, error: aviso });
      pulados.add(stuckDay);
      await sb.from("oabs").update({
        djen_dias_pulados: [...pulados].sort().slice(-30), djen_stuck_day: null, djen_stuck_runs: 0, djen_stuck_page: null, last_sync_error: aviso,
      }).in("id", ids);
      await sb.from("oabs").update({ synced_until: stuckDay }).in("id", ids).or(`synced_until.is.null,synced_until.lt.${stuckDay}`);
      stuckDay = null;
    }

    // Trechos do mais antigo para o mais novo
    const fila: [string, string][] = [];
    for (let a = inicio; a <= hoje; a = addDaysISO(a, TRECHO_MAX_DIAS)) {
      fila.push([a, minISO(addDaysISO(a, TRECHO_MAX_DIAS - 1), hoje)]);
    }

    const gravarParaTodos = async (items: DjenItem[]) => {
      if (!items.length) return;
      for (const x of list) {
        // Primeira captura desta OAB (carga inicial, busca do cadastro, "Começar do zero"): a publicação nasce marcada
        // para a triagem mandar direto para "Lidas" o que já chega com prazo vencido (src/lib/djen-triagem.ts).
        const r = await gravarItens(sb, x.office_id, x.id, items, await mapaOabs(x.office_id), { cargaInicial: !x.first_backfill_done });
        created += r.inseridas.length;
        canceled += r.canceladas;
        if (r.inseridas.length && x.first_backfill_done) {
          novasPorEscritorio.set(x.office_id, [...(novasPorEscritorio.get(x.office_id) ?? []), ...r.inseridas]);
        }
      }
    };

    // Onde a leitura está (para retomar se a rodada acabar no meio)
    let atual = null as { a: string; b: string; pagina: number; paginasLidas: number } | null;

    try {
      while (fila.length) {
        const [a, b] = fila.shift()!;
        if (a === b && pulados.has(a)) {
          await sb.from("oabs").update({ synced_until: b }).in("id", ids).or(`synced_until.is.null,synced_until.lt.${b}`);
          continue;
        }
        const dividir = () => {
          const meio = addDaysISO(a, Math.floor((fromISO(b).getTime() - fromISO(a).getTime()) / DAY / 2));
          fila.unshift([a, meio], [addDaysISO(meio, 1), b]);
        };
        // Trecho de vários dias que já parou antes neste ponto: divide logo, até isolar o dia problemático
        if (a < b && stuckDay === a) { dividir(); continue; }
        atual = { a, b, pagina: 1, paginasLidas: 0 };
        const q = { numeroOab: numero, ufOab: uf, dataInicio: a, dataFim: b };
        const p1 = await fetchDjenPage({ ...q, pagina: 1, itensPorPagina: DJEN_PAGE_SIZE }, { deadline });
        atual.paginasLidas++;
        if (p1.count > DIVIDIR_ACIMA_DE && a < b) { dividir(); continue; }
        if (p1.count >= DJEN_MAX_RESULTS) {
          errors.push({ oab: key, error: `Mais de ${DJEN_MAX_RESULTS} comunicações em ${dmyBR(a)}: o DJEN não devolve além disso.` });
        }
        await gravarParaTodos(p1.items);

        // Demais páginas, gravando cada uma (o DJEN ordena do mais novo para o mais antigo).
        // Dia gigante interrompido antes: retoma da página em que parou.
        const alvo = Math.min(p1.count, DJEN_MAX_RESULTS);
        let pagina = a === b && stuckDay === a && stuckPage > 2 ? stuckPage : 2;
        let continuar = p1.rawLength >= DJEN_PAGE_SIZE;
        while (continuar && (pagina - 1) * DJEN_PAGE_SIZE < alvo) {
          atual.pagina = pagina;
          const r = await fetchDjenPage({ ...q, pagina, itensPorPagina: DJEN_PAGE_SIZE }, { deadline });
          atual.paginasLidas++;
          await gravarParaTodos(r.items);
          continuar = r.rawLength >= DJEN_PAGE_SIZE;
          pagina++;
        }

        // Avança o marco só para quem estava atrás
        await sb.from("oabs").update({ synced_until: b })
          .in("id", ids).or(`synced_until.is.null,synced_until.lt.${b}`);
        if (stuckDay && stuckDay <= b) {
          await sb.from("oabs").update({ djen_stuck_day: null, djen_stuck_runs: 0, djen_stuck_page: null }).in("id", ids);
          stuckDay = null;
        }
        atual = null;
      }

      const agora = new Date().toISOString();
      await sb.from("oabs").update({
        last_synced_at: agora, last_sync_ok_at: agora, last_sync_error: truncWarn(errors, key),
        last_sync_trigger: trigger, first_backfill_done: true,
      }).in("id", ids);
      completed++;
      // Carga inicial concluída agora: se a leitura já terminou (ou não há o que ler), sai o resumo da primeira busca.
      // O caso comum (ainda há publicação na fila da IA) é resolvido no fim da fila. Nunca lança.
      for (const officeId of new Set(list.filter((x) => !x.first_backfill_done).map((x) => x.office_id))) {
        await avisarCargaInicial(sb, officeId);
      }
    } catch (e) {
      const msg = (e as Error).message.slice(0, 300);
      errors.push({ oab: key, error: msg });
      // Rodada parou no meio de um trecho em que já havia lido algo. Trecho de 1 dia: conta a rodada
      // para o escape e guarda a página para retomar. Vários dias: marca para dividir na próxima rodada.
      // Só conta como rodada "presa" quando leu bastante (PRESA_MIN_PAGINAS): parar logo no começo porque
      // outras OABs gastaram o tempo, ou por 429, não é culpa do dia e não deve levar ao escape.
      // Trecho de vários dias não conta rodada: ele só marca o ponto para dividir; quem conta é o dia isolado.
      if (atual && atual.paginasLidas > 0) {
        const umDia = atual.a === atual.b;
        const anteriores = stuckDay === atual.a ? stuckRuns : 0;
        const runs = umDia ? anteriores + (atual.paginasLidas >= PRESA_MIN_PAGINAS ? 1 : 0) : 0;
        await sb.from("oabs").update({
          djen_stuck_day: atual.a, djen_stuck_runs: runs, djen_stuck_page: umDia ? atual.pagina : null,
        }).in("id", ids);
      }
      if (e instanceof RetryLater) {
        // Limite por IP: as outras OABs também levariam 429. Continua na próxima rodada.
        await sb.from("oabs").update({ last_sync_trigger: trigger }).in("id", ids);
        pausa = true;
      } else {
        await sb.from("oabs").update({ last_sync_error: msg, last_sync_trigger: trigger }).in("id", ids);
      }
    }
  }

  // Avisos de publicações novas (não avisa durante a carga inicial do histórico)
  for (const [officeId, pubs] of novasPorEscritorio) {
    const title = pubs.length === 1
      ? `Nova publicação · ${pubs[0].numero_processo_mask ?? pubs[0].tribunal ?? "DJEN"}`
      : `${pubs.length} novas publicações`;
    await notificarEscritorio(sb, officeId, title, "Abra o Advogando para ver o resumo e o prazo sugerido.", "/app/publicacoes", "publicacao", true, ["pub.ver"]);
  }

  await finish({ oabs_checked: checked, new_publications: created, errors });
  return { oabs: checked, pending: ordered.length - completed, created, canceled, errors: errors.length };
}

function truncWarn(errors: { oab: string; error: string }[], key: string) {
  const w = errors.find((e) => e.oab === key && (e.error.startsWith("Mais de") || e.error.startsWith("Dia ")));
  return w ? w.error : null;
}

/**
 * Traz do DJEN as publicações de um processo (por número, últimos `dias` dias) e grava
 * para o escritório, com o mesmo pipeline (vínculo ao processo, cancelamentos e fila de IA).
 * Não lança: devolve { ok:false, error } em falha.
 */
export async function syncProcessoPorNumero(officeId: string, numero: string, dias = 30): Promise<{ ok: boolean; inseridas: number; error?: string }> {
  const digits = (numero ?? "").replace(/\D/g, "");
  if (digits.length !== 20 || !isValidCNJ(digits)) return { ok: false, inseridas: 0, error: "Número do processo inválido." };
  try {
    const sb = createAdminClient();
    const hoje = hojeBR();
    const janela = Math.max(1, Math.min(365, Math.trunc(dias) || 30));
    const { items } = await fetchDjenAll(
      { numeroProcesso: digits, dataInicio: addDaysISO(hoje, -janela), dataFim: hoje },
      { deadline: Date.now() + 40_000 },
    );
    if (!items.length) return { ok: true, inseridas: 0 };

    // Atribui a publicação à OAB do escritório que aparece entre os advogados intimados, se houver
    const mapa = await cacheMapaOabs(sb)(officeId);
    const oabDe = (it: DjenItem) => oabsDoEscritorioNoItem(it, mapa)[0] ?? null;

    const r = await gravarItens(sb, officeId, oabDe, items, mapa);
    return { ok: true, inseridas: r.inseridas.length };
  } catch (e) {
    if (e instanceof RetryLater) return { ok: false, inseridas: 0, error: "O DJEN pediu uma pausa. Tente de novo em 1 minuto." };
    return { ok: false, inseridas: 0, error: "Não foi possível consultar o DJEN agora. Tente de novo mais tarde." };
  }
}

// ---------------------------------------------------------------------
// Gravação
// ---------------------------------------------------------------------

/** OABs do escritório (ids) que aparecem entre os advogados intimados na comunicação. */
export function oabsDoEscritorioNoItem(it: DjenItem, mapa?: MapaOabs): string[] {
  if (!mapa?.size) return [];
  const out = new Set<string>();
  for (const a of it.destinatarioadvogados ?? []) {
    const id = mapa.get(chaveOab(a?.advogado?.uf_oab, a?.advogado?.numero_oab));
    if (id) out.add(id);
  }
  return [...out];
}

function paraLinha(it: DjenItem, officeId: string, oabId: string | null, cargaInicial = false) {
  const numero = (it.numero_processo ?? "").replace(/\D/g, "");
  // Pauta e lista de distribuição já nascem classificadas (dispensam a IA)
  const pre = preClassificarPublicacao({ tipoComunicacao: it.tipoComunicacao, tipoDocumento: it.tipoDocumento });
  return {
    categoria: pre?.pularIA ? pre.categoria : null,
    office_id: officeId,
    oab_id: oabId,
    djen_id: it.id,
    hash: it.hash ?? String(it.id),
    tribunal: it.siglaTribunal ?? null,
    orgao: corrigirCaixaAlta(it.nomeOrgao ?? null),
    id_orgao: it.idOrgao ?? null,
    tipo_comunicacao: it.tipoComunicacao ?? null,
    tipo_documento: it.tipoDocumento ?? null,
    classe: corrigirCaixaAlta(it.nomeClasse ?? null),
    codigo_classe: it.codigoClasse != null && it.codigoClasse !== "" ? String(it.codigoClasse) : null,
    numero_comunicacao: it.numeroComunicacao != null && it.numeroComunicacao !== "" ? String(it.numeroComunicacao) : null,
    numero_processo: numero || null,
    numero_processo_mask: it.numeroprocessocommascara || (numero ? maskCNJ(numero) : null),
    data_disponibilizacao: String(it.data_disponibilizacao).slice(0, 10),
    texto: cleanDjenText(it.texto),
    link: it.link || null,
    meio: it.meio || "D",
    meio_completo: it.meiocompleto ?? null,
    ativo: true,
    djen_status: it.status ?? null,
    destinatarios: it.destinatarios ?? [],
    advogados: (it.destinatarioadvogados ?? []).map((a) => a.advogado),
    // Só na primeira captura: marca para a triagem (lista, não objeto: o gatilho que deduz a categoria de ai_json só
    // olha objetos, então a publicação segue sem categoria até a leitura). A chave fica de fora nas demais capturas.
    ...(cargaInicial ? { ai_json: aiJsonDaCargaInicial() } : {}),
  };
}

/**
 * Insere as comunicações novas (ignora as já gravadas), liga cada uma às OABs do escritório
 * (publication_oabs), vincula processos e aplica cancelamentos.
 */
export async function gravarItens(
  sb: SB,
  officeId: string,
  oab: string | null | ((it: DjenItem) => string | null),
  items: DjenItem[],
  oabsDoEscritorio?: MapaOabs,
  /** `cargaInicial`: primeira captura da OAB; as publicações novas nascem marcadas em ai_json (src/lib/djen-triagem.ts). */
  opts?: { cargaInicial?: boolean },
): Promise<{ inseridas: PubInserida[]; canceladas: number }> {
  const oabDe = typeof oab === "function" ? oab : () => oab;
  const ativos = items.filter((i) => !isCancelada(i));
  const cancelados = items.filter((i) => isCancelada(i));
  const hashDe = (it: DjenItem) => it.hash ?? String(it.id);

  const inseridas: PubInserida[] = [];
  const idPorHash = new Map<string, string>();
  for (const parte of chunk(ativos, 500)) {
    const { data, error } = await sb.from("publications")
      .upsert(parte.map((it) => paraLinha(it, officeId, oabDe(it), !!opts?.cargaInicial)), { onConflict: "office_id,hash", ignoreDuplicates: true })
      .select("id, hash, numero_processo, numero_processo_mask, tribunal, classe, orgao");
    if (error) throw new Error(`Falha ao gravar publicações: ${error.message}`);
    for (const row of (data ?? []) as (PubInserida & { hash: string })[]) {
      idPorHash.set(row.hash, row.id);
      inseridas.push({
        id: row.id, hash: row.hash, numero_processo: row.numero_processo, numero_processo_mask: row.numero_processo_mask,
        tribunal: row.tribunal, classe: row.classe, orgao: row.orgao,
      });
    }
  }

  // publication_oabs: a OAB consultada + todas as OABs do escritório que aparecem na comunicação
  const ligacoes: { hash: string; oab_id: string }[] = [];
  for (const it of ativos) {
    const set = new Set<string>(oabsDoEscritorioNoItem(it, oabsDoEscritorio));
    const principal = oabDe(it);
    if (principal) set.add(principal);
    for (const oab_id of set) ligacoes.push({ hash: hashDe(it), oab_id });
  }
  if (ligacoes.length) {
    try {
      const faltam = [...new Set(ligacoes.map((l) => l.hash).filter((h) => !idPorHash.has(h)))];
      for (const parte of chunk(faltam, 100)) {
        const { data } = await sb.from("publications").select("id, hash").eq("office_id", officeId).in("hash", parte);
        for (const row of (data ?? []) as { id: string; hash: string }[]) idPorHash.set(row.hash, row.id);
      }
      const linhas = ligacoes
        .filter((l) => idPorHash.has(l.hash))
        .map((l) => ({ publication_id: idPorHash.get(l.hash)!, oab_id: l.oab_id, office_id: officeId }));
      for (const parte of chunk(linhas, 500)) {
        const { error } = await sb.from("publication_oabs")
          .upsert(parte, { onConflict: "publication_id,oab_id", ignoreDuplicates: true });
        if (error) { console.error("publication_oabs", error.message); break; }
      }
    } catch (e) {
      console.error("publication_oabs", (e as Error).message); // não derruba a captura
    }
  }

  if (inseridas.length) {
    // Polo que o escritório representa (OAB do escritório entre os advogados + destinatários num só polo)
    const chaves = new Set(oabsDoEscritorio?.keys() ?? []);
    const itemPorHash = new Map(ativos.map((it) => [hashDe(it), it] as [string, DjenItem]));
    await vincularProcessos(sb, officeId, inseridas, itemPorHash, chaves);
    // Regras da caixa (Escritório › Regras da caixa): depois do vínculo, para valer cliente/processo. Nunca lança.
    await aplicarRegrasNaEntrada(sb, officeId, inseridas.map((i) => i.id));
  }
  const canceladas = await aplicarCancelamentos(sb, officeId, cancelados);
  return { inseridas, canceladas };
}

/**
 * Cria/associa o processo pelo número CNJ. Nunca sobrescreve o que já está no processo:
 * só preenche máscara, tribunal, classe e órgão que estiverem vazios.
 */
async function vincularProcessos(
  sb: SB, officeId: string, pubs: PubInserida[],
  itemPorHash: Map<string, DjenItem> = new Map(), chavesOab: Set<string> = new Set(),
) {
  const porNumero = new Map<string, PubInserida[]>();
  for (const p of pubs) if (p.numero_processo) porNumero.set(p.numero_processo, [...(porNumero.get(p.numero_processo) ?? []), p]);
  if (!porNumero.size) return;

  type Proc = { id: string; numero: string; numero_mask: string | null; tribunal: string | null; classe: string | null; orgao: string | null; polo?: string | null };
  const existentes = new Map<string, Proc>();
  for (const parte of chunk([...porNumero.keys()], 150)) {
    const { data } = await sb.from("processes").select("id, numero, numero_mask, tribunal, classe, orgao, polo")
      .eq("office_id", officeId).in("numero", parte);
    for (const p of (data ?? []) as Proc[]) existentes.set(p.numero, p);
  }

  for (const [numero, lista] of porNumero) {
    const p0 = lista[0];
    let proc = existentes.get(numero) ?? null;
    if (!proc) {
      const { data: novo } = await sb.from("processes")
        .upsert({ office_id: officeId, numero, numero_mask: p0.numero_processo_mask, tribunal: p0.tribunal, classe: p0.classe, orgao: p0.orgao },
          { onConflict: "office_id,numero", ignoreDuplicates: true })
        .select("id, numero, numero_mask, tribunal, classe, orgao").maybeSingle();
      proc = (novo as Proc | null) ?? null;
      if (!proc) {
        const { data: ex } = await sb.from("processes").select("id, numero, numero_mask, tribunal, classe, orgao")
          .eq("office_id", officeId).eq("numero", numero).maybeSingle();
        proc = (ex as Proc | null) ?? null;
      }
    } else {
      const vazios: [keyof Proc, string | null][] = [
        ["numero_mask", p0.numero_processo_mask], ["tribunal", p0.tribunal], ["classe", p0.classe], ["orgao", p0.orgao],
      ];
      for (const [col, val] of vazios) {
        if (val && !proc[col]) {
          await sb.from("processes").update({ [col]: val }).eq("id", proc.id).eq("office_id", officeId).is(col, null);
        }
      }
    }
    if (proc) {
      await sb.from("publications").update({ process_id: proc.id })
        .eq("office_id", officeId).in("id", lista.map((p) => p.id)).is("process_id", null);
      const itens = lista.map((p) => (p.hash ? itemPorHash.get(p.hash) : undefined)).filter((x): x is DjenItem => !!x);
      if (itens.length) await partesEPolo(sb, officeId, proc.id, proc.polo ?? null, itens, chavesOab);
    }
  }
}

/**
 * Partes do processo a partir dos destinatários (com polo) e o polo que o escritório representa.
 * O gatilho publications_to_parties já faz as partes quando a migração 20261206000006 está aplicada;
 * aqui é o reforço (on conflict do nothing). O polo só é preenchido se estiver vazio (nunca sobrescreve
 * o que o advogado escolheu). Nunca lança: é complemento da captura.
 */
async function partesEPolo(sb: SB, officeId: string, processId: string, poloAtual: string | null, itens: DjenItem[], chavesOab: Set<string>) {
  try {
    const vistos = new Set<string>();
    const linhas: { office_id: string; process_id: string; nome: string; polo: string; origem: string }[] = [];
    for (const it of itens) {
      for (const d of it.destinatarios ?? []) {
        const nome = String(d?.nome ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
        if (nome.length < 2) continue;
        const polo = poloDeCodigo(d?.polo) ?? "outro";
        const k = `${polo}|${normalizarNome(nome)}`;
        if (vistos.has(k)) continue;
        vistos.add(k);
        linhas.push({ office_id: officeId, process_id: processId, nome, polo, origem: "djen" });
      }
    }
    if (linhas.length) {
      const { error } = await sb.from("process_parties")
        .upsert(linhas.slice(0, 60), { onConflict: "process_id,polo,nome_norm", ignoreDuplicates: true });
      if (error && !/does not exist|could not find/i.test(error.message)) console.error("process_parties", error.message);
    }
    if (!poloAtual && chavesOab.size) {
      const polo = consolidarPolo(itens.map((it) => inferirPoloRepresentado(it, chavesOab)));
      if (polo) {
        const { data } = await sb.from("processes").update({ polo })
          .eq("id", processId).eq("office_id", officeId).is("polo", null).select("id");
        // Origem do polo (coluna da migração 20261208000700_1; sem ela, segue sem marcar)
        if (data?.length) await sb.from("processes").update({ polo_origem: "djen" }).eq("id", processId).eq("office_id", officeId);
      }
    }
  } catch (e) {
    console.error("partesEPolo", (e as Error).message);
  }
}

/** Converte a data de cancelamento do DJEN (ISO ou DD/MM/AAAA) em timestamp aceito pelo banco. */
function paraTimestamp(s?: string | null) {
  if (!s) return new Date().toISOString();
  const br = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}:\d{2}(?::\d{2})?))?/.exec(s);
  if (br) return `${br[3]}-${br[2]}-${br[1]}T${br[4] ?? "00:00:00"}-03:00`;
  const t = Date.parse(s.replace(" ", "T"));
  return Number.isFinite(t) ? new Date(t).toISOString() : new Date().toISOString();
}

/**
 * Comunicação cancelada no DJEN: marca a publicação, tira da fila de IA, muda prazos
 * sugeridos/confirmados para 'cancelado', apaga os eventos desses prazos e avisa a equipe.
 */
async function aplicarCancelamentos(sb: SB, officeId: string, itens: DjenItem[]) {
  let total = 0;
  for (const it of itens) {
    const hash = it.hash ?? String(it.id);
    const { data: pubs } = await sb.from("publications").update({
      ativo: false,
      djen_status: it.status || "cancelada",
      motivo_cancelamento: it.motivo_cancelamento ?? null,
      data_cancelamento: paraTimestamp(it.data_cancelamento),
    }).eq("office_id", officeId).eq("hash", hash).eq("ativo", true)
      .select("id, numero_processo_mask, tribunal");
    if (!pubs?.length) continue;
    total += pubs.length;
    const ids = pubs.map((p: { id: string }) => p.id);

    await sb.from("publications").update({ ai_status: "skipped" }).in("id", ids).in("ai_status", ["pending", "error", "processing"]);

    const { data: dls } = await sb.from("deadlines").select("id, status")
      .eq("office_id", officeId).in("publication_id", ids).in("status", ["sugerido", "confirmado"]);
    const dlIds = (dls ?? []).map((d: { id: string }) => d.id);
    const confirmados = (dls ?? []).filter((d: { status: string }) => d.status === "confirmado").length;
    let tarefasRemovidas = 0;
    if (dlIds.length) {
      await sb.from("deadlines").update({ status: "cancelado" }).eq("office_id", officeId).in("id", dlIds);
      // Prazo cancelado sai da agenda (provisório ou não), como em discardDeadline.
      await sb.from("events").delete().eq("office_id", officeId).in("deadline_id", dlIds);
      // Tarefas ainda abertas desses prazos saem do Board; as concluídas ficam como registro do trabalho feito.
      const { data: tDel } = await sb.from("tasks").delete()
        .eq("office_id", officeId).in("deadline_id", dlIds).neq("col", "feito").select("id");
      tarefasRemovidas = tDel?.length ?? 0;
    }

    const p0 = pubs[0] as { id: string; numero_processo_mask: string | null; tribunal: string | null };
    const partes = [
      it.motivo_cancelamento ? `Motivo: ${it.motivo_cancelamento.slice(0, 200)}.` : "O tribunal cancelou esta comunicação.",
      dlIds.length ? `${dlIds.length === 1 ? "1 prazo ligado foi marcado" : `${dlIds.length} prazos ligados foram marcados`} como cancelado e saiu da agenda.` : "",
      tarefasRemovidas ? `${tarefasRemovidas === 1 ? "1 tarefa em aberto foi removida" : `${tarefasRemovidas} tarefas em aberto foram removidas`} do Board.` : "",
      confirmados ? "Havia prazo confirmado: confira se algum trabalho já feito precisa de outro destino." : "",
    ].filter(Boolean);
    await notificarEscritorio(sb, officeId, `Publicação cancelada no DJEN · ${p0.numero_processo_mask ?? p0.tribunal ?? ""}`.trim(),
      partes.join(" "), `/app/publicacoes/${p0.id}`, "prazo", false, ["pub.ver"]);
  }
  return total;
}

/**
 * Membros do escritório que têm TODAS as permissões de `exigir` (mesma resolução de permissions.ts:
 * função padrão ou ajustada + exceções da pessoa). Sem a coluna function_key ou as tabelas de funções
 * (migração pendente), usa a função padrão de cada papel.
 */
export async function membrosComPermissao(sb: SB, officeId: string, exigir: Perm[]): Promise<string[]> {
  let m = await sb.from("office_members").select("user_id, role, function_key").eq("office_id", officeId);
  if (m.error) m = await sb.from("office_members").select("user_id, role").eq("office_id", officeId) as typeof m;
  const membros = (m.data ?? []) as { user_id: string; role: string; function_key?: string | null }[];
  if (!exigir.length) return membros.map((x) => x.user_id);
  const [rolesR, excR] = await Promise.all([
    sb.from("office_roles").select("key, perms").eq("office_id", officeId),
    sb.from("member_permissions").select("user_id, perm, allowed").eq("office_id", officeId),
  ]);
  const funcoes = new Map(((rolesR.error ? [] : rolesR.data) ?? []).map((r: { key: string; perms: string[] | null }) => [r.key, r.perms ?? []]));
  const excecoes = new Map<string, { perm: string; allowed: boolean }[]>();
  for (const e of ((excR.error ? [] : excR.data) ?? []) as { user_id: string; perm: string; allowed: boolean }[]) {
    excecoes.set(e.user_id, [...(excecoes.get(e.user_id) ?? []), e]);
  }
  return membros.filter((x) => {
    const role = (x.role === "owner" || x.role === "admin" ? x.role : "member") as MemberRole;
    const key = x.function_key || defaultFunctionKey(role);
    const functionPerms = funcoes.get(key) ?? funcaoPadrao(key)?.perms ?? funcaoPadrao(defaultFunctionKey(role))!.perms;
    const perms = resolvePerms({ role, functionPerms, exceptions: excecoes.get(x.user_id) ?? [] });
    return exigir.every((p) => perms.has(p));
  }).map((x) => x.user_id);
}

/**
 * Sino + push para o escritório. `kind` vira a categoria do aviso (notifications.kind, 20261206000007).
 * `opcional`: aviso que a pessoa pode desligar em Avisos › Preferências ("Publicação nova" → profiles.notify_publications).
 * A preferência desliga só o push: o sino continua recebendo tudo.
 * `exigir`: só recebe quem tem essas permissões (ex.: "pub.ver"; "cliente.ver" quando o texto traz o nome do cliente).
 */
export async function notificarEscritorio(sb: SB, officeId: string, title: string, body: string, link: string, kind?: string, opcional = false, exigir: Perm[] = []) {
  const userIds = await membrosComPermissao(sb, officeId, exigir);
  if (!userIds.length) return;
  let pushIds = userIds;
  if (opcional) {
    // Sem a coluna (migração do shell pendente), avisa todos.
    const { data: prefs, error } = await sb.from("profiles").select("id, notify_publications").in("id", userIds);
    if (!error) {
      const desligou = new Set((prefs ?? []).filter((p: { notify_publications?: boolean | null }) => p.notify_publications === false).map((p: { id: string }) => p.id));
      pushIds = userIds.filter((u) => !desligou.has(u));
    }
  }
  const rows = userIds.map((user_id) => ({ user_id, office_id: officeId, title, body, link, ...(kind ? { kind } : {}) }));
  const ins = await sb.from("notifications").insert(rows);
  if (ins.error && kind) await sb.from("notifications").insert(userIds.map((user_id) => ({ user_id, office_id: officeId, title, body, link })));
  try {
    if (pushIds.length) await sendPush(pushIds, { title, body, url: link });
  } catch { /* push é melhor esforço */ }
}

// ---------------------------------------------------------------------
// Reprocessamento de textos gravados por versões antigas
// ---------------------------------------------------------------------

/**
 * Reprocessa textos gravados antes da limpeza nova (linhas com `meio` nulo).
 * Tenta buscar o HTML original no DJEN (por processo + dia) e limpar de novo; se não achar,
 * decodifica as entidades do texto gravado e tira CSS do início. Chame várias vezes até `restantes = 0`.
 */
export async function limparTextosAntigos(limit = 100, opts?: { buscarOriginal?: boolean; budgetMs?: number }) {
  const sb = createAdminClient();
  const deadline = Date.now() + (opts?.budgetMs ?? 200_000);
  const buscar = opts?.buscarOriginal !== false;
  const { data: rows, error } = await sb.from("publications")
    .select("id, office_id, hash, texto, numero_processo, data_disponibilizacao")
    .is("meio", null).order("created_at", { ascending: true }).limit(Math.max(1, Math.min(limit, 1000)));
  if (error) return { verificadas: 0, pelo_original: 0, reparadas: 0, restantes: -1, error: error.message };

  type Row = { id: string; office_id: string; hash: string; texto: string | null; numero_processo: string | null; data_disponibilizacao: string };
  const lista = (rows ?? []) as Row[];
  let pelo_original = 0, reparadas = 0, verificadas = 0;

  const reparar = async (r: Row) => {
    await sb.from("publications").update({ texto: repararTextoAntigo(r.texto), meio: "D" }).eq("id", r.id);
    reparadas++;
  };

  const grupos = new Map<string, Row[]>();
  for (const r of lista) {
    const k = buscar && r.numero_processo ? `${r.numero_processo}|${r.data_disponibilizacao}` : `-|${r.id}`;
    grupos.set(k, [...(grupos.get(k) ?? []), r]);
  }

  let parar = false;
  for (const [k, grupo] of grupos) {
    if (parar || Date.now() > deadline) break;
    if (k.startsWith("-|")) {
      for (const r of grupo) { await reparar(r); verificadas++; }
      continue;
    }
    const [numero, dia] = k.split("|");
    try {
      const { items } = await fetchDjenAll({ numeroProcesso: numero, dataInicio: dia, dataFim: dia }, { deadline });
      const porHash = new Map<string, DjenItem>(items.map((i) => [i.hash ?? String(i.id), i] as [string, DjenItem]));
      for (const r of grupo) {
        const it = porHash.get(r.hash);
        if (it?.texto) {
          await sb.from("publications").update({
            texto: cleanDjenText(it.texto), meio: it.meio || "D", meio_completo: it.meiocompleto ?? null,
            id_orgao: it.idOrgao ?? null,
            codigo_classe: it.codigoClasse != null && it.codigoClasse !== "" ? String(it.codigoClasse) : null,
            numero_comunicacao: it.numeroComunicacao != null && it.numeroComunicacao !== "" ? String(it.numeroComunicacao) : null,
          }).eq("id", r.id);
          pelo_original++;
          if (isCancelada(it)) await aplicarCancelamentos(sb, r.office_id, [it]);
        } else {
          await reparar(r);
        }
        verificadas++;
      }
    } catch (e) {
      if (e instanceof RetryLater) { parar = true; break; }
      for (const r of grupo) { await reparar(r); verificadas++; }
    }
  }

  const { count } = await sb.from("publications").select("id", { count: "exact", head: true }).is("meio", null);
  return { verificadas, pelo_original, reparadas, restantes: count ?? 0 };
}

/**
 * Dá categoria às publicações já lidas que ficaram sem (gravadas antes da triagem ou por caminhos antigos).
 * Prazo ligado → "prazo"; senão regras do tipo; senão a leitura gravada (ai_json); senão "leia_decida".
 * Chame até `restantes = 0`. Não lança.
 */
export async function classificarSemCategoria(limit = 500): Promise<{ classificadas: number; restantes: number; error?: string }> {
  const sb = createAdminClient();
  try {
    const { data: rows, error } = await sb.from("publications")
      .select("id, tipo_comunicacao, tipo_documento, ai_json")
      .is("categoria", null).eq("ativo", true).not("ai_status", "in", "(pending,processing)")
      .order("created_at", { ascending: true }).limit(Math.max(1, Math.min(limit, 1000)));
    if (error) return { classificadas: 0, restantes: -1, error: error.message.slice(0, 300) };
    type Row = { id: string; tipo_comunicacao: string | null; tipo_documento: string | null; ai_json: Record<string, unknown> | null };
    const lista = (rows ?? []) as Row[];

    const comPrazo = new Set<string>();
    for (const parte of chunk(lista.map((r) => r.id), 200)) {
      const { data } = await sb.from("deadlines").select("publication_id")
        .in("publication_id", parte).in("status", ["sugerido", "confirmado", "cumprido"]);
      for (const d of (data ?? []) as { publication_id: string }[]) comPrazo.add(d.publication_id);
    }

    const porCategoria = new Map<string, string[]>();
    for (const r of lista) {
      let cat: string;
      if (comPrazo.has(r.id)) cat = "prazo";
      else {
        const pre = preClassificarPublicacao({ tipoComunicacao: r.tipo_comunicacao, tipoDocumento: r.tipo_documento });
        if (pre) cat = pre.categoria;
        else if (r.ai_json && typeof r.ai_json === "object" && !Array.isArray(r.ai_json)) {
          // (ai_json em lista é só a marca da carga inicial, não é leitura: cai em "leia_decida")
          cat = categoriaPelaLeitura({
            temPrazo: false, exigeProvidencia: r.ai_json.exige_providencia !== false,
            tipoComunicacao: r.tipo_comunicacao, sugerida: typeof r.ai_json.categoria === "string" ? r.ai_json.categoria : null,
          });
        } else cat = "leia_decida";
      }
      porCategoria.set(cat, [...(porCategoria.get(cat) ?? []), r.id]);
    }
    let classificadas = 0;
    for (const [categoria, ids] of porCategoria) {
      for (const parte of chunk(ids, 200)) {
        const { data } = await sb.from("publications").update({ categoria }).in("id", parte).is("categoria", null).select("id");
        classificadas += data?.length ?? 0;
      }
    }
    const { count } = await sb.from("publications").select("id", { count: "exact", head: true })
      .is("categoria", null).eq("ativo", true).not("ai_status", "in", "(pending,processing)");
    return { classificadas, restantes: count ?? 0 };
  } catch (e) {
    return { classificadas: 0, restantes: -1, error: (e as Error).message.slice(0, 300) };
  }
}

// ---------------------------------------------------------------------
// Fila de IA
// ---------------------------------------------------------------------

/** Processa a fila de IA: resume, extrai prazo e cria prazo sugerido + pré-agendamento. */
/** Leitura por IA que passou disso em "processing" ficou presa (a função caiu no meio): volta para a fila. */
const AI_PRESA_MIN = 10;
/** Tentativas de leitura por IA de uma publicação (cada início de leitura conta, inclusive as que travaram). */
const AI_MAX_TENTATIVAS = 3;
/** Leituras simultâneas na fila da IA (cada uma espera a resposta do modelo; o limite evita estourar a taxa do provedor). */
const AI_CONCORRENCIA = 6;

/**
 * Publicações presas em "processing" há mais de 10 min (a função que lia caiu por tempo ou erro) voltam para
 * "error", que a fila retoma enquanto ai_attempts < 3. Cada início de leitura já soma 1 em ai_attempts, então
 * uma publicação que trava sempre sai da fila na 3ª vez, para "Leia e decida" (sem laço).
 * Usa ai_processing_at (migração 20261214000100_1). Sem a coluna, NÃO retoma: created_at não diz quando a
 * leitura começou, e devolver uma publicação antiga que outra instância está lendo agora geraria leitura em
 * dobro (custo) e gastaria tentativas. Os ids devolvidos ficam fora desta rodada, para não disputar com uma
 * leitura ainda em andamento noutra instância (ela grava "done" por cima, se terminar).
 */
async function retomarPresas(sb: SB): Promise<{ ids: Set<string>; colunaOk: boolean }> {
  const limite = new Date(Date.now() - AI_PRESA_MIN * 60_000).toISOString();
  const base = () => sb.from("publications").select("id, ai_attempts").eq("ai_status", "processing");
  // Marcadas antes da migração (ai_processing_at nulo): conta pela criação, só nessa transição.
  const r = await base().or(`ai_processing_at.lt.${limite},and(ai_processing_at.is.null,created_at.lt.${limite})`).limit(500);
  const ids = new Set<string>();
  if (r.error) return { ids, colunaOk: false }; // migração pendente: sem retomada (ver acima)
  for (const p of (r.data ?? []) as { id: string; ai_attempts: number | null }[]) {
    const ultima = Number(p.ai_attempts ?? 0) >= AI_MAX_TENTATIVAS;
    const { error } = await sb.from("publications")
      .update(ultima ? { ai_status: "error", categoria: "leia_decida" } : { ai_status: "error" })
      .eq("id", p.id).eq("ai_status", "processing");
    if (!error) ids.add(p.id);
  }
  if (ids.size) console.warn(`[ai-queue] ${ids.size} publicação(ões) presa(s) em processing voltaram para a fila`);
  return { ids, colunaOk: true };
}

/**
 * Intimação colada (PJe, eproc…) do mesmo processo, com prazo, perto da data desta publicação do DJEN?
 * Devolve a data informada (AAAA-MM-DD) para o aviso do prazo. Nunca lança.
 */
async function intimacaoColadaParecida(sb: SB, officeId: string, numero: string | null, dataISO: string): Promise<string | null> {
  if (!numero) return null;
  try {
    const j = janelaDuplicidade(dataISO);
    const { data } = await sb.from("publications").select("id, data_disponibilizacao, ai_json")
      .eq("office_id", officeId).eq("numero_processo", numero).eq("ativo", true).like("hash", `${PREFIXO_HASH}%`)
      .gte("data_disponibilizacao", j.de).lte("data_disponibilizacao", j.ate).limit(5);
    const pubs = (data ?? []) as { id: string; data_disponibilizacao: string; ai_json: unknown }[];
    if (!pubs.length) return null;
    const { data: dls } = await sb.from("deadlines").select("publication_id").eq("office_id", officeId)
      .in("publication_id", pubs.map((x) => x.id)).in("status", ["sugerido", "confirmado"]).limit(1);
    const pid = (dls ?? [])[0]?.publication_id as string | undefined;
    const pub = pubs.find((x) => x.id === pid);
    // Mostra a data que a pessoa informou (na ciência, data_disponibilizacao guarda a véspera)
    return pub ? (lerExterna(pub.ai_json)?.data_informada ?? String(pub.data_disponibilizacao).slice(0, 10)) : null;
  } catch {
    return null;
  }
}

/** Reserva por vez na fila (lotes pequenos: se a função for encerrada no meio, no máximo isso fica preso em "processing"). */
const AI_LOTE_RESERVA = AI_CONCORRENCIA * 4;

export async function processAiQueue(limit = 25, opts?: { budgetMs?: number }) {
  const sb = createAdminClient();
  // Orçamento de tempo: a função tem até 300 s; parar antes evita deixar publicações presas em "processing".
  const deadline = Date.now() + (opts?.budgetMs ?? 240_000);
  const presas = await retomarPresas(sb);
  let processed = 0, vistas = 0;
  // Lotes pequenos reservados um após o outro até o limite ou o fim do tempo. Sem a função do banco
  // (migração pendente), uma passada só, no caminho antigo.
  while (vistas < limit && Date.now() < deadline - 20_000) {
    const r = await lerLoteIa(sb, Math.min(AI_LOTE_RESERVA, limit - vistas), deadline, presas);
    processed += r.processed;
    vistas += r.vistas;
    if (!r.vistas || !r.reservadas || r.parar) break;
  }
  return { processed, retomadas: presas.ids.size };
}

async function lerLoteIa(sb: SB, limit: number, deadline: number, presas: { ids: Set<string>; colunaOk: boolean }) {
  let colunaProcessing = presas.colunaOk;
  const CAMPOS = "id, office_id, texto, tribunal, tipo_comunicacao, tipo_documento, classe, orgao, data_disponibilizacao, process_id, numero_processo, numero_processo_mask, ai_attempts, destinatarios, ai_json, created_at";
  // Reserva em lote no banco (migração 20261217000100_1): vários leitores em paralelo nunca pegam a mesma publicação
  // e a fila alterna entre escritórios. As reservadas já estão em "processing" com ai_attempts + 1.
  let reservadas = false;
  let reservadasIds: string[] = [];
  let lidas: Record<string, unknown>[] | null = null;
  const rpc = await sb.rpc("reservar_publicacoes_ia", { p_limite: limit, p_tentativas: AI_MAX_TENTATIVAS });
  if (!rpc.error) {
    const ids = ((rpc.data ?? []) as unknown[]).map((x) => (typeof x === "string" ? x : (x as { id?: string; reservar_publicacoes_ia?: string })?.reservar_publicacoes_ia ?? (x as { id?: string })?.id)).filter(Boolean) as string[];
    if (!ids.length) return { processed: 0, vistas: 0, reservadas: true, parar: false };
    reservadasIds = ids;
    const { data, error } = await sb.from("publications").select(CAMPOS).in("id", ids);
    if (error) {
      // Não conseguiu ler o que reservou: devolve tudo para a fila, sem gastar tentativa.
      for (const id of ids) await sb.from("publications").update({ ai_status: "pending" }).eq("id", id).eq("ai_status", "processing");
      return { processed: 0, vistas: 0, reservadas: true, parar: true };
    }
    // ai_attempts volta ao valor de antes da reserva, como no caminho antigo (o catch soma 1 para saber se é a última)
    lidas = ((data ?? []) as Record<string, unknown>[]).map((p) => ({ ...p, ai_attempts: Math.max(0, Number(p.ai_attempts ?? 1) - 1) }));
    reservadas = true;
  } else {
    // Função ainda não criada: caminho antigo (leitura + reserva condicional por publicação)
    const r = await sb.from("publications").select(CAMPOS)
      .in("ai_status", ["pending", "error"]).lt("ai_attempts", AI_MAX_TENTATIVAS).eq("ativo", true)
      .order("created_at", { ascending: true }).limit(limit + presas.ids.size);
    lidas = (r.data ?? []) as Record<string, unknown>[];
  }
  type Pub = {
    id: string; office_id: string; texto: string | null; tribunal: string | null; tipo_comunicacao: string | null; tipo_documento: string | null;
    classe: string | null; orgao: string | null; data_disponibilizacao: string; process_id: string | null; numero_processo: string | null;
    numero_processo_mask: string | null; ai_attempts: number; destinatarios: unknown; ai_json?: unknown; created_at?: string | null;
  };
  // Caminho antigo: as presas devolvidas nesta rodada ficam para a próxima (outra instância pode ainda estar lendo).
  // Com a reserva do banco, tudo o que veio foi reservado agora e é lido aqui.
  const pending = (reservadas ? (lidas as unknown as Pub[]) : (lidas as unknown as Pub[]).filter((p) => !presas.ids.has(p.id))).slice(0, limit);
  if (!pending.length) return { processed: 0, vistas: 0, reservadas, parar: false };

  // Escritórios que desligaram a IA e meta interna (offices.meta_dias; sem a coluna, META_DIAS_PADRAO)
  const officeIds = [...new Set(pending.map((p) => p.office_id as string))];
  type Off = { id: string; onboarding: unknown; meta_dias?: number | null; settings?: unknown };
  let offices: Off[] = [];
  const r1 = await sb.from("offices").select("id, onboarding, meta_dias, settings").in("id", officeIds);
  if (r1.error) {
    const r2 = await sb.from("offices").select("id, onboarding").in("id", officeIds); // coluna ainda não migrada
    offices = (r2.data ?? []) as Off[];
  } else offices = (r1.data ?? []) as Off[];
  // Escritórios que escolheram "Agendar automaticamente" (offices.settings.prazos_publicacao; sem escolha = confirmar)
  const modoAuto = new Set(offices.filter((o) => modoEfetivo(o.settings) === "automatico").map((o) => o.id));
  const hoje = hojeBR();
  let colunaAuto = true;
  const aiOff = new Set(offices.filter((o) => (o.onboarding as { ai_disabled?: boolean } | null)?.ai_disabled).map((o) => o.id));
  const metaDias = new Map(offices.map((o) => {
    const n = Number(o.meta_dias);
    return [o.id, Number.isFinite(n) && o.meta_dias != null ? Math.max(0, Math.min(10, Math.trunc(n))) : META_DIAS_PADRAO] as const;
  }));

  const feriadosCache = new Map<string, Holiday[]>();
  const feriados = async (tribunal: string | null) => {
    const k = (tribunal ?? "").toUpperCase();
    if (!feriadosCache.has(k)) feriadosCache.set(k, await holidaysFor(tribunal));
    return feriadosCache.get(k)!;
  };

  let processed = 0;
  let parar = false;
  const iniciadas = new Set<string>();
  const feitasSemIA = new Set<string>();
  const lerUma = async (p: Pub) => {
    // Data de publicação = 1º dia útil após a disponibilização (Lei 11.419/06, art. 4º, §3º)
    const holidays = await feriados(p.tribunal);
    const dataPublicacao = dataPublicacaoDJEN(String(p.data_disponibilizacao).slice(0, 10), holidays);

    // Pré-classificador: pauta e lista de distribuição dispensam a IA (economia e resposta imediata)
    const pre = preClassificarPublicacao({
      tipoComunicacao: p.tipo_comunicacao, tipoDocumento: p.tipo_documento,
      texto: p.texto, dataDisponibilizacao: String(p.data_disponibilizacao).slice(0, 10),
    });
    if (pre?.pularIA) {
      feitasSemIA.add(p.id);
      const partes = (Array.isArray(p.destinatarios) ? p.destinatarios as { nome?: string }[] : [])
        .map((d) => (d?.nome ?? "").trim()).filter(Boolean).slice(0, 10);
      await sb.from("publications").update({
        ai_status: "done", ai_title: pre.titulo, ai_summary: pre.resumo, ai_ato: pre.ato, ai_providencia: null,
        ai_urgencia: pre.urgencia, data_publicacao: dataPublicacao, categoria: pre.categoria,
        ai_json: {
          origem: "regras", regra: pre.regra,
          titulo: pre.titulo, resumo: pre.resumo, ato: pre.ato, exige_providencia: false, providencia: null,
          prazo_dias: null, contagem: null, em_dobro: false, fundamento: null, trecho_prazo: null,
          urgencia: pre.urgencia, area: null, partes, valores: [], datas_citadas: pre.datas,
          ...marcasDaCarga(p.ai_json),
        },
      }).eq("id", p.id).eq("ativo", true);
      processed++;
      return;
    }

    if (aiOff.has(p.office_id) || !p.texto) {
      feitasSemIA.add(p.id);
      // Sem leitura automática: fica para o advogado ler e decidir
      await sb.from("publications").update({
        ai_status: "skipped", data_publicacao: dataPublicacao, categoria: pre?.categoria ?? "leia_decida",
      }).eq("id", p.id);
      return;
    }
    if (!reservadas) {
    const marca = { ai_status: "processing", ai_attempts: p.ai_attempts + 1 };
    // Reserva condicional: outra rodada (cron, cadastro, busca inicial) que já pegou esta publicação ganha; esta pula.
    const reservar = (dados: Record<string, unknown>) => sb.from("publications").update(dados)
      .eq("id", p.id).in("ai_status", ["pending", "error"]).select("id");
    let reserva = colunaProcessing ? await reservar({ ...marca, ai_processing_at: new Date().toISOString() }) : await reservar(marca);
    if (reserva.error && colunaProcessing) { colunaProcessing = false; reserva = await reservar(marca); }
    if (!reserva.error && !reserva.data?.length) return;
    }
    iniciadas.add(p.id);
    try {
      const ai = await analisarPublicacao({ texto: p.texto, tribunal: p.tribunal, tipo: p.tipo_comunicacao, classe: p.classe, orgao: p.orgao, officeId: p.office_id, dataDisponibilizacao: String(p.data_disponibilizacao).slice(0, 10) });
      // Prazo com baixa confiança (número fora do texto, dobro sem base, instrução no texto): não sugere prazo automático
      const vaiTerPrazo = !!(ai.exige_providencia && ai.prazo_dias && ai.prazo_confianca !== "baixa");
      // Título do prazo: providência já validada (sem palavra cortada) ou o ato, sempre cortado no fim de palavra
      const tituloPrazo = cortarNaPalavra(ai.providencia ?? ai.ato ?? "Prazo", 160);
      const { data: aindaAtiva } = await sb.from("publications").update({
        ai_status: "done", ai_title: cortarNaPalavra(ai.titulo || ai.ato || "Publicação", 120), ai_summary: ai.resumo, ai_ato: ai.ato, ai_providencia: ai.providencia,
        ai_urgencia: ai.urgencia, ai_json: { ...ai, origem: "ia", ...marcasDaCarga(p.ai_json) }, data_publicacao: dataPublicacao,
        categoria: categoriaPelaLeitura({
          temPrazo: vaiTerPrazo, exigeProvidencia: !!ai.exige_providencia, tipoComunicacao: p.tipo_comunicacao, sugerida: ai.categoria,
        }),
      }).eq("id", p.id).eq("ativo", true).select("id");

      // Cancelada no DJEN enquanto a IA rodava: não cria prazo
      if (aindaAtiva?.length && vaiTerPrazo && ai.prazo_dias) {
        // Dobro decidido pelo motor a partir de "para quem corre" (a publicação veio do DJEN: autos eletrônicos).
        // Sem motivo conhecido, vale o que a IA leu.
        const motivo = ai.em_dobro && isParaQuem(ai.dobro_motivo) && ai.dobro_motivo !== "comum" ? ai.dobro_motivo : null;
        const regra = motivo ? regraDobro(motivo, {
          autosEletronicos: true, juizado: ehJuizado(p.classe, p.orgao), rito: ai.rito,
          recurso: ai.prazo_ato ? ATOS_RECURSO.has(ai.prazo_ato) : undefined,
        }) : null;
        const emDobro = regra ? regra.emDobro : !!ai.em_dobro;
        // calcularPrazo recebe a DISPONIBILIZAÇÃO e deriva publicação (dia útil seguinte) e início (dia útil após a publicação)
        const calc = calcularPrazo({
          dataDisponibilizacao: String(p.data_disponibilizacao).slice(0, 10), dias: ai.prazo_dias,
          contagem: ai.contagem ?? "uteis", emDobro, holidays, reuPreso: !!ai.reu_preso,
          metaDiasUteis: metaDias.get(p.office_id) ?? META_DIAS_PADRAO,
        });
        // Triagem da primeira captura: prazo que já chegou vencido vai direto para "Lidas". Sem prazo sugerido, sem
        // agenda (nem no modo automático), sem tarefa e sem aviso. A data fatal fica em ai_json.triagem para a tela
        // explicar. Captura diária nunca passa por aqui: prazo que chega vencido continua aparecendo e alertando.
        // Só arquiva o vencimento inequívoco (src/lib/djen-triagem.ts): medido contra o dia em que a publicação ENTROU,
        // com folga em dias úteis, e sem dúvida sobre o início do prazo, suspensão ou outras datas por vir. Dúvida que
        // só muda o tamanho do prazo (confiança, aviso do cálculo, dobro, mais de um prazo no texto, réu preso com a
        // contagem fora de 20/12 a 20/01) é tolerada quando o prazo estaria vencido mesmo na pior hipótese, com folga
        // maior (folgaExigida). Réu preso com contagem no recesso e prazos sucessivos impedem sempre.
        // Os dias úteis desde o vencimento usam os MESMOS feriados da conta: `holidays` já vem de holidaysFor com os
        // feriados calculados por regra dos anos sem cadastro (completarFeriados).
        let triagem: DecisaoTriagem = { arquivar: false, motivo: "nao_e_primeira_captura" };
        let capturadaEm: string | null = null;
        let uteisVencido: number | null = null;
        if (ehCargaInicial(p.ai_json)) {
          try {
            capturadaEm = dataBRouNull(p.created_at);
            const ref = diaDeReferencia(hoje, capturadaEm);
            const citados = diasCitados(p.texto);
            const duvidas = duvidasDoVencimento({
              ref, confianca: ai.prazo_confianca ?? null, texto: p.texto, trechoPrazo: ai.trecho_prazo, providencia: ai.providencia,
              tipoComunicacao: p.tipo_comunicacao, categoriaFina: ai.categoria_fina ?? null, ato: ai.ato, prazoAto: ai.prazo_ato ?? null,
              dobroLido: !!ai.em_dobro, dobroMotivo: ai.dobro_motivo, dobroAplicado: emDobro, avisoDobro: regra?.aviso ?? null,
              reuPreso: !!ai.reu_preso, avisoBloqueante: avisoPedeConferencia(calc.avisos),
              audiencia: ai.audiencia ?? null, datasCitadas: ai.datas_citadas,
              datasDoTexto: ref ? datasNoTexto(p.texto, ref, 200) : [], diasNoTexto: citados,
            });
            uteisVencido = ref ? diasUteisAte(calc.dataFim, ref, feriadosSet(holidays)) : null;
            triagem = triarPublicacao({
              hoje, capturadaEm, primeiraCaptura: true, dataFim: calc.dataFim, dataInicio: calc.dataInicio, duvidas,
              uteisDesdeVencimento: uteisVencido,
              // Dados da pior hipótese: dias do prazo (sem dobrar), se a conta foi em dobro e o maior prazo do texto
              prazoDias: ai.prazo_dias, dobroAplicado: emDobro, maiorPrazoCitado: citados.length ? Math.max(...citados) : null,
            });
          } catch (e) {
            // Qualquer falha na triagem: a publicação segue o fluxo normal (nunca esconder prazo por erro nosso)
            console.error("[triagem] falha ao triar", p.id, (e as Error).message?.slice(0, 160));
            triagem = { arquivar: false, motivo: "duvida" };
          }
        }
        if (triagem.arquivar) {
          const quando = new Date().toISOString();
          await sb.from("publications").update({
            ai_json: {
              ...ai, origem: "ia", ...marcasDaCarga(p.ai_json),
              triagem: montarTriagem({
                dataFim: triagem.dataFim, dataInicio: calc.dataInicio, prazoDias: ai.prazo_dias,
                contagem: ai.contagem ?? "uteis", emDobro, capturadaEm, em: quando,
                duvidasToleradas: triagem.duvidasToleradas, folgaExigida: triagem.folgaExigida, uteisDesdeVencimento: uteisVencido,
              }),
            },
          }).eq("id", p.id).eq("ativo", true);
          // Só se ainda estiver "para ler": quem já mexeu nela (leu, arquivou, descartou) decide.
          // read_by vazio = arquivada pelo sistema, como nas regras da caixa.
          await sb.from("publications").update({ status: "lida", read_at: quando, read_by: null })
            .eq("id", p.id).eq("status", "nova").eq("ativo", true);
          processed++;
          return;
        }
        const avisos = regra?.aviso ? [regra.aviso, ...calc.avisos] : [...calc.avisos];
        const tabela = avisoPrazoTabela(ai.prazo_tabela, ai.prazo_dias, ai.contagem, ai.fundamento);
        if (tabela) avisos.push(tabela);
        // A mesma intimação pode já ter sido colada (PJe, eproc…) com prazo: avisa para não confirmar duas vezes
        const colada = await intimacaoColadaParecida(sb, p.office_id, p.numero_processo, String(p.data_disponibilizacao).slice(0, 10));
        if (colada) avisos.unshift(avisoPossivelDuplicata("externa", colada));
        // Modo automático: só agenda sozinho o prazo sem nenhuma dúvida (src/lib/prazos-modo.ts); o resto fica "sugerido".
        let auto = false;
        if (colunaAuto && modoAuto.has(p.office_id)) {
          let duplicata = !!colada, processoEncerrado = false;
          if (p.process_id) {
            const [{ data: proc }, { data: outros }] = await Promise.all([
              sb.from("processes").select("status, etapa").eq("id", p.process_id).maybeSingle(),
              sb.from("deadlines").select("id").eq("office_id", p.office_id).eq("process_id", p.process_id)
                .eq("data_fim", calc.dataFim).in("status", ["sugerido", "confirmado"]).limit(1),
            ]);
            const pr = proc as { status?: string | null; etapa?: string | null } | null;
            processoEncerrado = pr?.status === "arquivado" || pr?.etapa === "encerrado";
            duplicata ||= !!outros?.length;
          }
          const porque = motivoNaoAuto({
            exigeProvidencia: !!ai.exige_providencia, prazoDias: ai.prazo_dias, confianca: ai.prazo_confianca,
            dataFim: calc.dataFim, hoje, ativa: !!aindaAtiva?.length, duplicata, avisoDobro: regra?.aviso ?? null,
            avisos: calc.avisos, processoEncerrado,
          });
          auto = porque === null;
        }
        const agora = new Date().toISOString();
        const linha = {
          office_id: p.office_id, publication_id: p.id, process_id: p.process_id,
          title: tituloPrazo, prazo_dias: ai.prazo_dias, contagem: ai.contagem ?? "uteis",
          em_dobro: emDobro, data_inicio: calc.dataInicio, data_fim: calc.dataFim, meta_interna: calc.metaInterna,
          explanation: {
            steps: calc.steps, resumo: calc.resumo, avisos, trecho: ai.trecho_prazo,
            // mesma versão das regras que "Ajustar o prazo" grava (publicacoes/_lib/dobro.ts), para "Como contamos"
            versao: MOTOR_VERSAO, calculado_em: new Date().toISOString(),
            ...(ai.rito ? { rito: ai.rito } : {}), ...(ai.reu_preso ? { reu_preso: true } : {}),
            ...(ai.prazo_tabela ? { prazo_tabela: ai.prazo_tabela } : {}),
            ...(motivo ? { dobro_motivo: motivo, dobro_fundamento: regra?.fundamento ?? null, dobro_afastado: !emDobro } : {}),
          },
          fundamento: ai.fundamento, status: "sugerido",
          // Para quem corre fica gravado mesmo quando a regra afasta o dobro (Juizado, litisconsortes em autos eletrônicos);
          // sem motivo conhecido, o gatilho do banco grava "comum".
          ...(motivo ? { dobro_motivo: motivo } : {}),
        };
        // Automático: já confirmado (entra nos lembretes), sem pessoa (confirmed_by nulo), "a revisar" até Manter/Descartar.
        const dados: Record<string, unknown> = auto ? { ...linha, status: "confirmado", auto_agendado: true, confirmed_at: agora } : linha;
        let ins = await sb.from("deadlines").insert(dados).select("id").single();
        if (auto && ins.error && colunaAutoAusente(ins.error)) {
          colunaAuto = false; // migração pendente: volta ao "sugerido" de sempre
          auto = false;
          ins = await sb.from("deadlines").insert(linha).select("id").single();
        }
        const dl = ins.data;
        if (dl) {
          await sb.from("events").insert({
            office_id: p.office_id, title: `Prazo: ${tituloPrazo}`, kind: "prazo",
            starts_at: `${calc.dataFim}T12:00:00-03:00`, all_day: true, provisional: !auto,
            deadline_id: dl.id, process_id: p.process_id,
          });
          if (auto) {
            await sb.from("activity_log").insert({
              office_id: p.office_id, user_id: null, action: "deadline.auto_agendado", entity: "deadline", entity_id: dl.id,
              meta: { publication_id: p.id, data_fim: calc.dataFim },
            }).then(() => null, () => null);
          }
        } else {
          // Não conseguiu gravar o prazo: fica para leitura humana, não some da triagem
          await sb.from("publications").update({ categoria: "leia_decida" }).eq("id", p.id);
        }
      }
      processed++;
    } catch (e) {
      // Última tentativa falhou: a publicação vai para "Leia e decida" em vez de ficar sem categoria
      console.error("[ai-queue] falha ao ler publicação", p.id, (e as Error).message);
      const ultima = Number(p.ai_attempts) + 1 >= AI_MAX_TENTATIVAS;
      await sb.from("publications").update(ultima ? { ai_status: "error", categoria: "leia_decida" } : { ai_status: "error" }).eq("id", p.id);
      if ((e as Error).message.includes("Orçamento")) parar = true;
    }
  };
  // Várias leituras ao mesmo tempo: cada uma leva segundos na IA; uma por vez, centenas de publicações levavam horas.
  let proxima = 0;
  const trabalhador = async () => {
    while (!parar && proxima < pending.length && Date.now() < deadline) {
      const p = pending[proxima++];
      await lerUma(p).catch(async (e) => {
        console.error("[ai-queue] falha inesperada", p.id, (e as Error).message);
        // Reservada: a tentativa já foi contada; marca erro (e "Leia e decida" na última) para não voltar em laço.
        if (reservadas && !iniciadas.has(p.id)) {
          iniciadas.add(p.id);
          const ultima = Number(p.ai_attempts) + 1 >= AI_MAX_TENTATIVAS;
          await sb.from("publications").update(ultima ? { ai_status: "error", categoria: "leia_decida" } : { ai_status: "error" }).eq("id", p.id).eq("ai_status", "processing");
        }
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(AI_CONCORRENCIA, pending.length) }, trabalhador));
  // Reservadas que não couberam no tempo (ou orçamento atingido) voltam para a fila sem gastar tentativa.
  if (reservadas) {
    const tentativas = new Map(pending.map((p) => [p.id, p.ai_attempts] as const));
    for (const id of reservadasIds) {
      if (iniciadas.has(id) || feitasSemIA.has(id)) continue;
      const volta = tentativas.has(id) ? { ai_status: "pending", ai_attempts: tentativas.get(id) } : { ai_status: "pending" };
      await sb.from("publications").update(volta).eq("id", id).eq("ai_status", "processing");
    }
  }
  // Regras da caixa que dependem da leitura (categoria/ato) e devolução de "sem providência" que ganhou prazo. Nunca lança.
  await aplicarRegrasAposLeitura(sb, pending.map((p) => p.id as string));
  // Resumo da primeira busca: sai quando a última publicação da carga inicial do escritório termina de ser lida. Nunca lança.
  for (const officeId of new Set(pending.filter((p) => ehCargaInicial(p.ai_json)).map((p) => p.office_id))) {
    await avisarCargaInicial(sb, officeId);
  }
  return { processed, vistas: pending.length, reservadas, parar };
}

// ---------------------------------------------------------------------
// Resumo da primeira busca (carga inicial)
// ---------------------------------------------------------------------

const FILTRO_CARGA = `ai_json->>${MARCA_CARGA_INICIAL}`;
const FILTRO_AVISO = `onboarding->>${CHAVE_AVISO_CARGA}`;

/**
 * Aviso "primeira busca concluída" (sino, sem push e sem e-mail: é informação, não alerta). Sai uma vez por carga,
 * quando (1) NENHUMA OAB ativa do escritório está com a carga inicial por terminar (first_backfill_done = false; a
 * carga de 30 dias é um trecho só, então synced_until fica vazio até o fim e não serve de sinal) e (2) nenhuma
 * publicação do escritório espera leitura.
 * Conta só as publicações da carga gravadas DEPOIS do aviso anterior (uma segunda OAB ou um "Começar do zero" não
 * repete os números da carga já avisada); escritório com a IA desligada não recebe.
 * Diz quantas vieram, quantas têm prazo em aberto e quantas já estavam vencidas e foram direto para "Lidas".
 * Trava: o instante do aviso fica em offices.onboarding (CHAVE_AVISO_CARGA), gravado com atualização condicional
 * sobre o valor anterior; de vários leitores que terminam juntos, só um avisa. Nenhum dado de publicação é tocado.
 * Nunca lança.
 */
export async function avisarCargaInicial(sb: SB, officeId: string): Promise<boolean> {
  try {
    // OAB ativa que ainda não concluiu a carga inicial (nem começou, parou no meio ou está paginando): ainda vem publicação.
    const carregando = await sb.from("oabs").select("id", { count: "exact", head: true })
      .eq("office_id", officeId).eq("active", true).eq("first_backfill_done", false);
    if (carregando.error || (carregando.count ?? 0) > 0) return false;

    // Fila de leitura do escritório (da carga ou não: enquanto houver o que ler, o resumo espera)
    const fila = await sb.from("publications").select("id", { count: "exact", head: true })
      .eq("office_id", officeId).eq("ativo", true)
      .or(`ai_status.in.(pending,processing),and(ai_status.eq.error,ai_attempts.lt.${AI_MAX_TENTATIVAS})`);
    if (fila.error || (fila.count ?? 0) > 0) return false;

    // Aviso anterior (se houve): piso da contagem e valor esperado pela trava
    const off = await sb.from("offices").select("onboarding").eq("id", officeId).maybeSingle();
    if (off.error || !off.data) return false;
    const bruto = (off.data as { onboarding?: unknown }).onboarding;
    const onboarding = bruto && typeof bruto === "object" && !Array.isArray(bruto) ? (bruto as Record<string, unknown>) : {};
    const anterior = typeof onboarding[CHAVE_AVISO_CARGA] === "string" && onboarding[CHAVE_AVISO_CARGA] ? (onboarding[CHAVE_AVISO_CARGA] as string) : null;

    // Publicações desta carga (as gravadas depois do aviso anterior) e as arquivadas pela triagem
    const linhas: { id: string; triagem: unknown }[] = [];
    for (let de = 0; de < 10_000; de += 1000) {
      let q = sb.from("publications").select("id, triagem:ai_json->triagem").eq("office_id", officeId).eq(FILTRO_CARGA, "true");
      if (anterior) q = q.gt("created_at", anterior);
      const { data, error } = await q.order("id").range(de, de + 999);
      if (error) return false;
      linhas.push(...((data ?? []) as { id: string; triagem: unknown }[]));
      if (!data || data.length < 1000) break;
    }
    if (!linhas.length) return false;

    // Trava: só quem trocar o valor anterior pelo novo avisa
    const agora = new Date().toISOString();
    const trava = sb.from("offices").update({ onboarding: { ...onboarding, [CHAVE_AVISO_CARGA]: agora } }).eq("id", officeId);
    const { data: ganhou, error: erroTrava } = await (anterior ? trava.eq(FILTRO_AVISO, anterior) : trava.is(FILTRO_AVISO, null)).select("id");
    if (erroTrava || !ganhou?.length) return false;

    const hoje = hojeBR();
    const comPrazo = new Set<string>();
    for (const parte of chunk(linhas.map((l) => l.id), 200)) {
      const { data } = await sb.from("deadlines").select("publication_id").eq("office_id", officeId)
        .in("publication_id", parte).in("status", ["sugerido", "confirmado"]).gte("data_fim", hoje);
      for (const d of (data ?? []) as { publication_id: string }[]) comPrazo.add(d.publication_id);
    }
    const { titulo, corpo } = textoResumoCarga({
      total: linhas.length, emAberto: comPrazo.size, vencidas: linhas.filter((l) => lerTriagem(l.triagem)).length,
    });
    const userIds = await membrosComPermissao(sb, officeId, ["pub.ver"]);
    if (!userIds.length) return false;
    const rows = userIds.map((user_id) => ({ user_id, office_id: officeId, title: titulo, body: corpo, link: "/app/publicacoes" }));
    const ins = await sb.from("notifications").insert(rows.map((r) => ({ ...r, kind: "publicacao" })));
    if (ins.error) await sb.from("notifications").insert(rows); // sem a coluna kind (migração do shell pendente)
    return true;
  } catch (e) {
    console.error("[carga-inicial] aviso", (e as Error).message?.slice(0, 160));
    return false;
  }
}

/** Tribunais em que valem os feriados da Lei 5.010/66 (Justiça Federal e superiores da União). */
export function isJusticaFederal(tribunal?: string | null) {
  return !!tribunal && /^(TRF\d|STJ|STF|CJF|STM)$/i.test(tribunal.trim());
}

/**
 * Feriados do tribunal (nacionais + do tribunal + JF). Plano B: todo ano de 3 anos atrás até 3 à frente
 * sem nenhum feriado NACIONAL cadastrado (a tabela costuma ir só até o ano seguinte) recebe os nacionais
 * por regra (fixos + móveis pela Páscoa, com Carnaval, Paixão e Corpus Christi); na Justiça Federal,
 * também os da Lei 5.010/66. Assim um prazo que entra num ano ainda não cadastrado não ignora feriado.
 * O motor avisa no prazo quando usou feriado gerado (Holiday.gerado).
 */
export async function holidaysFor(tribunal?: string | null): Promise<Holiday[]> {
  const sb = createAdminClient();
  const federal = isJusticaFederal(tribunal);
  const scopes = ["NACIONAL", ...(tribunal ? [tribunal.toUpperCase()] : []), ...(federal ? ["JF"] : [])];
  const { data } = await sb.from("holidays").select("day, name, scope").in("scope", scopes);
  const ano = Number(hojeBR().slice(0, 4));
  return completarFeriados((data ?? []) as Holiday[], anosEntre(ano - 3, ano + 3), { federal });
}

// ---------------------------------------------------------------------
// Rechecagem diária de cancelamentos
// ---------------------------------------------------------------------

const RECHECK_KEY = "djen_recheck";
const RECHECK_JANELA_DIAS = 30;

export type EstadoRechecagem = {
  dia: string;            // YYYY-MM-DD (Brasília) da última rodada
  inicio: string;         // YYYY-MM-DD em que o ciclo atual começou
  cursor: string;         // último número de processo conferido
  concluido: boolean;
  verificados: number;
  cancelados: number;
  atualizado_em: string;
  erro?: string | null;
};

/**
 * Uma vez por dia, reconsulta no DJEN (por número, últimos 30 dias) os processos com publicação
 * ativa nos últimos 30 dias e aplica os cancelamentos que o tribunal fez depois da captura.
 * Retoma de onde parou (cursor em site_settings.djen_recheck), inclusive no dia seguinte se o ciclo
 * não terminou; depois de concluir, não roda de novo no mesmo dia (salvo `forcar`). Não lança.
 */
export async function rechecarCancelamentos(opts?: { budgetMs?: number; forcar?: boolean }) {
  const sb = createAdminClient();
  const deadline = Date.now() + (opts?.budgetMs ?? 200_000);
  const hoje = hojeBR();
  try {
    const { data: cfg } = await sb.from("site_settings").select("value").eq("key", RECHECK_KEY).maybeSingle();
    const antes = (cfg?.value ?? null) as Partial<EstadoRechecagem> | null;
    if (antes?.dia === hoje && antes?.concluido && !opts?.forcar) return { skipped: true as const, estado: antes };

    // Ciclo inacabado (mesmo de ontem, com muitos processos) continua do cursor: assim todos os
    // números são conferidos, e não só os primeiros da lista. Ciclo concluído num dia anterior recomeça do zero.
    const continua = !!antes && !antes.concluido && !opts?.forcar;
    const estado: EstadoRechecagem = {
      dia: hoje,
      inicio: continua ? String(antes?.inicio ?? antes?.dia ?? hoje) : hoje,
      cursor: continua ? String(antes?.cursor ?? "") : "",
      concluido: false,
      verificados: continua ? Number(antes?.verificados ?? 0) : 0,
      cancelados: continua ? Number(antes?.cancelados ?? 0) : 0,
      atualizado_em: new Date().toISOString(),
      erro: null,
    };
    const salvar = async () => {
      estado.atualizado_em = new Date().toISOString();
      await sb.from("site_settings").upsert({ key: RECHECK_KEY, value: estado, is_public: false, updated_at: estado.atualizado_em });
    };

    const desde = addDaysISO(hoje, -RECHECK_JANELA_DIAS);
    let desdeSalvo = 0;
    for (;;) {
      if (Date.now() > deadline - 5_000) break;
      const { data: lote, error } = await sb.rpc("djen_recheck_numeros", { p_desde: desde, p_depois: estado.cursor, p_limite: 200 });
      if (error) { estado.erro = error.message.slice(0, 300); break; }
      const numeros = ((lote ?? []) as { numero: string }[]).map((r) => r.numero).filter(Boolean);
      if (!numeros.length) { estado.concluido = true; break; }

      let parar = false;
      for (const numero of numeros) {
        if (Date.now() > deadline - 5_000) { parar = true; break; }
        try {
          const { items } = await fetchDjenAll({ numeroProcesso: numero, dataInicio: desde, dataFim: hoje }, { deadline });
          const cancelados = items.filter((i) => isCancelada(i));
          if (cancelados.length) estado.cancelados += await aplicarCancelamentosEmTodos(sb, cancelados);
        } catch (e) {
          if (e instanceof RetryLater) { parar = true; break; }
          // Erro pontual num processo: segue para o próximo
          estado.erro = `${numero}: ${(e as Error).message.slice(0, 200)}`;
        }
        estado.cursor = numero;
        estado.verificados++;
        if (++desdeSalvo >= 10) { desdeSalvo = 0; await salvar(); }
      }
      if (parar) break;
      if (numeros.length < 200) { estado.concluido = true; break; }
    }
    await salvar();
    return { skipped: false as const, estado };
  } catch (e) {
    return { skipped: false as const, error: (e as Error).message.slice(0, 300) };
  }
}

/** Aplica cancelamentos a todos os escritórios que têm a comunicação ativa. */
async function aplicarCancelamentosEmTodos(sb: SB, cancelados: DjenItem[]) {
  const porHash = new Map<string, DjenItem>(cancelados.map((i) => [i.hash ?? String(i.id), i] as [string, DjenItem]));
  const porEscritorio = new Map<string, DjenItem[]>();
  for (const parte of chunk([...porHash.keys()], 100)) {
    const { data } = await sb.from("publications").select("office_id, hash").in("hash", parte).eq("ativo", true);
    for (const r of (data ?? []) as { office_id: string; hash: string }[]) {
      const it = porHash.get(r.hash);
      if (it) porEscritorio.set(r.office_id, [...(porEscritorio.get(r.office_id) ?? []), it]);
    }
  }
  let total = 0;
  for (const [officeId, itens] of porEscritorio) total += await aplicarCancelamentos(sb, officeId, itens);
  return total;
}

// ---------------------------------------------------------------------
// Andamentos pelo DataJud (CNJ)
// ---------------------------------------------------------------------

const ANDAMENTOS_INTERVALO_H = 20;     // não reconsulta o mesmo processo antes disso
const ANDAMENTOS_CONCORRENCIA = 3;

type ProcRow = {
  id: string; office_id: string; numero: string; tribunal: string | null; classe: string | null; orgao: string | null;
  datajud_checked_at: string | null; ultimo_andamento_at: string | null; offices: unknown;
};

/**
 * Lê no DataJud os andamentos dos processos ativos (os há mais tempo sem leitura primeiro),
 * grava em process_movements e avisa o escritório quando há andamento novo.
 * Sem DATAJUD_API_KEY, não faz nada e devolve { skipped: true }. Não lança.
 */
export async function syncAndamentos(opts?: { officeId?: string; processId?: string; budgetMs?: number; limite?: number }) {
  if (!datajudDisponivel()) return { skipped: true as const, motivo: "DATAJUD_API_KEY não configurada." };
  const sb = createAdminClient();
  const deadline = Date.now() + (opts?.budgetMs ?? 250_000);
  const limite = Math.max(1, Math.min(opts?.limite ?? 3000, 10_000));
  try {
    const corte = new Date(Date.now() - ANDAMENTOS_INTERVALO_H * 3_600_000).toISOString();
    const procs: ProcRow[] = [];
    for (let from = 0; from < limite; from += 1000) {
      let q = sb.from("processes")
        .select("id, office_id, numero, tribunal, classe, orgao, datajud_checked_at, ultimo_andamento_at, offices!inner(status, trial_ends_at)")
        .not("status", "in", "(encerrado,arquivado,baixado)");
      if (opts?.officeId) q = q.eq("office_id", opts.officeId);
      if (opts?.processId) q = q.eq("id", opts.processId);
      else q = q.or(`datajud_checked_at.is.null,datajud_checked_at.lt.${corte}`);
      const { data, error } = await q
        .order("datajud_checked_at", { ascending: true, nullsFirst: true })
        .order("id")
        .range(from, Math.min(from + 999, limite - 1));
      if (error) return { skipped: false as const, processos: 0, novos: 0, erros: 1, error: error.message.slice(0, 300) };
      procs.push(...((data ?? []) as ProcRow[]));
      if (!data || data.length < 1000) break;
    }
    const agoraMs = Date.now();
    const fila = procs.filter((p) => {
      const f = p.offices as { status: string; trial_ends_at: string | null };
      return f.status === "active" || f.status === "past_due" ||
        (f.status === "trialing" && !!f.trial_ends_at && new Date(f.trial_ends_at).getTime() > agoraMs);
    });

    type Stat = { ok: number; erros: number; ultimoErro: string | null };
    const porTribunal = new Map<string, Stat>();
    const stat = (t: string) => {
      let s = porTribunal.get(t);
      if (!s) { s = { ok: 0, erros: 0, ultimoErro: null }; porTribunal.set(t, s); }
      return s;
    };
    const novidades = new Map<string, string[]>(); // office_id -> process_ids com andamento novo
    let verificados = 0, novos = 0, erros = 0;
    // (atribuída dentro de closures: o "as" evita que o TS estreite para null)
    let parada = null as string | null;
    let idx = 0;

    const processar = async (p: ProcRow) => {
      const trib = (p.tribunal?.trim() || tribunalFromCNJ(p.numero) || "?").toUpperCase();
      const agora = new Date().toISOString();
      const r = await buscarProcessoDatajud(p.numero, p.tribunal);
      if (!r.ok) {
        if (r.parar) { parada = r.error; return; }
        erros++;
        const s = stat(trib); s.erros++; s.ultimoErro = r.error;
        await sb.from("processes").update({ datajud_checked_at: agora, datajud_erro: r.error.slice(0, 300) }).eq("id", p.id).eq("office_id", p.office_id);
        return;
      }
      verificados++;
      stat(trib).ok++;
      if (!r.processos.length) {
        await sb.from("processes").update({
          datajud_checked_at: agora,
          datajud_erro: "Não encontrado no DataJud (processo sigiloso, recente ou ainda não enviado pelo tribunal).",
        }).eq("id", p.id).eq("office_id", p.office_id);
        return;
      }
      const movs = normalizarAndamentos(r.processos);
      let inseridos = 0;
      for (const parte of chunk(movs, 500)) {
        const { data, error } = await sb.from("process_movements")
          .upsert(parte.map((m) => ({
            office_id: p.office_id, process_id: p.id, fonte: "datajud", chave: m.chave, codigo: m.codigo, nome: m.nome,
            descricao: m.descricao, data_hora: m.data_hora, grau: m.grau, orgao: m.orgao, complementos: m.complementos,
          })), { onConflict: "process_id,chave", ignoreDuplicates: true })
          .select("id");
        if (error) throw new Error(`Falha ao gravar andamentos: ${error.message}`);
        inseridos += data?.length ?? 0;
      }
      novos += inseridos;

      const res = resumoDatajud(r.processos);
      const patch: Record<string, unknown> = { datajud_checked_at: agora, datajud_erro: null, datajud_atualizado_em: res.atualizadoEm };
      if (movs[0]) { patch.ultimo_andamento_at = movs[0].data_hora; patch.ultimo_andamento = movs[0].descricao.slice(0, 300); }
      await sb.from("processes").update(patch).eq("id", p.id).eq("office_id", p.office_id);
      // Completa só o que está vazio (nunca sobrescreve o que o advogado editou)
      const vazios: ["classe" | "orgao" | "tribunal", string | null][] = [["classe", res.classe], ["orgao", res.orgao], ["tribunal", res.tribunal]];
      for (const [col, val] of vazios) {
        if (val && !p[col]) await sb.from("processes").update({ [col]: val }).eq("id", p.id).eq("office_id", p.office_id).is(col, null);
      }
      // Primeira leitura com andamentos traz o histórico: não é "novidade". Também não avisa
      // de andamento antigo que só agora chegou (mais velho que o último já conhecido).
      const temNovo = !!p.ultimo_andamento_at && movs.some((m) => m.data_hora > new Date(p.ultimo_andamento_at as string).toISOString());
      if (inseridos > 0 && temNovo) {
        novidades.set(p.office_id, [...(novidades.get(p.office_id) ?? []), p.id]);
      }
    };

    const worker = async () => {
      while (idx < fila.length && !parada && Date.now() < deadline - 5_000) {
        const p = fila[idx++];
        try {
          await processar(p);
        } catch (e) {
          erros++;
          console.error("andamentos", p.id, (e as Error).message);
        }
        await new Promise((res) => setTimeout(res, 250)); // ritmo gentil com a API pública
      }
    };
    await Promise.all(Array.from({ length: ANDAMENTOS_CONCORRENCIA }, worker));

    // Situação por tribunal
    const agora = new Date().toISOString();
    for (const [tribunal, s] of porTribunal) {
      const row: Record<string, unknown> = {
        fonte: "datajud", tribunal, lidos_ultima_rodada: s.ok, erros_ultima_rodada: s.erros, updated_at: agora,
      };
      if (s.ok) row.last_ok_at = agora;
      if (s.ultimoErro) { row.last_error = s.ultimoErro.slice(0, 300); row.last_error_at = agora; }
      await sb.from("tribunal_reads").upsert(row, { onConflict: "fonte,tribunal" });
    }
    if (parada) {
      await sb.from("tribunal_reads").upsert({
        fonte: "datajud", tribunal: "*", last_error: String(parada).slice(0, 300), last_error_at: agora, updated_at: agora,
      }, { onConflict: "fonte,tribunal" });
    } else if (verificados > 0) {
      // Rodada sem interrupção geral: limpa o aviso "Geral" de uma parada antiga (chave recusada, 429)
      await sb.from("tribunal_reads").update({ last_ok_at: agora, last_error: null, last_error_at: null, updated_at: agora })
        .eq("fonte", "datajud").eq("tribunal", "*");
    }

    // Avisos
    for (const [officeId, ids] of novidades) {
      const unicos = [...new Set(ids)];
      const title = unicos.length === 1 ? "Andamento novo em 1 processo" : `Andamentos novos em ${unicos.length} processos`;
      await notificarEscritorio(sb, officeId, title, "Veja o que mudou na ficha do processo.",
        unicos.length === 1 ? `/app/processos/${unicos[0]}` : "/app/processos", "andamento");
    }

    return {
      skipped: false as const, processos: verificados, novos, erros,
      pendentes: Math.max(0, fila.length - idx), parada,
    };
  } catch (e) {
    return { skipped: false as const, processos: 0, novos: 0, erros: 1, error: (e as Error).message.slice(0, 300) };
  }
}
