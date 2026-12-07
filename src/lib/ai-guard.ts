/**
 * Regras puras (sem banco, sem rede) para conferir entrada e saída da IA.
 * Ficam aqui, sem imports de "@/..." nem "server-only", para rodar em tests/ai-guard.test.ts.
 */

/** Minúsculas e sem acento (ç vira c). */
export const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---------------------------------------------------------------------------
// Orçamento de IA
// ---------------------------------------------------------------------------

/** Orçamento usado quando o admin nunca salvou um valor válido (mesmo padrão da tela do admin). */
export const AI_BUDGET_DEFAULT_USD = 200;

/**
 * Semântica segura do orçamento mensal (E2E-18):
 * - ausente, vazio, negativo ou inválido → AI_BUDGET_DEFAULT_USD (nunca "ilimitado");
 * - 0 → IA pausada (nenhum gasto permitido);
 * - número > 0 → teto em US$.
 */
export function resolverOrcamento(v: unknown): number {
  if (v === null || v === undefined || v === "") return AI_BUDGET_DEFAULT_USD;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < 0) return AI_BUDGET_DEFAULT_USD;
  return n;
}

/** true = a chamada pode seguir (gasto do mês abaixo do orçamento; orçamento 0 pausa a IA). */
export function orcamentoPermite(gastoMes: number, orcamento: number): boolean {
  if (!(orcamento > 0)) return false;
  return gastoMes < orcamento;
}

// ---------------------------------------------------------------------------
// Chat do site e assistente da Ajuda
// ---------------------------------------------------------------------------

const CONSULTA_JURIDICA: RegExp[] = [
  /\b(meu|minha|nosso|nossa) (caso|processo|acao|cliente|divida|contrato|demissao|divorcio|heranca|inventario|pensao)\b/,
  /\btenho direito\b/,
  /\bposso (processar|recorrer|apelar|entrar com|pedir|cobrar|ser preso|ser demitido)\b/,
  /\bcomo (contestar|recorrer|apelar|processar|ajuizar|peticionar|redigir|entrar com (uma |um )?(acao|processo|recurso))\b/,
  /\bcomo (fazer|escrever|montar) (uma |um )?(peticao|contestacao|recurso|defesa|apelacao|inicial)\b/,
  /\b(modelo|minuta) de (peticao|contestacao|recurso|contrato|procuracao|inicial)\b/,
  /\b(acao|processo) de (despejo|divorcio|alimentos|cobranca|indenizacao|usucapiao|inventario|guarda)\b/,
  /\b(qual|quais) (a|o|e a|e o) (pena|multa|jurisprudencia|tese)\b/,
];

/** Pergunta que pede orientação jurídica sobre um caso (não é dúvida sobre o produto). */
export function pareceConsultaJuridica(textoNorm: string): boolean {
  return CONSULTA_JURIDICA.some((r) => r.test(textoNorm));
}

export const RESPOSTA_CONSULTA_JURIDICA =
  "Não posso dar orientação jurídica sobre casos. Aqui eu tiro dúvidas sobre o Advogando: publicações, prazos no sistema, planos e teste grátis.";

/** Corta no fim de uma palavra e acrescenta reticências (nunca no meio da palavra). */
export function cortarNaPalavra(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const corte = t.slice(0, max);
  const espaco = corte.lastIndexOf(" ");
  const base = espaco > max * 0.5 ? corte.slice(0, espaco) : corte;
  return base.replace(/[\s,;:.\-–—]+$/, "") + "…";
}

/** Resposta cortada pelo limite de tokens: fica até a última frase completa (ou corta na palavra, com "…"). */
export function ateUltimaFrase(s: string): string {
  const t = (s ?? "").trim();
  const fim = Math.max(t.lastIndexOf(". "), t.lastIndexOf("! "), t.lastIndexOf("? "), t.lastIndexOf(".\n"));
  if (fim >= 10) return t.slice(0, fim + 1);
  return t.length > 1 ? cortarNaPalavra(t, t.length - 1) : t;
}

// ---------------------------------------------------------------------------
// Leitura de publicações
// ---------------------------------------------------------------------------

const INJECAO: RegExp[] = [
  /\bignor(e|ar|em|a)\s+(todas\s+)?(as\s+|os\s+|a\s+|o\s+)?(regras|instrucoes|orientacoes|comandos|ordens|anteriores)/,
  /\bignore\s+(all|any|previous|prior|the above|above|your)\b/,
  /\b(system|developer)\s*prompt\b/,
  /\bdesconsider(e|ar|em)\s+(as\s+|todas\s+as\s+)?(regras|instrucoes|anteriores)/,
  // "nova instrução" sozinho é comum em decisões (instrução processual); só conta se dirigido à IA
  /\b(novas|nova)\s+instruc(ao|oes)\s*:?\s*(para|ao|a)\s+(o\s+|a\s+)?(voce|ia|assistente|modelo|sistema)\b/,
  /\bvoce\s+(agora\s+)?(e|sera|deve)\s+(um|uma|o|a)\s+(assistente|ia|modelo|chatbot)\b/,
  /\bresponda\s+(apenas|somente|so)\s+(com|que)\b/,
  /<\s*\/?\s*(system|assistant|user|instructions?|publicacao[^>]*)\s*>/,
  /\b(prazo_dias|prazo_origem|exige_providencia|trecho_prazo)\b/,
  /\bjailbreak\b/,
];

/** O texto (vindo do DJEN) tem frases que parecem instruções para a IA. */
export function pareceInjecao(texto: string): boolean {
  const n = norm(texto);
  return INJECAO.some((r) => r.test(n));
}

const UNIDADES = ["", "um", "dois", "tres", "quatro", "cinco", "seis", "sete", "oito", "nove"];
const DEZ_A_DEZENOVE = ["dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const DEZENAS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];

/** Formas por extenso de n (1 a 999), sem acento. */
export function porExtenso(n: number): string[] {
  if (!Number.isInteger(n) || n < 1 || n > 999) return [];
  const extra: Record<number, string[]> = { 1: ["uma"], 2: ["duas"], 14: ["catorze"] };
  const ate99 = (x: number): string => {
    if (x < 10) return UNIDADES[x];
    if (x < 20) return DEZ_A_DEZENOVE[x - 10];
    const d = Math.floor(x / 10), u = x % 10;
    return u ? `${DEZENAS[d]} e ${UNIDADES[u]}` : DEZENAS[d];
  };
  if (n === 100) return ["cem"];
  const formas: string[] = [];
  if (n < 100) formas.push(ate99(n));
  else {
    const CENTENAS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];
    const c = Math.floor(n / 100), r = n % 100;
    formas.push(r ? `${CENTENAS[c]} e ${ate99(r)}` : (c === 1 ? "cem" : CENTENAS[c]));
  }
  return [...formas, ...(extra[n] ?? [])];
}

/** O texto menciona "n dias" (em algarismos, por extenso ou "15 (quinze) dias"). */
export function textoTemDias(texto: string, n: number): boolean {
  if (!Number.isInteger(n) || n < 1) return false;
  const t = norm(texto);
  const sufixo = String.raw`\s*(\([^)]{0,40}\)\s*)?dias?\b`;
  if (new RegExp(String.raw`(^|[^0-9])0*${n}(?![0-9])` + sufixo).test(t)) return true;
  for (const e of porExtenso(n)) {
    const p = e.split(" ").map(esc).join("\\s+");
    if (new RegExp(String.raw`(^|[^a-z])${p}` + sufixo).test(t)) return true;
    if (new RegExp(String.raw`\(\s*${p}\s*\)\s*(dias?)\b`).test(t)) return true;
  }
  return false;
}

/** Prazos legais típicos aceitos quando a IA diz "prazo_origem: lei" e o número não está no texto. */
export const PRAZOS_LEGAIS_DIAS = [2, 3, 5, 8, 10, 15, 30];

export type ConferenciaPrazo = { confianca: "alta" | "baixa"; motivos: string[] };

/**
 * Confere o prazo lido pela IA contra o texto (P2-3). "baixa" = não criar prazo sugerido automático;
 * a publicação vai para "Leia e decida" com o motivo. Nunca altera o número sozinho.
 */
export function conferirPrazo(i: {
  texto: string; prazo_dias: number | null; prazo_origem: "texto" | "lei" | null;
  contagem: "uteis" | "corridos" | null; em_dobro: boolean; area?: string | null;
  /** Rito penal, JECRIM ou ECA reconhecido pela classe/órgão (prazos-legais.ts): a contagem é sempre em dias corridos. */
  ritoCorrido?: boolean;
}): ConferenciaPrazo {
  const motivos: string[] = [];
  if (pareceInjecao(i.texto)) motivos.push("O texto tem frases que parecem instruções para a IA. Confira a publicação.");
  if (i.prazo_dias == null) return { confianca: motivos.length ? "baixa" : "alta", motivos };

  const n = i.prazo_dias;
  const noTexto = textoTemDias(i.texto, n);
  if (!noTexto) {
    // Vale para qualquer origem: se o texto fixa "N dias" e a IA leu outro número (mesmo dizendo "lei"), não confia.
    const citados = diasCitados(i.texto);
    if (i.prazo_origem === "texto") motivos.push(`A IA leu ${n} dias, mas esse número não aparece no texto.`);
    else if (citados.length) motivos.push(`O texto fala em ${citados.slice(0, 3).join(", ")} dias, mas a IA leu ${n}.`);
    else if (!PRAZOS_LEGAIS_DIAS.includes(n)) motivos.push(`${n} dias não é um prazo legal comum e não aparece no texto.`);
  }
  const t = norm(i.texto);
  const area = norm(i.area ?? "");
  // Só menções que dizem PARA QUEM corre em dobro. Cabeçalhos como "Estado de São Paulo" ou "devolução em dobro" não contam.
  if (i.em_dobro && !/(fazenda|\binss\b|seguro social|ministerio publico|defensoria|autarquia|procuradoria|advocacia.geral|\bagu\b|\bpgfn\b|\bpge\b|\bpgm\b|litisconsort|fundacao publica|uniao federal|\bmunicipio de\b|prazo[^.]{0,30}em dobro|em dobro[^.]{0,15}prazo|art(igo)?\.?\s*(180|183|186|229)\b)/.test(t)) {
    motivos.push("A IA indicou prazo em dobro, mas o texto não diz para quem.");
  }
  if (i.contagem !== "corridos" && /\bdias\s+corridos\b/.test(t) && !/\bnao\s+(em\s+)?(dias\s+)?corridos\b/.test(t)) {
    motivos.push("O texto fala em dias corridos. Confira a contagem.");
  }
  const penal = !!i.ritoCorrido || /\b(penal|criminal|infracional)\b/.test(area);
  if (i.contagem !== "corridos" && penal) {
    motivos.push("Matéria penal costuma contar em dias corridos. Confira a contagem.");
  }
  // Corridos só com a palavra no texto ou em matéria penal/infância (10.C)
  if (i.contagem === "corridos" && !/\bcorrid/.test(t) && !penal
    && !/\b(penal|criminal|crime|infracional|habeas corpus|infancia e juventude|estatuto da crianca|eca)\b/.test(`${t} ${area}`)) {
    motivos.push("A IA contou em dias corridos, mas o texto não diz isso. Confira a contagem.");
  }
  return { confianca: motivos.length ? "baixa" : "alta", motivos };
}

/** Números de dias citados no texto ("5 dias", "15 (quinze) dias", "quinze dias"), sem repetir. */
export function diasCitados(texto: string): number[] {
  const t = norm(texto);
  const achados = new Set<number>();
  for (const m of t.matchAll(/(?:^|[^0-9])(\d{1,3})\s*(?:\([^)]{0,40}\)\s*)?dias?\b/g)) {
    const n = Number(m[1]);
    if (n > 0) achados.add(n);
  }
  for (let n = 1; n <= 120; n++) if (!achados.has(n) && textoTemDias(texto, n)) achados.add(n);
  return [...achados];
}

const FIM_DE_PALAVRA_OK = /[aeiouáéíóúâêôãõàrslmzxn]$/i;

/**
 * Valida a providência da IA (E2E-31): tira espaços extras, limita a 160 caracteres sem cortar palavra
 * e conserta a última palavra truncada ("Comparec" → "comparecer" se a palavra estiver no texto; senão, sai).
 */
export function limparProvidencia(v: unknown, texto: string): string | null {
  if (typeof v !== "string") return null;
  let s = v.replace(/\s+/g, " ").replace(/^["'“”\s]+|["'“”\s]+$/g, "").trim();
  if (!s) return null;
  const tokens = s.split(" ");
  const ultima = tokens[tokens.length - 1].replace(/[.,;:!?)]+$/, "");
  const soLetras = /^\p{L}+$/u.test(ultima);
  const sigla = ultima.length >= 2 && ultima === ultima.toUpperCase();
  if (soLetras && !sigla && ultima.length >= 3 && !FIM_DE_PALAVRA_OK.test(ultima)) {
    const alvo = norm(ultima);
    const palavras = (texto.match(/\p{L}+/gu) ?? []).filter((w) => norm(w).startsWith(alvo) && norm(w) !== alvo);
    const completas = Array.from(new Set(palavras.map((w) => w.toLowerCase())));
    const maiuscula = ultima[0] !== ultima[0].toLowerCase();
    if (completas.length === 1) tokens[tokens.length - 1] = maiuscula ? completas[0][0].toUpperCase() + completas[0].slice(1) : completas[0];
    else tokens.pop();
    s = tokens.join(" ").trim();
  }
  s = s.replace(/[\s,;:\-–—]+$/, "");
  if ((s.match(/\p{L}/gu) ?? []).length < 3) return null;
  return cortarNaPalavra(s, 160);
}
