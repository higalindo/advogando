/**
 * Funções puras de data e hora do Hoje, sempre no fuso de Brasília (America/Sao_Paulo),
 * nunca no fuso do servidor (a Vercel roda em UTC). Sem dependências: os testes em node importam direto.
 */

const TZ = "America/Sao_Paulo";

/** Hora (0 a 23) em Brasília. hourCycle h23 evita o "24" que alguns ICU devolvem à meia-noite. */
export function horaBR(d: Date = new Date()): number {
  const parte = new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }).formatToParts(d).find((p) => p.type === "hour");
  const h = Number(parte?.value ?? NaN);
  return Number.isFinite(h) ? h % 24 : 12;
}

/** "Bom dia" (0h a 11h59), "Boa tarde" (12h a 17h59) ou "Boa noite" (18h em diante), em Brasília. */
export function saudacaoBR(d: Date = new Date()): "Bom dia" | "Boa tarde" | "Boa noite" {
  const h = horaBR(d);
  return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
}

/** Data por extenso em Brasília, para o overline: "domingo, 6 de dezembro" (o eyebrow põe em maiúsculas). */
export function dataExtensoBR(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: TZ }).format(d);
}

/**
 * A contagem atravessa o recesso forense (CPC art. 220, 20/12 a 20/01)?
 * Verdadeiro quando o vencimento cai depois do fim de um recesso que começou antes do vencimento
 * e terminou depois do início da contagem: o prazo ficou suspenso no meio e o vencimento foi empurrado.
 * Datas em YYYY-MM-DD.
 */
export function cruzaRecesso(inicio: string | null | undefined, fim: string | null | undefined): boolean {
  if (!inicio || !fim) return false;
  const a = inicio.slice(0, 10), b = fim.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b) || b <= a) return false;
  const y0 = Number(a.slice(0, 4)) - 1, y1 = Number(b.slice(0, 4));
  for (let y = y0; y <= y1; y++) {
    const fimRecesso = `${y + 1}-01-20`;
    if (a <= fimRecesso && b > fimRecesso && `${y}-12-20` < b) return true;
  }
  return false;
}

/** Soma dias corridos a uma data YYYY-MM-DD (meio-dia UTC: sem efeito de fuso). */
function somaDias(iso: string, n: number): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Até onde procurar o próximo dia útil (dias corridos). Cobre fim de semana emendado com feriados. */
export const JANELA_PROXIMO_UTIL = 10;

/**
 * Primeiro dia útil depois de `hoje` (YYYY-MM-DD). Quem diz o que é dia útil é `ehDiaUtil`
 * (a página passa o isDiaUtil do painel, com os feriados gerais). Na sexta devolve a segunda;
 * na véspera de feriado, o dia seguinte ao feriado. Sem dia útil na janela, devolve o fim dela.
 */
export function proximoDiaUtil(hoje: string, ehDiaUtil: (iso: string) => boolean): string {
  for (let i = 1; i <= JANELA_PROXIMO_UTIL; i++) {
    const d = somaDias(hoje, i);
    if (ehDiaUtil(d)) return d;
  }
  return somaDias(hoje, JANELA_PROXIMO_UTIL);
}

/**
 * Quando vence um fatal de hoje ou do próximo dia útil: "hoje", "amanhã" ou, quando o próximo dia útil
 * não é amanhã, o dia da semana com a data ("segunda-feira, 14/12"). Datas em YYYY-MM-DD.
 */
export function quandoVence(dataFim: string, hoje: string): string {
  const d = dataFim.slice(0, 10);
  if (d === hoje) return "hoje";
  if (d === somaDias(hoje, 1)) return "amanhã";
  const semana = new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
  return `${semana}, ${d.slice(8, 10)}/${d.slice(5, 7)}`;
}
