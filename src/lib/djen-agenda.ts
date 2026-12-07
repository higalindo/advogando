/**
 * Agenda da busca automática no DJEN: uma vez por dia útil (segunda a sexta), às 9h de Brasília.
 * Mesma agenda do vercel.json ("0,20,40 12 * * 1-5" e "0 13-23 * * 1-5", em UTC). As rodadas depois das 9h só
 * retomam o que faltou ou falhou (syncDjen com pendentesDesde) e fazem a carga inicial de OABs recém-incluídas.
 * Nos textos para o usuário, só "diariamente", sem horário (decisão do produto).
 * Pura: serve em servidor e cliente.
 */

export const DJEN_HORA_BRT = 9;
const BRT_MS = 3 * 3_600_000; // Brasília = UTC−3, sem horário de verão

/** Relógio "de Brasília" num Date em UTC (getUTC* devolve a hora de Brasília). */
const emBrt = (d: Date) => new Date(d.getTime() - BRT_MS);
const deBrt = (d: Date) => new Date(d.getTime() + BRT_MS);
const diaUtil = (brt: Date) => brt.getUTCDay() >= 1 && brt.getUTCDay() <= 5;

/** Instante (ISO) das 9h de Brasília do dia de hoje (no fuso de Brasília). */
export function inicioDaBuscaDeHoje(agora = new Date()): string {
  const c = emBrt(agora);
  c.setUTCHours(DJEN_HORA_BRT, 0, 0, 0);
  return deBrt(c).toISOString();
}

/** Última busca diária prevista até `agora` (dia útil, 9h de Brasília). */
export function ultimaBuscaPrevista(agora = new Date()): Date {
  const c = emBrt(agora);
  const passouHoje = c.getUTCHours() >= DJEN_HORA_BRT;
  c.setUTCHours(DJEN_HORA_BRT, 0, 0, 0);
  if (!passouHoje) c.setUTCDate(c.getUTCDate() - 1);
  while (!diaUtil(c)) c.setUTCDate(c.getUTCDate() - 1);
  return deBrt(c);
}

/** Próxima busca diária depois de `agora` (dia útil, 9h de Brasília). */
export function proximaBuscaPrevista(agora = new Date()): Date {
  const c = emBrt(agora);
  const antesDeHoje = c.getUTCHours() < DJEN_HORA_BRT;
  c.setUTCHours(DJEN_HORA_BRT, 0, 0, 0);
  if (!antesDeHoje) c.setUTCDate(c.getUTCDate() + 1);
  while (!diaUtil(c)) c.setUTCDate(c.getUTCDate() + 1);
  return deBrt(c);
}

const DIAS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];

/** "hoje", "amanhã" ou o dia da semana da próxima busca, sem horário. */
export function textoProximaBusca(agora = new Date()): string {
  const prox = emBrt(proximaBuscaPrevista(agora));
  const hoje = emBrt(agora);
  const dia = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const dif = Math.round((dia(prox) - dia(hoje)) / 86_400_000);
  return dif === 0 ? "hoje" : dif === 1 ? "amanhã" : DIAS[prox.getUTCDay()];
}
