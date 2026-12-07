/**
 * "Explicar ao cliente" (feature 5.1): regras puras, sem banco, rede ou React.
 * A IA só SUGERE o texto; quem aprova é uma pessoa do escritório. Aqui ficam:
 *  - a limpeza do que a IA devolve (sem markdown, sem CPF/CNPJ/e-mail/telefone, sem nome de terceiros,
 *    sem frase que prometa resultado);
 *  - os alertas mostrados enquanto a pessoa edita (promessa de resultado, juridiquês, documentos);
 *  - o modelo usado quando a IA está desligada, sem orçamento ou falhou (fallback manual);
 *  - a montagem final (saudação + corpo + fecho) e a mensagem do WhatsApp.
 * Sem imports: roda em componentes cliente e em tests/explicar-cliente.test.ts.
 */

/** Limites do texto aprovado (o banco também confere: 1 a 2000 caracteres). */
export const EXPLICACAO_MAX = 1500;
export const EXPLICACAO_MIN = 20;

/** Minúsculas e sem acento. */
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ---------------- Dados pessoais e de terceiros ---------------- */

const CPF = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const CNPJ = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g;
const EMAIL = /\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g;
const TELEFONE = /(?:\+?55\s?)?\(?\b\d{2}\)?\s?9?\d{4}-?\d{4}\b/g;
const OAB = /\bOAB\s*\/?\s*[A-Z]{2}\s*(n[ºo°.]?\s*)?[\d.]{3,9}\b/gi;

/** Troca CPF, CNPJ, e-mail, telefone e número de OAB por marcas neutras (vale para o que vai à IA e o que volta). */
export function mascararDocumentos(s: string): string {
  return String(s ?? "")
    .replace(CNPJ, "[CNPJ]")
    .replace(CPF, "[CPF]")
    .replace(EMAIL, "[e-mail]")
    .replace(OAB, "[OAB]")
    .replace(TELEFONE, (m) => (m.replace(/\D/g, "").length >= 10 ? "[telefone]" : m));
}

/**
 * Troca os nomes de outras pessoas do processo (partes contrárias, terceiros) por "a outra parte".
 * Compara sem acento e sem diferença de maiúsculas; ignora nomes curtos (menos de 2 palavras ou 6 letras)
 * para não apagar palavras comuns.
 */
export function semNomesDeTerceiros(texto: string, nomes: (string | null | undefined)[], cliente?: string | null): string {
  // NFC: o "espelho" sem acento precisa ter o mesmo tamanho do texto para os índices baterem
  let out = String(texto ?? "").normalize("NFC");
  const nc = cliente ? norm(cliente).trim() : "";
  const lista = [...new Set(nomes.map((n) => String(n ?? "").replace(/\s+/g, " ").trim()).filter(Boolean))]
    .filter((n) => n.split(" ").length >= 2 && n.length >= 6 && (!nc || norm(n) !== nc))
    .sort((a, b) => b.length - a.length);
  for (const nome of lista) {
    // casa ignorando acento: monta a regex sobre a forma sem acento e aplica num espelho do texto
    const alvo = norm(nome).split(" ").map(esc).join("\\s+");
    const re = new RegExp(`(^|[^\\p{L}])(${alvo})(?=$|[^\\p{L}])`, "giu");
    const espelho = norm(out);
    let res = "", ultimo = 0, m: RegExpExecArray | null;
    while ((m = re.exec(espelho))) {
      const ini = m.index + m[1].length, fim = ini + m[2].length;
      res += out.slice(ultimo, ini) + "a outra parte";
      ultimo = fim;
    }
    if (ultimo) out = res + out.slice(ultimo);
  }
  return out;
}

/* ---------------- Promessa de resultado e juridiquês ---------------- */

const PROMESSA: RegExp[] = [
  /\b(com|tenho|temos) (toda )?(certeza|seguranca)\b/,
  /\bcerteza (de|que)\b/,
  /\b(garant(o|imos|ido|ida|ia|ir|e)|asseguro|asseguramos)\b/,
  /\b(vamos|vai|iremos|voce vai|o senhor vai|a senhora vai) (ganhar|vencer|receber com certeza)\b/,
  /\b(ganho|vitoria) (certo|certa|garantid[oa])\b/,
  /\bsem (nenhuma )?duvida\b/,
  /\b100 ?%/,
  /\b(com certeza|certamente) (vai|vamos|sera|ira)\b/,
  /\bja (esta|estamos) ganh[oa]\b/,
];

/** O texto parece prometer resultado? (para avisar quem aprova e para limpar a sugestão da IA) */
export function prometeResultado(texto: string): boolean {
  const n = norm(texto);
  return PROMESSA.some((r) => r.test(n));
}

/** Termos difíceis para quem não é da área, com sugestão de troca. */
export const JURIDIQUES: [RegExp, string, string][] = [
  [/\bintimad[oa]s?\b|\bintimacao\b/, "intimação", "aviso oficial"],
  [/\bautos\b/, "autos", "processo"],
  [/\bpeticao\b|\bpeticionar\b/, "petição", "pedido ao juiz"],
  [/\bcontrarrazoes\b/, "contrarrazões", "resposta ao recurso"],
  [/\btransito em julgado\b|\btransitou em julgado\b/, "trânsito em julgado", "decisão definitiva"],
  [/\bsucumbencia\b/, "sucumbência", "custos de quem perde"],
  [/\bexordial\b|\bpeca vestibular\b/, "exordial", "pedido inicial"],
  [/\bdata venia\b|\bex officio\b|\bin casu\b|\bad hoc\b/, "expressões em latim", "português simples"],
  [/\bdespacho\b/, "despacho", "decisão simples do juiz"],
  [/\bliminar\b/, "liminar", "decisão urgente e provisória"],
  [/\bagravo\b/, "agravo", "recurso"],
  [/\bembargos\b/, "embargos", "pedido de revisão"],
  [/\bpreclus/, "preclusão", "perda do prazo"],
  [/\blide\b/, "lide", "disputa"],
  [/\bjuizo\b/, "juízo", "juiz"],
  [/\bcitacao\b|\bcitad[oa]\b/, "citação", "aviso de que o processo começou"],
];

export type AlertaTexto = { tipo: "promessa" | "dado" | "juridiques" | "curto" | "longo"; texto: string };

/** Alertas para quem vai aprovar (não bloqueiam: quem decide é a pessoa). */
export function alertasDoTexto(texto: string): AlertaTexto[] {
  const t = String(texto ?? "");
  const out: AlertaTexto[] = [];
  if (prometeResultado(t)) out.push({ tipo: "promessa", texto: "O texto parece prometer resultado. Troque por algo como \"vamos acompanhar\" ou \"vamos tomar as providências\"." });
  if (mascararDocumentos(t) !== t) out.push({ tipo: "dado", texto: "O texto tem CPF, CNPJ, e-mail, telefone ou número de OAB. Confira se isso precisa ir ao cliente." });
  const n = norm(t);
  const termos = JURIDIQUES.filter(([re]) => re.test(n)).slice(0, 3);
  if (termos.length) out.push({ tipo: "juridiques", texto: `Palavras difíceis: ${termos.map(([, termo, troca]) => `"${termo}" (tente "${troca}")`).join(", ")}.` });
  const tam = t.trim().length;
  if (tam > 0 && tam < EXPLICACAO_MIN) out.push({ tipo: "curto", texto: "O texto está muito curto para o cliente entender." });
  if (tam > EXPLICACAO_MAX) out.push({ tipo: "longo", texto: `O texto passou de ${EXPLICACAO_MAX} caracteres. Mensagens curtas são mais lidas.` });
  return out;
}

/* ---------------- Limpeza da sugestão da IA ---------------- */

/** Tira markdown, aspas de abertura, links e espaços repetidos; mantém quebras de parágrafo. */
export function semMarkdown(s: string): string {
  return String(s ?? "")
    .replace(/\r/g, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(^|\s)[*_](\S[^*_]*?)[*_](?=\s|$|[.,;:!?])/g, "$1$2")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^["'“”\s]+|["'“”\s]+$/g, "")
    .trim();
}

/** Remove as frases que prometem resultado (a pessoa ainda revisa tudo). */
export function semPromessas(s: string): string {
  const paragrafos = String(s ?? "").split(/\n{2,}/);
  return paragrafos
    .map((p) => (p.match(/[^.!?]+[.!?]*\s*/g) ?? [p]).filter((f) => !prometeResultado(f)).join("").trim())
    .filter(Boolean)
    .join("\n\n");
}

/** Corta no fim de uma frase (ou palavra) sem passar do limite. */
export function cortarTexto(s: string, max: number): string {
  const t = String(s ?? "").trim();
  if (t.length <= max) return t;
  const corte = t.slice(0, max);
  const fim = Math.max(corte.lastIndexOf(". "), corte.lastIndexOf("! "), corte.lastIndexOf("? "), corte.lastIndexOf(".\n"));
  if (fim >= max * 0.3) return corte.slice(0, fim + 1).trim();
  const esp = corte.lastIndexOf(" ");
  return `${corte.slice(0, esp > max * 0.5 ? esp : max).replace(/[\s,;:.\-–—]+$/, "")}…`;
}

export type RespostaIA = { o_que_aconteceu?: unknown; proximo_passo?: unknown };

/**
 * Sugestão da IA → corpo do texto (sem saudação nem fecho), limpo. null se não der para usar
 * (vazio, curto demais ou sem nada depois da limpeza): aí a tela usa o modelo manual.
 */
export function limparSugestao(r: RespostaIA | null | undefined, ctx: { terceiros?: (string | null | undefined)[]; cliente?: string | null } = {}): string | null {
  if (!r || typeof r !== "object") return null;
  const parte = (v: unknown, max: number) => {
    if (typeof v !== "string") return "";
    let s = semMarkdown(v);
    s = mascararDocumentos(s);
    s = semNomesDeTerceiros(s, ctx.terceiros ?? [], ctx.cliente);
    s = semPromessas(s);
    return cortarTexto(s.replace(/\n+/g, " "), max);
  };
  const a = parte(r.o_que_aconteceu, 600);
  const b = parte(r.proximo_passo, 400);
  const corpo = [a, b].filter(Boolean).join("\n\n");
  return corpo.length >= EXPLICACAO_MIN ? corpo : null;
}

/* ---------------- Montagem e modelo manual ---------------- */

/** Primeiro nome, com só a primeira letra maiúscula ("MARIA DA SILVA" → "Maria"). */
export function primeiroNome(nome: string | null | undefined): string {
  const p = String(nome ?? "").trim().split(/\s+/)[0] ?? "";
  if (!p || /\d/.test(p) || p.length < 2) return "";
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

export const FECHO_PADRAO = "Qualquer dúvida, é só responder esta mensagem.";

/** Saudação + corpo + fecho. */
export function montarExplicacao(corpo: string, cliente?: string | null, fecho: string = FECHO_PADRAO): string {
  const nome = primeiroNome(cliente);
  return [`Olá${nome ? `, ${nome}` : ""}.`, corpo.trim(), fecho].filter(Boolean).join("\n\n");
}

/**
 * Modelo para a pessoa completar quando não há sugestão da IA (IA desligada, sem orçamento ou com erro).
 * Usa só dados que o escritório já tem, sem jargão, e deixa claro onde completar.
 */
export function modeloExplicacao(d: { numero?: string | null; oQue?: string | null; data?: string | null; temPrazo?: boolean }): string {
  const numero = d.numero ? ` (nº ${d.numero})` : "";
  const quando = d.data && /^\d{4}-\d{2}-\d{2}/.test(d.data) ? ` em ${d.data.slice(0, 10).split("-").reverse().join("/")}` : "";
  const oQue = d.oQue && d.oQue.trim() ? cortarTexto(semMarkdown(d.oQue), 200).replace(/[.!?…]+$/, "") : "";
  const a = oQue
    ? `Houve uma novidade no seu processo${numero}${quando}: ${oQue.charAt(0).toLowerCase()}${oQue.slice(1)}.`
    : `Houve uma novidade no seu processo${numero}${quando}.`;
  const b = d.temPrazo
    ? "Isso abre um prazo para o escritório agir. Já estamos cuidando e te avisamos quando a próxima etapa for feita."
    : "Por enquanto, você não precisa fazer nada. Vamos acompanhar e te avisamos sobre a próxima etapa.";
  return `${a}\n\n${b}`;
}

/** Telefone para o wa.me (55 + DDD + número) ou null. */
export function telefoneWhatsApp(phone: string | null | undefined): string | null {
  let d = String(phone ?? "").replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return /^55\d{10,11}$/.test(d) ? d : null;
}

/** Texto final válido para aprovar: tamanho entre o mínimo e o máximo, depois de tirar espaços das pontas. */
export function textoAprovavel(s: string): { ok: true; texto: string } | { ok: false; erro: string } {
  const t = String(s ?? "").replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").trim();
  if (t.length < EXPLICACAO_MIN) return { ok: false, erro: "Escreva um texto um pouco maior para o cliente entender." };
  if (t.length > EXPLICACAO_MAX) return { ok: false, erro: `O texto passou de ${EXPLICACAO_MAX} caracteres. Encurte antes de aprovar.` };
  return { ok: true, texto: t };
}

/* ---------------- Contato e consentimento ---------------- */

export type CanalEnvio = "whatsapp" | "email" | "copiado";

export type ContatoExplicacao = {
  /** Há cliente ligado (pelo processo). */
  temCliente: boolean;
  /** A pessoa vê o cadastro do cliente (cliente.ver). */
  verCliente: boolean;
  clienteId: string | null;
  clienteNome: string | null;
  /** Telefone já no formato wa.me, só quando o canal está liberado. */
  whatsapp: string | null;
  /** E-mail, só quando o canal está liberado. */
  email: string | null;
  /** O cliente pediu para não ser contatado (preferred_channel = "nenhum"). */
  naoContatar: boolean;
  whatsappBloqueado: boolean;
  emailBloqueado: boolean;
};

/** Frase curta explicando por que um canal não aparece (para a tela). */
export function motivoSemCanal(c: ContatoExplicacao): string | null {
  if (!c.temCliente) return "Não há cliente ligado ao processo. Você pode copiar o texto e enviar por onde preferir.";
  if (!c.verCliente) return "Sua função não vê os dados dos clientes. Copie o texto ou peça a um(a) sócio(a) para enviar.";
  if (c.naoContatar) return "O cliente pediu para não ser contatado. Confira a aba Privacidade do cliente antes de enviar por qualquer canal.";
  if (!c.whatsapp && !c.email) {
    if (c.whatsappBloqueado && c.emailBloqueado) return "O cliente bloqueou o WhatsApp e o e-mail (LGPD).";
    if (c.whatsappBloqueado) return "O cliente bloqueou o contato por WhatsApp (LGPD) e não tem e-mail liberado.";
    return "O cliente não tem celular nem e-mail cadastrado. Copie o texto ou complete o cadastro.";
  }
  if (c.whatsappBloqueado) return "O cliente bloqueou o contato por WhatsApp (LGPD).";
  return null;
}
