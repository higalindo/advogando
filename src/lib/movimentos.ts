/**
 * Tipo de cada movimentação do processo (andamentos do DataJud), por regras sobre o nome e o código do
 * movimento na Tabela Processual Unificada (TPU) do CNJ. Sem IA, sem servidor, sem dependências:
 * pode ser usado na tela e é testado em tests/movimentos.test.ts.
 *
 * Ordem das regras (a primeira que casar vale):
 *  1. o que o nome diz logo no começo ("Juntada de…", "Conclusos para decisão", "Publicado…", "Expedição de…")
 *     — evita confundir "Conclusos para decisão" (o processo foi para o juiz) com uma decisão de fato;
 *  2. o código TPU, quando é um código conhecido e inequívoco;
 *  3. palavras do nome e, por último, dos complementos (ex.: "Expedição de documento (Intimação)").
 * Na dúvida, "outro": é melhor não etiquetar do que etiquetar errado.
 */

export type TipoMovimento = "despacho" | "decisao" | "sentenca" | "audiencia" | "intimacao" | "publicacao" | "juntada" | "outro";

export const TIPOS_MOVIMENTO: readonly TipoMovimento[] = [
  "despacho", "decisao", "sentenca", "audiencia", "intimacao", "publicacao", "juntada", "outro",
] as const;

export const ROTULO_MOVIMENTO: Record<TipoMovimento, string> = {
  despacho: "Despacho",
  decisao: "Decisão",
  sentenca: "Sentença",
  audiencia: "Audiência",
  intimacao: "Intimação",
  publicacao: "Publicação",
  juntada: "Juntada",
  outro: "Outro",
};

/** Explicação curta para quem não é da área (title/aria da etiqueta). */
export const AJUDA_MOVIMENTO: Record<TipoMovimento, string> = {
  despacho: "Ordem do juiz para o processo andar (sem decidir o pedido).",
  decisao: "O juiz ou o tribunal decidiu algum ponto (liminar, tutela, recurso).",
  sentenca: "Julgamento que encerra a fase (procedente, improcedente, extinção, homologação).",
  audiencia: "Audiência marcada, realizada, redesignada ou cancelada.",
  intimacao: "Intimação, citação ou notificação expedida ou cumprida.",
  publicacao: "Ato publicado ou disponibilizado no Diário da Justiça.",
  juntada: "Petição ou documento juntado aos autos.",
  outro: "Movimento de rotina (conclusão, remessa, prazo decorrido, distribuição etc.).",
};

export type MovimentoParaClassificar = {
  codigo?: number | string | null;
  nome?: string | null;
  /** Nome + complementos, como gravado em process_movements.descricao. */
  descricao?: string | null;
  /** Grau do DataJud (G1, G2, JE, TR, SUP…): julgamento em 2º grau ou tribunal superior é acórdão → "decisão". */
  grau?: string | null;
};

/** Minúsculas, sem acentos e com espaços simples. */
export function normalizarTexto(s?: string | null) {
  return String(s ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/\s+/g, " ").trim();
}

/** Graus em que "julgamento" é colegiado (acórdão) e não sentença. */
const GRAU_COLEGIADO = /^(g2|sup|tr|tru|tnu|turma|2)/i;

// ---------- 1. Começo do nome ----------
const INICIO: [RegExp, TipoMovimento | "julgamento"][] = [
  // Recebimento do recurso é juízo de admissibilidade (decisão), não "recebimento dos autos"
  [/^recebid[oa]s? (o |os )?recursos?\b/, "decisao"],
  // Ida e volta dos autos e rotina de cartório: nunca é o ato em si
  [/^conclus/, "outro"],
  [/^(remetid|remessa|recebid|recebimento|devolvid|redistribu|distribu|arquivad|arquivamento|desarquiv|baixa|decorrid|decurso|transitad|transito em julgado|certidao|certificad|ato ordinatorio|evoluid|alterad|retificad|reativad|suspens|levantad|apensad|desapensad|autuad|registrad)/, "outro"],
  [/^juntad/, "juntada"],
  [/^(publicad|publicacao|disponibiliz|veiculad)/, "publicacao"],
  // "Expedição de intimação", "Expedida/certificada a intimação eletrônica"; "Expedição de documento/certidão/ofício" não
  [/^expedi\w*(\/certificad[oa])?( a| o| de)? (intimac|citac|notificac|mandado|carta (precatoria|de ordem|rogatoria))/, "intimacao"],
  [/^(intimad|intimacao|citad|citacao|notificad|notificacao|mandado|carta (precatoria|de ordem|rogatoria)|confirmad[oa] a (intimacao|citacao|comunicacao)|leitura de (intimacao|citacao)|ciencia)/, "intimacao"],
  [/^(audiencia|sessao de (conciliacao|mediacao)|designad[oa] (a )?audiencia|redesignad[oa] (a )?audiencia)/, "audiencia"],
  [/^(proferido despacho|despacho|mero expediente)/, "despacho"],
  [/^(sentenca|julgad[oa]|julgamento|procedencia|improcedencia|homologad|homologacao|extint|extincao|resolvid[oa] o merito|declarad[oa] (a )?(prescricao|decadencia)|indeferida a (peticao )?inicial)/, "julgamento"],
  [/^(decisao|concedid|nao concedid|deferid|indeferid|concessao|nao concessao|antecipacao de tutela|liminar|conhecid|nao conhecid|provid|nao provid|provimento|nao provimento|negad|acolhid|rejeitad|admitid|inadmitid)/, "decisao"],
];

// ---------- 2. Códigos TPU conhecidos ----------
// Só códigos de leitura inequívoca. Os demais caem nas regras de nome.
const CODIGOS: Record<number, TipoMovimento | "julgamento"> = {
  // Magistrado
  11009: "despacho",      // Despacho
  11010: "despacho",      // Mero expediente
  3: "decisao",           // Decisão
  193: "julgamento",      // Julgamento
  385: "julgamento",      // Com resolução do mérito
  218: "julgamento",      // Sem resolução de mérito
  219: "julgamento",      // Procedência
  220: "julgamento",      // Improcedência
  221: "julgamento",      // Procedência em parte
  466: "julgamento",      // Homologação de transação
  196: "julgamento",      // Extinção da execução ou do cumprimento da sentença
  // Serventuário
  970: "audiencia",       // Audiência
  85: "juntada",          // Petição (juntada)
  581: "juntada",         // Documento (juntada)
  92: "publicacao",       // Publicação
  1061: "publicacao",     // Disponibilização no Diário da Justiça Eletrônico
  51: "outro",            // Conclusão
  26: "outro",            // Distribuição
  36: "outro",            // Redistribuição
  123: "outro",           // Remessa
  132: "outro",           // Recebimento
  848: "outro",           // Trânsito em julgado
  22: "outro",            // Baixa definitiva
  246: "outro",           // Definitivo (arquivamento)
  1051: "outro",          // Decurso de prazo
};

// ---------- 3. Palavras no meio do texto ----------
const CONTEM: [RegExp, TipoMovimento | "julgamento"][] = [
  [/\baudiencia\b/, "audiencia"],
  [/\b(sentenca|procedente|improcedente|homologo|homologad[oa]|extinto o processo|extincao do processo|julgo)\b/, "julgamento"],
  [/\b(liminar|tutela (de urgencia|antecipada|provisoria)|decisao|acordao|embargos de declaracao (acolhidos|rejeitados))\b/, "decisao"],
  [/\b(despacho|mero expediente)\b/, "despacho"],
  [/\b(intimacao|citacao|notificacao|mandado|carta precatoria)\b/, "intimacao"],
  [/\b(diario da justica|dje|djen|publicacao)\b/, "publicacao"],
  [/\b(peticao|juntada)\b/, "juntada"],
];

const resolver = (t: TipoMovimento | "julgamento", grau?: string | null): TipoMovimento =>
  t === "julgamento" ? (grau && GRAU_COLEGIADO.test(grau.trim()) ? "decisao" : "sentenca") : t;

/** Complementos da descrição gravada: "Nome (comp1; comp2)" → "comp1; comp2". */
function complementos(nome: string, descricao: string) {
  if (!descricao || descricao === nome) return "";
  return descricao.startsWith(nome) ? descricao.slice(nome.length) : descricao;
}

/** Tipo da movimentação. Nunca lança; sem nome nem código conhecido, "outro". */
export function classificarMovimento(m: MovimentoParaClassificar): TipoMovimento {
  const nome = normalizarTexto(m.nome);
  const comp = normalizarTexto(complementos(String(m.nome ?? ""), String(m.descricao ?? "")));
  const grau = m.grau ?? null;

  for (const [re, t] of INICIO) if (re.test(nome)) return resolver(t, grau);

  const cod = m.codigo == null || m.codigo === "" ? NaN : Number(m.codigo);
  if (Number.isInteger(cod)) {
    // "Expedição de documento" (60) e "Documento" genérico: o tipo vem do complemento (Intimação, Citação, Ofício...)
    if (cod === 60) return /\b(intimacao|citacao|notificacao|mandado)\b/.test(comp) ? "intimacao" : "outro";
    const t = CODIGOS[cod];
    if (t) return resolver(t, grau);
  }

  for (const [re, t] of CONTEM) if (re.test(nome)) return resolver(t, grau);
  for (const [re, t] of CONTEM) if (re.test(comp)) return resolver(t, grau);
  return "outro";
}

/** Contagem por tipo, na ordem de TIPOS_MOVIMENTO, só dos tipos presentes. */
export function contarPorTipo(tipos: TipoMovimento[]): { tipo: TipoMovimento; n: number }[] {
  const n = new Map<TipoMovimento, number>();
  for (const t of tipos) n.set(t, (n.get(t) ?? 0) + 1);
  return TIPOS_MOVIMENTO.filter((t) => n.has(t)).map((t) => ({ tipo: t, n: n.get(t)! }));
}

/** Movimento "principal" (aparece com "Só o principal"): tudo menos rotina, juntada e publicação. */
export const movimentoPrincipal = (t: TipoMovimento) => t === "despacho" || t === "decisao" || t === "sentenca" || t === "audiencia" || t === "intimacao";
