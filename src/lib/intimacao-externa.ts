/**
 * Intimação de fora do DJEN (PJe, eproc, e-SAJ, Projudi, Domicílio, Diário do tribunal) colada ou enviada
 * em PDF pelo usuário. Regras puras (sem banco, sem rede, sem "server-only"): servem à rota que grava, à tela
 * (diálogo e detalhe) e aos testes (tests/intimacao-externa.test.ts).
 *
 * A contagem usa o MESMO motor das publicações do DJEN (calcularPrazo). Ele recebe a data de disponibilização
 * e conta: publicação = 1º dia útil seguinte; início = dia útil depois da publicação.
 *  - "Diário do tribunal": a data informada É a disponibilização. O motor vale como está.
 *  - "Ciência no portal" (PJe, eproc, Domicílio…): a intimação se considera feita no dia da ciência (ou no
 *    1º dia útil seguinte, se a ciência caiu em dia sem expediente) e o prazo começa no dia útil seguinte
 *    (Lei 11.419/06, art. 5º, §§1º e 3º; CPC art. 224). Para o motor, gravamos como "disponibilização" o dia
 *    ANTERIOR à ciência: a "publicação" que ele deriva cai exatamente no dia da ciência (ou no dia útil
 *    seguinte). Assim qualquer recálculo posterior (Ajustar o prazo) continua certo, sem regra especial.
 */
import { calcularPrazo, fmtBR, fromISO, toISO, type PrazoInput, type PrazoResult, type PrazoStep } from "@/lib/prazos";
import { cnjDigits, extractCNJs, isValidCNJ, maskCNJ, tribunalFromCNJ } from "@/lib/cnj";

export const FONTES_EXTERNAS = [
  { v: "pje", label: "PJe" },
  { v: "eproc", label: "eproc" },
  { v: "esaj", label: "e-SAJ" },
  { v: "projudi", label: "Projudi" },
  { v: "domicilio", label: "Domicílio Judicial Eletrônico" },
  { v: "diario", label: "Diário do tribunal (DJe)" },
  { v: "outro", label: "Outro sistema" },
] as const;
export type FonteExterna = (typeof FONTES_EXTERNAS)[number]["v"];
export const isFonteExterna = (v: unknown): v is FonteExterna => FONTES_EXTERNAS.some((f) => f.v === v);
export const rotuloFonte = (v: unknown) => FONTES_EXTERNAS.find((f) => f.v === v)?.label ?? "Outro sistema";

/** Como a data informada deve ser lida pelo motor. */
export type ModoData = "ciencia" | "diario";
export const isModoData = (v: unknown): v is ModoData => v === "ciencia" || v === "diario";
export const MODOS_DATA: { v: ModoData; label: string; ajuda: string }[] = [
  {
    v: "ciencia", label: "Ciência no portal",
    ajuda: "Dia em que a intimação foi aberta no sistema do tribunal (ou em que a ciência ficou automática, 10 dias corridos depois do envio). O prazo começa no dia útil seguinte.",
  },
  {
    v: "diario", label: "Publicada em Diário",
    ajuda: "Dia em que a intimação foi disponibilizada no Diário do tribunal. Ela se considera publicada no dia útil seguinte.",
  },
];

/** Tamanho do texto colado (caracteres). */
export const TEXTO_MIN = 80;
export const TEXTO_MAX = 60_000;
/** PDF enviado (bytes): o limite do corpo das funções da Vercel é ~4,5 MB. */
export const PDF_MAX_BYTES = 4 * 1024 * 1024;
/** Prefixo do hash das publicações externas (publications.hash; o DJEN usa outro formato). */
export const PREFIXO_HASH = "ext:";
/** Até quantos dias para trás a data informada é aceita. */
export const DIAS_MAX_PASSADO = 400;

/** Metadados guardados em publications.ai_json.externa. */
export type ExternaInfo = {
  fonte: FonteExterna;
  modo: ModoData;
  /** Data que a pessoa informou (ciência ou disponibilização no Diário), AAAA-MM-DD. */
  data_informada: string;
  /** "texto" (colado) ou "pdf" (enviado). */
  entrada: "texto" | "pdf";
  enviado_por: string;
  enviado_em: string;
};

/** Lê ai_json.externa com segurança (null quando a publicação não é externa ou o dado está estragado). */
export function lerExterna(aiJson: unknown): ExternaInfo | null {
  const e = aiJson && typeof aiJson === "object" && !Array.isArray(aiJson) ? (aiJson as { externa?: unknown }).externa : null;
  if (!e || typeof e !== "object" || Array.isArray(e)) return null;
  const o = e as Record<string, unknown>;
  if (!isModoData(o.modo) || typeof o.data_informada !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.data_informada)) return null;
  return {
    fonte: isFonteExterna(o.fonte) ? o.fonte : "outro",
    modo: o.modo,
    data_informada: o.data_informada,
    entrada: o.entrada === "pdf" ? "pdf" : "texto",
    enviado_por: typeof o.enviado_por === "string" ? o.enviado_por : "",
    enviado_em: typeof o.enviado_em === "string" ? o.enviado_em : "",
  };
}

/** A publicação veio de fora do DJEN? (coluna origem, se a migração rodou; senão, o prefixo do hash) */
export function ehPublicacaoExterna(p: { origem?: unknown; hash?: unknown } | null | undefined): boolean {
  if (!p) return false;
  return p.origem === "externa" || (typeof p.hash === "string" && p.hash.startsWith(PREFIXO_HASH));
}

/** Rótulo do selo na lista e no detalhe. */
export function rotuloOrigemExterna(fonte?: FonteExterna | null) {
  return fonte && fonte !== "outro" ? `Colada pelo usuário · ${rotuloFonte(fonte)}` : "Colada pelo usuário · PJe/eproc/e-SAJ…";
}

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

/** Limpa o texto colado: quebras de linha do Windows, caracteres de controle, espaços e linhas vazias em série. */
export function limparTextoColado(texto: string): string {
  return String(texto ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[​-‍﻿]/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/ /g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, TEXTO_MAX);
}

/**
 * Forma canônica para o hash de duplicidade: o mesmo texto colado duas vezes (com espaços, quebras ou
 * maiúsculas diferentes) dá o mesmo hash.
 */
export function normalizarParaHash(texto: string): string {
  return limparTextoColado(texto).normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
}

// ---------------------------------------------------------------------------
// Data informada e contagem
// ---------------------------------------------------------------------------

const isISO = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && toISO(fromISO(s)) === s;
const somaDias = (iso: string, n: number) => toISO(new Date(fromISO(iso).getTime() + n * 86_400_000));

/** Confere a data informada. Devolve a mensagem de erro, ou null se estiver certa. */
export function validarDataInformada(iso: string, hoje: string): string | null {
  if (!iso) return "Informe a data. A contagem do prazo parte dela.";
  if (!isISO(iso)) return "Data inválida.";
  if (iso > hoje) return "A data não pode ser futura.";
  if (iso < somaDias(hoje, -DIAS_MAX_PASSADO)) return "Data muito antiga. Confira o ano.";
  return null;
}

/** "Disponibilização" que o motor recebe (ver o comentário do topo). */
export function disponibilizacaoParaMotor(modo: ModoData, dataInformada: string): string {
  return modo === "ciencia" ? somaDias(dataInformada, -1) : dataInformada;
}

/**
 * Troca os rótulos do DJEN pelos da intimação externa. Idempotente: pode rodar sobre passos já trocados
 * (o detalhe aplica de novo depois de um "Ajustar o prazo", que grava os rótulos do DJEN).
 */
export function rotularPassosExternos(steps: PrazoStep[], modo: ModoData, dataInformada: string): PrazoStep[] {
  if (modo === "diario") {
    return steps.map((s) => (s.kind === "marco" && s.label === "Disponibilização no DJEN" ? { ...s, label: "Disponibilização no Diário do tribunal" } : s));
  }
  const out: PrazoStep[] = [];
  let marcouCiencia = steps.some((s) => s.kind === "marco" && s.label === "Ciência da intimação");
  for (const s of steps) {
    // O dia anterior à ciência é só um artifício para o motor: não aparece
    if (s.kind === "marco" && s.label === "Disponibilização no DJEN") continue;
    if (!marcouCiencia && s.date >= dataInformada) {
      out.push({ date: dataInformada, label: "Ciência da intimação", detail: "Data informada por você", kind: "marco" });
      marcouCiencia = true;
    }
    if (s.kind === "marco" && s.label === "Considera-se publicada") {
      out.push({
        ...s, label: "Intimação considerada feita",
        detail: s.date === dataInformada
          ? "No dia da ciência; o prazo começa no dia útil seguinte (Lei 11.419/06, art. 5º)"
          : "Ciência em dia sem expediente: vale o 1º dia útil seguinte (Lei 11.419/06, art. 5º, §2º)",
      });
      continue;
    }
    out.push(s);
  }
  return out;
}

/** Frase-resumo da conta, no lugar da do DJEN ("Disponibilizada em…"). */
export function resumoExterno(modo: ModoData, dataInformada: string, r: { dataPublicacao: string; dataInicio: string; dataFim: string; diasEfetivos: number; contagem: "uteis" | "corridos" }): string {
  const tipo = r.contagem === "uteis" ? "úteis" : "corridos";
  const ini = modo === "ciencia"
    ? `Ciência em ${fmtBR(dataInformada)}${r.dataPublicacao !== dataInformada ? `, considerada feita em ${fmtBR(r.dataPublicacao)}` : ""}.`
    : `Disponibilizada no Diário em ${fmtBR(dataInformada)}, publicada em ${fmtBR(r.dataPublicacao)}.`;
  return `${ini} Contagem de ${r.diasEfetivos} dias ${tipo} a partir de ${fmtBR(r.dataInicio)}. Vence em ${fmtBR(r.dataFim)}.`;
}

/**
 * Troca o começo do resumo do DJEN ("Disponibilizada em X, publicada em Y.") pelo da intimação externa.
 * Serve ao detalhe depois de um "Ajustar o prazo", que grava o resumo no formato do DJEN. Idempotente.
 */
export function trocarResumoExterno(resumo: string | undefined, modo: ModoData, dataInformada: string): string | undefined {
  if (!resumo) return resumo;
  const m = /^Disponibilizada em ([^,]+), publicada em ([^.]+)\.\s*/.exec(resumo);
  if (!m) return resumo;
  const inf = fmtBR(dataInformada);
  const pub = m[2].trim();
  const ini = modo === "ciencia"
    ? `Ciência em ${inf}${pub !== inf ? `, considerada feita em ${pub}` : ""}.`
    : `Disponibilizada no Diário em ${inf}, publicada em ${pub}.`;
  return `${ini} ${resumo.slice(m[0].length)}`.trim();
}

export const AVISO_DATA_INFORMADA = "A contagem parte da data que você informou. Confira no sistema do tribunal a data da ciência ou da publicação.";

// ---------------------------------------------------------------------------
// Possível duplicidade com o DJEN
// ---------------------------------------------------------------------------

/** Dias, para mais e para menos, em que uma publicação do mesmo processo pode ser o mesmo ato. */
export const DIAS_JANELA_DUPLICIDADE = 7;

/** Janela [de, ate] (AAAA-MM-DD) em torno da data, para procurar o mesmo ato vindo pela outra via. */
export function janelaDuplicidade(dataISO: string, dias = DIAS_JANELA_DUPLICIDADE): { de: string; ate: string } {
  const base = fromISO(dataISO).getTime();
  return { de: toISO(new Date(base - dias * 86_400_000)), ate: toISO(new Date(base + dias * 86_400_000)) };
}

/**
 * Aviso para o prazo quando o mesmo processo tem publicação perto da mesma data pela outra via
 * (colada × DJEN): a pessoa confere antes de confirmar, para não lançar o mesmo prazo duas vezes.
 */
export function avisoPossivelDuplicata(outra: "djen" | "externa", dataISO: string): string {
  const d = fmtBR(dataISO);
  return outra === "djen"
    ? `Pode ser a mesma intimação que chegou pelo DJEN em ${d}. Confira antes de confirmar, para não lançar o prazo duas vezes.`
    : `Pode ser a mesma intimação já colada por alguém da equipe, com data informada em ${d}. Confira antes de confirmar, para não lançar o prazo duas vezes.`;
}

/** Mesmo motor do DJEN, com a data lida conforme o modo e os passos com os rótulos certos. */
export function calcularPrazoExterno(i: Omit<PrazoInput, "dataDisponibilizacao"> & { modo: ModoData; dataInformada: string }): PrazoResult & { disponibilizacaoMotor: string } {
  const disponibilizacaoMotor = disponibilizacaoParaMotor(i.modo, i.dataInformada);
  const { modo, dataInformada, ...resto } = i;
  const calc = calcularPrazo({ ...resto, dataDisponibilizacao: disponibilizacaoMotor });
  return {
    ...calc,
    steps: rotularPassosExternos(calc.steps, modo, dataInformada),
    resumo: resumoExterno(modo, dataInformada, { ...calc, contagem: i.contagem }),
    avisos: [AVISO_DATA_INFORMADA, ...calc.avisos],
    disponibilizacaoMotor,
  };
}

// ---------------------------------------------------------------------------
// Número do processo
// ---------------------------------------------------------------------------

export type NumeroEscolhido = { numero: string | null; mascara: string | null; tribunal: string | null; origem: "informado" | "texto" | "ia" | null; outros: string[] };

/**
 * Número CNJ da intimação, nesta ordem: o que a pessoa digitou (se válido), o que a IA leu (se válido e
 * presente no texto), o primeiro número válido do texto. Os demais números válidos do texto vêm em `outros`.
 */
export function escolherNumero(texto: string, informado?: string | null, lidoPelaIA?: string | null): NumeroEscolhido {
  const doTexto = extractCNJs(texto).validos;
  const vazio: NumeroEscolhido = { numero: null, mascara: null, tribunal: null, origem: null, outros: doTexto };
  const pronto = (d: string, origem: NumeroEscolhido["origem"]): NumeroEscolhido =>
    ({ numero: d, mascara: maskCNJ(d), tribunal: tribunalFromCNJ(d), origem, outros: doTexto.filter((x) => x !== d) });
  const inf = cnjDigits(informado);
  if (inf && isValidCNJ(inf)) return pronto(inf, "informado");
  const ia = cnjDigits(lidoPelaIA);
  if (ia && isValidCNJ(ia) && doTexto.includes(ia)) return pronto(ia, "ia");
  if (doTexto.length) return pronto(doTexto[0], "texto");
  return vazio;
}

/** Número digitado no formulário: vazio é aceito (a IA procura); preenchido precisa ser um CNJ válido. */
export function validarNumeroInformado(v: string | null | undefined): string | null {
  const d = cnjDigits(v);
  if (!d) return null;
  if (d.length !== 20) return "O número do processo tem 20 dígitos (NNNNNNN-DD.AAAA.J.TR.OOOO).";
  if (!isValidCNJ(d)) return "Número do processo inválido: confira os dígitos.";
  return null;
}

// ---------------------------------------------------------------------------
// Intimação trazida pela extensão do Chrome (extensao/, ponte.js → diálogo "Colar intimação")
// ---------------------------------------------------------------------------

/** O que o diálogo usa da extensão, já conferido. */
export type EnvioDaExtensao =
  | { tipo: "texto"; texto: string; fonte: FonteExterna; numero: string; pagina: string }
  | { tipo: "pdf"; pdf: { nome: string; bytes: Uint8Array }; fonte: FonteExterna; numero: string; pagina: string };

/** Até quantos minutos depois da captura o painel aceita a intimação da extensão (igual a VALIDADE_MS dela). */
export const EXTENSAO_VALIDADE_MS = 10 * 60 * 1000;

/**
 * Confere o que a extensão mandou por postMessage. Nunca confia na forma: qualquer campo estranho vira null
 * (o diálogo então só avisa). Texto: limpo e com o mínimo do colar. PDF: base64 válido, até PDF_MAX_BYTES e
 * começando por "%PDF-". Número: só se for CNJ válido. Página: só o host.
 */
export function lerEnvioDaExtensao(d: unknown, agora = Date.now()): EnvioDaExtensao | null {
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  const o = d as Record<string, unknown>;
  if (o.versao !== 1 || typeof o.criadoEm !== "number" || agora - o.criadoEm < -60_000 || agora - o.criadoEm > EXTENSAO_VALIDADE_MS) return null;
  const fonte: FonteExterna = isFonteExterna(o.fonte) ? o.fonte : "outro";
  const num = cnjDigits(typeof o.numero === "string" ? o.numero : "");
  const numero = num && isValidCNJ(num) ? maskCNJ(num) : "";
  const pagina = typeof o.pagina === "string" && /^[a-z0-9.-]{1,120}$/i.test(o.pagina) ? o.pagina.toLowerCase() : "";
  if (o.tipo === "texto") {
    const texto = limparTextoColado(typeof o.texto === "string" ? o.texto : "");
    if (texto.length < TEXTO_MIN) return null;
    return { tipo: "texto", texto, fonte, numero, pagina };
  }
  if (o.tipo === "pdf") {
    const p = o.pdf && typeof o.pdf === "object" ? (o.pdf as Record<string, unknown>) : null;
    const b64 = typeof p?.base64 === "string" ? p.base64 : "";
    if (!b64 || b64.length > Math.ceil(PDF_MAX_BYTES / 3) * 4 + 8 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
    let bytes: Uint8Array;
    try {
      const bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } catch {
      return null;
    }
    if (!bytes.length || bytes.length > PDF_MAX_BYTES || String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") return null;
    const nomeBruto = typeof p?.nome === "string" ? p.nome : "";
    const base = nomeBruto.split(/[\/]/).pop()!.replace(/[^\p{L}\p{N} ._()-]/gu, "").trim().slice(0, 80).replace(/\.pdf$/i, "") || "intimacao";
    return { tipo: "pdf", pdf: { nome: `${base}.pdf`, bytes }, fonte, numero, pagina };
  }
  return null;
}
