/** Nome por extenso dos tribunais a partir da sigla (TJSP, TRT2, TRF3, TRE-MG, STJ...). Puro, sem servidor. */

const ESTADO: Record<string, string> = {
  AC: "do Acre", AL: "de Alagoas", AP: "do Amapá", AM: "do Amazonas", BA: "da Bahia", CE: "do Ceará", DF: "do Distrito Federal",
  ES: "do Espírito Santo", GO: "de Goiás", MA: "do Maranhão", MT: "de Mato Grosso", MS: "de Mato Grosso do Sul", MG: "de Minas Gerais",
  PA: "do Pará", PB: "da Paraíba", PR: "do Paraná", PE: "de Pernambuco", PI: "do Piauí", RJ: "do Rio de Janeiro", RN: "do Rio Grande do Norte",
  RS: "do Rio Grande do Sul", RO: "de Rondônia", RR: "de Roraima", SC: "de Santa Catarina", SE: "de Sergipe", SP: "de São Paulo", TO: "do Tocantins",
};

const FIXOS: Record<string, string> = {
  STF: "Supremo Tribunal Federal", STJ: "Superior Tribunal de Justiça", TST: "Tribunal Superior do Trabalho",
  TSE: "Tribunal Superior Eleitoral", STM: "Superior Tribunal Militar", CNJ: "Conselho Nacional de Justiça", CJF: "Conselho da Justiça Federal",
  TJDFT: "Tribunal de Justiça do Distrito Federal e dos Territórios", TJDF: "Tribunal de Justiça do Distrito Federal e dos Territórios",
  TJMMG: "Tribunal de Justiça Militar de Minas Gerais", TJMRS: "Tribunal de Justiça Militar do Rio Grande do Sul", TJMSP: "Tribunal de Justiça Militar de São Paulo",
};

export function nomeTribunal(sigla: string): string {
  const s = sigla.trim().toUpperCase();
  if (FIXOS[s]) return FIXOS[s];
  let m = /^TJ([A-Z]{2})$/.exec(s);
  if (m && ESTADO[m[1]]) return `Tribunal de Justiça ${ESTADO[m[1]]}`;
  m = /^TRT-?(\d{1,2})$/.exec(s);
  if (m) return `Tribunal Regional do Trabalho da ${Number(m[1])}ª Região`;
  m = /^TRF-?(\d)$/.exec(s);
  if (m) return `Tribunal Regional Federal da ${Number(m[1])}ª Região`;
  m = /^TRE-?([A-Z]{2})$/.exec(s);
  if (m && ESTADO[m[1]]) return `Tribunal Regional Eleitoral ${ESTADO[m[1]]}`;
  return s;
}
