/**
 * Regras puras (sem banco) de dois avisos para quem cuida do escritório:
 *
 *  1) Controle de prazos (offices.settings.controle_prazos): além do responsável, as pessoas escolhidas
 *     (padrão: sócios) recebem
 *       - no dia do vencimento, a partir de um horário (padrão 14h), os prazos fatais do dia ainda sem baixa;
 *       - os prazos vencidos sem baixa, uma vez por prazo.
 *     Usado pelo cron /api/cron/lembretes (controle-prazos.ts) e por Escritório › Preferências.
 *
 *  2) Processo parado (offices.settings.processo_parado): toda segunda de manhã, o responsável de cada processo
 *     recebe a lista dos que estão sem movimentação nem publicação há mais de N dias (padrão 60).
 *     Processo arquivado ou na fase Encerrado não entra; dá para silenciar um processo por alguns dias
 *     (processes.parado_silenciado_ate). Usado pelo cron /api/cron/parados e pela ficha do processo.
 *
 * Preferências pessoais (profiles.prefs): aviso_controle_push / aviso_controle_email e
 * aviso_parado_push / aviso_parado_email (sem a chave: ligado). O sino sempre recebe.
 * Testado em tests/controle-avisos.test.ts.
 */

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Dias entre duas datas AAAA-MM-DD (a − b). */
export const diasEntre = (a: string, b: string) =>
  Math.round((Date.parse(`${a.slice(0, 10)}T12:00:00Z`) - Date.parse(`${b.slice(0, 10)}T12:00:00Z`)) / 86_400_000);
export const somarDias = (iso: string, n: number) =>
  new Date(Date.parse(`${iso.slice(0, 10)}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/* =====================================================================
 * 1) Controle de prazos
 * ===================================================================== */

/**
 * Horários (Brasília) possíveis para o aviso do dia do vencimento. Todos são rodadas do cron de lembretes
 * (vercel.json: "0 16 * * *" e "0 17-23 * * *" em UTC = 13h a 20h de Brasília).
 */
export const HORAS_CONTROLE = [13, 14, 15, 16, 17, 18] as const;
/** Padrão de quem nunca gravou uma hora: 14h. Escritório que já gravou a sua (settings.controle_prazos.hora) mantém. */
export const HORA_CONTROLE_PADRAO = 14;
/** Os vencidos sem baixa saem a partir desta hora (mesma hora dos lembretes individuais da manhã). */
export const HORA_VENCIDOS = 7;
/** Até quantos dias depois do vencimento o aviso de vencido ainda sai (cobre rodadas perdidas). */
export const VENCIDO_JANELA_DIAS = 5;

export type ControlePrazos = {
  ativo: boolean;
  /** null = sócios (owner/admin), o padrão. Lista vazia com ativo = ninguém além do responsável. */
  pessoas: string[] | null;
  hora: number;
};

export const CONTROLE_PADRAO: ControlePrazos = { ativo: true, pessoas: null, hora: HORA_CONTROLE_PADRAO };

/** Lê offices.settings.controle_prazos, com padrão (ligado, sócios, 14h). */
export function controlePrazosConfig(settings: unknown): ControlePrazos {
  const c = obj(obj(settings).controle_prazos);
  const hora = Number(c.hora);
  const pessoas = Array.isArray(c.pessoas)
    ? [...new Set(c.pessoas.filter((x): x is string => typeof x === "string" && UUID.test(x)))].slice(0, 50)
    : null;
  return {
    ativo: c.ativo !== false,
    pessoas,
    hora: (HORAS_CONTROLE as readonly number[]).includes(hora) ? hora : HORA_CONTROLE_PADRAO,
  };
}

export type AvisoControle = "fatal_tarde" | "vencido";

/**
 * Este prazo (confirmado e sem baixa) gera aviso de controle nesta rodada?
 *  - fatal_tarde: o fatal é hoje e já passou do horário do escritório (rodada manual da tarde: sempre);
 *  - vencido: venceu há 1 a 5 dias e já são 7h (rodada manual: sempre).
 */
export function avisoControle(
  dataFim: string | null | undefined, hoje: string, hora: number, cfg: ControlePrazos, manual: "manha" | "tarde" | null = null,
): AvisoControle | null {
  if (!cfg.ativo || !dataFim || !ISO.test(String(dataFim).slice(0, 10))) return null;
  const fim = String(dataFim).slice(0, 10);
  if (fim === hoje) return manual === "tarde" || hora >= cfg.hora ? "fatal_tarde" : null;
  const atraso = diasEntre(hoje, fim);
  if (atraso >= 1 && atraso <= VENCIDO_JANELA_DIAS && (manual !== null || hora >= HORA_VENCIDOS)) return "vencido";
  return null;
}

/**
 * Data que identifica o aviso (idempotência em deadline_controle_avisos):
 * o fatal é "por prazo e dia"; o vencido é "uma vez por prazo" (a data do vencimento, que não muda a cada dia).
 */
export const referenciaDoAviso = (kind: AvisoControle, dataFim: string, hoje: string) => (kind === "vencido" ? dataFim.slice(0, 10) : hoje);

/**
 * Quem recebe o aviso de controle de um prazo.
 *  - pessoas escolhidas (ou os sócios, sem escolha) que ainda estão na equipe e não estão bloqueadas;
 *  - menos quem já recebe o lembrete do próprio prazo (o responsável), para não avisar duas vezes.
 */
export function destinatariosControle(p: {
  cfg: ControlePrazos; equipe: ReadonlySet<string>; socios: readonly string[]; jaRecebem: readonly string[];
}): string[] {
  if (!p.cfg.ativo) return [];
  const base = p.cfg.pessoas ?? [...p.socios];
  const fora = new Set(p.jaRecebem);
  return [...new Set(base)].filter((u) => p.equipe.has(u) && !fora.has(u));
}

export type CanaisAviso = { push: boolean; email: boolean };

/**
 * Canais de um aviso para uma pessoa (o sino sempre recebe, salvo pessoa bloqueada).
 * `tipo` escolhe as chaves de profiles.prefs: aviso_<tipo>_push e aviso_<tipo>_email (sem a chave: ligado).
 * E-mail só com endereço e com o envio configurado (RESEND_API_KEY).
 */
export function canaisDoAviso(tipo: "controle" | "parado", p: {
  prefs: unknown; bloqueado: boolean; email?: string | null; emailConfigurado: boolean;
}): CanaisAviso & { sino: boolean } {
  if (p.bloqueado) return { sino: false, push: false, email: false };
  const pr = obj(p.prefs);
  const temEmail = !!p.email && /.+@.+\..+/.test(p.email);
  return {
    sino: true,
    push: pr[`aviso_${tipo}_push`] !== false,
    email: p.emailConfigurado && temEmail && pr[`aviso_${tipo}_email`] !== false,
  };
}

/** Lê as preferências pessoais dos dois avisos (para a tela). */
export function prefsAvisosEquipe(prefs: unknown) {
  const pr = obj(prefs);
  return {
    aviso_controle_push: pr.aviso_controle_push !== false,
    aviso_controle_email: pr.aviso_controle_email !== false,
    aviso_parado_push: pr.aviso_parado_push !== false,
    aviso_parado_email: pr.aviso_parado_email !== false,
  };
}
export type PrefsAvisosEquipe = ReturnType<typeof prefsAvisosEquipe>;

export type ItemControle = {
  id: string; kind: AvisoControle; dataFim: string;
  /** Número do processo (já é público no DJEN). Nada do texto da publicação entra no aviso. */
  processo: string | null;
  /** Nome curto do responsável (ou null = sem responsável). */
  responsavel: string | null;
  publicationId: string | null;
};

const responsavelTxt = (r: string | null) => r ?? "sem responsável";

/**
 * Mensagem do aviso de controle de uma pessoa (um por escritório e rodada).
 * Push e sino: só contagem, responsáveis e números de processo; nunca o título do prazo nem o texto da publicação.
 */
export function mensagemControle(itens: ItemControle[], hoje: string): { title: string; body: string; link: string; urgente: boolean } {
  const fatais = itens.filter((i) => i.kind === "fatal_tarde");
  const vencidos = itens.filter((i) => i.kind === "vencido");
  const partes: string[] = [];
  if (fatais.length) partes.push(`${plural(fatais.length, "prazo fatal de hoje", "prazos fatais de hoje")} ainda sem baixa`);
  if (vencidos.length) partes.push(`${plural(vencidos.length, "prazo vencido", "prazos vencidos")} sem baixa`);
  const title = `Controle de prazos: ${partes.join(" e ")}`;

  const ordenados = [...fatais, ...vencidos.sort((a, b) => a.dataFim.localeCompare(b.dataFim))];
  const linha = (i: ItemControle) =>
    `${i.processo ?? "Prazo sem processo"} (${i.kind === "vencido" ? `venceu ${ddmm(i.dataFim)}` : "vence hoje"}, ${responsavelTxt(i.responsavel)})`;
  const max = 3;
  const resto = ordenados.length - max;
  const body = ordenados.slice(0, max).map(linha).join("; ") + (resto > 0 ? `; e mais ${resto}.` : ".");

  let link: string;
  if (ordenados.length === 1 && ordenados[0].publicationId) link = `/app/publicacoes/${ordenados[0].publicationId}`;
  else if (!vencidos.length) link = `/app/agenda?visao=dia&d=${hoje}&tipo=prazo`;
  else {
    const maisAntigo = vencidos.map((v) => v.dataFim).sort()[0];
    link = `/app/agenda?visao=lista&d=${maisAntigo}&tipo=prazo`;
  }
  return { title, body, link, urgente: true };
}

/* =====================================================================
 * 2) Processo parado
 * ===================================================================== */

export const DIAS_PARADO = [30, 60, 90, 180] as const;
export type DiasParado = (typeof DIAS_PARADO)[number];
export const DIAS_PARADO_PADRAO: DiasParado = 60;
/** Por quantos dias dá para silenciar o aviso de um processo. */
export const SILENCIAR_DIAS = [30, 60, 90, 180] as const;

export type ProcessoParadoCfg = { ativo: boolean; dias: DiasParado };

/** Lê offices.settings.processo_parado, com padrão (ligado, 60 dias). */
export function processoParadoConfig(settings: unknown): ProcessoParadoCfg {
  const c = obj(obj(settings).processo_parado);
  const dias = Number(c.dias);
  return {
    ativo: c.ativo !== false,
    dias: (DIAS_PARADO as readonly number[]).includes(dias) ? (dias as DiasParado) : DIAS_PARADO_PADRAO,
  };
}

const diaDe = (v: string | null | undefined): string | null => {
  if (!v) return null;
  const s = String(v);
  // timestamptz: converte para o dia de Brasília; data pura: usa como está
  if (ISO.test(s)) return s;
  const t = Date.parse(s);
  if (!Number.isFinite(t)) return null;
  return new Date(t - 3 * 3_600_000).toISOString().slice(0, 10);
};

/** Última atividade do processo: a mais recente entre publicação, andamento e o cadastro. */
export function ultimaAtividade(p: { ultimaPublicacao?: string | null; ultimaMovimentacao?: string | null; criadoEm?: string | null }): string | null {
  const ds = [diaDe(p.ultimaPublicacao), diaDe(p.ultimaMovimentacao), diaDe(p.criadoEm)].filter((x): x is string => !!x);
  return ds.length ? ds.sort().at(-1)! : null;
}

export type ProcessoParadoEntrada = {
  status?: string | null; etapa?: string | null;
  ultimaPublicacao?: string | null; ultimaMovimentacao?: string | null; criadoEm?: string | null;
  silenciadoAte?: string | null;
};

/** Processo encerrado (arquivado ou na fase Encerrado) não conta como parado. */
export const processoEncerrado = (p: { status?: string | null; etapa?: string | null }) => p.status === "arquivado" || p.etapa === "encerrado";

/** O aviso deste processo está silenciado hoje? (silenciado até a data, inclusive) */
export const silenciado = (ate: string | null | undefined, hoje: string) => !!ate && String(ate).slice(0, 10) >= hoje;

/** Dias sem atividade (null se não há data nenhuma). */
export function diasParado(p: ProcessoParadoEntrada, hoje: string): number | null {
  const u = ultimaAtividade(p);
  return u ? Math.max(0, diasEntre(hoje, u)) : null;
}

/**
 * Conta como parado? Sem movimentação nem publicação (nem cadastro) há `limite` dias ou mais,
 * não encerrado e não silenciado.
 */
export function estaParado(p: ProcessoParadoEntrada, hoje: string, limite: number): boolean {
  if (processoEncerrado(p) || silenciado(p.silenciadoAte, hoje)) return false;
  const n = diasParado(p, hoje);
  return n !== null && n >= limite;
}

/** Quem recebe o aviso de um processo parado: o responsável (se está na equipe); sem ele, os sócios. */
export function destinatariosParado(responsavel: string | null | undefined, equipe: ReadonlySet<string>, socios: readonly string[]): string[] {
  if (responsavel && equipe.has(responsavel)) return [responsavel];
  return socios.filter((u) => equipe.has(u));
}

/** Segunda-feira da semana de `hoje` (chave do "um aviso por semana"). */
export function segundaDaSemana(hoje: string): string {
  const w = new Date(`${hoje}T12:00:00Z`).getUTCDay(); // 0 = domingo
  return somarDias(hoje, -((w + 6) % 7));
}

/** Silenciar por N dias a partir de hoje: até hoje + N (inclusive). */
export const silenciarAte = (hoje: string, dias: number) => somarDias(hoje, dias);

/**
 * Link para a lista de Processos já filtrada: ativos, do responsável (resp=eu), parados há `dias` dias ou mais,
 * do parado há mais tempo para o mais recente.
 */
export function linkParados(dias: number, meus = true): string {
  return `/app/processos?aba=ativos&ordem=parado&parado=${dias}${meus ? "&resp=eu" : ""}`;
}

export type ItemParado = { id: string; processo: string; nome: string | null; dias: number };

/** Mensagem do aviso semanal (push e sino: só a contagem e o mais antigo; sem nomes de partes no push). */
export function mensagemParados(itens: ItemParado[], limite: number, meus: boolean): { title: string; body: string; link: string } {
  const lista = [...itens].sort((a, b) => b.dias - a.dias);
  const title = `${plural(lista.length, "processo parado", "processos parados")} há mais de ${limite} dias`;
  const mais = lista[0];
  const body = mais
    ? `O mais antigo está há ${plural(mais.dias, "dia", "dias")} sem movimentação nem publicação (${mais.processo}). O DataJud pode atrasar alguns dias. Toque para ver a lista.`
    : "Toque para ver a lista.";
  return { title, body, link: linkParados(limite, meus) };
}

/** Filtro de link da lista de Processos (?parado=N): aceita só os limites oferecidos. */
export const paradoDoLink = (v: unknown): DiasParado | null => {
  const n = Number(v);
  return (DIAS_PARADO as readonly number[]).includes(n) ? (n as DiasParado) : null;
};
