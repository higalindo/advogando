/**
 * Formato do banco de perguntas e respostas do chat do site (sem IA).
 * O conteúdo fica em ./perguntas.ts; a busca em ./busca.ts; a montagem da resposta (com o convite ao teste) em ./motor.ts.
 */
export type ChatCategoria =
  | "produto" | "publicacoes" | "prazos" | "agenda-board" | "processos-clientes" | "financeiro" | "equipe" | "ia"
  | "teste-gratis" | "planos-precos" | "pagamento" | "cancelamento" | "reembolso" | "seguranca-lgpd" | "celular-app"
  | "suporte" | "comecar" | "conta" | "outros";

/** Nome de cada categoria em português (títulos no admin). */
export const CATEGORIA_ROTULO: Record<ChatCategoria, string> = {
  produto: "Produto", publicacoes: "Publicações", prazos: "Prazos", "agenda-board": "Agenda e Board",
  "processos-clientes": "Processos e clientes", financeiro: "Financeiro", equipe: "Equipe", ia: "Inteligência artificial",
  "teste-gratis": "Teste grátis", "planos-precos": "Planos e preços", pagamento: "Pagamento", cancelamento: "Cancelamento",
  reembolso: "Reembolso", "seguranca-lgpd": "Segurança e LGPD", "celular-app": "Celular e app", suporte: "Suporte",
  comecar: "Começar", conta: "Conta", outros: "Outros",
};

/**
 * Convite que fecha a resposta:
 *  - "padrao" (ou omitido): qualquer convite ao teste grátis;
 *  - "sem-promessa": só convites que não dizem "nada é cobrado"/"não paga nada" (ex.: pré-autorização no cartão);
 *  - "neutro": convite a criar a conta sem prometer teste grátis (ex.: quem já usou o teste começa pagando).
 */
export type ChatFechamento = "padrao" | "sem-promessa" | "neutro";

export type ChatItem = {
  /** Identificador estável (kebab-case). Usado em "relacionadas" e no registro das conversas. */
  id: string;
  categoria: ChatCategoria;
  /** Pergunta como aparece nas sugestões. */
  pergunta: string;
  /** Outras formas de fazer a mesma pergunta (melhoram a identificação). */
  variacoes: string[];
  /** Palavras-chave extras (opcional). */
  palavras?: string[];
  /**
   * Resposta completa, SEM o convite final ao teste (o motor acrescenta, variando o texto).
   * É função para montar preços e números a partir de src/lib/plans.ts.
   */
  resposta: () => string;
  /** Quanto maior, mais importante: as maiores aparecem como sugestões quando o chat abre. */
  destaque?: number;
  /** ids de outras perguntas mostradas como "relacionadas" depois desta resposta. */
  relacionadas?: string[];
  /** Convite do final (padrão: qualquer convite ao teste). Ver ChatFechamento. */
  fechamento?: ChatFechamento;
};
