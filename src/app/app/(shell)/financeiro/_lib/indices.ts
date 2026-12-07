import "server-only";
import { SERIE_SGS, acumularIndice, janelaMeses, lerSerieSGS, type IndiceKey } from "./encargos";

/**
 * Índices de reajuste (IPCA 433, INPC 188, IGP-M 189) no SGS do Banco Central (GET público, sem chave).
 * Cache em duas camadas: memória do processo (6 h) e cache de dados do Next (12 h). Falha de rede devolve null
 * (o cron tenta de novo no dia seguinte; o reajuste fica para quando o índice estiver disponível).
 */

type Serie = { mes: string; pct: number }[];
const TTL_MS = 6 * 60 * 60 * 1000;
const memoria = new Map<string, { em: number; serie: Serie }>();

const ddmmaaaa = (mes: string, ultimoDia = false) => {
  const [y, m] = mes.split("-").map(Number);
  const d = ultimoDia ? new Date(Date.UTC(y, m, 0)).getUTCDate() : 1;
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
};

/** Variações mensais da série entre dois meses ("AAAA-MM"), inclusive. */
export async function serieSGS(codigo: number, deMes: string, ateMes: string): Promise<Serie | null> {
  const chave = `${codigo}|${deMes}|${ateMes}`;
  const c = memoria.get(chave);
  if (c && Date.now() - c.em < TTL_MS) return c.serie;
  const url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${codigo}/dados?formato=json&dataInicial=${ddmmaaaa(deMes)}&dataFinal=${ddmmaaaa(ateMes, true)}`;
  try {
    const r = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
      next: { revalidate: 43_200 },
    } as RequestInit & { next?: { revalidate: number } });
    if (!r.ok) return null;
    const serie = lerSerieSGS(await r.json());
    memoria.set(chave, { em: Date.now(), serie });
    return serie;
  } catch {
    return null;
  }
}

const NOME_MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const mesTexto = (mes: string) => `${NOME_MES[Number(mes.slice(5, 7)) - 1]}/${mes.slice(0, 4)}`;

/**
 * Índice acumulado nos 12 meses anteriores ao mês do aniversário (ex.: reajuste em março/2026 usa mar/2025 a fev/2026).
 * null: índice de algum mês ainda não divulgado ou falha ao consultar o Banco Central.
 */
export async function indiceAcumulado12m(index: Exclude<IndiceKey, "fixo">, refMes: string): Promise<{ pct: number; periodo: string } | null> {
  const meses = janelaMeses(refMes, 12);
  const serie = await serieSGS(SERIE_SGS[index], meses[0], meses[meses.length - 1]);
  if (!serie) return null;
  const pct = acumularIndice(serie, meses);
  if (pct === null) return null;
  return { pct, periodo: `${mesTexto(meses[0])} a ${mesTexto(meses[meses.length - 1])}` };
}
