/**
 * Categoria da publicação (item 38, ampliada em 2026-12-08). Coluna publications.categoria (text), valores fixos.
 * O pré-classificador do sync (src/lib/prazos.ts) e a leitura da IA (src/lib/ai-publicacao.ts) gravam estes mesmos valores.
 * Os 5 valores antigos (prazo, leia_decida, pauta, so_ciencia, outros) continuam válidos; os novos
 * (sentenca, decisao, despacho, acordao, citacao, edital) dependem da migração 20261208000300_1 (amplia o check).
 */

export type Categoria =
  | "prazo" | "sentenca" | "decisao" | "despacho" | "acordao" | "citacao"
  | "pauta" | "audiencia" | "audiencia_cancelada" | "pagamento" | "nao_publicado"
  | "leia_decida" | "so_ciencia" | "edital" | "outros";

/** Ordem do filtro e do seletor. Paridade (2026-12-10): audiencia, audiencia_cancelada, pagamento e nao_publicado (migração 20261210000200_1). */
export const CATEGORIA_ORDEM: Categoria[] = [
  "prazo", "decisao", "sentenca", "despacho", "acordao", "audiencia", "pauta", "citacao", "pagamento", "nao_publicado",
  "so_ciencia", "leia_decida", "audiencia_cancelada", "edital", "outros",
];

/** Valores que dependem da migração 20261210000200_1 (antes dela o banco recusa e a ação cai para a legada). */
export const CATEGORIAS_PARIDADE: Categoria[] = ["audiencia", "audiencia_cancelada", "pagamento", "nao_publicado"];

/** Valores que existiam antes da ampliação: aceitos pelo banco mesmo sem a migração nova. */
export const CATEGORIAS_LEGADAS: Categoria[] = ["prazo", "leia_decida", "pauta", "so_ciencia", "outros"];

/** Etiquetas em tons pastel (tokens tag-*: fundo, borda e tinta escura; AA no claro e no escuro). */
export const CATEGORIAS: Record<Categoria, { label: string; desc: string; cls: string }> = {
  prazo: { label: "Prazo para agir", desc: "Manda manifestar, cumprir ou pagar em um prazo.", cls: "border-tag-amber-line bg-tag-amber text-tag-amber-ink" },
  sentenca: { label: "Sentença", desc: "Decisão que encerra a fase do processo. Avalie recurso.", cls: "border-tag-rose-line bg-tag-rose text-tag-rose-ink" },
  decisao: { label: "Decisão", desc: "Decisão interlocutória (liminar, tutela, saneamento…).", cls: "border-tag-sky-line bg-tag-sky text-tag-sky-ink" },
  despacho: { label: "Despacho", desc: "Ato de andamento, sem conteúdo decisório.", cls: "border-tag-stone-line bg-tag-stone text-tag-stone-ink" },
  acordao: { label: "Acórdão", desc: "Julgamento do tribunal. Avalie recurso.", cls: "border-tag-violet-line bg-tag-violet text-tag-violet-ink" },
  citacao: { label: "Citação", desc: "Chamada do réu ao processo. Abre prazo de defesa.", cls: "border-tag-amber-line bg-tag-amber text-tag-amber-ink" },
  pauta: { label: "Pauta de julgamento", desc: "Processo incluído em sessão ou pauta de julgamento.", cls: "border-tag-teal-line bg-tag-teal text-tag-teal-ink" },
  audiencia: { label: "Audiência", desc: "Audiência marcada ou redesignada.", cls: "border-tag-teal-line bg-tag-teal text-tag-teal-ink" },
  audiencia_cancelada: { label: "Audiência cancelada", desc: "A audiência foi cancelada ou retirada de pauta.", cls: "border-tag-stone-line bg-tag-stone text-tag-stone-ink" },
  pagamento: { label: "Pagamento e valores", desc: "Alvará, RPV, precatório, depósito ou levantamento de valores.", cls: "border-tag-lime-line bg-tag-lime text-tag-lime-ink" },
  nao_publicado: { label: "Ato não publicado", desc: "Comunicação sem o ato no diário. Confira no sistema do tribunal.", cls: "border-tag-stone-line bg-tag-stone text-tag-stone-ink" },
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
  if (c === "audiencia" || c === "audiencia_cancelada") return "pauta";
  if (c === "pagamento") return "prazo";
  return "leia_decida";
}
