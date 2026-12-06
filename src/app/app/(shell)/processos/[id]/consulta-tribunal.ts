/**
 * Endereço da consulta pública (ou do site) do tribunal, para o atalho "Buscar no site do tribunal".
 * Tribunais com página de consulta conhecida apontam direto para ela; os demais, para o site oficial
 * (todos seguem o padrão www.<sigla>.jus.br). O número vai para a área de transferência no clique.
 */
const CONSULTA: Record<string, string> = {
  TJSP: "https://esaj.tjsp.jus.br/cpopg/open.do",
  TJMS: "https://esaj.tjms.jus.br/cpopg5/open.do",
  TJAL: "https://www2.tjal.jus.br/cpopg/open.do",
  TJAC: "https://esaj.tjac.jus.br/cpopg/open.do",
  TJAM: "https://consultasaj.tjam.jus.br/cpopg/open.do",
  TJCE: "https://esaj.tjce.jus.br/cpopg/open.do",
  STJ: "https://processo.stj.jus.br/processo/pesquisa/",
  STF: "https://portal.stf.jus.br/",
  TST: "https://consultaprocessual.tst.jus.br/",
};

export function consultaTribunalUrl(tribunal: string | null | undefined): string | null {
  const t = String(tribunal ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2,6}\d{0,2}$/.test(t)) return null;
  return CONSULTA[t] ?? `https://www.${t.toLowerCase()}.jus.br/`;
}
