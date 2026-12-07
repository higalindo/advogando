/**
 * Dimensionamento da fila da IA (src/app/api/cron/ai-queue/route.ts). Puro, testado em tests/fila-ia.test.ts.
 * Cada leitor é uma função separada que lê 6 publicações por vez durante até ~4 min (≈ 100 a 150 publicações).
 * Para crescer: suba MAX_LEITORES (o teto real é o limite de taxa da OpenRouter e o custo da IA).
 */
export const LOTE_POR_LEITOR = 120;
export const MAX_LEITORES = 12;

export function leitoresParaFila(espera: number): number {
  if (!Number.isFinite(espera) || espera <= 0) return 0;
  return Math.max(1, Math.min(MAX_LEITORES, Math.ceil(espera / LOTE_POR_LEITOR)));
}
