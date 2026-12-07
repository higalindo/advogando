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

/**
 * Emoji festivo ao lado da saudação, pela data em Brasília:
 * 1 a 25/12 = Natal; 26/12 a 6/01 = virada do ano. Fora dessas datas, nada.
 */
export function emojiFestivoBR(d: Date = new Date()): string | null {
  const p = new Intl.DateTimeFormat("en-CA", { month: "2-digit", day: "2-digit", timeZone: TZ }).formatToParts(d);
  const mes = Number(p.find((x) => x.type === "month")?.value), dia = Number(p.find((x) => x.type === "day")?.value);
  if (mes === 12 && dia <= 25) return "🎄";
  if ((mes === 12 && dia >= 26) || (mes === 1 && dia <= 6)) return "🎉";
  return null;
}
