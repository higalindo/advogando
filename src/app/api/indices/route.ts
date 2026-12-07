import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { rateLimitKey } from "@/lib/security";
import { SERIES_SGS, parseSerieBCB, ultimoMes, type Serie, type SerieKey } from "@/lib/calculo-judicial";

export const runtime = "nodejs";
// Sem `dynamic = "force-dynamic"`: ele forçaria no-store em todo fetch e anularia o cache de 24 h abaixo.
// A rota já é dinâmica por ler os cookies da sessão (GET de route handler não é cacheado no Next 15).

/**
 * Índices mensais do Banco Central (SGS) para a calculadora de débitos judiciais.
 * GET /api/indices?series=ipca,selic&de=AAAA-MM
 *
 * A busca roda no servidor (o navegador não fala com o BCB): fetch com cache de 24 h (Data Cache do Next),
 * mais um cache em memória da instância, e timeout de 12 s. Pedimos sempre de 01/01 do ano inicial até
 * 31/12 do ano corrente, para que pessoas diferentes reaproveitem a mesma resposta em cache.
 * Mês ainda não publicado: a série simplesmente termina antes; a calculadora repete o último e avisa.
 */

const ANO_MINIMO = 1995;
const DIA_MS = 24 * 3600 * 1000;
const memoria = new Map<string, { em: number; serie: Serie }>();

async function buscarSerie(key: SerieKey, anoIni: number, anoFim: number): Promise<Serie> {
  const { codigo } = SERIES_SGS[key];
  const url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${codigo}/dados?formato=json&dataInicial=01/01/${anoIni}&dataFinal=31/12/${anoFim}`;
  const hit = memoria.get(url);
  if (hit && Date.now() - hit.em < DIA_MS / 4) return hit.serie;
  const res = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
    next: { revalidate: 86_400 },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const serie = parseSerieBCB(await res.json());
  if (!Object.keys(serie).length) throw new Error("série vazia");
  memoria.set(url, { em: Date.now(), serie });
  if (memoria.size > 60) memoria.delete(memoria.keys().next().value as string);
  return serie;
}

export async function GET(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Entre na sua conta." }, { status: 401 });
  if (!(await rateLimitKey("indices", user.id, 120, 3600))) {
    return NextResponse.json({ error: "Muitas consultas de índices. Tente em alguns minutos." }, { status: 429 });
  }

  const url = new URL(req.url);
  const pedidas = (url.searchParams.get("series") ?? "").split(",").map((s) => s.trim())
    .filter((s): s is SerieKey => s in SERIES_SGS);
  const series = [...new Set(pedidas)];
  if (!series.length) return NextResponse.json({ error: "Informe as séries." }, { status: 400 });
  const de = url.searchParams.get("de") ?? "";
  const anoAtual = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(new Date()));
  const anoDe = /^\d{4}-\d{2}$/.test(de) ? Number(de.slice(0, 4)) : anoAtual;
  const anoIni = Math.min(Math.max(anoDe, ANO_MINIMO), anoAtual);

  const out: Partial<Record<SerieKey, { meses: Serie; ultimo: string | null; fonte: string }>> = {};
  const erros: Partial<Record<SerieKey, string>> = {};
  await Promise.all(series.map(async (k) => {
    try {
      const meses = await buscarSerie(k, anoIni, anoAtual);
      out[k] = { meses, ultimo: ultimoMes(meses), fonte: SERIES_SGS[k].fonte };
    } catch (err) {
      // Sem detalhes sensíveis no log: só a série e o motivo curto.
      console.warn(`[indices] falha ao buscar ${k}: ${err instanceof Error ? err.name : "erro"}`);
      erros[k] = `Não foi possível obter o ${SERIES_SGS[k].nome} no Banco Central agora. Tente de novo em instantes.`;
    }
  }));

  return NextResponse.json(
    { series: out, erros, consultadoEm: new Date().toISOString() },
    { headers: { "cache-control": "private, max-age=3600" } },
  );
}
