/**
 * Categoria da publicação (item 38, ampliada em 2026-12-08). Coluna publications.categoria (text), valores fixos.
 * O pré-classificador do sync (src/lib/prazos.ts) e a leitura da IA (src/lib/ai-publicacao.ts) gravam estes mesmos valores.
 * Os 5 valores antigos (prazo, leia_decida, pauta, so_ciencia, outros) continuam válidos; os novos
 * (sentenca, decisao, despacho, acordao, citacao, edital) dependem da migração 20261208000300_1 (amplia o check).
 */

export type Categoria =
  | "prazo" | "sentenca" | "decisao" | "despacho" | "acordao" | "citacao"
  | "pauta" | "leia_decida" | "so_ciencia" | "edital" | "outros";

export const CATEGORIA_ORDEM: Categoria[] = [
  "prazo", "sentenca", "decisao", "despacho", "acordao", "citacao", "pauta", "leia_decida", "so_ciencia", "edital", "outros",
];

/** Valores que existiam antes da ampliação: aceitos pelo banco mesmo sem a migração nova. */
export const CATEGORIAS_LEGADAS: Categoria[] = ["prazo", "leia_decida", "pauta", "so_ciencia", "outros"];

export const CATEGORIAS: Record<Categoria, { label: string; desc: string; cls: string }> = {
  prazo: { label: "Intimação com prazo", desc: "Manda manifestar, cumprir ou pagar em um prazo.", cls: "border-warn/40 bg-warn-50 text-ink" },
  sentenca: { label: "Sentença", desc: "Decisão que encerra a fase do processo. Avalie recurso.", cls: "border-danger/30 bg-danger-50 text-danger" },
  decisao: { label: "Decisão", desc: "Decisão interlocutória (liminar, tutela, saneamento…).", cls: "border-info/30 bg-info-50 text-info" },
  despacho: { label: "Despacho", desc: "Ato de andamento, sem conteúdo decisório.", cls: "border-line bg-sheet text-ink-2" },
  acordao: { label: "Acórdão", desc: "Julgamento do tribunal. Avalie recurso.", cls: "border-danger/30 bg-danger-50 text-danger" },
  citacao: { label: "Citação", desc: "Chamada do réu ao processo. Abre prazo de defesa.", cls: "border-warn/40 bg-warn-50 text-ink" },
  pauta: { label: "Audiência ou pauta", desc: "Audiência, sessão ou julgamento marcado.", cls: "border-brand/30 bg-brand-50 text-brand-700" },
  leia_decida: { label: "Leia e decida", desc: "Pede leitura e decisão, sem prazo claro no texto.", cls: "border-info/30 bg-info-50 text-info" },
  so_ciencia: { label: "Só ciência", desc: "Apenas para conhecimento; nada a fazer.", cls: "border-line bg-sunken text-muted" },
  edital: { label: "Edital", desc: "Publicado em edital (Plataforma de Editais).", cls: "border-info/30 bg-info-50 text-info" },
  outros: { label: "Outros", desc: "Não se encaixa nas demais.", cls: "border-line bg-sheet text-muted" },
};

export const isCategoria = (v: unknown): v is Categoria => typeof v === "string" && (CATEGORIA_ORDEM as string[]).includes(v);

/** Categoria aceita pelo banco antigo (antes da migração 20261208000300_1). */
export function categoriaLegada(c: Categoria): Categoria {
  if ((CATEGORIAS_LEGADAS as string[]).includes(c)) return c;
  if (c === "citacao") return "prazo";
  if (c === "despacho") return "so_ciencia";
  return "leia_decida";
}
