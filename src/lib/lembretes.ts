/**
 * Regras puras dos lembretes (sem banco): preferências de agenda, hora do resumo,
 * janela dos avisos de compromisso, frase de feriado e a dúvida de prazo em dobro.
 * Usado pelo cron /api/cron/lembretes, pela tela de Avisos e pelo Hoje. Testado em tests/lembretes.test.ts.
 */

/* ---------- Preferências de compromissos (profiles.prefs) ---------- */

/** Antecedências aceitas, em minutos. */
export const ANTECEDENCIAS = [15, 30, 60, 120, 1440] as const;
export type Antecedencia = (typeof ANTECEDENCIAS)[number];
export const ANTECEDENCIA_PADRAO: Antecedencia = 60;

export const rotuloAntecedencia = (min: number) =>
  min >= 1440 ? "1 dia antes" : min >= 60 ? `${min / 60} h antes` : `${min} min antes`;

export type AgendaPrefs = { lembrete_agenda: boolean; lembrete_agenda_min: Antecedencia; lembrete_dia_inteiro: boolean };

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Lê as preferências de compromisso de profiles.prefs, com padrão (ligado, 1 h antes, avisa dia inteiro). */
export function agendaPrefs(prefs: unknown): AgendaPrefs {
  const p = obj(prefs);
  const min = Number(p.lembrete_agenda_min);
  return {
    lembrete_agenda: p.lembrete_agenda !== false,
    lembrete_agenda_min: (ANTECEDENCIAS as readonly number[]).includes(min) ? (min as Antecedencia) : ANTECEDENCIA_PADRAO,
    lembrete_dia_inteiro: p.lembrete_dia_inteiro !== false,
  };
}

/* ---------- Hora do resumo da manhã ---------- */

export const HORA_RESUMO_PADRAO = 7;
const horaValida = (h: unknown): h is number => typeof h === "number" && Number.isInteger(h) && h >= 5 && h <= 11;

/** offices.settings.avisos.resumo_hora (gravado na tela Escritório), ou null. */
export function horaDoEscritorio(settings: unknown): number | null {
  const h = Number(obj(obj(settings).avisos).resumo_hora);
  return horaValida(h) ? h : null;
}

/**
 * Hora do resumo de uma pessoa num escritório.
 *  - prefs.resumo_hora_propria = true  → a hora escolhida pela pessoa (profiles.digest_hour);
 *  - prefs.resumo_hora_propria = false → a hora do escritório (se houver), senão a da pessoa;
 *  - sem a marca (contas antigas): quem já mudou a hora (≠ 7h) mantém a sua; quem está no padrão segue o escritório.
 */
export function horaDoResumo({ digestHour, prefs, officeHour }: { digestHour: unknown; prefs: unknown; officeHour: number | null }): number {
  const pessoal = horaValida(Number(digestHour)) ? Number(digestHour) : HORA_RESUMO_PADRAO;
  const propria = obj(prefs).resumo_hora_propria;
  if (propria === true) return pessoal;
  if (propria === false) return officeHour ?? pessoal;
  return pessoal !== HORA_RESUMO_PADRAO ? pessoal : officeHour ?? pessoal;
}

/* ---------- Janela dos avisos de compromisso ---------- */

/**
 * Horas (Brasília) em que o cron de lembretes roda (vercel.json, em UTC: "0 8-14 * * *", "0 16 * * *" e "0 17-23 * * *").
 * Se o vercel.json ganhar horários novos, inclua-os aqui: sem isso o aviso só sai mais cedo (nunca deixa de sair).
 */
export const RODADAS_BRT = [5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17, 18, 19, 20] as const;
const BRT_OFFSET_MS = 3 * 3_600_000; // Brasília = UTC-3 (sem horário de verão desde 2019)

/** Próxima rodada do cron depois de `nowMs` (epoch ms). */
export function proximaRodada(nowMs: number, rodadas: readonly number[] = RODADAS_BRT): number {
  const brt = new Date(nowMs - BRT_OFFSET_MS); // campos UTC deste Date = relógio de Brasília
  const h = brt.getUTCHours();
  const dia = Date.UTC(brt.getUTCFullYear(), brt.getUTCMonth(), brt.getUTCDate());
  const prox = rodadas.find((r) => r > h);
  const alvo = prox !== undefined ? dia + prox * 3_600_000 : dia + 86_400_000 + rodadas[0] * 3_600_000;
  return alvo + BRT_OFFSET_MS;
}

/**
 * O aviso de um compromisso sai nesta rodada? Sai na última rodada antes da hora desejada
 * (início − antecedência): se a próxima rodada já seria tarde, avisa agora. Nunca avisa compromisso já começado.
 */
export function avisarAgora(startMs: number, antecedenciaMin: number, nowMs: number, proximaMs: number): boolean {
  if (startMs <= nowMs) return false;
  return startMs - antecedenciaMin * 60_000 < proximaMs;
}

/** Até quanto tempo à frente o cron precisa olhar (maior antecedência + maior intervalo entre rodadas). */
export const JANELA_AGENDA_MS = (1440 + 17 * 60) * 60_000;

/* ---------- Feriados ---------- */

export type FeriadoDia = { day: string; name?: string; scope?: string };
const DIA_SEMANA = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const addDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dow = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

function juntar(xs: string[]) {
  if (xs.length <= 1) return xs[0] ?? "";
  if (xs.length <= 3) return `${xs.slice(0, -1).join(", ")} e ${xs.at(-1)}`;
  return `${xs.slice(0, 2).join(", ")} e mais ${xs.length - 2}`;
}

function quando(dia: string, hoje: string) {
  if (dia === hoje) return "Hoje";
  if (dia === addDias(hoje, 1)) return `Amanhã (${ddmm(dia)})`;
  return `${DIA_SEMANA[dow(dia)]} (${ddmm(dia)})`;
}

/**
 * Próximo dia útil sem expediente forense nos tribunais do escritório, numa frase curta:
 * "Amanhã (08/12) não conta prazo no TJPR" · "Sexta (15/11) é feriado nacional: não conta prazo".
 * `porTribunal`: feriados de cada tribunal (já com os nacionais). Olha `dias` dias à frente, sem fins de semana.
 */
export function avisoFeriado(hoje: string, porTribunal: Map<string, FeriadoDia[]>, dias = 7): string | null {
  for (let i = 0; i <= dias; i++) {
    const d = addDias(hoje, i);
    const w = dow(d);
    if (w === 0 || w === 6) continue;
    let nacional = false;
    const tribs: string[] = [];
    for (const [trib, hs] of porTribunal) {
      // O mesmo dia pode vir como nacional e como do tribunal: olha todas as linhas do dia.
      const doDia = hs.filter((x) => String(x.day).slice(0, 10) === d);
      if (!doDia.length) continue;
      if (doDia.some((x) => (x.scope ?? "").toUpperCase() === "NACIONAL")) nacional = true;
      else if (trib) tribs.push(trib);
    }
    if (nacional) return `${quando(d, hoje)} é feriado nacional: não conta prazo`;
    if (tribs.length) return `${quando(d, hoje)} não conta prazo no ${juntar([...new Set(tribs)].sort())}`;
  }
  return null;
}

/**
 * Para a véspera: dias úteis entre amanhã e o fatal (exclusive) que são feriado no tribunal.
 * "08/12 é feriado no TJPR" · "08/12 é feriado nacional". Null se não houver (só fim de semana).
 */
export function feriadoAteOFatal(hoje: string, fim: string, holidays: FeriadoDia[], tribunal: string | null): string | null {
  const dias: { d: string; nacional: boolean }[] = [];
  for (let d = addDias(hoje, 1), i = 0; d < fim && i < 30; d = addDias(d, 1), i++) {
    const w = dow(d);
    if (w === 0 || w === 6) continue;
    const doDia = holidays.filter((x) => String(x.day).slice(0, 10) === d);
    if (doDia.length) dias.push({ d, nacional: doDia.some((x) => (x.scope ?? "").toUpperCase() === "NACIONAL") });
  }
  if (!dias.length) return null;
  const lista = juntar(dias.map((x) => ddmm(x.d)));
  const verbo = dias.length === 1 ? "é" : "são";
  return dias.every((x) => x.nacional) ? `${lista} ${verbo} feriado nacional` : `${lista} ${verbo} feriado${tribunal ? ` no ${tribunal}` : ""}`;
}

/* ---------- Prazo em dobro? (ente público entre os destinatários) ---------- */

const ENTES: { re: RegExp; label: string }[] = [
  { re: /\bINSS\b|SEGURO SOCIAL/, label: "INSS" },
  { re: /MINISTERIO PUBLICO|\bMPF\b|\bMPT\b/, label: "Ministério Público" },
  { re: /DEFENSORIA/, label: "Defensoria Pública" },
  { re: /FAZENDA/, label: "Fazenda Pública" },
  { re: /\bUNIAO\b(?! ESTAVEL)|ADVOCACIA GERAL|PROCURADORIA/, label: "União ou procuradoria" },
  { re: /\bESTADO D[OEA]\b|DISTRITO FEDERAL/, label: "Estado" },
  { re: /\bMUNICIPIO\b|PREFEITURA/, label: "Município" },
  { re: /AUTARQUIA|\bINSTITUTO NACIONAL\b|\bAGENCIA NACIONAL\b/, label: "Autarquia" },
];

const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ");

/**
 * Algum destinatário parece ente público (Fazenda, União, Estado, Município, INSS, autarquia, MP, Defensoria)?
 * Heurística por palavras-chave nos nomes; devolve o tipo achado ou null. Serve só para levantar a dúvida.
 */
export function entePublico(destinatarios?: unknown, aiPartes?: unknown): string | null {
  const nomes: string[] = [];
  if (Array.isArray(destinatarios)) for (const d of destinatarios) { const n = (d as { nome?: unknown })?.nome; if (typeof n === "string") nomes.push(n); }
  if (Array.isArray(aiPartes)) for (const p of aiPartes) if (typeof p === "string") nomes.push(p);
  for (const nome of nomes) {
    const n = normalizar(nome);
    const hit = ENTES.find((e) => e.re.test(n));
    if (hit) return hit.label;
  }
  return null;
}
