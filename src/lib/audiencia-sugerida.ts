/**
 * Audiência detectada numa publicação vira "compromisso sugerido" na Agenda (item 3.1).
 * Regras puras (sem banco, sem rede): conferem o que a IA leu contra o texto, extraem a audiência do texto
 * quando a leitura não trouxe (publicações antigas, pauta lida pelas regras) e montam a sugestão.
 * A IA só sugere; quem põe na agenda é uma pessoa ("Confirmar na agenda"). Testado em tests/audiencia-sugerida.test.ts.
 */
import { datasNoTexto } from "@/lib/prazos";
import { normalizarNomes } from "@/lib/text";
import { compromissoJaPassou } from "@/lib/djen-triagem";

export type Modalidade = "presencial" | "virtual" | "hibrida";
export const MODALIDADE_ROTULO: Record<Modalidade, string> = { presencial: "Presencial", virtual: "Virtual (por vídeo)", hibrida: "Híbrida" };
export const isModalidade = (v: unknown): v is Modalidade => v === "presencial" || v === "virtual" || v === "hibrida";

/** Audiência como a leitura (IA ou regras) devolve. */
export type AudienciaLida = {
  data: string;            // AAAA-MM-DD
  hora: string | null;     // HH:mm
  tipo: string;            // "Audiência de conciliação", "Sessão de julgamento"…
  modalidade: Modalidade | null;
  link: string | null;     // sala virtual (só http/https, copiado do texto)
  local: string | null;
  cancelada: boolean;
};

/** Sugestão pronta para gravar em audiencias_sugeridas. */
export type SugestaoAudiencia = AudienciaLida & {
  chave: string;
  partes: string[];
  trecho: string | null;
  origem: "ia" | "texto";
};

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Normaliza sem mudar o tamanho (cada caractere vira um): minúsculas e sem acento. As posições batem com o
 * texto original, para recortar o trecho certo.
 */
export function normMesmoTamanho(s: string): string {
  let out = "";
  for (const ch of s) {
    const base = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    // Caractere fora do BMP ocupa 2 posições: mantém as 2
    out += ch.length === 2 ? "  " : (base.charAt(0) || " ");
  }
  return out;
}

const curto = (v: unknown, max: number) => {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length <= max ? t : `${t.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
};

/** "14h", "14h30", "14:30", "14 horas", "14h00min" (sem pegar "10 habitantes" nem datas). */
const HORA_RE = /(?<![\d/.:])(\d{1,2})\s*(?:h(?:rs?)?|:|horas?)\s*(\d{2})?\s*(?:min(?:utos)?)?(?![\da-z/])/g;

/** Horários citados no texto, em HH:mm ("14h", "14h30", "14:30", "às 9 horas", "14h00min"). */
export function horasNoTexto(texto: string): string[] {
  const t = normMesmoTamanho(texto);
  const out = new Set<string>();
  const add = (h: number, m: number) => { if (h >= 0 && h <= 23 && m >= 0 && m <= 59) out.add(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`); };
  for (const m of t.matchAll(HORA_RE)) {
    // "10:30" exige minutos; "10h" e "10 horas" não
    if (m[0].includes(":") && !m[2]) continue;
    add(Number(m[1]), Number(m[2] ?? 0));
  }
  return [...out];
}

/** Primeiro link http(s) do texto (sem a pontuação do fim), dando preferência a salas de vídeo. */
export function linkNoTexto(texto: string): string | null {
  const links = [...String(texto ?? "").matchAll(/https?:\/\/[^\s<>"')\]]+/gi)].map((m) => m[0].replace(/[.,;:!?]+$/, ""));
  if (!links.length) return null;
  const sala = links.find((l) => /zoom\.us|teams\.microsoft|teams\.live|meet\.google|webex|whereby|jitsi|cisco|videoconf|sala|audiencia|balcao/i.test(l));
  return sala ?? null;
}

/** Presencial, virtual ou híbrida pelo texto (null quando o texto não diz). */
export function modalidadeNoTexto(texto: string): Modalidade | null {
  const t = normMesmoTamanho(texto);
  if (/\b(hibrid[ao]|semipresencial|telepresencial ou presencial|presencial ou (por )?video)/.test(t)) return "hibrida";
  const virtual = /\b(videoconferencia|video conferencia|virtual|telepresencial|por video|zoom|microsoft teams|google meet|webex|sala de reuniao virtual|plataforma digital)\b/.test(t);
  const presencial = /\b(presencial|presencialmente|comparecer (a|ao|na|no) (sala|forum|sede)|na sala de audiencias? d[aoe])\b/.test(t);
  if (virtual && presencial) return "hibrida";
  if (virtual) return "virtual";
  if (presencial) return "presencial";
  return null;
}

/**
 * Intimações que trazem só o MOVIMENTO/EVENTO do processo, com a data em que ele foi lançado. Essa data nunca é a
 * da audiência (a da audiência, quando vem, está na descrição: "SESSÃO VIRTUAL DE 01/02/2027 00:00").
 *  - Projudi: "Intimação referente ao movimento (seq. 132) AUDIÊNCIA DE INSTRUÇÃO E JULGAMENTO DESIGNADA (27/11/2026).
 *    Acesse o sistema Projudi…" (data entre parênteses no fim);
 *  - eproc: "O ato refere-se ao seguinte evento: Evento 4 - 30/11/2026 - Audiência de conciliação designada".
 * Devolve a data do lançamento, o sistema e a posição da data no texto.
 */
const FORMATOS_MOVIMENTO: { sistema: string; re: RegExp; comParenteses: boolean }[] = [
  { sistema: "Projudi", comParenteses: true,
    re: /intimacao referente ao movimento \(seq\.\s*\d+\)[\s\S]{0,600}?\((\d{2})\/(\d{2})\/(\d{4})\)\s*\.?\s*acesse o sistema projudi/ },
  { sistema: "eproc", comParenteses: false,
    re: /o ato refere-se ao seguinte evento:\s*evento\s+\d+\s*-\s*(\d{2})\/(\d{2})\/(\d{4})\s*-/ },
];
export function dataDoMovimento(texto: string | null | undefined): { iso: string; br: string; ini: number; fim: number; sistema: string } | null {
  const tn = normMesmoTamanho(String(texto ?? "").slice(0, 30_000));
  for (const f of FORMATOS_MOVIMENTO) {
    const m = f.re.exec(tn);
    if (!m) continue;
    const br = `${m[1]}/${m[2]}/${m[3]}`;
    const alvo = f.comParenteses ? `(${br})` : br;
    const ini = m.index + m[0].lastIndexOf(alvo);
    return { iso: `${m[3]}-${m[2]}-${m[1]}`, br, ini, fim: ini + alvo.length, sistema: f.sistema };
  }
  return null;
}

/** O texto sem a data do movimento/evento (trocada por espaços: as posições continuam batendo). */
export function semDataDoMovimento(texto: string): string {
  const mov = dataDoMovimento(texto);
  return mov ? texto.slice(0, mov.ini) + " ".repeat(mov.fim - mov.ini) + texto.slice(mov.fim) : texto;
}

/**
 * Tira de uma frase a data do movimento do Projudi lida como data da audiência:
 * "Audiência de instrução designada para 27/11/2026" → "Audiência de instrução designada".
 */
export function semDataDoMovimentoNaFrase(frase: string | null | undefined, br: string): string {
  if (!frase) return "";
  const d = br.replace(/\//g, "\\/");
  return frase
    .replace(new RegExp(`\\s*,?\\s*(?<![\\p{L}\\d])(?:marcad[ao]s?\\s+|agendad[ao]s?\\s+)?(?:para o dia|para|no dia|do dia|em|de|dia)\\s+${d}`, "giu"), "")
    .replace(new RegExp(`\\s*\\(?${d}\\)?`, "g"), "")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const URL_OK = (v: string) => /^https?:\/\/[^\s<>"]{4,}$/i.test(v) && v.length <= 500;

/**
 * Confere a audiência lida pela IA contra o texto. A data precisa aparecer no texto; hora e link só ficam
 * se aparecerem também (senão, saem e a pessoa confere). Devolve null se não houver audiência utilizável.
 */
export function sanearAudienciaIA(v: unknown, textoOriginal: string, disponibilizacao?: string | null): AudienciaLida | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  // A data do movimento do Projudi não conta como data no texto
  const texto = semDataDoMovimento(String(textoOriginal ?? ""));
  const o = v as Record<string, unknown>;
  const data = typeof o.data === "string" ? o.data.trim().slice(0, 10) : "";
  if (!ISO.test(data)) return null;
  // Audiência marcada nunca é anterior à própria publicação: essa data é a do ato/movimento (ou outra citada)
  if (disponibilizacao && o.cancelada !== true && data < disponibilizacao.slice(0, 10)) return null;
  // A data tem de estar no texto (dd/mm/aaaa, dd.mm.aaaa ou por extenso)
  if (!datasNoTexto(texto, null, 200).includes(data)) return null;
  const horaIA = typeof o.hora === "string" ? o.hora.trim().replace(/^(\d):/, "0$1:").slice(0, 5) : "";
  const hora = HM.test(horaIA) && horasNoTexto(texto).includes(horaIA) ? horaIA : null;
  const linkIA = typeof o.link === "string" ? o.link.trim() : "";
  const link = linkIA && URL_OK(linkIA) && texto.includes(linkIA) ? linkIA : null;
  let modalidade: Modalidade | null = isModalidade(o.modalidade) ? o.modalidade : null;
  if (!modalidade && link) modalidade = "virtual";
  return {
    data, hora, link, modalidade,
    tipo: curto(o.tipo, 80) ?? "Audiência",
    local: curto(o.local, 200),
    cancelada: o.cancelada === true,
  };
}

const MESES: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};
const pad = (n: number) => String(n).padStart(2, "0");

type DataPos = { iso: string; ini: number; fim: number };

/** Datas com a posição no texto (para achar a hora ao lado). */
function datasComPosicao(tn: string): DataPos[] {
  const out: DataPos[] = [];
  const add = (d: number, m: number, y: number, ini: number, fim: number) => {
    if (y < 100) y += 2000;
    if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return;
    const iso = `${y}-${pad(m)}-${pad(d)}`;
    const dt = new Date(`${iso}T12:00:00Z`);
    if (dt.getUTCDate() !== d) return;
    out.push({ iso, ini, fim });
  };
  for (const m of tn.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})\b/g)) add(Number(m[1]), Number(m[2]), Number(m[3]), m.index!, m.index! + m[0].length);
  for (const m of tn.matchAll(/\b(\d{1,2})[oº]? de ([a-z]+) de (\d{4})\b/g)) {
    const mes = MESES[m[2]];
    if (mes) add(Number(m[1]), mes, Number(m[3]), m.index!, m.index! + m[0].length);
  }
  return out.sort((a, b) => a.ini - b.ini);
}

/** Hora logo depois (ou logo antes) da data: "10/03/2027, às 14h30" ou "às 14h do dia 10/03/2027". */
function horaPerto(tn: string, d: DataPos): string | null {
  const depois = tn.slice(d.fim, d.fim + 40);
  const antes = tn.slice(Math.max(0, d.ini - 30), d.ini);
  const re = new RegExp(HORA_RE.source);
  const m = re.exec(depois) ?? (/do dia\s*$|dia\s*$|,\s*$|de\s*$/.test(antes) ? re.exec(antes) : null);
  if (!m || (m[0].includes(":") && !m[2])) return null;
  const h = Number(m[1]), mi = Number(m[2] ?? 0);
  return h <= 23 && mi <= 59 ? `${pad(h)}:${pad(mi)}` : null;
}

const TIPOS_AUDIENCIA = /audiencia (?:de |do |da )?(?:una|inicial|preliminar|admonitoria|de custodia|de justificacao(?: previa)?|de conciliacao(?: e mediacao| ou mediacao)?(?: e julgamento)?|de mediacao|de instrucao(?: e julgamento)?(?: \(aij\))?|de instrucao, conciliacao e julgamento|de saneamento|de tentativa de conciliacao|de leitura de sentenca|de oitiva(?: de testemunhas?)?)/;

/**
 * Audiência ou sessão de julgamento achada só pelo texto (sem IA). Pega a primeira data (a partir de
 * `aPartirDe`) que tenha hora ao lado; em redesignação ("redesigno … para"), a última. Sem nenhuma data
 * com hora, a primeira data, sem hora (a pessoa completa ao confirmar).
 */
export function extrairAudienciaDoTexto(texto: string, aPartirDe?: string | null): AudienciaLida | null {
  const orig = semDataDoMovimento(String(texto ?? "").slice(0, 30_000));
  const tn = normMesmoTamanho(orig);
  const aud =/\baudiencia/.test(tn);
  const sessao = /(sessao (virtual |presencial |telepresencial )?de julgamento|pauta de julgamento|sessao (ordinaria|extraordinaria|virtual)|incluid[ao] em pauta para sessao)/.test(tn);
  if (!aud && !sessao) return null;
  const cancel = /(cancelad|desmarcad|retirad[ao] de pauta|tornad[ao] sem efeito|cancelo a audiencia)/.test(tn);
  const remarca = /(redesign|remarc|adiad|transferid|reagend)/.test(tn);
  if (cancel && !remarca) return { data: "", hora: null, tipo: "Audiência", modalidade: null, link: null, local: null, cancelada: true };

  const datas = datasComPosicao(tn).filter((d) => !aPartirDe || d.iso >= aPartirDe);
  if (!datas.length) return null;
  const comHora = datas.map((d) => ({ ...d, hora: horaPerto(tn, d) })).filter((d) => d.hora);
  const escolhida = comHora.length ? (remarca ? comHora[comHora.length - 1] : comHora[0]) : { ...datas[0], hora: null as string | null };

  const tipoM = TIPOS_AUDIENCIA.exec(tn);
  let tipo = sessao && !aud ? "Sessão de julgamento" : "Audiência";
  if (tipoM) {
    const bruto = orig.slice(tipoM.index, tipoM.index + tipoM[0].length).replace(/\s+/g, " ").trim();
    tipo = bruto.charAt(0).toUpperCase() + bruto.slice(1).toLowerCase();
  }
  const salaM = /\b(sala (?:de audiencias? |de sessoes |virtual )?[^\n,;]{0,60}|forum [^\n,;.]{3,80})/.exec(tn);
  const local = salaM ? curto(orig.slice(salaM.index, salaM.index + salaM[0].length), 200) : null;
  const link = linkNoTexto(orig);
  let modalidade = modalidadeNoTexto(orig);
  if (!modalidade && link) modalidade = "virtual";
  return { data: escolhida.iso, hora: escolhida.hora, tipo, modalidade, link, local, cancelada: false };
}

/** O texto redesigna (remarca, adia, transfere) uma audiência? */
export function ehRedesignacao(texto: string | null | undefined): boolean {
  const tn = normMesmoTamanho(String(texto ?? "").slice(0, 30_000));
  return /\b(audiencia|sessao)/.test(tn) && /(redesign|remarc|adiad|transferid|reagend)/.test(tn);
}

/** Chave que impede sugestão duplicada: publicação + data (+ hora). */
export const chaveSugestao = (publicationId: string, data: string, hora: string | null) => `${publicationId}:${data}T${hora ?? "dia"}`;

/** Início do compromisso (Brasília). Sem hora: meio-dia, como os compromissos de dia inteiro. */
export const inicioDoCompromisso = (data: string, hora: string | null) => `${data}T${hora ?? "12:00"}:00-03:00`;

/** Título do compromisso na agenda. */
export function tituloDoCompromisso(tipo: string, numeroMask?: string | null) {
  const t = curto(tipo, 80) ?? "Audiência";
  return numeroMask ? `${t} · ${numeroMask}` : t;
}

export type PubParaAudiencia = {
  id: string;
  categoria?: string | null;
  texto?: string | null;
  ai_json?: unknown;
  data_disponibilizacao?: string | null;
  destinatarios?: unknown;
};

/** A publicação é de audiência ou pauta (categoria gravada ou tipo do ato lido)? */
export function ehPublicacaoDeAudiencia(p: PubParaAudiencia): boolean {
  const ai = (p.ai_json && typeof p.ai_json === "object" ? p.ai_json : {}) as { categoria?: unknown; categoria_fina?: unknown; audiencia?: unknown };
  return p.categoria === "audiencia" || p.categoria === "pauta" || ai.categoria_fina === "pauta" || ai.categoria === "pauta" || !!ai.audiencia;
}

/**
 * Sugestão de compromisso para a publicação, ou null. Regras:
 *  - audiência cancelada (categoria ou leitura) não vira sugestão;
 *  - vale a leitura da IA conferida no texto; sem ela, a extração pelo texto (só em publicação de audiência ou pauta);
 *  - só datas de hoje em diante.
 */
export function sugestaoDaPublicacao(p: PubParaAudiencia, hoje: string): SugestaoAudiencia | null {
  if (p.categoria === "audiencia_cancelada") return null;
  const texto = String(p.texto ?? "");
  if (!texto.trim()) return null;
  const ai = (p.ai_json && typeof p.ai_json === "object" ? p.ai_json : {}) as { audiencia?: unknown; partes?: unknown; datas_citadas?: unknown };
  const disp = p.data_disponibilizacao ? String(p.data_disponibilizacao).slice(0, 10) : null;
  const daIA = ai.audiencia ? sanearAudienciaIA(ai.audiencia, texto, disp) : null;
  if (daIA?.cancelada) return null;
  let lida: AudienciaLida | null = daIA;
  let origem: SugestaoAudiencia["origem"] = "ia";
  if (!lida && ehPublicacaoDeAudiencia(p)) {
    lida = extrairAudienciaDoTexto(texto, disp);
    origem = "texto";
    if (lida?.cancelada) return null;
  }
  // Data já passada (comum na primeira captura, que traz 30 dias): não sugere nem agenda. Vale para toda captura.
  if (!lida || !lida.data || compromissoJaPassou(lida.data, hoje)) return null;
  const dest = Array.isArray(p.destinatarios) ? (p.destinatarios as { nome?: string }[]).map((d) => d?.nome) : [];
  const partesIA = Array.isArray(ai.partes) ? (ai.partes as unknown[]).filter((x): x is string => typeof x === "string") : [];
  const partes = normalizarNomes([...dest, ...partesIA]).slice(0, 8);
  return {
    ...lida,
    tipo: lida.tipo || (p.categoria === "pauta" ? "Sessão de julgamento" : "Audiência"),
    chave: chaveSugestao(p.id, lida.data, lida.hora),
    partes,
    trecho: trechoDaData(texto, lida.data),
    origem,
  };
}

/** Trecho do texto em volta da data da audiência (para conferir), até 220 caracteres. */
export function trechoDaData(texto: string, iso: string): string | null {
  const tn = normMesmoTamanho(texto);
  const d = datasComPosicao(tn).find((x) => x.iso === iso);
  if (!d) return null;
  const ini = Math.max(0, d.ini - 90), fim = Math.min(texto.length, d.fim + 110);
  const t = texto.slice(ini, fim).replace(/\s+/g, " ").trim();
  return `${ini > 0 ? "…" : ""}${t}${fim < texto.length ? "…" : ""}`;
}
