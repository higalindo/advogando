import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import {
  ALVO_GERAL, ALVOS_SONDADOS, LIBERACAO_KEY, diaBrt, lerEstado, planoDaRodada, poucaVaga, registrarSondagem, totalDaResposta,
  type EstadoLiberacao, type PlanoRodada, type Sondagem,
} from "@/lib/djen-liberacao";

/**
 * Sonda do horário de liberação da edição do DJEN (regras em src/lib/djen-liberacao.ts).
 * Leve de propósito: no máximo 5 requisições por rodada (1 por alvo), timeout curto, sem repetição. Não usa o
 * fetchDjenPage do djen.ts porque aquele espera e repete no 429; aqui, 429 ou falha = desiste em silêncio e
 * tenta na próxima rodada. A API devolve no mínimo 5 itens por página; só o "count" interessa.
 * O limite do DJEN (20 por minuto) é por IP e outros crons do DJEN podem estar rodando no mesmo minuto: quando o
 * cabeçalho X-RateLimit-Remaining mostra pouca vaga, a rodada para ali e deixa o resto para os outros.
 */
const BASE = "https://comunicaapi.pje.jus.br/api/v1/comunicacao";
const TIMEOUT_MS = 8_000;
const PAUSA_MS = 400;


type Sb = ReturnType<typeof createAdminClient>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Contagem = { total: number | null; poucaVaga: boolean };

/** Total de comunicações do dia para um alvo; "pausa" = 429 (parar a rodada); total null = falhou (segue para o próximo). */
async function contar(dia: string, alvo: string): Promise<Contagem | "pausa"> {
  const params = new URLSearchParams({ pagina: "1", itensPorPagina: "5", dataDisponibilizacaoInicio: dia, dataDisponibilizacaoFim: dia });
  if (alvo !== ALVO_GERAL) params.set("siglaTribunal", alvo);
  try {
    const res = await fetch(`${BASE}?${params}`, {
      headers: { Accept: "application/json", "User-Agent": "Advogando/1.0 (+monitoramento de publicacoes)" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 429) return "pausa";
    const pouca = poucaVaga(res.headers.get("x-ratelimit-remaining"));
    if (!res.ok) return { total: null, poucaVaga: pouca };
    return { total: totalDaResposta(await res.json()), poucaVaga: pouca };
  } catch {
    return { total: null, poucaVaga: false };
  }
}

/** Consulta os alvos em sequência. Para no primeiro 429, ou quando resta pouca vaga no limite, e devolve o que já tem. */
export async function sondar(dia: string, alvos: readonly string[]): Promise<{ totais: Record<string, number>; pausa: boolean; falhas: number }> {
  const totais: Record<string, number> = {};
  let falhas = 0;
  for (const [i, alvo] of alvos.slice(0, 5).entries()) {
    if (i > 0) await sleep(PAUSA_MS);
    const r = await contar(dia, alvo);
    if (r === "pausa") return { totais, pausa: true, falhas };
    if (r.total === null) falhas++;
    else totais[alvo] = r.total;
    if (r.poucaVaga && i < alvos.length - 1) return { totais, pausa: true, falhas };
  }
  return { totais, pausa: false, falhas };
}

export async function lerLiberacao(sb: Sb = createAdminClient()): Promise<EstadoLiberacao> {
  const { data, error } = await sb.from("site_settings").select("value").eq("key", LIBERACAO_KEY).maybeSingle();
  if (error) throw new Error(`site_settings (${LIBERACAO_KEY}): ${error.message}`);
  return lerEstado(data?.value);
}

/**
 * Grava a sondagem sem perder a de outra rodada simultânea: lê o valor e o updated_at, aplica (idempotente) e só
 * atualiza se o updated_at ainda for o lido; se outra rodada gravou no meio, relê e reaplica. Sem a linha, insere
 * (chave primária: a segunda inserção falha com 23505 e cai na releitura).
 */
export async function gravarSondagem(sb: Sb, s: Sondagem): Promise<boolean> {
  for (let tentativa = 0; tentativa < 5; tentativa++) {
    const { data: linha, error } = await sb.from("site_settings").select("value, updated_at").eq("key", LIBERACAO_KEY).maybeSingle();
    if (error) throw new Error(`site_settings (${LIBERACAO_KEY}): ${error.message}`);
    const value = registrarSondagem(lerEstado(linha?.value), s);
    const updated_at = new Date().toISOString();
    if (!linha) {
      const { error: eIns } = await sb.from("site_settings").insert({ key: LIBERACAO_KEY, value, is_public: false, updated_at });
      if (!eIns) return true;
      if (eIns.code !== "23505") throw new Error(`site_settings (${LIBERACAO_KEY}): ${eIns.message}`);
    } else {
      const { data: ok, error: eUpd } = await sb.from("site_settings").update({ value, updated_at })
        .eq("key", LIBERACAO_KEY).eq("updated_at", linha.updated_at as string).select("key");
      if (eUpd) throw new Error(`site_settings (${LIBERACAO_KEY}): ${eUpd.message}`);
      if ((ok ?? []).length > 0) return true;
    }
    await sleep(50 + Math.floor(Math.random() * 200));
  }
  return false;
}

export type ResultadoRodada = { dia: string; plano: PlanoRodada["motivo"]; sondados: number; pausa?: boolean; falhas?: number; gravado?: boolean };

/** Uma rodada do cron: decide se vale sondar, sonda e grava. */
export async function rodarSondaLiberacao(agora = new Date()): Promise<ResultadoRodada> {
  const dia = diaBrt(agora);
  // Fora da janela nem lê o banco.
  const previo = planoDaRodada(null, agora, ALVOS_SONDADOS);
  if (!previo.sondar) return { dia, plano: previo.motivo, sondados: 0 };
  const sb = createAdminClient();
  const estado = await lerLiberacao(sb);
  const plano = planoDaRodada(estado.dias[dia], agora, ALVOS_SONDADOS);
  if (!plano.sondar) return { dia, plano: plano.motivo, sondados: 0 };
  const { totais, pausa, falhas } = await sondar(dia, plano.alvos);
  const sondados = Object.keys(totais).length;
  if (sondados === 0) return { dia, plano: plano.motivo, sondados, pausa, falhas };
  // O instante da sondagem é o do fim das consultas, sempre dentro do mesmo dia de Brasília do começo.
  const em = new Date();
  const gravado = await gravarSondagem(sb, { em: diaBrt(em) === dia ? em.toISOString() : agora.toISOString(), totais });
  return { dia, plano: plano.motivo, sondados, pausa, falhas, gravado };
}
