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

/** Etiquetas em tons pastel (tokens tag-*: fundo, borda e tinta escura; AA no claro e no escuro). */
export const CATEGORIAS: Record<Categoria, { label: string; desc: string; cls: string }> = {
  prazo: { label: "Intimação com prazo", desc: "Manda manifestar, cumprir ou pagar em um prazo.", cls: "border-tag-amber-line bg-tag-amber text-tag-amber-ink" },
  sentenca: { label: "Sentença", desc: "Decisão que encerra a fase do processo. Avalie recurso.", cls: "border-tag-rose-line bg-tag-rose text-tag-rose-ink" },
  decisao: { label: "Decisão", desc: "Decisão interlocutória (liminar, tutela, saneamento…).", cls: "border-tag-sky-line bg-tag-sky text-tag-sky-ink" },
  despacho: { label: "Despacho", desc: "Ato de andamento, sem conteúdo decisório.", cls: "border-tag-stone-line bg-tag-stone text-tag-stone-ink" },
  acordao: { label: "Acórdão", desc: "Julgamento do tribunal. Avalie recurso.", cls: "border-tag-violet-line bg-tag-violet text-tag-violet-ink" },
  citacao: { label: "Citação", desc: "Chamada do réu ao processo. Abre prazo de defesa.", cls: "border-tag-amber-line bg-tag-amber text-tag-amber-ink" },
  pauta: { label: "Audiência ou pauta", desc: "Audiência, sessão ou julgamento marcado.", cls: "border-tag-teal-line bg-tag-teal text-tag-teal-ink" },
  leia_decida: { label: "Leia e decida", desc: "Pede leitura e decisão, sem prazo claro no texto.", cls: "border-tag-indigo-line bg-tag-indigo text-tag-indigo-ink" },
  so_ciencia: { label: "Só ciência", desc: "Apenas para conhecimento; nada a fazer.", cls: "border-tag-stone-line bg-tag-stone text-tag-stone-ink" },
  edital: { label: "Edital", desc: "Publicado em edital (Plataforma de Editais).", cls: "border-tag-lime-line bg-tag-lime text-tag-lime-ink" },
  outros: { label: "Outros", desc: "Não se encaixa nas demais.", cls: "border-tag-stone-line bg-tag-stone text-tag-stone-ink" },
};

export const isCategoria = (v: unknown): v is Categoria => typeof v === "string" && (CATEGORIA_ORDEM as string[]).includes(v);

/** Categoria aceita pelo banco antigo (antes da migração 20261208000300_1). */
export function categoriaLegada(c: Categoria): Categoria {
  if ((CATEGORIAS_LEGADAS as string[]).includes(c)) return c;
  if (c === "citacao") return "prazo";
  if (c === "despacho") return "so_ciencia";
  return "leia_decida";
}
