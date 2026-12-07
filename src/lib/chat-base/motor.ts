/**
 * Motor do chat do site: escolhe a resposta no banco de perguntas (sem IA) e fecha SEMPRE com um convite
 * ao teste grátis. Puro (sem banco de dados nem rede): a rota /api/chat só guarda a conversa.
 *
 * Decisão:
 *  - consulta jurídica sobre caso → recusa educada (o chat não dá orientação jurídica);
 *  - "falar com atendente/humano" → e-mail da equipe;
 *  - saudação pura → apresentação + sugestões; agradecimento e despedida → respostas curtas (diferentes);
 *  - pergunta → busca (./busca.ts): confiança alta responde; média responde e oferece "Você quis dizer";
 *    baixa NÃO inventa: diz que ainda não tem a resposta pronta, sugere perguntas próximas e o e-mail.
 */
import type { ChatItem } from "./tipos";
import { buscar, criarIndice, intencao, semSaudacao, type Confianca, type Indice } from "@/lib/chat-base/busca";
import { PERGUNTAS } from "@/lib/chat-base/perguntas";
import { TRIAL_DAYS } from "@/lib/plans";
import { SITE } from "@/lib/site";
import { RESPOSTA_CONSULTA_JURIDICA, norm, pareceConsultaJuridica } from "@/lib/ai-guard";

// ---------------------------------------------------------------------------
// Convite ao teste (CTA): acrescentado pelo motor, nunca escrito nas respostas do banco
// ---------------------------------------------------------------------------

export const CTA_HREF = "/comecar";
export const CTA_ROTULO = `Testar ${TRIAL_DAYS} dias grátis`;
/** Botão das respostas com convite neutro (quem já usou o teste começa pagando). */
export const CTA_ROTULO_NEUTRO = "Criar minha conta";

/**
 * Fechamentos que se revezam. Verdade sobre o teste: exige cadastrar o cartão e a 1ª cobrança é no
 * dia seguinte ao fim do teste se a pessoa não cancelar; por isso nada de "sem cartão".
 */
export const FECHAMENTOS: readonly string[] = [
  `Que tal ver isso na prática? Crie sua conta e teste ${TRIAL_DAYS} dias grátis, sem fidelidade.`,
  `Experimente por ${TRIAL_DAYS} dias grátis: nada é cobrado nesse período e você cancela quando quiser.`,
  `O jeito mais rápido de conferir é testar: ${TRIAL_DAYS} dias grátis, sem compromisso e sem fidelidade.`,
  `Faça seu cadastro e use o ${SITE.name} por ${TRIAL_DAYS} dias grátis. Se não gostar, cancela antes do ${TRIAL_DAYS + 1}º dia e não paga nada.`,
  `Comece agora: ${TRIAL_DAYS} dias grátis para conhecer o ${SITE.name} com as suas publicações, sem fidelidade.`,
  `Crie sua conta e teste por ${TRIAL_DAYS} dias sem pagar nada. Sem fidelidade: você cancela quando quiser.`,
];

/**
 * Fechamentos para respostas em que prometer o teste grátis seria falso (ex.: quem já usou o teste começa pagando).
 * Mesmo número de itens que FECHAMENTOS: o índice do rodízio vale para as duas listas.
 */
export const FECHAMENTOS_NEUTROS: readonly string[] = [
  `Quando quiser, crie sua conta e conheça o ${SITE.name} por dentro, sem fidelidade.`,
  `Crie sua conta e veja o ${SITE.name} funcionando com as suas publicações.`,
  `Se fizer sentido para o seu escritório, crie sua conta: sem fidelidade e com cancelamento em 1 clique.`,
  `Faça seu cadastro e conheça o ${SITE.name} com calma.`,
  `Crie sua conta e organize publicações e prazos num lugar só, sem fidelidade.`,
  `Quando quiser começar, é só criar sua conta. Sem fidelidade: você cancela em 1 clique.`,
];

/** Convites que falam em "nada cobrado"/"não paga nada": evitados quando a resposta fala de pré-autorização no cartão. */
const PROMETE_SEM_COBRANCA = /nada é cobrado|não paga nada|sem pagar nada/i;
/** Convite que repete "sem fidelidade" quando o corpo da resposta já disse isso. */
const FALA_FIDELIDADE = /fidelidade/i;

/** Texto do convite número `i` para um item (ou para respostas sem item). */
export function textoFechamento(i: number, tipo: ChatItem["fechamento"] = "padrao"): string {
  return (tipo === "neutro" ? FECHAMENTOS_NEUTROS : FECHAMENTOS)[i];
}

/**
 * Escolhe o convite: o do rodízio (escolherFechamento) ou, se ele não combina com a resposta, o próximo que combina
 * (sem repetir o anterior da conversa). Não combina: "nada é cobrado" em resposta marcada "sem-promessa", e
 * "sem fidelidade" quando o corpo já fala de fidelidade.
 */
export function fechamentoPara(corpo: string, tipo: ChatItem["fechamento"], anterior: number | null | undefined, semente = 0): number {
  const inicial = escolherFechamento(anterior, semente);
  const n = FECHAMENTOS.length;
  const combina = (i: number) => {
    const t = textoFechamento(i, tipo);
    if (tipo === "sem-promessa" && PROMETE_SEM_COBRANCA.test(t)) return false;
    if (FALA_FIDELIDADE.test(corpo) && FALA_FIDELIDADE.test(t)) return false;
    return true;
  };
  for (let k = 0; k < n; k++) {
    const i = (inicial + k) % n;
    if (i !== anterior && combina(i)) return i;
  }
  return inicial;
}

/**
 * Índice do próximo fechamento: nunca repete o anterior da conversa.
 * `semente` varia por mensagem (ex.: quantas mensagens a conversa já tem), para não seguir sempre a mesma ordem.
 */
export function escolherFechamento(anterior: number | null | undefined, semente = 0): number {
  const n = FECHAMENTOS.length;
  const s = Math.abs(Math.floor(semente)) || 0;
  if (anterior === null || anterior === undefined || !Number.isInteger(anterior) || anterior < 0 || anterior >= n) return s % n;
  return (anterior + 1 + (s % (n - 1))) % n;
}

// ---------------------------------------------------------------------------
// Resposta
// ---------------------------------------------------------------------------

export type TipoResposta = "resposta" | "quis-dizer" | "sem-resposta" | "saudacao" | "agradecimento" | "despedida" | "humano" | "consulta-juridica";
export type Sugestao = { id: string; pergunta: string };
export type RespostaChat = {
  /** Texto completo, já com o convite final. */
  resposta: string;
  /** Chips mostrados depois da resposta (no máximo 4). */
  sugestoes: Sugestao[];
  /** Título dos chips: "Você quis dizer:", "Perguntas relacionadas" etc. */
  sugestoesTitulo: string | null;
  cta: { href: string; rotulo: string; fechamento: number };
  tipo: TipoResposta;
  /** Pergunta do banco usada (null quando não respondeu com o banco). */
  itemId: string | null;
  confianca: Confianca | null;
};

export type Contexto = {
  /** Fechamento usado na resposta anterior desta conversa (para não repetir). */
  ultimoFechamento?: number | null;
  /** Varia a ordem dos fechamentos (ex.: número de mensagens da conversa). */
  semente?: number;
  /** id clicado num chip: responde essa pergunta direto, sem busca. */
  perguntaId?: string | null;
};

const indices = new WeakMap<readonly ChatItem[], Indice>();
function indiceDe(banco: readonly ChatItem[]) {
  let i = indices.get(banco);
  if (!i) { i = criarIndice(banco); indices.set(banco, i); }
  return i;
}

const sug = (it: ChatItem): Sugestao => ({ id: it.id, pergunta: it.pergunta });

/** As perguntas mais importantes (maior "destaque"), para mostrar quando o chat abre. */
export function sugestoesIniciais(n = 5, banco: readonly ChatItem[] = PERGUNTAS): Sugestao[] {
  return banco
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => (it.destaque ?? 0) > 0)
    .sort((a, b) => (b.it.destaque ?? 0) - (a.it.destaque ?? 0) || a.i - b.i)
    .slice(0, n)
    .map(({ it }) => sug(it));
}

/** Relacionadas de uma pergunta (ids válidos, sem ela mesma), até `n`. */
function relacionadas(it: ChatItem, banco: readonly ChatItem[], n = 3): Sugestao[] {
  const porId = new Map(banco.map((x) => [x.id, x]));
  return (it.relacionadas ?? [])
    .map((id) => porId.get(id))
    .filter((x): x is ChatItem => !!x && x.id !== it.id)
    .slice(0, n)
    .map(sug);
}

/** Texto da resposta de um item; se a montagem falhar, devolve "" (nunca derruba quem chama). */
export function textoDe(it: ChatItem): string {
  try { return it.resposta().trim(); } catch { return ""; }
}

export const SEM_RESPOSTA = () =>
  `Ainda não tenho essa resposta pronta e prefiro não arriscar uma informação errada. ` +
  `Veja se alguma das perguntas abaixo ajuda ou escreva para ${SITE.email}: a equipe responde por lá.`;

const SAUDACAO = () =>
  `Oi! Sou o assistente do ${SITE.name}. Tiro dúvidas sobre publicações, prazos, agenda, planos, pagamento, cancelamento e o teste grátis. Escreva sua pergunta ou toque numa sugestão.`;
const AGRADECIMENTO = () => `Eu que agradeço! Se surgir outra dúvida, é só escrever aqui.`;
const DESPEDIDA = () => `Até mais! Se surgir outra dúvida, é só voltar aqui.`;
const HUMANO = () =>
  `Por aqui eu respondo na hora as dúvidas mais comuns. Para falar com a equipe, escreva para ${SITE.email} contando sua dúvida: respondemos por lá.`;

/**
 * Pedidos jurídicos que o guarda geral (ai-guard) não pega e que, no chat do site, nunca são dúvida sobre o produto:
 * prazo de um recurso/peça específico e pedido de ajuda para redigir uma peça.
 * Ficam aqui (e não em ai-guard) para não mudar o assistente da Ajuda, que atende quem já é cliente.
 */
const PECAS = "(apelacao|agravo|embargos|contestacao|replica|contrarrazoes|recurso (inominado|especial|extraordinario|ordinario)|peticao inicial|mandado de seguranca|habeas corpus|reconvencao|impugnacao)";
const CONSULTA_JURIDICA_SITE: RegExp[] = [
  new RegExp(String.raw`\b(qual|quais|quanto) (e )?(o |os )?(prazo|prazos|dias) (da|do|de|para|pra|pro|na|no) (uma |um |a |o )?${PECAS}`),
  new RegExp(String.raw`\b(me )?(ajuda|ajude|ajudar|ajudem) (com|a fazer|a escrever|a redigir|na|no|numa|num|em) (uma |um |a |o |minha |meu )?${PECAS}`),
  new RegExp(String.raw`\b(fazer|faz|escrever|redigir|elaborar|montar) (uma |um |a |o |minha |meu )?${PECAS} (de|para|pra|contra|sobre)\b`),
];
const consultaJuridica = (msg: string) => {
  const n = norm(msg);
  return pareceConsultaJuridica(n) || CONSULTA_JURIDICA_SITE.some((r) => r.test(n.replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ")));
};

/** Monta a resposta final: texto + fechamento (sempre) + chips. */
export function responder(mensagem: string, ctx: Contexto = {}, banco: readonly ChatItem[] = PERGUNTAS): RespostaChat {
  const fechar = (
    corpo: string, tipo: TipoResposta, sugestoes: Sugestao[], sugestoesTitulo: string | null,
    itemId: string | null = null, confianca: Confianca | null = null, item: ChatItem | null = null,
  ): RespostaChat => {
    const tipoFechamento = item?.fechamento ?? "padrao";
    const fechamento = fechamentoPara(corpo, tipoFechamento, ctx.ultimoFechamento, ctx.semente ?? 0);
    return {
      resposta: `${corpo.trim()}\n\n${textoFechamento(fechamento, tipoFechamento)}`,
      sugestoes: sugestoes.slice(0, 4),
      sugestoesTitulo: sugestoes.length ? sugestoesTitulo : null,
      cta: { href: CTA_HREF, rotulo: tipoFechamento === "neutro" ? CTA_ROTULO_NEUTRO : CTA_ROTULO, fechamento },
      tipo, itemId, confianca,
    };
  };
  const iniciais = () => sugestoesIniciais(4, banco);

  // Chip clicado: resposta direta
  if (ctx.perguntaId) {
    const it = banco.find((x) => x.id === ctx.perguntaId);
    const texto = it ? textoDe(it) : "";
    if (it && texto) return fechar(texto, "resposta", relacionadas(it, banco), "Perguntas relacionadas", it.id, "alta", it);
  }

  const msg = (mensagem ?? "").trim();
  if (consultaJuridica(msg)) return fechar(RESPOSTA_CONSULTA_JURIDICA, "consulta-juridica", iniciais(), "Posso ajudar com:");
  const tipoEspecial = intencao(msg);
  if (tipoEspecial === "humano") return fechar(HUMANO(), "humano", iniciais(), "Enquanto isso, veja:");
  if (tipoEspecial === "saudacao") return fechar(SAUDACAO(), "saudacao", iniciais(), "Perguntas frequentes");
  if (tipoEspecial === "agradecimento") return fechar(AGRADECIMENTO(), "agradecimento", iniciais(), "Mais dúvidas comuns");
  if (tipoEspecial === "despedida") return fechar(DESPEDIDA(), "despedida", iniciais(), "Antes de ir, veja:");

  // "Oi, quanto custa?" → busca só "quanto custa"
  const consulta = semSaudacao(msg) || msg;
  const r = buscar(indiceDe(banco), consulta, 4);
  const melhor = r.melhor;
  const textoMelhor = melhor ? textoDe(melhor.item) : "";

  if (melhor && textoMelhor && r.confianca === "alta") {
    const rel = relacionadas(melhor.item, banco);
    return fechar(textoMelhor, "resposta", rel.length ? rel : r.alternativas.slice(0, 3).map((a) => sug(a.item)), "Perguntas relacionadas", melhor.item.id, "alta", melhor.item);
  }
  if (melhor && textoMelhor && r.confianca === "media") {
    const alt = r.alternativas.slice(0, 3).map((a) => sug(a.item));
    return fechar(textoMelhor, "quis-dizer", alt.length ? alt : relacionadas(melhor.item, banco), alt.length ? "Você quis dizer:" : "Perguntas relacionadas", melhor.item.id, "media", melhor.item);
  }
  // Baixa: não responde com algo que pode estar errado
  const proximas = [melhor, ...r.alternativas].filter((a): a is NonNullable<typeof a> => !!a && a.cobertura > 0).map((a) => sug(a.item));
  const lista = (proximas.length ? proximas : iniciais()).slice(0, 4);
  return fechar(SEM_RESPOSTA(), "sem-resposta", lista, proximas.length ? "Perguntas próximas" : "Perguntas frequentes", null, "baixa");
}
