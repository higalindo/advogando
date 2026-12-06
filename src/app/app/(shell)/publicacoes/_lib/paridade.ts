/**
 * Regras puras da caixa de publicações (sem imports com alias: o teste em node carrega este arquivo direto).
 *  - aliases de URL (?situacao= e ?categoria=) para os filtros da caixa (?f= e ?cat=)
 *  - "depois do recesso": a contagem passou pelo recesso forense (CPC art. 220, 20/12 a 20/01)
 *  - base legal de cada passo da contagem ("Fundamentos legais")
 *  - refino da categoria pelo texto (espelho de public.pub_categoria_pelo_texto, migração 20261210000200_1)
 */

/** ?situacao= (nomes em inglês usados por outros sistemas e links antigos) → aba da caixa. */
export const SITUACAO_ALIAS: Record<string, string> = {
  awareness: "ciencia", ciencia: "ciencia", so_ciencia: "ciencia",
  confirmed: "confirmadas", confirmadas: "confirmadas",
  archived: "arquivadas", arquivadas: "arquivadas",
  dismissed: "descartadas", discarded: "descartadas", descartadas: "descartadas",
  pending: "prazo", a_confirmar: "prazo", to_confirm: "prazo",
  inbox: "todas", open: "todas", todas: "todas",
  unread: "novas", novas: "novas",
  all: "tudo", tudo: "tudo",
};

/** ?categoria= → categoria da caixa (aceita as chaves e alguns sinônimos). */
export const CATEGORIA_ALIAS: Record<string, string> = {
  prazo: "prazo", prazo_para_agir: "prazo",
  decisao: "decisao", sentenca: "sentenca", despacho: "despacho", acordao: "acordao",
  audiencia: "audiencia", pauta: "pauta", pauta_de_julgamento: "pauta", julgamento: "pauta",
  citacao: "citacao",
  pagamento: "pagamento", pagamentos: "pagamento", valores: "pagamento", pagamento_e_valores: "pagamento",
  nao_publicado: "nao_publicado", ato_nao_publicado: "nao_publicado",
  ciencia: "so_ciencia", so_ciencia: "so_ciencia",
  leia_decida: "leia_decida", leia_e_decida: "leia_decida",
  audiencia_cancelada: "audiencia_cancelada", cancelada: "audiencia_cancelada",
  edital: "edital", outros: "outros",
};

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/[\s-]+/g, "_");

/** Valor de ?situacao= convertido para a aba (?f=). Desconhecido = "" (ignorado). */
export const abaDaSituacao = (v: string) => SITUACAO_ALIAS[slug(v)] ?? "";
/** Valor de ?categoria= convertido para ?cat=. Desconhecido = "" (ignorado). */
export const catDaCategoria = (v: string) => CATEGORIA_ALIAS[slug(v)] ?? "";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A contagem atravessou o recesso forense (20/12 a 20/01) e o vencimento caiu depois dele?
 * `inicio`: dia 1 da contagem (ou a data da publicação); `fim`: data fatal.
 */
export function passouRecesso(inicio: string | null | undefined, fim: string | null | undefined): boolean {
  const a = String(inicio ?? "").slice(0, 10), b = String(fim ?? "").slice(0, 10);
  if (!ISO.test(a) || !ISO.test(b) || a > b) return false;
  for (let y = Number(a.slice(0, 4)) - 1; y <= Number(b.slice(0, 4)); y++) {
    const ini = `${y}-12-20`, end = `${y + 1}-01-20`;
    if (a <= end && b >= ini && b > end) return true;
  }
  return false;
}

export type PassoBase = { label: string; detail?: string; kind: string };

/** Base legal de um passo da contagem (rótulos de calcularPrazo em src/lib/prazos.ts). */
export function baseLegalDoPasso(s: PassoBase, contagem: "uteis" | "corridos"): string | null {
  const l = s.label.toLowerCase();
  const d = (s.detail ?? "").toLowerCase();
  if (l.startsWith("disponibiliza")) return "Res. CNJ 455/2022 (DJEN)";
  if (l.startsWith("considera-se publicada")) return "CPC art. 224, §2º; Lei 11.419/06, art. 4º, §3º";
  if (l === "dia 1") return contagem === "uteis" ? "CPC art. 224, §3º e art. 219" : "CPC art. 224, §3º";
  if (/^dia \d+/.test(l)) return contagem === "uteis" ? "CPC art. 219" : null;
  if (s.kind === "pulado") {
    if (/recesso|20\/12|798-a|220/.test(d)) return /798-a/.test(d) ? "CPP art. 798-A" : "CPC art. 220";
    if (l.startsWith("vencimento")) return "CPC art. 224, §1º";
    return "CPC art. 216";
  }
  if (s.kind === "vencimento") return "CPC art. 213; Lei 11.419/06, art. 3º";
  return null;
}

/** Espelho de public.pub_categoria_pelo_texto: audiência cancelada > audiência > pagamento e valores. */
export function refinarPeloTexto(atual: string | null, texto: string | null | undefined): string | null {
  if (!atual || !["pauta", "leia_decida", "so_ciencia", "outros"].includes(atual)) return atual;
  const t = (texto ?? "").slice(0, 6000).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const aud = /\baudiencia/.test(t);
  if (aud && /(cancelad|desmarcad|retirad[ao] de pauta|tornad[ao] sem efeito)/.test(t)) return "audiencia_cancelada";
  if (aud && !/(sessao (virtual |presencial )?de julgamento|pauta de julgamento|julgamento virtual|sessao virtual)/.test(t)) return "audiencia";
  if (atual !== "pauta" && /(\balvara|\brpv\b|requisicao de pequeno valor|precatorio|levantamento d[eo]|deposito judicial|guia de deposito|liberacao de valores|transferencia de valores)/.test(t)) return "pagamento";
  return atual;
}

/** Motivos rápidos para descartar (o usuário pode escrever outro). */
export const MOTIVOS_DESCARTE = [
  "Não é de cliente do escritório",
  "Publicação repetida",
  "Processo encerrado ou baixado",
  "Já tratada por outro meio",
] as const;
