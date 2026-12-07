/**
 * Horário em que o DJEN libera a edição do dia: regras PURAS (sem rede, sem banco; servem em servidor e teste).
 *
 * Uma sonda (src/lib/djen-liberacao-sonda.ts, cron /api/cron/djen/liberacao) pergunta à API, a cada 10 minutos,
 * quantas comunicações existem com data de disponibilização = hoje. Aqui fica o que se faz com a resposta:
 * o registro do dia, o plano de cada rodada (quando vale chamar a API) e o resumo que o painel admin mostra.
 *
 * O que a API mostrou (conferido em 07/12/2026, 3h25 de Brasília):
 *  - dá para consultar sem OAB e sem tribunal, só com dataDisponibilizacaoInicio/Fim;
 *  - o total vem em "count" e TRAVA em 10.000 (teto da busca), também com siglaTribunal: acima disso o
 *    número não cresce mais, então "parou de crescer" num alvo que bateu o teto é só um limite inferior;
 *  - itensPorPagina menor que 5 devolve 5 itens;
 *  - sábado e domingo: count = 0.
 * Horários sempre em Brasília (UTC−3, sem horário de verão). Cada horário é o da conferência que VIU a mudança;
 * o limite inferior é a conferência anterior (zero_ate para a liberação, aumento_desde para o último aumento).
 */

export const LIBERACAO_KEY = "djen_liberacao";
/** Alvo sem filtro de tribunal. */
export const ALVO_GERAL = "geral";
/** Tribunais sondados além do geral: um estadual grande, outro estadual, um federal e um trabalhista. */
export const TRIBUNAIS_SONDADOS = ["TJSP", "TJMG", "TRF3", "TRT2"] as const;
/** Alvos de uma rodada, na ordem das chamadas (no máximo 5 requisições por rodada). */
export const ALVOS_SONDADOS: readonly string[] = [ALVO_GERAL, ...TRIBUNAIS_SONDADOS];
/** A API não conta além disto. */
export const TETO_DJEN = 10_000;
/** Intervalo do cron, em minutos (vercel.json). */
export const INTERVALO_SONDA_MIN = 10;
/** Janela da sonda em Brasília: da meia-noite às 13h, em dias úteis. */
export const JANELA_FIM_MIN = 13 * 60;
/**
 * Até este minuto (9h00 de Brasília, depois da busca diária das 8h24) a sonda nunca espaça: sempre a cada
 * 10 minutos, para que o horário medido em volta da busca tenha a precisão do intervalo.
 */
export const RITMO_CHEIO_ATE_MIN = 9 * 60;
/** Rodadas seguidas sem aumento para considerar que a edição parou de crescer (6 × 10 min = 1 hora). */
export const RODADAS_ESTAVEL = 6;
export const DIAS_GUARDADOS = 90;

export type RegistroAlvo = {
  /** Primeira sondagem com total > 0 (ISO). */
  primeira_em: string | null;
  total_primeira: number | null;
  /** Última sondagem ainda zerada antes da primeira com total > 0 (limite inferior da liberação). */
  zero_ate: string | null;
  /** Maior total visto. */
  total: number;
  /** Sondagem em que o total aumentou pela última vez. */
  ultimo_aumento_em: string | null;
  /** Sondagem deste alvo imediatamente anterior à do último aumento (limite inferior); null = não houve. */
  aumento_desde?: string | null;
  /** Última sondagem deste alvo. */
  conferido_em: string | null;
  /** Sondagens seguidas sem aumento, contadas só depois de o alvo ter sido liberado. */
  sem_aumento: number;
};

export type RegistroDia = {
  dia: string; // YYYY-MM-DD (Brasília)
  /** Primeira sondagem em que algum alvo veio com total > 0, com os totais daquela rodada. */
  primeira: { em: string; totais: Record<string, number> } | null;
  /** Última sondagem em que o alvo GERAL respondeu zero antes da liberação (rodada sem o geral não conta). */
  zero_ate: string | null;
  /** Última sondagem que vale para o dia: com o alvo geral, ou qualquer uma depois da liberação. */
  conferido_em: string | null;
  alvos: Record<string, RegistroAlvo>;
};

export type EstadoLiberacao = { versao: 1; dias: Record<string, RegistroDia> };

/** Uma rodada da sonda: instante e total por alvo (só os alvos que responderam). */
export type Sondagem = { em: string; totais: Record<string, number> };

// ---------- Relógio de Brasília ----------
const BRT_MS = 3 * 3_600_000;
const emBrt = (d: Date | string) => new Date(new Date(d).getTime() - BRT_MS);

/** Data (YYYY-MM-DD) de um instante no fuso de Brasília. */
export const diaBrt = (d: Date | string) => emBrt(d).toISOString().slice(0, 10);
/** Minutos desde a meia-noite de Brasília. */
export const minutosBrt = (d: Date | string) => { const c = emBrt(d); return c.getUTCHours() * 60 + c.getUTCMinutes(); };
/** Segunda a sexta em Brasília? */
export const diaUtilBrt = (d: Date | string) => { const w = emBrt(d).getUTCDay(); return w >= 1 && w <= 5; };
/** "HH:MM" a partir de minutos do dia. */
export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
/** "HH:MM" (Brasília) de um instante ISO; "—" sem valor. */
export const horaBrt = (iso?: string | null) => (iso ? hhmm(minutosBrt(iso)) : "—");

const DIAS_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
/** Dia da semana de uma data YYYY-MM-DD. */
export const diaDaSemana = (dia: string) => DIAS_SEMANA[new Date(`${dia}T12:00:00Z`).getUTCDay()];

// ---------- Registro ----------
export const estadoVazio = (): EstadoLiberacao => ({ versao: 1, dias: {} });

/** Lê o valor guardado em site_settings com tolerância (chave ausente ou formato antigo → vazio). */
export function lerEstado(valor: unknown): EstadoLiberacao {
  const v = valor as Partial<EstadoLiberacao> | null | undefined;
  if (!v || typeof v !== "object" || !v.dias || typeof v.dias !== "object") return estadoVazio();
  return { versao: 1, dias: v.dias as Record<string, RegistroDia> };
}

const alvoVazio = (): RegistroAlvo => ({ primeira_em: null, total_primeira: null, zero_ate: null, total: 0, ultimo_aumento_em: null, aumento_desde: null, conferido_em: null, sem_aumento: 0 });

const noTeto = (total: number) => total >= TETO_DJEN;

/**
 * Aplica uma sondagem ao registro do dia e devolve um registro NOVO (não altera o recebido).
 * Idempotente (a mesma sondagem duas vezes dá o mesmo registro) e tolerante à ordem: duas rodadas simultâneas
 * que se cruzem chegam ao mesmo resultado para primeira vez, último zero, total e último aumento.
 * O "zerada até" e a "última conferência" do DIA só andam com resposta do alvo geral: tribunal zerado não prova
 * que a edição não saiu em outro tribunal.
 */
export function aplicarSondagem(reg: RegistroDia | undefined | null, dia: string, s: Sondagem): RegistroDia {
  const novo: RegistroDia = reg
    ? { ...reg, primeira: reg.primeira ? { em: reg.primeira.em, totais: { ...reg.primeira.totais } } : null, alvos: Object.fromEntries(Object.entries(reg.alvos ?? {}).map(([k, a]) => [k, { ...a }])) }
    : { dia, primeira: null, zero_ate: null, conferido_em: null, alvos: {} };
  const totais = Object.entries(s.totais).filter(([, t]) => Number.isFinite(t) && t >= 0);
  if (totais.length === 0) return novo;

  for (const [nome, total] of totais) {
    const a = (novo.alvos[nome] ??= alvoVazio());
    const nova = !a.conferido_em || s.em > a.conferido_em; // sondagem mais recente que a última deste alvo
    const anterior = a.conferido_em && a.conferido_em < s.em ? a.conferido_em : null;
    if (total > 0) {
      if (!a.primeira_em || s.em < a.primeira_em) {
        a.primeira_em = s.em;
        a.total_primeira = total;
        if (a.zero_ate && a.zero_ate >= s.em) a.zero_ate = null;
      }
      if (total > a.total) {
        a.total = total;
        a.ultimo_aumento_em = s.em;
        a.aumento_desde = anterior;
        a.sem_aumento = 0;
      } else if (nova) a.sem_aumento += 1;
    } else {
      if ((!a.primeira_em || s.em < a.primeira_em) && (!a.zero_ate || s.em > a.zero_ate)) a.zero_ate = s.em;
      // Alvo ainda não liberado não conta como "sem aumento": a espera pela liberação não é estabilidade.
      if (nova && a.primeira_em) a.sem_aumento += 1;
    }
    if (nova) a.conferido_em = s.em;
  }

  const algum = totais.some(([, t]) => t > 0);
  const geral = totais.find(([n]) => n === ALVO_GERAL)?.[1];
  if (algum) {
    if (!novo.primeira || s.em < novo.primeira.em) {
      novo.primeira = { em: s.em, totais: Object.fromEntries(totais) };
      if (novo.zero_ate && novo.zero_ate >= s.em) novo.zero_ate = null;
    }
  } else if (geral === 0 && (!novo.primeira || s.em < novo.primeira.em) && (!novo.zero_ate || s.em > novo.zero_ate)) {
    novo.zero_ate = s.em;
  }
  if ((novo.primeira || geral !== undefined) && (!novo.conferido_em || s.em > novo.conferido_em)) novo.conferido_em = s.em;
  return novo;
}

/** Aplica a sondagem ao estado inteiro (dia = data de Brasília do instante) e descarta dias antigos. */
export function registrarSondagem(estado: EstadoLiberacao, s: Sondagem): EstadoLiberacao {
  const dia = diaBrt(s.em);
  const dias = { ...estado.dias, [dia]: aplicarSondagem(estado.dias[dia], dia, s) };
  return podar({ versao: 1, dias }, dia);
}

/** Mantém só os últimos DIAS_GUARDADOS dias (de calendário) até `hoje`. */
export function podar(estado: EstadoLiberacao, hoje: string, manter = DIAS_GUARDADOS): EstadoLiberacao {
  const corte = new Date(`${hoje}T12:00:00Z`);
  corte.setUTCDate(corte.getUTCDate() - manter);
  const limite = corte.toISOString().slice(0, 10);
  return { versao: 1, dias: Object.fromEntries(Object.entries(estado.dias).filter(([d]) => d > limite)) };
}

// ---------- Plano da rodada ----------
export type PlanoRodada = { sondar: boolean; alvos: string[]; motivo: "fora_da_janela" | "teto" | "estavel" | "sondar" };

/**
 * Vale chamar a API agora? Fora da janela (dia útil, 0h–13h de Brasília): não. Alvo que bateu o teto de 10.000
 * não é mais consultado (o número não muda). Até RITMO_CHEIO_ATE_MIN (9h00, depois da busca diária) a sonda
 * nunca espaça. Depois disso, quando todos os alvos pendentes já foram liberados e nenhum aumenta há
 * RODADAS_ESTAVEL rodadas, passa a conferir só uma vez por hora (rodada do minuto :00), para pegar lote tardio;
 * se aumentar, volta ao ritmo de 10 minutos sozinha (o contador zera). Alvo ainda zerado mantém os 10 minutos.
 */
export function planoDaRodada(reg: RegistroDia | undefined | null, agora: Date, alvos: readonly string[] = ALVOS_SONDADOS): PlanoRodada {
  const min = minutosBrt(agora);
  if (!diaUtilBrt(agora) || min > JANELA_FIM_MIN + 5) return { sondar: false, alvos: [], motivo: "fora_da_janela" };
  const pendentes = alvos.filter((n) => !noTeto(reg?.alvos?.[n]?.total ?? 0));
  if (pendentes.length === 0) return { sondar: false, alvos: [], motivo: "teto" };
  const estavel = min >= RITMO_CHEIO_ATE_MIN && !!reg?.primeira && pendentes.every((n) => (reg.alvos?.[n]?.sem_aumento ?? 0) >= RODADAS_ESTAVEL);
  if (estavel && min % 60 >= INTERVALO_SONDA_MIN) return { sondar: false, alvos: [], motivo: "estavel" };
  return { sondar: true, alvos: pendentes, motivo: "sondar" };
}

// ---------- Leitura para o painel ----------
export type LinhaDia = {
  dia: string;
  /** Minuto (Brasília) da primeira sondagem com total > 0; null = não liberou na janela. */
  liberadaMin: number | null;
  /** Minuto da última sondagem com o geral zerado; null com liberadaMin = já estava no ar na primeira conferência. */
  zeroAteMin: number | null;
  conferidoMin: number | null;
  /** Total do alvo geral na primeira vez em que ele veio > 0; null = o geral não respondeu com total > 0. */
  geralPrimeira: number | null;
  /** Soma, entre os tribunais sondados, do total de cada um na SUA primeira vez; null = nenhum liberado. */
  tribunaisPrimeira: number | null;
  /** Soma do total atual dos tribunais sondados; null = nenhum tribunal respondeu. Mesma base de tribunaisPrimeira. */
  totalFinal: number | null;
  /** Algum tribunal bateu o teto: os totais e o "parou de crescer" são limites inferiores. */
  teto: boolean;
  /** Minuto da sondagem que viu o último aumento entre os tribunais sondados. */
  parouMin: number | null;
  /** Minuto da sondagem anterior a esse aumento (o aumento aconteceu depois dela); null = sem limite inferior. */
  parouDesdeMin: number | null;
  /** O último aumento caiu a menos de RODADAS_ESTAVEL rodadas do fim da janela: não dá para dizer que parou. */
  crescendoNoFim: boolean;
};

/** Resume o registro do dia numa linha da tabela. Totais só dos tribunais; o geral vai em coluna própria. */
export function linhaDoDia(reg: RegistroDia): LinhaDia {
  const alvos = Object.keys(reg.alvos ?? {}).filter((n) => n !== ALVO_GERAL).map((n) => reg.alvos[n]);
  const liberados = alvos.filter((a) => a.total_primeira != null);
  const aumentos = alvos.map((a) => a.ultimo_aumento_em).filter((x): x is string => !!x).sort();
  const ultimo = aumentos.length ? aumentos[aumentos.length - 1] : null;
  // O último aumento do dia é posterior ao "desde" de qualquer tribunal: o maior deles é o limite inferior.
  const desde = alvos.map((a) => a.aumento_desde).filter((x): x is string => !!x && !!ultimo && x < ultimo).sort();
  const parouMin = ultimo ? minutosBrt(ultimo) : null;
  return {
    dia: reg.dia,
    liberadaMin: reg.primeira ? minutosBrt(reg.primeira.em) : null,
    zeroAteMin: reg.zero_ate ? minutosBrt(reg.zero_ate) : null,
    conferidoMin: reg.conferido_em ? minutosBrt(reg.conferido_em) : null,
    geralPrimeira: reg.alvos?.[ALVO_GERAL]?.total_primeira ?? null,
    tribunaisPrimeira: liberados.length ? liberados.reduce((s, a) => s + (a.total_primeira ?? 0), 0) : null,
    totalFinal: alvos.length ? alvos.reduce((s, a) => s + a.total, 0) : null,
    teto: alvos.some((a) => noTeto(a.total)),
    parouMin,
    parouDesdeMin: desde.length ? minutosBrt(desde[desde.length - 1]) : null,
    crescendoNoFim: parouMin !== null && parouMin > JANELA_FIM_MIN - RODADAS_ESTAVEL * INTERVALO_SONDA_MIN,
  };
}

/** Mediana (arredondada) de uma lista de números; null se vazia. */
export function mediana(valores: number[]): number | null {
  if (valores.length === 0) return null;
  const v = [...valores].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
}

export type Faixa = { cedo: number; tarde: number; mediana: number };
const faixa = (v: number[]): Faixa | null => (v.length ? { cedo: Math.min(...v), tarde: Math.max(...v), mediana: mediana(v)! } : null);

export type ResumoLiberacao = {
  /** Dias com edição liberada e medição encerrada. */
  diasMedidos: number;
  coletando: boolean;
  liberacao: Faixa | null;
  parou: Faixa | null;
  /** Dias em que a busca (buscaMin) com certeza rodou antes de a edição aparecer (até a última conferência zerada). */
  buscaAntesDeLiberar: number;
  /** Dias em que a busca com certeza rodou antes do último aumento (até a conferência anterior a ele). */
  buscaAntesDeCompleta: number;
  /** Dias em que a busca caiu entre a conferência anterior e a que viu o último aumento: não dá para saber. */
  buscaIncerta: number;
  /** Dias em que o total ainda crescia no fim da janela (o "parou de crescer" é só um limite inferior). */
  crescendoNoFim: number;
  /** Dias em que a edição já estava no ar na primeira conferência (sem limite inferior). */
  jaNoAr: number;
  /** Dias em que algum tribunal bateu o teto (o "parou de crescer" pode ter sido mais tarde). */
  comTeto: number;
};

export const MIN_DIAS_PARA_RESUMO = 5;

/**
 * Resumo dos dias medidos, comparado com o horário da busca diária (minutos do dia em Brasília).
 * Entram só dias com edição liberada; o dia de hoje só entra depois do fim da janela (`hojeEncerrado`).
 * A comparação usa o limite inferior: a busca "rodou antes" só quando rodou até a conferência anterior à mudança;
 * se caiu entre as duas conferências, o dia vai para `buscaIncerta`.
 */
export function resumoLiberacao(linhas: LinhaDia[], buscaMin: number, hoje?: string, hojeEncerrado = true): ResumoLiberacao {
  const dias = linhas.filter((l) => l.liberadaMin !== null && (hojeEncerrado || l.dia !== hoje));
  const comParou = dias.filter((l) => l.parouMin !== null);
  const antesCerto = (l: LinhaDia) => l.parouDesdeMin !== null && buscaMin <= l.parouDesdeMin;
  return {
    diasMedidos: dias.length,
    coletando: dias.length < MIN_DIAS_PARA_RESUMO,
    liberacao: faixa(dias.map((l) => l.liberadaMin!)),
    parou: faixa(comParou.map((l) => l.parouMin!)),
    buscaAntesDeLiberar: dias.filter((l) => l.zeroAteMin !== null && buscaMin <= l.zeroAteMin).length,
    buscaAntesDeCompleta: comParou.filter(antesCerto).length,
    buscaIncerta: comParou.filter((l) => buscaMin < l.parouMin! && !antesCerto(l)).length,
    crescendoNoFim: dias.filter((l) => l.crescendoNoFim).length,
    jaNoAr: dias.filter((l) => l.zeroAteMin === null).length,
    comTeto: dias.filter((l) => l.teto).length,
  };
}

/** A janela de hoje já acabou (ou hoje não é dia útil)? */
export const janelaEncerrada = (agora: Date) => !diaUtilBrt(agora) || minutosBrt(agora) > JANELA_FIM_MIN + 5;

/** Vaga mínima (X-RateLimit-Remaining) para a sonda continuar a rodada: as 4 chamadas seguintes e mais 2. */
export const VAGA_MINIMA = 6;

/** A resposta diz que resta pouca vaga no limite por minuto do DJEN? Sem o cabeçalho (ou ilegível), não. */
export function poucaVaga(restante: string | null | undefined, minimo = VAGA_MINIMA): boolean {
  if (restante == null || restante.trim() === "") return false;
  const n = Number(restante);
  return Number.isFinite(n) && n <= minimo;
}

/** Extrai o total de uma resposta da API (campo "count"); null se não vier número. */
export function totalDaResposta(json: unknown): number | null {
  const c = (json as { count?: unknown } | null)?.count;
  const n = typeof c === "number" ? c : typeof c === "string" && c.trim() !== "" ? Number(c) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}
