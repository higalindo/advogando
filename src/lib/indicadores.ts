/**
 * Indicadores de prazos e da caixa (feature 6.1): regras puras, sem banco nem React.
 *
 * O cálculo principal é feito no banco (função public.indicadores_prazos, migração 20261215000400_1).
 * Este arquivo:
 *  - normaliza o jsonb que o banco devolve (lerIndicadoresDoBanco) para o formato da tela;
 *  - refaz o mesmo cálculo no servidor quando a migração ainda não foi aplicada (calcularIndicadores),
 *    com as MESMAS regras de classificação (classificarPrazo) — mantenha os dois em sincronia;
 *  - formata durações e monta o CSV.
 * Sem imports: roda direto em tests/indicadores.test.ts.
 */

export const PERIODOS = [7, 30, 90] as const;
export type Periodo = (typeof PERIODOS)[number];

/** ?dias= da URL → 7, 30 ou 90 (padrão 30). */
export function lerPeriodo(v: unknown): Periodo {
  const n = Number(Array.isArray(v) ? v[0] : v);
  return (PERIODOS as readonly number[]).includes(n) ? (n as Periodo) : 30;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Soma dias a uma data AAAA-MM-DD (sem fuso: meio-dia UTC). */
export function addDias(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Período que termina hoje: os últimos N dias, contando hoje. */
export function intervalo(hoje: string, dias: Periodo): { desde: string; ate: string } {
  if (!ISO.test(hoje)) throw new Error("data inválida");
  return { desde: addDias(hoje, -(dias - 1)), ate: hoje };
}

/** Dia (AAAA-MM-DD) de um instante no fuso de Brasília. */
export function diaBR(ts: string | null | undefined): string | null {
  if (!ts) return null;
  if (ISO.test(ts)) return ts;
  const t = Date.parse(ts);
  if (!Number.isFinite(t)) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
}

/** Dias corridos entre duas datas AAAA-MM-DD (b - a). */
export function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

/** Horas entre dois instantes (nunca negativo). null se faltar um deles. */
export function horasEntre(de: string | null | undefined, ate: string | null | undefined): number | null {
  if (!de || !ate) return null;
  const a = Date.parse(de), b = Date.parse(ate);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, (b - a) / 3_600_000);
}

export function media(xs: number[]): number | null {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
}

/** Mediana (percentile_cont 0,5, como no banco). */
export function mediana(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = (s.length - 1) / 2;
  const lo = Math.floor(m), hi = Math.ceil(m);
  return lo === hi ? s[lo] : (s[lo] + s[hi]) / 2;
}

/** "menos de 1 h", "5 h", "1 dia e 3 h", "4 dias". "—" sem dado. */
export function duracaoLegivel(h: number | null | undefined): string {
  if (h == null || !Number.isFinite(h)) return "—";
  if (h < 1) return "menos de 1 h";
  if (Math.round(h) < 24) return `${Math.round(h)} h`;
  // De 3 dias em diante, só os dias (arredondados)
  if (h >= 72) return `${Math.round(h / 24)} dias`;
  let dias = Math.floor(h / 24);
  let resto = Math.round(h - dias * 24);
  if (resto === 24) { dias++; resto = 0; }
  const d = dias === 1 ? "1 dia" : `${dias} dias`;
  return resto ? `${d} e ${resto} h` : d;
}

/** Percentual inteiro (0 quando o total é 0). */
export function percentual(n: number, total: number): number {
  return total > 0 ? Math.round((n / total) * 100) : 0;
}

/* ---------------- Cumprimento dos prazos ---------------- */

/**
 * Faixas de cumprimento de um prazo com data fatal no período:
 *  folga          cumprido antes da data fatal e até a meta interna (sem meta: 2 dias antes, ou mais)
 *  limite         cumprido na véspera ou no próprio dia fatal (ou depois da meta interna, mas no prazo)
 *  atrasado       baixa registrada depois da data fatal
 *  vencido        confirmado, data fatal já passou e ninguém deu baixa
 *  nao_confirmado ficou "a confirmar" e a data fatal passou
 *  em_aberto      confirmado e ainda dentro do prazo (vence hoje ou depois)
 *  sem_data       cumprido sem a data da baixa (registros antigos)
 */
export type FaixaPrazo = "folga" | "limite" | "atrasado" | "vencido" | "nao_confirmado" | "em_aberto" | "sem_data";

export const FAIXAS_PRAZO: { key: FaixaPrazo; label: string; curta: string; tom: "brand" | "ok" | "warn" | "danger" | "muted" }[] = [
  { key: "folga", label: "Cumpridos com folga", curta: "Com folga", tom: "brand" },
  { key: "limite", label: "Cumpridos na véspera ou no dia", curta: "No limite", tom: "warn" },
  { key: "atrasado", label: "Baixa depois da data fatal", curta: "Depois da data", tom: "danger" },
  { key: "vencido", label: "Vencidos sem baixa", curta: "Vencidos sem baixa", tom: "danger" },
  { key: "nao_confirmado", label: "Venceram sem ser confirmados", curta: "Sem confirmar", tom: "danger" },
  { key: "em_aberto", label: "Ainda no prazo", curta: "No prazo", tom: "muted" },
  { key: "sem_data", label: "Cumpridos sem data da baixa", curta: "Sem data", tom: "muted" },
];
export const FAIXA_KEYS = FAIXAS_PRAZO.map((f) => f.key);
const isFaixa = (v: unknown): v is FaixaPrazo => typeof v === "string" && (FAIXA_KEYS as string[]).includes(v);

export type PrazoParaIndicador = {
  status: string;
  data_fim: string | null;
  meta_interna?: string | null;
  /** done_at (timestamptz) */
  done_at?: string | null;
};

/** Mesma regra do banco (indicadores_prazos). null = não entra nos indicadores (descartado, cancelado, a confirmar no prazo). */
export function classificarPrazo(p: PrazoParaIndicador, hoje: string): FaixaPrazo | null {
  const fim = p.data_fim ? String(p.data_fim).slice(0, 10) : null;
  if (!fim || !ISO.test(fim)) return null;
  if (p.status === "cumprido") {
    const feito = diaBR(p.done_at ?? null);
    if (!feito) return "sem_data";
    if (feito > fim) return "atrasado";
    const meta = p.meta_interna && ISO.test(String(p.meta_interna).slice(0, 10)) ? String(p.meta_interna).slice(0, 10) : addDias(fim, -2);
    if (feito < fim && feito <= meta) return "folga";
    return "limite";
  }
  if (p.status === "confirmado") return fim < hoje ? "vencido" : "em_aberto";
  if (p.status === "sugerido" && fim < hoje) return "nao_confirmado";
  return null;
}

export type ContagemFaixas = Record<FaixaPrazo, number>;
export const faixasZeradas = (): ContagemFaixas => ({ folga: 0, limite: 0, atrasado: 0, vencido: 0, nao_confirmado: 0, em_aberto: 0, sem_data: 0 });
/** Prazos já resolvidos ou vencidos (base do "% com folga"): tudo menos "em_aberto". */
export const totalEncerrados = (c: ContagemFaixas) => FAIXA_KEYS.filter((k) => k !== "em_aberto").reduce((s, k) => s + c[k], 0);
export const totalFaixas = (c: ContagemFaixas) => FAIXA_KEYS.reduce((s, k) => s + c[k], 0);

/* ---------------- Caixa por idade ---------------- */

export type FaixaIdade = "ate1" | "de2a3" | "de4a7" | "mais7";
export const FAIXAS_IDADE: { key: FaixaIdade; label: string }[] = [
  { key: "ate1", label: "Até 1 dia" },
  { key: "de2a3", label: "2 a 3 dias" },
  { key: "de4a7", label: "4 a 7 dias" },
  { key: "mais7", label: "Mais de 7 dias" },
];
export function faixaIdade(dias: number): FaixaIdade {
  if (dias <= 1) return "ate1";
  if (dias <= 3) return "de2a3";
  if (dias <= 7) return "de4a7";
  return "mais7";
}

/* ---------------- Formato da tela ---------------- */

export type Tempo = { qtd: number; media_h: number | null; mediana_h: number | null };
export type Indicadores = {
  desde: string;
  ate: string;
  hoje: string;
  /** Chegadas no período (na visão "só eu": das OABs da pessoa). */
  chegaram: number;
  pendentesDoPeriodo: number;
  triagem: Tempo;
  triagemPorPessoa: ({ user_id: string | null } & Tempo)[];
  triagemPorTribunal: ({ tribunal: string; chegaram: number; pendentes: number } & Tempo)[];
  confirmacao: Tempo;
  confirmacaoPorPessoa: ({ user_id: string | null } & Tempo)[];
  confirmacaoPorTribunal: ({ tribunal: string } & Tempo)[];
  /** Prazos do período ainda "a confirmar". */
  aConfirmar: number;
  prazos: ContagemFaixas;
  prazosPorPessoa: { user_id: string | null; faixas: ContagemFaixas }[];
  prazosPorTribunal: { tribunal: string; faixas: ContagemFaixas }[];
  caixa: Record<FaixaIdade, number> & { total: number; mais_antiga: string | null };
  porOab: { oab_id: string | null; rotulo: string; chegaram: number; pendentes: number }[];
  serie: { dia: string; chegaram: number; triadas: number }[];
  /** true = cálculo no servidor com limite de linhas (migração pendente): números podem estar incompletos. */
  parcial: boolean;
  /** "banco" (função SQL) ou "servidor" (sem a migração). */
  fonte: "banco" | "servidor";
};

/* ---------------- Leitura do jsonb do banco ---------------- */

const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const numOuNull = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const texto = (v: unknown): string => (typeof v === "string" ? v : "");
const uid = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const lista = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") as Record<string, unknown>[] : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
const tempo = (v: unknown): Tempo => { const o = obj(v); return { qtd: num(o.qtd), media_h: numOuNull(o.media_h), mediana_h: numOuNull(o.mediana_h) }; };

/** Rótulo da OAB: "SP 123.456 · Maria" (ou "OAB removida"). */
export function rotuloOab(uf: unknown, numero: unknown, titular: unknown): string {
  const u = texto(uf).trim().toUpperCase(), n = texto(numero).trim();
  if (!u && !n) return "OAB removida";
  const t = texto(titular).trim();
  return `${u} ${n}`.trim() + (t ? ` · ${t}` : "");
}

/** Pivota as linhas (pessoa, tribunal, faixa, qtd) do banco em totais por faixa, por pessoa e por tribunal. */
export function pivotarPrazos(linhas: { user_id: string | null; tribunal: string; faixa: FaixaPrazo; qtd: number }[]) {
  const total = faixasZeradas();
  const pessoas = new Map<string, ContagemFaixas>();
  const tribunais = new Map<string, ContagemFaixas>();
  for (const l of linhas) {
    total[l.faixa] += l.qtd;
    const kp = l.user_id ?? "";
    const cp = pessoas.get(kp) ?? faixasZeradas(); cp[l.faixa] += l.qtd; pessoas.set(kp, cp);
    const ct = tribunais.get(l.tribunal) ?? faixasZeradas(); ct[l.faixa] += l.qtd; tribunais.set(l.tribunal, ct);
  }
  const ordem = (a: ContagemFaixas, b: ContagemFaixas) => totalFaixas(b) - totalFaixas(a);
  return {
    total,
    porPessoa: [...pessoas].map(([k, faixas]) => ({ user_id: k || null, faixas })).sort((a, b) => ordem(a.faixas, b.faixas)),
    porTribunal: [...tribunais].map(([tribunal, faixas]) => ({ tribunal, faixas })).sort((a, b) => ordem(a.faixas, b.faixas)),
  };
}

/** jsonb de public.indicadores_prazos → formato da tela. null se não parecer a resposta da função. */
export function lerIndicadoresDoBanco(v: unknown): Indicadores | null {
  const o = obj(v);
  if (!o.desde || !o.ate) return null;
  const tg = lista(o.triagem_grupos), cg = lista(o.confirmacao_grupos);
  const cheg = lista(o.chegadas_tribunal).map((x) => ({ tribunal: texto(x.tribunal), chegaram: num(x.chegaram), pendentes: num(x.pendentes) }));
  const tempoTrib = new Map(tg.filter((x) => x.tipo === "tribunal").map((x) => [texto(x.tribunal), tempo(x)]));
  const tribunais = new Set([...cheg.map((c) => c.tribunal), ...tempoTrib.keys()]);
  const triagemPorTribunal = [...tribunais].map((t) => {
    const c = cheg.find((x) => x.tribunal === t);
    return { tribunal: t, chegaram: c?.chegaram ?? 0, pendentes: c?.pendentes ?? 0, ...(tempoTrib.get(t) ?? { qtd: 0, media_h: null, mediana_h: null }) };
  }).sort((a, b) => b.chegaram - a.chegaram || b.qtd - a.qtd);
  const linhas = lista(o.prazos_linhas)
    .filter((x) => isFaixa(x.faixa))
    .map((x) => ({ user_id: uid(x.user_id), tribunal: texto(x.tribunal), faixa: x.faixa as FaixaPrazo, qtd: num(x.qtd) }));
  const pv = pivotarPrazos(linhas);
  const cx = obj(o.caixa);
  const desde = texto(o.desde).slice(0, 10), ate = texto(o.ate).slice(0, 10);
  return {
    desde, ate, hoje: texto(o.hoje).slice(0, 10) || ate,
    chegaram: cheg.reduce((s, c) => s + c.chegaram, 0),
    pendentesDoPeriodo: cheg.reduce((s, c) => s + c.pendentes, 0),
    triagem: tempo(o.triagem),
    triagemPorPessoa: tg.filter((x) => x.tipo === "pessoa").map((x) => ({ user_id: uid(x.user_id), ...tempo(x) })).sort((a, b) => b.qtd - a.qtd),
    triagemPorTribunal,
    confirmacao: tempo(o.confirmacao),
    confirmacaoPorPessoa: cg.filter((x) => x.tipo === "pessoa").map((x) => ({ user_id: uid(x.user_id), ...tempo(x) })).sort((a, b) => b.qtd - a.qtd),
    confirmacaoPorTribunal: cg.filter((x) => x.tipo === "tribunal").map((x) => ({ tribunal: texto(x.tribunal), ...tempo(x) })).sort((a, b) => b.qtd - a.qtd),
    aConfirmar: num(o.a_confirmar),
    prazos: pv.total, prazosPorPessoa: pv.porPessoa, prazosPorTribunal: pv.porTribunal,
    caixa: {
      total: num(cx.total), ate1: num(cx.ate1), de2a3: num(cx.de2a3), de4a7: num(cx.de4a7), mais7: num(cx.mais7),
      mais_antiga: typeof cx.mais_antiga === "string" ? cx.mais_antiga : null,
    },
    porOab: lista(o.por_oab).map((x) => ({ oab_id: uid(x.oab_id), rotulo: rotuloOab(x.uf, x.numero, x.titular), chegaram: num(x.chegaram), pendentes: num(x.pendentes) })),
    serie: lista(o.serie).map((x) => ({ dia: texto(x.dia).slice(0, 10), chegaram: num(x.chegaram), triadas: num(x.triadas) })),
    parcial: false,
    fonte: "banco",
  };
}

/* ---------------- Cálculo no servidor (sem a migração) ---------------- */

export type PubParaIndicador = {
  id: string; tribunal: string | null; oab_id: string | null; created_at: string; status: string; ativo?: boolean | null;
  read_at?: string | null; read_by?: string | null; discarded_at?: string | null; discarded_by?: string | null;
};
export type PrazoComOrigem = PrazoParaIndicador & {
  publication_id: string | null; assigned_to: string | null; confirmed_by: string | null; confirmed_at: string | null; tribunal: string | null;
};
export type OabParaIndicador = { id: string; uf: string | null; number: string | null; holder_name: string | null; owner_id?: string | null };

/**
 * Primeira triagem da publicação: quando e por quem (lida/sem providência ou descartada).
 * Só conta triagem de uma pessoa: o que uma regra da caixa arquivou sozinha (sem autor) não é triagem.
 */
export function triagemDe(p: Pick<PubParaIndicador, "read_at" | "read_by" | "discarded_at" | "discarded_by">): { em: string | null; por: string | null } {
  const r = p.read_at && Number.isFinite(Date.parse(p.read_at)) ? p.read_at : null;
  const d = p.discarded_at && Number.isFinite(Date.parse(p.discarded_at)) ? p.discarded_at : null;
  const [em, por] = r && (!d || Date.parse(r) <= Date.parse(d)) ? [r, p.read_by ?? null] : d ? [d, p.discarded_by ?? null] : [null, null];
  return por ? { em, por } : { em: null, por: null };
}

const tempoDe = (hs: number[]): Tempo => ({ qtd: hs.length, media_h: media(hs), mediana_h: mediana(hs) });
function agrupar<T>(xs: T[], chave: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) { const k = chave(x); const l = m.get(k); if (l) l.push(x); else m.set(k, [x]); }
  return m;
}

/**
 * Prazo confirmado, para o "tempo até confirmar". auto_agendado/revisado_em/revisado_por existem a partir da
 * migração 20261217000100_1 (prazo agendado automaticamente); sem elas, tudo conta como confirmação humana.
 */
export type ConfirmadoParaIndicador = {
  confirmed_by: string | null; confirmed_at: string; pub_created_at: string; tribunal: string | null;
  auto_agendado?: boolean | null; revisado_em?: string | null; revisado_por?: string | null;
};

/**
 * Quem confirmou e quando, contando só a confirmação de uma pessoa. Prazo agendado automaticamente nasce
 * "confirmado" no instante da leitura, sem ninguém: não vale como confirmação instantânea. Enquanto ninguém
 * revisou, fica de fora (null); revisado (Manter), conta a revisão (revisado_em, revisado_por).
 */
export function confirmacaoHumana(c: Pick<ConfirmadoParaIndicador, "confirmed_by" | "confirmed_at" | "auto_agendado" | "revisado_em" | "revisado_por">): { por: string | null; em: string } | null {
  if (c.auto_agendado) return c.revisado_em ? { por: c.revisado_por ?? null, em: c.revisado_em } : null;
  return c.confirmed_at ? { por: c.confirmed_by, em: c.confirmed_at } : null;
}

/**
 * Mesmo cálculo de public.indicadores_prazos, a partir das linhas já filtradas pelo escritório.
 * `pubsPeriodo`: publicações criadas no período; `pendentes`: todas com status "nova";
 * `prazos`: prazos com data fatal no período; `pubsDosPrazos`: chegada (created_at) das publicações dos prazos
 * confirmados no período. `pessoa` = visão "só eu".
 */
export function calcularIndicadores(input: {
  desde: string; ate: string; hoje: string;
  pubsPeriodo: PubParaIndicador[];
  pendentes: Pick<PubParaIndicador, "created_at" | "oab_id" | "ativo">[];
  prazos: PrazoComOrigem[];
  confirmados: ConfirmadoParaIndicador[];
  aConfirmar: { assigned_to: string | null }[];
  oabs: OabParaIndicador[];
  pessoa?: string | null;
  parcial?: boolean;
}): Indicadores {
  const { desde, ate, hoje, pessoa } = input;
  const minhasOabs = new Set(input.oabs.filter((o) => o.owner_id && o.owner_id === pessoa).map((o) => o.id));
  const daMinhaOab = (oab: string | null) => !pessoa || (!!oab && minhasOabs.has(oab));
  const pubs = input.pubsPeriodo.filter((p) => p.ativo !== false).map((p) => ({ ...p, tribunal: p.tribunal ?? "", tri: triagemDe(p) }));

  // Triagem
  const triadas = pubs.filter((p) => p.tri.em && (!pessoa || p.tri.por === pessoa)).map((p) => ({ por: p.tri.por, tribunal: p.tribunal, h: horasEntre(p.created_at, p.tri.em)! }));
  const chegadas = pubs.filter((p) => daMinhaOab(p.oab_id));
  const triagemPorPessoa = [...agrupar(triadas, (x) => x.por ?? "")].map(([k, xs]) => ({ user_id: k || null, ...tempoDe(xs.map((x) => x.h)) })).sort((a, b) => b.qtd - a.qtd);
  const tTrib = agrupar(triadas, (x) => x.tribunal);
  const cTrib = agrupar(chegadas, (x) => x.tribunal);
  const triagemPorTribunal = [...new Set([...cTrib.keys(), ...tTrib.keys()])].map((t) => ({
    tribunal: t, chegaram: cTrib.get(t)?.length ?? 0, pendentes: (cTrib.get(t) ?? []).filter((p) => p.status === "nova").length,
    ...tempoDe((tTrib.get(t) ?? []).map((x) => x.h)),
  })).sort((a, b) => b.chegaram - a.chegaram || b.qtd - a.qtd);

  // Confirmação (só a humana: agendado automaticamente conta pela revisão, e não conta enquanto ninguém revisou)
  const conf = input.confirmados
    .map((c) => ({ c, hum: confirmacaoHumana(c) }))
    .filter((x): x is { c: (typeof input.confirmados)[number]; hum: { por: string | null; em: string } } => !!x.hum && (!pessoa || x.hum.por === pessoa))
    .map(({ c, hum }) => ({ por: hum.por, tribunal: c.tribunal ?? "", h: horasEntre(c.pub_created_at, hum.em) }))
    .filter((c): c is { por: string | null; tribunal: string; h: number } => c.h != null);

  // Prazos
  const linhas: { user_id: string | null; tribunal: string; faixa: FaixaPrazo; qtd: number }[] = [];
  for (const d of input.prazos) {
    const fim = d.data_fim ? String(d.data_fim).slice(0, 10) : null;
    if (!fim || fim < desde || fim > ate) continue;
    const faixa = classificarPrazo(d, hoje);
    if (!faixa) continue;
    const quem = d.assigned_to ?? d.confirmed_by ?? null;
    if (pessoa && quem !== pessoa) continue;
    linhas.push({ user_id: quem, tribunal: d.tribunal ?? "", faixa, qtd: 1 });
  }
  const pv = pivotarPrazos(linhas);

  // Caixa por idade
  const caixa = { total: 0, ate1: 0, de2a3: 0, de4a7: 0, mais7: 0, mais_antiga: null as string | null };
  for (const p of input.pendentes) {
    if (p.ativo === false || !daMinhaOab(p.oab_id)) continue;
    const dia = diaBR(p.created_at);
    if (!dia) continue;
    caixa.total++;
    caixa[faixaIdade(diasEntre(dia, hoje))]++;
    if (!caixa.mais_antiga || p.created_at < caixa.mais_antiga) caixa.mais_antiga = p.created_at;
  }

  // Por OAB
  const oabPorId = new Map(input.oabs.map((o) => [o.id, o]));
  const porOab = [...agrupar(chegadas, (p) => p.oab_id ?? "")].map(([k, xs]) => {
    const o = k ? oabPorId.get(k) : undefined;
    return { oab_id: k || null, rotulo: o ? rotuloOab(o.uf, o.number, o.holder_name) : "OAB removida", chegaram: xs.length, pendentes: xs.filter((p) => p.status === "nova").length };
  }).sort((a, b) => b.chegaram - a.chegaram).slice(0, 50);

  // Série diária
  const serie: Indicadores["serie"] = [];
  for (let d = desde; d <= ate; d = addDias(d, 1)) serie.push({ dia: d, chegaram: 0, triadas: 0 });
  const idx = new Map(serie.map((s, i) => [s.dia, i]));
  for (const p of chegadas) { const i = idx.get(diaBR(p.created_at) ?? ""); if (i != null) serie[i].chegaram++; }
  for (const p of pubs) {
    if (!p.tri.em || (pessoa && p.tri.por !== pessoa)) continue;
    const i = idx.get(diaBR(p.tri.em) ?? ""); if (i != null) serie[i].triadas++;
  }

  return {
    desde, ate, hoje,
    chegaram: chegadas.length,
    pendentesDoPeriodo: chegadas.filter((p) => p.status === "nova").length,
    triagem: tempoDe(triadas.map((x) => x.h)),
    triagemPorPessoa, triagemPorTribunal,
    confirmacao: tempoDe(conf.map((c) => c.h)),
    confirmacaoPorPessoa: [...agrupar(conf, (c) => c.por ?? "")].map(([k, xs]) => ({ user_id: k || null, ...tempoDe(xs.map((x) => x.h)) })).sort((a, b) => b.qtd - a.qtd),
    confirmacaoPorTribunal: [...agrupar(conf, (c) => c.tribunal)].map(([t, xs]) => ({ tribunal: t, ...tempoDe(xs.map((x) => x.h)) })).sort((a, b) => b.qtd - a.qtd),
    aConfirmar: input.aConfirmar.filter((d) => !pessoa || d.assigned_to === pessoa).length,
    prazos: pv.total, prazosPorPessoa: pv.porPessoa, prazosPorTribunal: pv.porTribunal,
    caixa, porOab, serie,
    parcial: !!input.parcial,
    fonte: "servidor",
  };
}

/* ---------------- CSV ---------------- */

/** Célula de CSV (separador ;). Protege contra fórmulas (=, +, -, @) ao abrir no Excel. */
export function celulaCSV(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  let s = typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(1).replace(".", ",")) : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function montarCSV(cabecalho: string[], linhas: (string | number | null)[][]): string {
  const l = [cabecalho, ...linhas].map((r) => r.map(celulaCSV).join(";"));
  return `﻿${l.join("\r\n")}\r\n`;
}

const horas1 = (h: number | null) => (h == null ? null : Math.round(h * 10) / 10);
export const rotuloTribunal = (t: string | null | undefined) => (t && t.trim() ? t : "Sem tribunal");

/**
 * CSV "longo" (uma linha por número): Seção; Grupo; Indicador; Valor; Unidade.
 * `nome(uid)` devolve o nome da pessoa (ou "Sem responsável").
 */
export function csvIndicadores(d: Indicadores, nome: (uid: string | null) => string): string {
  const L: (string | number | null)[][] = [];
  const add = (secao: string, grupo: string, indicador: string, valor: number | string | null, unidade: string) => L.push([secao, grupo, indicador, valor, unidade]);
  const tempoLinhas = (secao: string, grupo: string, t: Tempo, unidade = "publicações") => {
    add(secao, grupo, "Quantidade", t.qtd, unidade);
    add(secao, grupo, "Tempo médio", horas1(t.media_h), "horas");
    add(secao, grupo, "Tempo mediano", horas1(t.mediana_h), "horas");
  };
  add("Período", "", "De", d.desde.split("-").reverse().join("/"), "data");
  add("Período", "", "Até", d.ate.split("-").reverse().join("/"), "data");
  add("Caixa", "Chegadas no período", "Publicações", d.chegaram, "publicações");
  add("Caixa", "Chegadas no período", "Ainda para ler", d.pendentesDoPeriodo, "publicações");
  tempoLinhas("Até a triagem", "Todos", d.triagem);
  for (const p of d.triagemPorPessoa) tempoLinhas("Até a triagem", nome(p.user_id), p);
  for (const t of d.triagemPorTribunal) { tempoLinhas("Até a triagem", rotuloTribunal(t.tribunal), t); add("Até a triagem", rotuloTribunal(t.tribunal), "Chegaram", t.chegaram, "publicações"); }
  tempoLinhas("Até confirmar o prazo", "Todos", d.confirmacao, "prazos");
  add("Até confirmar o prazo", "Todos", "Ainda a confirmar", d.aConfirmar, "prazos");
  for (const p of d.confirmacaoPorPessoa) tempoLinhas("Até confirmar o prazo", nome(p.user_id), p, "prazos");
  for (const t of d.confirmacaoPorTribunal) tempoLinhas("Até confirmar o prazo", rotuloTribunal(t.tribunal), t, "prazos");
  const faixas = (grupo: string, c: ContagemFaixas, secao: string) => { for (const f of FAIXAS_PRAZO) add(secao, grupo, f.label, c[f.key], "prazos"); };
  faixas("Todos", d.prazos, "Prazos do período");
  for (const p of d.prazosPorPessoa) faixas(nome(p.user_id), p.faixas, "Prazos por pessoa");
  for (const t of d.prazosPorTribunal) faixas(rotuloTribunal(t.tribunal), t.faixas, "Prazos por tribunal");
  add("Caixa para ler", "Todas", "Total", d.caixa.total, "publicações");
  for (const f of FAIXAS_IDADE) add("Caixa para ler", "Por idade", f.label, d.caixa[f.key], "publicações");
  for (const o of d.porOab) { add("Por OAB", o.rotulo, "Chegaram", o.chegaram, "publicações"); add("Por OAB", o.rotulo, "Ainda para ler", o.pendentes, "publicações"); }
  for (const s of d.serie) { add("Por dia", s.dia.split("-").reverse().join("/"), "Chegaram", s.chegaram, "publicações"); add("Por dia", s.dia.split("-").reverse().join("/"), "Triadas", s.triadas, "publicações"); }
  return montarCSV(["Seção", "Grupo", "Indicador", "Valor", "Unidade"], L);
}

/* ---------------- Tabelas da tela ---------------- */

export type LinhaPessoa = { user_id: string | null; triagem: Tempo; confirmacao: Tempo; faixas: ContagemFaixas };
export type LinhaTribunal = { tribunal: string; chegaram: number; pendentes: number; triagem: Tempo; confirmacao: Tempo; faixas: ContagemFaixas };
const TEMPO_ZERO: Tempo = { qtd: 0, media_h: null, mediana_h: null };

/** Junta triagem, confirmação e prazos por pessoa (quem tem mais movimento primeiro). */
export function linhasPorPessoa(d: Indicadores): LinhaPessoa[] {
  const m = new Map<string, LinhaPessoa>();
  const linha = (u: string | null) => {
    const k = u ?? "";
    let l = m.get(k);
    if (!l) { l = { user_id: u, triagem: TEMPO_ZERO, confirmacao: TEMPO_ZERO, faixas: faixasZeradas() }; m.set(k, l); }
    return l;
  };
  for (const t of d.triagemPorPessoa) linha(t.user_id).triagem = { qtd: t.qtd, media_h: t.media_h, mediana_h: t.mediana_h };
  for (const c of d.confirmacaoPorPessoa) linha(c.user_id).confirmacao = { qtd: c.qtd, media_h: c.media_h, mediana_h: c.mediana_h };
  for (const p of d.prazosPorPessoa) linha(p.user_id).faixas = p.faixas;
  const peso = (l: LinhaPessoa) => l.triagem.qtd + l.confirmacao.qtd + totalFaixas(l.faixas);
  return [...m.values()].sort((a, b) => (a.user_id === null ? 1 : 0) - (b.user_id === null ? 1 : 0) || peso(b) - peso(a));
}

/** Junta chegadas, tempos e prazos por tribunal. */
export function linhasPorTribunal(d: Indicadores): LinhaTribunal[] {
  const m = new Map<string, LinhaTribunal>();
  const linha = (t: string) => {
    let l = m.get(t);
    if (!l) { l = { tribunal: t, chegaram: 0, pendentes: 0, triagem: TEMPO_ZERO, confirmacao: TEMPO_ZERO, faixas: faixasZeradas() }; m.set(t, l); }
    return l;
  };
  for (const t of d.triagemPorTribunal) { const l = linha(t.tribunal); l.chegaram = t.chegaram; l.pendentes = t.pendentes; l.triagem = { qtd: t.qtd, media_h: t.media_h, mediana_h: t.mediana_h }; }
  for (const c of d.confirmacaoPorTribunal) linha(c.tribunal).confirmacao = { qtd: c.qtd, media_h: c.media_h, mediana_h: c.mediana_h };
  for (const p of d.prazosPorTribunal) linha(p.tribunal).faixas = p.faixas;
  const peso = (l: LinhaTribunal) => l.chegaram + totalFaixas(l.faixas);
  return [...m.values()].sort((a, b) => (a.tribunal ? 0 : 1) - (b.tribunal ? 0 : 1) || peso(b) - peso(a));
}
