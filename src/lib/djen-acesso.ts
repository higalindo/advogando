/**
 * Regras puras da captura do DJEN, da busca sem cartão e da saúde da captura
 * (sem "server-only": testadas em tests/djen-acesso.test.ts).
 *
 * Regra da busca sem cartão (escritório com o teste grátis RESERVADO: status "trialing" sem trial_ends_at,
 * ou seja, concluiu o cadastro mas ainda não cadastrou o cartão):
 *  1. Logo após o cadastro (onboarding), UMA busca inicial da OAB: os últimos `backfill_days` (30) dias.
 *     Só para quem ganhou o teste (OAB e e-mail nunca usados: trial_registry), então cada OAB tem no
 *     máximo uma busca inicial grátis, em toda a plataforma.
 *  2. Depois, por até 3 dias contados do cadastro do escritório, no máximo 1 nova busca a cada 20 h
 *     (o cron de hora em hora só pega quem está "vencido"). Se a busca inicial não terminou (DJEN lento,
 *     OAB com muito volume), ela continua na rodada seguinte do cron, também só dentro dos 3 dias.
 *  3. Passados os 3 dias sem cartão, nada mais é buscado até o cartão ser cadastrado (aí o teste de
 *     7 dias começa e a OAB entra na captura de hora em hora, como qualquer escritório com acesso).
 */

export type EscritorioCaptura = { status: string; trial_ends_at: string | null; created_at?: string | null };
export type OabCaptura = {
  created_at?: string | null;
  last_synced_at: string | null;
  last_sync_ok_at?: string | null;
  first_backfill_done: boolean;
};

const HORA = 3_600_000;
const DIA = 24 * HORA;

/** Janela (dias, a contar do cadastro do escritório) em que o escritório sem cartão ainda recebe buscas. */
export const SEM_CARTAO_DIAS = 3;
/** Intervalo mínimo entre buscas de quem está sem cartão (≈ 1 por dia, com folga para o horário do cron). */
export const SEM_CARTAO_INTERVALO_H = 20;
/** OAB recém-cadastrada: a busca inicial roda no after() do onboarding; o cron não disputa com ela. */
export const BUSCA_INICIAL_CARENCIA_MIN = 10;

const ts = (s?: string | null) => {
  const t = s ? Date.parse(s) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** Escritório com acesso: entra na captura de hora em hora (mesma regra de syncDjen). */
export function escritorioComCaptura(f: EscritorioCaptura, now = Date.now()): boolean {
  if (f.status === "active" || f.status === "past_due") return true;
  const fim = ts(f.trial_ends_at);
  return f.status === "trialing" && fim !== null && fim > now;
}

/** Teste grátis reservado no cadastro, ainda sem cartão (os 7 dias não começaram). */
export function testeReservadoSemCartao(f: EscritorioCaptura): boolean {
  return f.status === "trialing" && !f.trial_ends_at;
}

/** Ainda dentro dos 3 dias de buscas sem cartão (conta do cadastro do escritório). */
export function dentroDaJanelaSemCartao(f: EscritorioCaptura, now = Date.now()): boolean {
  const criado = ts(f.created_at);
  return testeReservadoSemCartao(f) && criado !== null && now - criado <= SEM_CARTAO_DIAS * DIA;
}

/**
 * A OAB deste escritório sem cartão deve ser buscada agora (cron)?
 *  - fora da janela de 3 dias ou com cartão já cadastrado: não (com cartão, quem busca é a captura normal);
 *  - OAB criada há menos de 10 min: não (a busca inicial do onboarding está rodando);
 *  - busca inicial não concluída: sim (continua de onde parou);
 *  - senão: só se a última busca tem 20 h ou mais.
 */
export function buscaSemCartaoDevida(f: EscritorioCaptura, oab: OabCaptura, now = Date.now()): boolean {
  if (!dentroDaJanelaSemCartao(f, now)) return false;
  const criada = ts(oab.created_at);
  if (criada !== null && now - criada < BUSCA_INICIAL_CARENCIA_MIN * 60_000) return false;
  if (!oab.first_backfill_done) return true;
  const ultima = ts(oab.last_synced_at);
  return ultima === null || now - ultima >= SEM_CARTAO_INTERVALO_H * HORA;
}

// ---------------------------------------------------------------------
// Saúde da captura
// ---------------------------------------------------------------------

/** Horas sem busca bem-sucedida para a OAB ativa (de escritório com acesso) contar como atrasada. */
export const SAUDE_HORAS_SEM_BUSCA = 6;

/** Partes da data/hora em Brasília (dia da semana 0 = domingo). */
export function partesBR(now = Date.now()) {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo", hour: "numeric", hourCycle: "h23", weekday: "short",
  }).formatToParts(new Date(now));
  const hora = Number(p.find((x) => x.type === "hour")?.value ?? 0);
  const dia = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.find((x) => x.type === "weekday")?.value ?? "");
  return { hora, diaSemana: dia };
}

/**
 * Conferir atraso da captura agora? Em dia útil, das 9h às 23h (Brasília). A captura de hora em hora roda
 * das 6h às 20h (BRT); a partir das 9h já houve rodadas suficientes no dia para que 6 h sem sucesso seja
 * problema, e não a pausa da madrugada. Segunda de manhã, a última busca pode ser a de domingo ao meio-dia:
 * por isso o atraso só conta a partir de 6 h DEPOIS da primeira rodada do dia (6h BRT) — ver oabAtrasada.
 */
export function horarioDeConferirSaude(now = Date.now()): boolean {
  const { hora, diaSemana } = partesBR(now);
  return diaSemana >= 1 && diaSemana <= 5 && hora >= 9 && hora <= 23;
}

/**
 * OAB atrasada: sem busca bem-sucedida há mais de 6 h, contando no máximo desde a primeira rodada do dia
 * (6h BRT = 09:00 UTC), e criada há mais de 6 h. Sem nenhuma busca bem-sucedida, conta da criação.
 */
export function oabAtrasada(oab: OabCaptura, now = Date.now()): boolean {
  const limite = SAUDE_HORAS_SEM_BUSCA * HORA;
  const criada = ts(oab.created_at);
  if (criada !== null && now - criada < limite) return false;
  // Primeira rodada do dia (09:00 UTC = 6h BRT, horário fixo do cron em vercel.json): a mais recente até agora.
  const d = new Date(now);
  let primeiraRodada = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 9, 0, 0);
  if (primeiraRodada > now) primeiraRodada -= DIA;
  if (now - primeiraRodada < limite) return false;
  const ok = ts(oab.last_sync_ok_at) ?? ts(oab.last_synced_at);
  return ok === null || now - ok > limite;
}

/**
 * Por escritório, só as OABs que cabem no plano entram na captura (as mais antigas primeiro, igual a syncDjen
 * e enforceOabLimit). Devolve os ids das OABs efetivamente capturadas.
 */
export function oabsDentroDoLimite<T extends { id: string; created_at?: string | null }>(lista: T[], limite: number): T[] {
  if (lista.length <= limite) return lista;
  return [...lista].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id)).slice(0, Math.max(0, limite));
}
