/**
 * Regras puras da extensão (sem chrome.*, sem DOM): servem ao popup, ao service worker e aos testes
 * (tests/extensao.test.ts). Espelham as do painel (src/lib/cnj.ts e src/lib/intimacao-externa.ts):
 * se mudar lá, mude aqui.
 */

/** Endereço do painel. A ponte (ponte.js) só roda nele. */
export const PAINEL = "https://app.advogando.io";

/** Mesmos limites do "Colar intimação" do painel. */
export const TEXTO_MIN = 80;
export const TEXTO_MAX = 60_000;
export const PDF_MAX_BYTES = 4 * 1024 * 1024;

/** Quanto tempo a intimação capturada espera o painel abrir (depois disso, some). */
export const VALIDADE_MS = 10 * 60 * 1000;

export const FONTES = [
  { v: "pje", label: "PJe" },
  { v: "eproc", label: "eproc" },
  { v: "esaj", label: "e-SAJ" },
  { v: "projudi", label: "Projudi" },
  { v: "domicilio", label: "Domicílio Judicial Eletrônico" },
  { v: "diario", label: "Diário do tribunal (DJe)" },
  { v: "outro", label: "Outro sistema" },
];
export const ehFonte = (v) => FONTES.some((f) => f.v === v);

/**
 * Sistema de origem pelo endereço da página. Olha só o nome do host (nunca o caminho nem a consulta).
 * Ex.: pje.tjmg.jus.br → pje; eproc1g.tjrs.jus.br → eproc; esaj.tjsp.jus.br → esaj;
 * domicilio-eletronico.pdpj.jus.br → domicilio; dje.tjsp.jus.br → diario.
 */
export function detectarFonte(url) {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch { return "outro"; }
  const partes = host.split(".");
  const tem = (re) => partes.some((p) => re.test(p));
  if (tem(/^domicilio/)) return "domicilio";
  if (tem(/^pje/)) return "pje";
  if (tem(/^eproc/)) return "eproc";
  if (tem(/^esaj/)) return "esaj";
  if (tem(/^projudi/)) return "projudi";
  if (tem(/^(dje|diario)/)) return "diario";
  return "outro";
}

/** Endereço é de um tribunal ou órgão da Justiça (.jus.br)? Só para avisar; a extensão funciona em qualquer página. */
export function ehJusBr(url) {
  try { const h = new URL(url).hostname.toLowerCase(); return h === "jus.br" || h.endsWith(".jus.br"); } catch { return false; }
}

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

/** Mesma limpeza do painel: quebras do Windows, controles, espaços e linhas vazias em série. */
export function limparTexto(texto) {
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

// ---------------------------------------------------------------------------
// Número do processo (Resolução CNJ 65/2008), igual a src/lib/cnj.ts
// ---------------------------------------------------------------------------

export const digitos = (s) => String(s ?? "").replace(/\D/g, "");

function mod97(d) {
  let r = 0;
  for (const c of d) r = (r * 10 + Number(c)) % 97;
  return r;
}

export function cnjValido(numero) {
  const d = digitos(numero);
  if (d.length !== 20) return false;
  const semDv = d.slice(0, 7) + d.slice(9);
  const dv = String(98 - mod97(semDv + "00")).padStart(2, "0");
  return dv === d.slice(7, 9);
}

export function mascaraCNJ(numero) {
  const d = digitos(numero);
  if (d.length !== 20) return numero;
  return `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16)}`;
}

/**
 * Endereço do painel para um processo: busca (abrir o que já existe) ou cadastro já com o número
 * (?de=extensao: o cadastro consulta o DJEN sozinho e avisa se o processo já está cadastrado).
 */
export function urlDoProcesso(numero, cadastrar = false) {
  const n = encodeURIComponent(mascaraCNJ(digitos(numero)));
  return cadastrar ? `${PAINEL}/processos?novo=1&numero=${n}&de=extensao` : `${PAINEL}/processos?q=${n}`;
}

/** Números CNJ válidos que aparecem no texto, sem repetir, na ordem em que aparecem (com máscara). */
export function numerosNoTexto(texto) {
  const achados = String(texto ?? "").match(/\d{7}\s*-?\s*\d{2}\s*\.?\s*\d{4}\s*\.?\s*\d\s*\.?\s*\d{2}\s*\.?\s*\d{4}/g) ?? [];
  const out = [];
  for (const a of achados) {
    const d = digitos(a);
    if (cnjValido(d) && !out.includes(d)) out.push(d);
  }
  return out.map(mascaraCNJ);
}

// ---------------------------------------------------------------------------
// O que a extensão entrega ao painel
// ---------------------------------------------------------------------------

/**
 * Monta e confere a intimação capturada. Devolve { ok: true, dados } ou { ok: false, erro }.
 * dados: { versao, tipo: "texto"|"pdf", texto?, pdf?: { nome, base64 }, fonte, numero, pagina, criadoEm }
 * Data e "como chegou" não vão: a pessoa confere no diálogo do painel, que é onde a contagem é explicada.
 * O PDF vai em base64 (string): chrome.storage não guarda ArrayBuffer.
 */
export function montarEnvio({ tipo, texto, pdf, fonte, numero, pagina }, agora = Date.now()) {
  const f = ehFonte(fonte) ? fonte : "outro";
  const num = digitos(numero);
  const base = { versao: 1, fonte: f, numero: num && cnjValido(num) ? mascaraCNJ(num) : "", pagina: paginaSegura(pagina), criadoEm: agora };
  if (tipo === "pdf") {
    if (!pdf || typeof pdf.base64 !== "string" || !pdf.base64) return { ok: false, erro: "Não foi possível ler o PDF desta aba." };
    if (Math.floor(pdf.base64.length * 3 / 4) > PDF_MAX_BYTES) return { ok: false, erro: "O PDF passa de 4 MB. Selecione o texto da intimação e envie o texto." };
    return { ok: true, dados: { ...base, tipo: "pdf", pdf: { nome: nomeDePdf(pdf.nome), base64: pdf.base64 } } };
  }
  const t = limparTexto(texto);
  if (t.length < TEXTO_MIN) return { ok: false, erro: `Selecione o texto completo da intimação (pelo menos ${TEXTO_MIN} caracteres).` };
  return { ok: true, dados: { ...base, tipo: "texto", texto: t } };
}

/** Só o host da página de origem (para o aviso "Trazida de …" no painel). Nunca o caminho, que pode ter dados. */
export function paginaSegura(url) {
  try { return new URL(url).hostname.toLowerCase().slice(0, 120); } catch { return ""; }
}

/** Nome de arquivo limpo, terminado em .pdf. */
export function nomeDePdf(nome) {
  const base = String(nome ?? "").split(/[\\/]/).pop().replace(/[^\p{L}\p{N} ._()-]/gu, "").trim().slice(0, 80);
  const semExt = base.replace(/\.pdf$/i, "") || "intimacao";
  return `${semExt}.pdf`;
}

/** O que veio do armazenamento ainda vale? (mesma forma e dentro da validade) */
export function envioValido(d, agora = Date.now()) {
  return !!d && typeof d === "object" && d.versao === 1 && (d.tipo === "texto" || d.tipo === "pdf")
    && typeof d.criadoEm === "number" && agora - d.criadoEm >= 0 && agora - d.criadoEm <= VALIDADE_MS;
}
