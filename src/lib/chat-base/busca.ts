/**
 * Busca do chat do site: identifica, no banco de perguntas, a mais parecida com o que o visitante escreveu.
 * Puro (sem banco de dados, sem rede, sem IA, sem dependências): roda no servidor e nos testes.
 *
 * Como decide:
 *  1. normaliza o texto (minúsculas, sem acento e pontuação, abreviações como "vc", "qto", "zap" expandidas);
 *  2. troca expressões por um termo do domínio ("quanto custa" → preço, "dinheiro de volta" → reembolso…);
 *  3. tira palavras vazias, reduz cada palavra ao radical (plural, -ção, -mente, verbos) e liga sinônimos
 *     do domínio a um termo comum (pix/cartão/boleto → pagamento; desistir/encerrar → cancelar…);
 *  4. pontua cada pergunta do banco por: cobertura (quanto do que foi perguntado ela cobre, pesado por IDF),
 *     BM25 (pergunta + variações + palavras-chave), semelhança de trigramas de letras (erros de digitação)
 *     e bônus de frase exata. Palavra com erro de digitação é corrigida para a palavra mais próxima do banco.
 *  5. devolve a melhor, as alternativas e a confiança: "alta" (responde), "media" (responde e oferece
 *     "Você quis dizer") ou "baixa" (não responde com algo que pode estar errado).
 */
import type { ChatItem } from "./tipos";

// ---------------------------------------------------------------------------
// Normalização
// ---------------------------------------------------------------------------

/** Abreviações e grafias comuns de chat → palavra por extenso (já sem acento). */
const ABREVIACOES: Record<string, string> = {
  vc: "voce", vcs: "voces", voce: "voce", q: "que", pq: "porque", porq: "porque", tb: "tambem", tbm: "tambem",
  qto: "quanto", qnto: "quanto", qnt: "quanto", qt: "quanto", qtos: "quantos", qdo: "quando", qnd: "quando",
  msg: "mensagem", msgs: "mensagens", whats: "whatsapp", wpp: "whatsapp", zap: "whatsapp", zapzap: "whatsapp", wats: "whatsapp", watsapp: "whatsapp",
  app: "aplicativo", apps: "aplicativos", aplicativo: "aplicativo", cel: "celular", obg: "obrigado", obgd: "obrigado", obgda: "obrigada",
  brigado: "obrigado", brigada: "obrigada", vlw: "valeu", td: "tudo", tds: "todos", hj: "hoje", p: "para", pra: "para", pro: "para",
  n: "nao", ñ: "nao", eh: "e", ta: "esta", oq: "o que", cmg: "comigo", blz: "beleza", adv: "advogado", advs: "advogados",
  pfv: "por favor", pf: "por favor", pfvr: "por favor", plz: "por favor", mt: "muito", mto: "muito", agr: "agora", dps: "depois",
  ngm: "ninguem", free: "gratis", trial: "teste", info: "informacao", infos: "informacoes", config: "configuracao",
  login: "entrar", logar: "entrar", mensal: "mensal", anual: "anual", sms: "mensagem", ctz: "certeza",
};

/** Minúsculas, sem acento, sem pontuação, sem letras repetidas ("oiii"), com abreviações expandidas. */
export function normalizar(s: string): string {
  const t = (s ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/([a-z])\1{2,}/g, "$1")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/).filter(Boolean)
    .map((w) => (Object.prototype.hasOwnProperty.call(ABREVIACOES, w) ? ABREVIACOES[w] : w))
    .filter(Boolean)
    .join(" ");
  return t.replace(/\s+/g, " ").trim();
}

/** Expressões do domínio → termo único (aplicadas no texto já normalizado, antes de separar as palavras). */
const EXPRESSOES: [RegExp, string][] = [
  [/\b(quanto (custa|custam|sai|fica|e|eh|pago|pagaria|cobra|cobram|vale)|qual (o|e o) (valor|preco)|tabela de precos?)\b/g, "preco"],
  [/\b(dinheiro de volta|devolve(r|m)? (o|meu) dinheiro|devolucao do dinheiro|receber de volta|pedir o dinheiro)\b/g, "reembolso"],
  [/\b(parar de pagar|deixar de pagar|nao quero mais|dar baixa|nao (vou )?usar mais)\b/g, "cancelar"],
  [/\b(de graca|periodo de teste|periodo gratis|periodo gratuito|test drive|sem pagar nada)\b/g, "gratis"],
  [/\bcartao de credito\b/g, "cartao"],
  [/\b(diario oficial|diario da justica|diario de justica|diario eletronico)\b/g, "djen"],
  [/\be mail\b/g, "email"],
  [/\b(entrar|entro|entra|entramos) em contato\b/g, "contato"],
  [/\bnota fiscal\b/g, "notafiscal"],
  [/\b(tela inicial|instalar no celular)\b/g, "celular"],
  [/\b(dados pessoais|protecao de dados)\b/g, "lgpd"],
  [/\b(inteligencia artificial|chat gpt)\b/g, "ia"],
  // Siglas de tribunal com estado/região ("tjmg", "tjsp", "trt3", "trt 15", "trf1", "tremg") → "tribunal".
  // STF/STJ/TST ficam como estão (o STF tem resposta própria: não publica no DJEN).
  [/\b(tj|trt|trf|tre|tjm)( ?[a-z]{2}\b| ?\d{1,2}\b)/g, "tribunal"],
  [/\b(tj|trt|trf|tre|tjm)s?\b/g, "tribunal"],
  // Sistema fora do ar: "o djen cai/caiu", "saiu do ar", "instável", "offline"
  [/\b(djen|cnj|sistema|site|captura|tribunal) (cai|caiu|cair|cairam|ficar fora|fica fora|sair do ar|sai do ar|saiu do ar)\b/g, "$1 foradoar"],
  [/\b(fora do ar|sai do ar|saiu do ar|instavel|instabilidade|offline)\b/g, "foradoar"],
  [/\b(todo mundo|o time todo|a equipe toda|o escritorio todo)\b/g, "equipe"],
  [/\b(a mais|extras?)\b/g, "adicional"],
];

/** Palavras sem peso na busca (já sem acento). */
const STOPWORDS = new Set((
  "a o as os um uma uns umas de da do das dos d e em no na nos nas num numa ao aos a para por pelo pela pelos pelas com sem " +
  "que se eu voce voces ele ela eles elas me te lhe nos vos meu minha meus minhas seu sua seus suas nosso nossa teu tua " +
  "isso isto esse essa esses essas este esta estes estas aquele aquela aquilo ja mais muito muita muitos muitas bem " +
  "como qual quais onde quando porque por que ou mas so tambem entao ai la aqui ate tipo coisa coisas algo alguma algum " +
  "tem ter tenho temos tinha ha existe existem e eh sao ser sera seria foi esta estou estao estava fica ficar " +
  "posso pode podem poderia consigo consegue conseguir da dar faz fazer faco preciso precisa precisar devo deve " +
  "gostaria queria quero quer saber sei sabe duvida duvidas pergunta perguntar sobre informacao informacoes " +
  "advogando sistema plataforma programa software voces ola oi favor agora hoje ainda sim nao vai vou ir fazem " +
  "certo cada todo toda todos todas tudo outro outra outros outras mesmo mesma alguem algum nenhum nenhuma " +
  "ne hein tal la pois assim depois antes durante desde qualquer quanto quantos quantas " +
  "exatamente afinal basicamente realmente"
).split(/\s+/));

// ---------------------------------------------------------------------------
// Radical (stemming leve para português)
// ---------------------------------------------------------------------------

// Inclui verbos conjugados ("cobram", "cobrou", "cobraram" → "cobr", como "cobrar"; "esqueci"/"esqueceu" → "esquec",
// como "esquecer"; "cancelei" → "cancel"). A ordem importa: o primeiro sufixo que casa é o que sai.
const SUFIXOS = [
  "amento", "imento", "mente", "acao", "icao", "aram", "eram", "iram", "ando", "endo", "indo", "ado", "ido", "ada", "ida",
  "ar", "er", "ir", "am", "em", "ou", "eu", "iu", "ei", "a", "o", "e",
];

/** Pretérito com troca de letra: "paguei" → "pag" (pagar), "fiquei" → "fic" (ficar). */
const PRETERITO_ESPECIAL: [RegExp, string][] = [[/guei$/, "g"], [/quei$/, "c"]];

/** Radical simples: tira plural e sufixos comuns (cancelar/cancelamento/cancelado → "cancel"). */
export function radical(palavra: string): string {
  let w = palavra;
  if (w.length <= 3 || /\d/.test(w)) return w;
  if (w.endsWith("coes")) w = `${w.slice(0, -4)}cao`;
  else if (w.endsWith("oes") || w.endsWith("aes")) w = `${w.slice(0, -3)}ao`;
  else if (w.endsWith("ais") && w.length > 4) w = `${w.slice(0, -3)}al`;
  else if (w.endsWith("eis") && w.length > 4) w = `${w.slice(0, -3)}el`;
  else if (w.endsWith("ns")) w = `${w.slice(0, -2)}m`;
  else if (/[rzs]es$/.test(w) && w.length >= 5) w = w.slice(0, -2);
  else if (w.endsWith("s") && !w.endsWith("ss") && w.length > 3) w = w.slice(0, -1);
  for (const [re, troca] of PRETERITO_ESPECIAL) {
    if (re.test(w) && w.length >= 6) return w.replace(re, troca);
  }
  // "esqueci", "recebi", "perdi" (1ª pessoa do pretérito) → como "esquecer", "receber", "perder"
  if (/[bcdfglmnprstv]i$/.test(w) && w.length >= 5) return w.slice(0, -1);
  for (const suf of SUFIXOS) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) {
      w = w.slice(0, -suf.length);
      // "rapidamente" → "rapida" → "rapid" (igual a "rapido")
      if (suf === "mente" && /[aoe]$/.test(w) && w.length >= 4) w = w.slice(0, -1);
      break;
    }
  }
  return w;
}

// ---------------------------------------------------------------------------
// Sinônimos do domínio (por radical). O primeiro de cada grupo é o termo comum.
// ---------------------------------------------------------------------------

const GRUPOS: string[][] = [
  ["cancelar", "cancelamento", "desistir", "desistencia", "encerrar", "encerramento", "rescindir", "rescisao", "descadastrar", "sair"],
  ["reembolso", "reembolsar", "estorno", "estornar", "extorno", "devolucao", "devolver", "ressarcimento", "ressarcir"],
  ["preco", "valor", "custo", "custar", "custa", "mensalidade", "plano", "tabela", "caro", "barato", "investimento"],
  ["teste", "testar", "gratis", "gratuito", "gratuita", "experimentar", "degustacao", "trial"],
  ["publicacao", "intimacao", "djen", "diario", "recorte", "comunicacao", "dje", "intimar"],
  ["prazo", "vencimento", "fatal", "deadline", "vencer"],
  ["pagamento", "pagar", "pago", "cartao", "pix", "boleto", "credito", "debito", "cobranca", "cobrar", "fatura"],
  ["assinatura", "assinar", "contratar", "contratacao", "adquirir", "comprar", "compra"],
  ["celular", "aplicativo", "android", "iphone", "ios", "smartphone", "mobile", "tablet"],
  ["notificacao", "push", "aviso", "alerta", "avisar", "notificar", "lembrete"],
  ["equipe", "usuario", "estagiario", "socio", "colaborador", "funcionario", "secretaria", "time", "membro"],
  // "dados" fica fora: aparece em exportar, apagar e migrar dados, não só em segurança.
  ["seguranca", "seguro", "lgpd", "sigilo", "sigiloso", "privacidade", "criptografia", "vazamento", "protecao"],
  ["ia", "inteligencia", "resumo", "resumir", "chatgpt", "gpt", "robo"],
  ["suporte", "ajuda", "atendimento", "contato", "falar", "email"],
  ["entrar", "acessar", "acesso", "senha", "logar"],
  ["cadastro", "cadastrar", "inscrever", "registrar", "registro", "criar", "comecar"],
  ["agenda", "calendario", "compromisso", "evento"],
  ["board", "kanban", "quadro", "tarefa"],
  ["financeiro", "honorario", "caixa", "receita", "despesa", "financa"],
  ["processo", "autos", "andamento", "movimentacao"],
  // "multa" fica fora: também é a multa por atraso do financeiro de honorários.
  ["fidelidade", "carencia", "permanencia", "vinculo", "compromisso"],
  ["adicional", "extra", "acrescentar", "incluir"],
];

const SINONIMO = new Map<string, string>();
for (const g of GRUPOS) {
  const comum = radical(g[0]);
  for (const w of g) {
    const r = radical(w);
    // A primeira ligação vence (ex.: "compromisso" fica na agenda; o grupo de fidelidade não a sobrescreve).
    if (!SINONIMO.has(r)) SINONIMO.set(r, comum);
  }
}

export type Termo = { palavra: string; r: string; c: string };

/** Palavras com peso: { palavra normalizada, radical, termo comum do grupo de sinônimos }. */
export function termos(texto: string): Termo[] {
  let t = normalizar(texto);
  for (const [re, troca] of EXPRESSOES) t = t.replace(re, troca);
  const out: Termo[] = [];
  for (const palavra of t.split(" ")) {
    if (!palavra || STOPWORDS.has(palavra)) continue;
    const r = radical(palavra);
    out.push({ palavra, r, c: SINONIMO.get(r) ?? r });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Distâncias
// ---------------------------------------------------------------------------

/** Distância de edição com transposição (Damerau, versão OSA), com corte em `max`. */
export function distancia(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let menor = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + custo);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      menor = Math.min(menor, d[i][j]);
    }
    if (menor > max) return max + 1;
  }
  return d[a.length][b.length];
}

function trigramas(s: string): Map<string, number> {
  const t = ` ${s} `;
  const m = new Map<string, number>();
  for (let i = 0; i < t.length - 2; i++) { const g = t.slice(i, i + 3); m.set(g, (m.get(g) ?? 0) + 1); }
  return m;
}

/** Semelhança de Dice entre os trigramas de letras de dois textos (0 a 1). */
export function semelhancaTrigramas(a: string, b: string): number {
  if (!a || !b) return 0;
  const ta = trigramas(a), tb = trigramas(b);
  let comum = 0, na = 0, nb = 0;
  for (const v of ta.values()) na += v;
  for (const v of tb.values()) nb += v;
  for (const [g, v] of ta) comum += Math.min(v, tb.get(g) ?? 0);
  return (2 * comum) / (na + nb);
}

// ---------------------------------------------------------------------------
// Índice e busca
// ---------------------------------------------------------------------------

type Doc = {
  item: ChatItem;
  tf: Map<string, number>;
  len: number;
  /** Formas da pergunta (pergunta + variações), só com as palavras de peso, para frase exata e trigramas. */
  formas: string[];
  /** Conjuntos de radicais de cada forma (frase exata com outra ordem). */
  conjuntos: Set<string>[];
  /** Pergunta e variações só normalizadas (com todas as palavras): frase idêntica. */
  completas: Set<string>;
};

export type Indice = {
  docs: Doc[];
  df: Map<string, number>;
  mediaLen: number;
  /** palavra normalizada do banco → radical (para corrigir erro de digitação). */
  vocabulario: Map<string, string>;
};

const limpo = (texto: string) => termos(texto).map((t) => t.palavra).join(" ");

export function criarIndice(itens: readonly ChatItem[]): Indice {
  const df = new Map<string, number>();
  const vocabulario = new Map<string, string>();
  const docs: Doc[] = itens.map((item) => {
    const textos = [item.pergunta, ...item.variacoes];
    const tf = new Map<string, number>();
    let len = 0;
    for (const texto of [...textos, ...(item.palavras ?? [])]) {
      for (const t of termos(texto)) {
        vocabulario.set(t.palavra, t.r);
        tf.set(t.r, (tf.get(t.r) ?? 0) + 1);
        if (t.c !== t.r) tf.set(t.c, (tf.get(t.c) ?? 0) + 1);
        len++;
      }
    }
    for (const k of tf.keys()) df.set(k, (df.get(k) ?? 0) + 1);
    const formas = textos.map(limpo).filter(Boolean);
    const conjuntos = textos.map((x) => new Set(termos(x).map((t) => t.r))).filter((s) => s.size > 0);
    const completas = new Set(textos.map(normalizar).filter(Boolean));
    return { item, tf, len, formas, conjuntos, completas };
  });
  const mediaLen = docs.reduce((s, d) => s + d.len, 0) / Math.max(1, docs.length);
  return { docs, df, mediaLen, vocabulario };
}

export type Confianca = "alta" | "media" | "baixa";
/** cobertura: parte da pergunta coberta (com sinônimos e correções); direta: parte coberta pela própria palavra (radical igual). */
export type Achado = { item: ChatItem; pontos: number; cobertura: number; direta?: number; maioria?: boolean };
export type ResultadoBusca = { melhor: Achado | null; alternativas: Achado[]; confianca: Confianca; corrigidas: string[] };

/** Limites de confiança (pontos de 0 a 1). Ver o comentário de `buscar`. */
export const LIMITES = { alta: 0.7, coberturaAlta: 0.6, media: 0.45, coberturaMinima: 0.4, coberturaMedia: 0.5, empate: 0.02 } as const;

const K1 = 1.2, B = 0.75;
const PESO_SINONIMO = 0.75, PESO_CORRIGIDA = 0.8;

function idf(ind: Indice, termo: string) {
  const n = ind.docs.length;
  const df = ind.df.get(termo) ?? 0;
  return Math.log(1 + (n - df + 0.5) / (df + 0.5));
}

function bm25(ind: Indice, d: Doc, termo: string) {
  const f = d.tf.get(termo) ?? 0;
  if (!f) return 0;
  return idf(ind, termo) * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.len) / ind.mediaLen)));
}

/** Corrige palavra com erro de digitação para a palavra mais próxima do banco (ou null). */
function corrigir(ind: Indice, palavra: string): string | null {
  // Palavras curtas não são corrigidas ("carro" não vira "caro").
  if (palavra.length < 5) return null;
  const max = palavra.length <= 7 ? 1 : 2;
  let melhor: { r: string; d: number } | null = null;
  for (const [w, r] of ind.vocabulario) {
    if (w.length < 5 || Math.abs(w.length - palavra.length) > max || (w[0] !== palavra[0] && palavra.length < 7)) continue;
    const d = distancia(palavra, w, max);
    if (d <= max && (!melhor || d < melhor.d)) melhor = { r, d };
  }
  return melhor?.r ?? null;
}

/**
 * Pontos de cada pergunta do banco (0 a 1):
 *   0,55 × cobertura (parte do que foi perguntado, pesada por IDF, que a pergunta do banco contém;
 *          sinônimo vale 75%, palavra corrigida 80%; palavra que não existe no banco pesa como a mais rara)
 * + 0,25 × maior semelhança de trigramas com a pergunta ou uma variação (pega erros de digitação)
 * + 0,20 × BM25 relativo ao melhor colocado (desempate por relevância)
 * Frase exata (mesmas palavras de peso de uma variação, em qualquer ordem) vale no mínimo 0,95.
 * Confiança: alta ≥ 0,70 (com cobertura ≥ 0,6); média ≥ 0,45 com cobertura ≥ 0,5 e pelo menos uma palavra da pergunta
 * presente como está (não só por sinônimo ou correção de digitação) e mais da metade das palavras da pergunta coberta;
 * fora disso é baixa (não responde).
 * Empate (2º colocado a menos de 0,02 do 1º) rebaixa "alta" para "média", para oferecer as opções.
 */
export function buscar(ind: Indice, consulta: string, maxAlternativas = 4): ResultadoBusca {
  const q = termos(consulta);
  const vazio: ResultadoBusca = { melhor: null, alternativas: [], confianca: "baixa", corrigidas: [] };
  if (!ind.docs.length) return vazio;
  const completa = normalizar(consulta);
  // Só palavras vazias ("o que vocês fazem?"): compara a frase inteira com as do banco (trigramas).
  // Idêntica ou quase (≥ 0,8) → alta; parecida (≥ 0,6) → média; senão, baixa.
  if (!q.length) {
    if (completa.length < 8) return vazio;
    const achados = ind.docs
      .map((d) => {
        let tri = 0;
        for (const f of d.completas) tri = Math.max(tri, f === completa ? 1 : semelhancaTrigramas(completa, f));
        return { item: d.item, pontos: tri, cobertura: tri };
      })
      .filter((a) => a.pontos >= 0.45)
      .sort((x, y) => y.pontos - x.pontos || (y.item.destaque ?? 0) - (x.item.destaque ?? 0));
    const [m, ...resto] = achados;
    if (!m || m.pontos < 0.6) return { ...vazio, alternativas: achados.slice(0, maxAlternativas) };
    return { melhor: m, alternativas: resto.slice(0, maxAlternativas), confianca: m.pontos >= 0.8 ? "alta" : "media", corrigidas: [] };
  }

  const corrigidas: string[] = [];
  const idfMax = Math.log(1 + (ind.docs.length - 0.5) / 0.5);
  // Cada termo da consulta: radical, termo comum e (se não existir no banco) a correção.
  const consultaTermos = q.map((t) => {
    const conhecido = ind.df.has(t.r) || ind.df.has(t.c);
    const corr = conhecido ? null : corrigir(ind, t.palavra);
    if (corr) corrigidas.push(t.palavra);
    const termoComum = corr ? (SINONIMO.get(corr) ?? corr) : t.c;
    // Peso = raridade (IDF) do termo que existe no banco; palavra que não existe pesa como a mais rara.
    const base = corr ?? (ind.df.has(t.r) ? t.r : ind.df.has(t.c) ? t.c : null);
    const peso = base ? idf(ind, base) : idfMax;
    return { ...t, corr, termoComum, peso: Math.max(peso, 0.2) };
  });
  const pesoTotal = consultaTermos.reduce((s, t) => s + t.peso, 0);
  const consultaLimpa = q.map((t) => t.palavra).join(" ");
  const conjuntoConsulta = new Set(q.map((t) => t.r));

  const brutos = ind.docs.map((d) => {
    let cobertos = 0, rel = 0, diretos = 0, quantos = 0;
    for (const t of consultaTermos) {
      if (t.corr && d.tf.has(t.corr)) { cobertos += t.peso * PESO_CORRIGIDA; rel += bm25(ind, d, t.corr) * PESO_CORRIGIDA; quantos++; }
      else if (d.tf.has(t.r)) { cobertos += t.peso; diretos += t.peso; rel += bm25(ind, d, t.r); quantos++; }
      else if (d.tf.has(t.termoComum)) { cobertos += t.peso * PESO_SINONIMO; rel += bm25(ind, d, t.termoComum) * PESO_SINONIMO; quantos++; }
    }
    // Mais da metade das palavras da pergunta aparece na do banco (uma palavra rara sozinha não basta para "média").
    const maioria = consultaTermos.length === 1 || quantos * 2 > consultaTermos.length;
    const cobertura = pesoTotal ? cobertos / pesoTotal : 0;
    const direta = pesoTotal ? diretos / pesoTotal : 0;
    const tri = d.formas.reduce((m, f) => Math.max(m, semelhancaTrigramas(consultaLimpa, f)), 0);
    // Idêntica (mesma frase) vale 1; mesmas palavras de peso em outra ordem, no mínimo 0,95 (e abaixo da idêntica).
    const identica = d.completas.has(completa);
    const exata = identica || d.conjuntos.some((s) => s.size === conjuntoConsulta.size && [...s].every((r) => conjuntoConsulta.has(r)));
    return { d, cobertura, direta, maioria, rel, tri, exata, identica };
  });
  const relMax = Math.max(...brutos.map((b) => b.rel), 0);
  const achados: Achado[] = brutos
    .map((b) => {
      let pontos = 0.55 * b.cobertura + 0.25 * b.tri + 0.2 * (relMax > 0 ? b.rel / relMax : 0);
      if (b.exata) pontos = Math.max(pontos, 0.95);
      pontos = b.identica ? 1 : Math.min(0.99, pontos);
      return { item: b.d.item, pontos, cobertura: b.exata ? 1 : b.cobertura, direta: b.exata ? 1 : b.direta, maioria: b.exata || b.maioria };
    })
    .filter((a) => a.pontos > 0)
    // Empate exato: a pergunta com mais destaque primeiro
    .sort((a, b) => b.pontos - a.pontos || (b.item.destaque ?? 0) - (a.item.destaque ?? 0));

  const melhor = achados[0];
  if (!melhor) return { ...vazio, corrigidas };
  let confianca: Confianca =
    melhor.cobertura < LIMITES.coberturaMinima ? "baixa"
      : melhor.pontos >= LIMITES.alta && melhor.cobertura >= LIMITES.coberturaAlta ? "alta"
        : melhor.pontos >= LIMITES.media && melhor.cobertura >= LIMITES.coberturaMedia && (melhor.direta ?? 0) > 0 && melhor.maioria !== false ? "media" : "baixa";
  const segundo = achados[1];
  if (confianca === "alta" && melhor.pontos < 0.95 && segundo && melhor.pontos - segundo.pontos < LIMITES.empate) confianca = "media";
  // Alternativas: só as que têm alguma relação com a pergunta
  const alternativas = achados.slice(1).filter((a) => a.cobertura > 0 || a.pontos >= 0.3).slice(0, maxAlternativas);
  return { melhor, alternativas, confianca, corrigidas };
}

// ---------------------------------------------------------------------------
// Intenções com tratamento próprio
// ---------------------------------------------------------------------------

export type Intencao = "saudacao" | "agradecimento" | "despedida" | "humano";

const SAUDACAO = /^(oi|ola|opa|eai|e ai|ei|hey|hi|hello|salve|bom dia|boa tarde|boa noite|tudo bem|tudo bom|tudo certo|como vai|alo)\b/;
const RESTO_SAUDACAO = /^(oi|ola|opa|eai|e ai|ei|hey|hi|hello|salve|bom dia|boa tarde|boa noite|tudo bem|tudo bom|tudo certo|como vai|como voce esta|alo|pessoal|gente|amigo|amiga|doutor|doutora|tudo|bem|bom|e|com|voce|voces|ai)\b\s*/;
const AGRADECIMENTO = /^(obrigad[oa]|muito|valeu|agradeco|grato|grata|show|perfeito|otimo|entendi|ok|okay|certo|beleza|tchau|tchauzinho|ate mais|ate logo|ate a proxima|ate breve|falou|flw|adeus|bye|top|massa|legal|pela ajuda|pela atencao|era isso|so isso|e isso|por enquanto|mesmo|demais|boa|bom|ajudou|me ajudou|tudo|bem|sim|e|por)\b\s*/;
const DESPEDIDA = /\b(tchau|tchauzinho|ate mais|ate logo|ate a proxima|ate breve|falou|flw|adeus|bye)\b/;
const HUMANO = /\b(humano|humana|atendente|pessoa (real|de verdade)|alguem (real|de verdade|da equipe)|falar com (alguem|uma pessoa|um atendente|a equipe|o suporte|um vendedor|um consultor|voces)|vendedor|consultor comercial|atendimento humano|ligar para voces|telefone de voces|numero de voces|whatsapp de voces|contato de voces)\b/;

/** Tira a saudação do começo ("oi, quanto custa?" → "quanto custa"). */
export function semSaudacao(texto: string): string {
  let t = normalizar(texto);
  for (let i = 0; i < 6; i++) {
    const novo = t.replace(RESTO_SAUDACAO, "");
    if (novo === t) break;
    t = novo;
  }
  return t.trim();
}

/** Saudação pura, agradecimento/despedida curta ou pedido para falar com uma pessoa. */
export function intencao(texto: string): Intencao | null {
  const n = normalizar(texto);
  if (!n) return null;
  if (HUMANO.test(n)) return "humano";
  if (SAUDACAO.test(n) && !semSaudacao(texto)) return "saudacao";
  if (AGRADECIMENTO.test(n)) {
    // Só agradecimento/despedida: depois de tirar essas palavras não sobra nada ("ok, e quanto custa?" não é).
    let t = n;
    for (let i = 0; i < 8; i++) { const novo = t.replace(AGRADECIMENTO, ""); if (novo === t) break; t = novo; }
    if (!t.trim()) return DESPEDIDA.test(n) ? "despedida" : "agradecimento";
  }
  return null;
}
