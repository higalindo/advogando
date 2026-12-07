/**
 * Calculadora de atualização de débitos judiciais — matemática PURA (sem rede, sem banco, sem React).
 * Pode ser importada pelo cliente (tela da calculadora) e pelos testes (tests/calculo-judicial.test.ts).
 *
 * Convenções adotadas (todas aparecem na tela e na memória de cálculo):
 *
 * 1. Correção monetária mês a mês. O índice de cada mês (variação % publicada pelo IBGE/FGV/BCB) mede a
 *    inflação DENTRO daquele mês. Um valor com data-base em março/2026 corrigido até junho/2026 recebe os
 *    índices de março, abril e maio (do mês da data-base até o mês ANTERIOR ao da data final). Opção
 *    `incluirMesFinal` acrescenta o índice do mês da data final.
 *    Fator acumulado = Π (1 + índice/100). Para a Selic, o padrão é a soma simples das taxas mensais
 *    ("acumulada mensalmente", prática do Manual de Cálculos da Justiça Federal e da Receita): fator = 1 + Σ/100;
 *    `selicComposta` troca para o produto.
 *    Deflação (índice negativo) é aplicada, mas, por padrão, o valor nunca fica abaixo do nominal
 *    (STJ, Tema 678: aplicam-se os índices negativos, "preservado o seu valor nominal").
 *
 * 2. Juros de mora sobre o valor JÁ corrigido, contados a partir de `juros.desde` (citação, evento danoso,
 *    vencimento…) ou da data do lançamento, o que for MAIS TARDE. Juros simples (não capitalizados).
 *    - "pro_rata" (pro rata die): em cada mês do período, fração = dias do período naquele mês ÷ dias do mês.
 *      Ex.: de 15/03 a 15/05 → 17/31 de março + abril inteiro + 14/31 de maio = 2 meses.
 *    - "mes_cheio": 1 taxa inteira por mês de competência, do mês do início até o mês anterior ao da data
 *      final, sem fração de dias (mesma regra da correção).
 *    - Selic como juros e taxa legal do art. 406 do CC (Selic − IPCA, mínimo zero no mês — Lei 14.905/2024):
 *      soma das taxas mensais dos meses de competência (mesma regra da correção).
 *
 * 3. Quando o índice é a Selic (EC 113/2021, art. 3º), ela já engloba correção E juros: os juros de mora são
 *    ignorados, a menos que a pessoa marque `jurosComSelic` (escolha explícita, com aviso).
 *
 * 4. Pagamentos parciais: cada pagamento é atualizado pelos mesmos critérios (correção e juros a partir da data
 *    dele) até a data final e abatido do total ("dedução atualizada"). Não aplica a imputação do art. 354 do CC.
 *
 * 5. Multa (ex.: art. 523, § 1º, CPC — 10%) incide sobre o saldo atualizado (corrigido + juros − pagamentos).
 *    Honorários (ex.: 10%) incidem sobre o mesmo saldo atualizado, SEM a multa (STJ, REsp 1.757.033/DF: no
 *    art. 523, § 1º, a multa não entra na base dos honorários). `honorariosSobreMulta` inclui a multa na base,
 *    por escolha explícita (ex.: decisão que manda assim), com aviso.
 *
 * 6. Arredondamento em centavos SÓ no fim: toda a conta corre em precisão cheia; os valores exibidos são
 *    arredondados (meio para cima, longe do zero) apenas na saída.
 */

/** Primeiro mês inteiro sob a taxa legal da Lei 14.905/2024 (vigência em 30/08/2024). */
const VIGENCIA_TAXA_LEGAL = "2024-09";

export type SerieKey = "ipca_e" | "inpc" | "igpm" | "ipca" | "selic";
export type IndiceCorrecao = SerieKey | "nenhum";
export type TipoJuros = "nenhum" | "1am" | "05am" | "personalizado" | "selic" | "legal_406";
export type ConvencaoJuros = "pro_rata" | "mes_cheio";

/** Série mensal: "AAAA-MM" → variação % do mês (ex.: 0.16 = 0,16%). */
export type Serie = Record<string, number>;

/** Códigos SGS do Banco Central (conferidos em 06/12/2026 por GET público em api.bcb.gov.br). */
export const SERIES_SGS: Record<SerieKey, { codigo: number; nome: string; fonte: string }> = {
  ipca_e: { codigo: 10764, nome: "IPCA-E", fonte: "IBGE (SGS 10764)" },
  inpc: { codigo: 188, nome: "INPC", fonte: "IBGE (SGS 188)" },
  igpm: { codigo: 189, nome: "IGP-M", fonte: "FGV (SGS 189)" },
  ipca: { codigo: 433, nome: "IPCA", fonte: "IBGE (SGS 433)" },
  selic: { codigo: 4390, nome: "Selic mensal", fonte: "BCB (SGS 4390)" },
};

export const INDICE_LABEL: Record<IndiceCorrecao, string> = {
  ipca_e: "IPCA-E", inpc: "INPC", igpm: "IGP-M", ipca: "IPCA", selic: "Selic (correção + juros)", nenhum: "Sem correção",
};

export const JUROS_LABEL: Record<TipoJuros, string> = {
  nenhum: "Sem juros de mora",
  "1am": "1% ao mês (simples)",
  "05am": "0,5% ao mês (simples)",
  personalizado: "Taxa personalizada (% ao mês, simples)",
  selic: "Selic (soma das taxas mensais)",
  legal_406: "Taxa legal art. 406 CC (Selic − IPCA)",
};

export const CONVENCAO_LABEL: Record<ConvencaoJuros, string> = {
  pro_rata: "Pro rata die (fração de dias em cada mês)",
  mes_cheio: "Mês cheio (1 taxa por mês, sem fração de dias)",
};

export const AVISO_GERAL = "Confira com a decisão judicial; índices e critérios variam por tribunal e por tema.";

export type Lancamento = { id?: string; descricao?: string; valor: number; data: string };

export type EntradaCalculo = {
  lancamentos: Lancamento[];
  pagamentos?: Lancamento[];
  /** AAAA-MM-DD */
  dataFinal: string;
  indice: IndiceCorrecao;
  juros: { tipo: TipoJuros; taxaMensal?: number | null; desde?: string | null; convencao?: ConvencaoJuros };
  /** Índice = Selic e mesmo assim aplicar juros de mora (não recomendado). */
  jurosComSelic?: boolean;
  /** Selic composta (produto) em vez da soma simples. */
  selicComposta?: boolean;
  /** Aplica também o índice do mês da data final. */
  incluirMesFinal?: boolean;
  /** Não deixa a deflação reduzir abaixo do nominal (padrão: true). */
  preservarNominal?: boolean;
  multaPct?: number | null;
  honorariosPct?: number | null;
  /** Honorários sobre saldo + multa (padrão: só sobre o saldo, sem a multa). Escolha explícita, com aviso. */
  honorariosSobreMulta?: boolean;
  series: Partial<Record<SerieKey, Serie>>;
};

export type LinhaMemoria = {
  mes: string;
  /** Variação % do índice de correção aplicada no mês (null = mês fora da correção). */
  indicePct: number | null;
  /** O índice do mês ainda não foi publicado: repetimos o último disponível. */
  estimado: boolean;
  fatorAcumulado: number;
  valorCorrigido: number;
  /** Taxa de juros do mês, em % (já com a fração de dias, se pro rata). */
  jurosPct: number;
  /** Juros do mês em R$ (sobre o valor corrigido final). */
  jurosValor: number;
  jurosAcumuladoPct: number;
};

export type ResultadoParcela = {
  id?: string;
  descricao?: string;
  tipo: "lancamento" | "pagamento";
  data: string;
  valor: number;
  fator: number;
  corrigido: number;
  jurosDesde: string | null;
  jurosPct: number;
  juros: number;
  atualizado: number;
  linhas: LinhaMemoria[];
};

export type ResultadoCalculo = {
  parcelas: ResultadoParcela[];
  /** Somas em precisão cheia (use `r2` para exibir). */
  principal: number;
  corrigido: number;
  juros: number;
  pagamentos: number;
  saldo: number;
  multa: number;
  honorarios: number;
  total: number;
  /** Total arredondado em centavos (o único arredondamento da conta). */
  totalCentavos: number;
  jurosAplicados: boolean;
  avisos: string[];
};

/* ===================== datas ===================== */

const RE_DATA = /^(\d{4})-(\d{2})-(\d{2})$/;
const RE_MES = /^(\d{4})-(\d{2})$/;

export function dataValida(s: string | null | undefined): s is string {
  if (!s) return false;
  const m = RE_DATA.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1) return false;
  return d <= diasNoMes(`${m[1]}-${m[2]}`);
}

/** "AAAA-MM-DD" → "AAAA-MM". */
export const mesDe = (data: string) => data.slice(0, 7);

export function diasNoMes(mes: string): number {
  const m = RE_MES.exec(mes);
  if (!m) return 30;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
}

export function proximoMes(mes: string): string {
  const [y, m] = mes.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** Meses de `inicio` a `fim` (inclusive). Vazio se inicio > fim. */
export function mesesEntre(inicio: string, fim: string): string[] {
  const out: string[] = [];
  for (let m = inicio; m <= fim && out.length < 2400; m = proximoMes(m)) out.push(m);
  return out;
}

const diaDe = (data: string) => Number(data.slice(8, 10));

/** "AAAA-MM" → "mm/aaaa". */
export const mesBR = (mes: string) => `${mes.slice(5, 7)}/${mes.slice(0, 4)}`;
/** "AAAA-MM-DD" → "dd/mm/aaaa". */
export const dataBR = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/* ===================== números ===================== */

/** Arredonda em centavos, meio para cima (longe do zero). */
export function r2(x: number): number {
  if (!Number.isFinite(x)) return 0;
  const s = x < 0 ? -1 : 1;
  return (s * Math.round(Math.abs(x) * 100 + 1e-9)) / 100;
}

export function brl(x: number): string {
  return r2(x).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** Percentual com vírgula, até `casas` decimais. */
export function pct(x: number, casas = 4): string {
  return `${x.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: casas })}%`;
}

/** "1.234,56" / "1234.56" / "R$ 1.234,56" → 1234.56 (null se inválido). */
export function parseValorBR(s: string): number | null {
  const t = String(s ?? "").replace(/[R$\s]/g, "").trim();
  if (!t) return null;
  let n: string;
  if (t.includes(",")) n = t.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) n = t.replace(/\./g, "");
  else n = t;
  if (!/^-?\d+(\.\d+)?$/.test(n)) return null;
  const v = Number(n);
  return Number.isFinite(v) ? v : null;
}

/* ===================== séries do BCB ===================== */

/** Converte a resposta do SGS ([{ data: "01/06/2026", valor: "0.16" }]) em Serie. Ignora linhas inválidas. */
export function parseSerieBCB(json: unknown): Serie {
  const out: Serie = {};
  if (!Array.isArray(json)) return out;
  for (const row of json) {
    if (!row || typeof row !== "object") continue;
    const { data, valor } = row as { data?: unknown; valor?: unknown };
    const m = typeof data === "string" ? /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(data) : null;
    const v = typeof valor === "string" || typeof valor === "number" ? Number(valor) : NaN;
    if (!m || !Number.isFinite(v)) continue;
    out[`${m[3]}-${m[2]}`] = v;
  }
  return out;
}

export function ultimoMes(serie: Serie | undefined): string | null {
  if (!serie) return null;
  const ks = Object.keys(serie).sort();
  return ks.length ? ks[ks.length - 1] : null;
}

function primeiroMes(serie: Serie): string | null {
  const ks = Object.keys(serie).sort();
  return ks.length ? ks[0] : null;
}

export class ErroCalculo extends Error {}

/**
 * Valor do mês na série. Mês posterior ao último publicado: repete o último disponível (estimado = true).
 * Mês anterior ao início da série ou buraco no meio: erro (não inventamos índice do passado).
 */
export function valorDoMes(serie: Serie | undefined, mes: string, nome: string): { valor: number; estimado: boolean } {
  if (!serie || !Object.keys(serie).length) throw new ErroCalculo(`Série ${nome} indisponível.`);
  if (mes in serie) return { valor: serie[mes], estimado: false };
  const ult = ultimoMes(serie)!;
  if (mes > ult) return { valor: serie[ult], estimado: true };
  const pri = primeiroMes(serie)!;
  if (mes < pri) throw new ErroCalculo(`${nome}: não há índice para ${mesBR(mes)} (a série começa em ${mesBR(pri)}).`);
  throw new ErroCalculo(`${nome}: falta o índice de ${mesBR(mes)}.`);
}

/** Séries necessárias para a entrada. */
export function seriesNecessarias(e: Pick<EntradaCalculo, "indice" | "juros" | "jurosComSelic">): SerieKey[] {
  const s = new Set<SerieKey>();
  if (e.indice !== "nenhum") s.add(e.indice);
  const jurosValem = e.indice !== "selic" || e.jurosComSelic;
  if (jurosValem && e.juros.tipo === "selic") s.add("selic");
  if (jurosValem && e.juros.tipo === "legal_406") { s.add("selic"); s.add("ipca"); }
  return [...s];
}

/* ===================== cálculo ===================== */

function taxaFixa(j: EntradaCalculo["juros"]): number | null {
  if (j.tipo === "1am") return 1;
  if (j.tipo === "05am") return 0.5;
  if (j.tipo === "personalizado") return Number(j.taxaMensal) || 0;
  return null;
}

/** Fração do mês `mes` coberta pelo período [inicio, fim) (datas AAAA-MM-DD). */
export function fracaoDoMes(mes: string, inicio: string, fim: string): number {
  const dias = diasNoMes(mes);
  const ini = mesDe(inicio) === mes ? diaDe(inicio) : mesDe(inicio) < mes ? 1 : dias + 1;
  const end = mesDe(fim) === mes ? diaDe(fim) : mesDe(fim) > mes ? dias + 1 : 1;
  return Math.max(0, end - ini) / dias;
}

type Ctx = {
  e: EntradaCalculo;
  avisos: Set<string>;
  /** Meses ainda não publicados, por série (viram um aviso só por série). */
  estimados: Map<SerieKey, Set<string>>;
  jurosAplicados: boolean;
};

function estimar(ctx: Ctx, k: SerieKey, mes: string) {
  const s = ctx.estimados.get(k) ?? new Set<string>();
  s.add(mes);
  ctx.estimados.set(k, s);
}

function calcularParcela(l: Lancamento, tipo: "lancamento" | "pagamento", ctx: Ctx): ResultadoParcela {
  const { e } = ctx;
  const mesIni = mesDe(l.data);
  const mesFim = mesDe(e.dataFinal);
  const ultimoCorr = e.incluirMesFinal ? mesFim : mesFim > mesIni ? mesAnterior(mesFim) : null;
  const meses = mesesEntre(mesIni, mesFim);
  const selicComp = !!e.selicComposta;
  const preservar = e.preservarNominal !== false;

  // Juros: início = o mais tarde entre "desde" e a data do lançamento.
  const desde = dataValida(e.juros.desde) ? e.juros.desde : l.data;
  const jurosIni = desde > l.data ? desde : l.data;
  const temJuros = ctx.jurosAplicados && jurosIni < e.dataFinal;
  const fixa = taxaFixa(e.juros);
  const conv: ConvencaoJuros = e.juros.convencao ?? "pro_rata";
  const mesJurosIni = mesDe(jurosIni);

  // 1ª passada: fator de correção e taxa de juros por mês.
  let produto = 1;
  let soma = 0;
  const brutas: { mes: string; idx: number | null; estimado: boolean; fator: number; jurosPct: number }[] = [];
  for (const mes of meses) {
    let idx: number | null = null;
    let estimado = false;
    if (e.indice !== "nenhum" && ultimoCorr && mes <= ultimoCorr) {
      const v = valorDoMes(e.series[e.indice], mes, SERIES_SGS[e.indice].nome);
      idx = v.valor;
      estimado = v.estimado;
      if (estimado) estimar(ctx, e.indice, mes);
      produto *= 1 + idx / 100;
      soma += idx;
    }
    const fator = e.indice === "selic" && !selicComp ? 1 + soma / 100 : produto;

    let jurosPct = 0;
    if (temJuros && mes >= mesJurosIni) {
      if (fixa !== null) {
        if (conv === "pro_rata") jurosPct = fixa * fracaoDoMes(mes, jurosIni, e.dataFinal);
        else if (ultimoCorrJuros(e, mes, mesFim)) jurosPct = fixa;
      } else if (ultimoCorrJuros(e, mes, mesFim)) {
        const selic = valorDoMes(e.series.selic, mes, "Selic");
        if (selic.estimado) estimar(ctx, "selic", mes);
        if (e.juros.tipo === "selic") jurosPct = selic.valor;
        else if (e.juros.tipo === "legal_406") {
          if (mes < VIGENCIA_TAXA_LEGAL) ctx.avisos.add("A taxa legal do art. 406 do CC (Selic − IPCA, Lei 14.905/2024) vale a partir de 30/08/2024. Há meses de juros anteriores a isso: confira a regra aplicável ao período anterior (ex.: 1% a.m. ou Selic) e, se for o caso, faça cálculos separados.");
          const ipca = valorDoMes(e.series.ipca, mes, "IPCA");
          if (ipca.estimado) estimar(ctx, "ipca", mes);
          jurosPct = Math.max(0, selic.valor - ipca.valor);
        }
      }
    }
    brutas.push({ mes, idx, estimado, fator, jurosPct });
  }

  const fatorBruto = brutas.length ? brutas[brutas.length - 1].fator : 1;
  const fator = preservar && fatorBruto < 1 ? 1 : fatorBruto;
  if (preservar && fatorBruto < 1) ctx.avisos.add("Houve deflação no período de algum lançamento: o valor foi mantido no nominal (STJ, Tema 678).");
  const corrigido = l.valor * fator;
  const jurosPctTotal = brutas.reduce((s, b) => s + b.jurosPct, 0);
  const juros = corrigido * jurosPctTotal / 100;

  let acum = 0;
  const linhas: LinhaMemoria[] = brutas.map((b) => {
    acum += b.jurosPct;
    const f = preservar && b.fator < 1 ? 1 : b.fator;
    return {
      mes: b.mes, indicePct: b.idx, estimado: b.estimado, fatorAcumulado: f, valorCorrigido: l.valor * f,
      jurosPct: b.jurosPct, jurosValor: corrigido * b.jurosPct / 100, jurosAcumuladoPct: acum,
    };
  });

  return {
    id: l.id, descricao: l.descricao, tipo, data: l.data, valor: l.valor, fator, corrigido,
    jurosDesde: temJuros ? jurosIni : null, jurosPct: jurosPctTotal, juros, atualizado: corrigido + juros, linhas,
  };
}

/** Juros por mês de competência (mês cheio, Selic, taxa legal): do mês do início ao anterior ao final (ou o final, se incluído). */
function ultimoCorrJuros(e: EntradaCalculo, mes: string, mesFim: string): boolean {
  return e.incluirMesFinal ? mes <= mesFim : mes < mesFim;
}

function mesAnterior(mes: string): string {
  const [y, m] = mes.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Valida a entrada; devolve a lista de problemas (vazia = ok). */
export function validarEntrada(e: EntradaCalculo): string[] {
  const erros: string[] = [];
  if (!dataValida(e.dataFinal)) erros.push("Informe a data final.");
  if (!e.lancamentos.length) erros.push("Inclua ao menos um valor.");
  e.lancamentos.forEach((l, i) => {
    const n = e.lancamentos.length > 1 ? ` (lançamento ${i + 1})` : "";
    if (!(l.valor > 0)) erros.push(`Valor inválido${n}.`);
    if (!dataValida(l.data)) erros.push(`Data-base inválida${n}.`);
    else if (dataValida(e.dataFinal) && l.data > e.dataFinal) erros.push(`A data-base${n} é posterior à data final.`);
  });
  (e.pagamentos ?? []).forEach((p, i) => {
    if (!(p.valor > 0)) erros.push(`Valor do pagamento ${i + 1} inválido.`);
    if (!dataValida(p.data)) erros.push(`Data do pagamento ${i + 1} inválida.`);
    else if (dataValida(e.dataFinal) && p.data > e.dataFinal) erros.push(`O pagamento ${i + 1} é posterior à data final.`);
  });
  if (e.juros.tipo === "personalizado" && !(Number(e.juros.taxaMensal) > 0)) erros.push("Informe a taxa de juros personalizada (% ao mês).");
  if (e.juros.desde && !dataValida(e.juros.desde)) erros.push("Data de início dos juros inválida.");
  for (const [k, v] of [["multa", e.multaPct], ["honorários", e.honorariosPct]] as const) {
    if (v != null && (!(Number(v) >= 0) || Number(v) > 100)) erros.push(`Percentual de ${k} inválido.`);
  }
  return erros;
}

/** Calcula tudo. Lança ErroCalculo se faltar índice no passado ou a entrada for inválida. */
export function calcular(e: EntradaCalculo): ResultadoCalculo {
  const erros = validarEntrada(e);
  if (erros.length) throw new ErroCalculo(erros.join(" "));

  const avisos = new Set<string>();
  let jurosAplicados = e.juros.tipo !== "nenhum";
  if (e.indice === "selic" && jurosAplicados && !e.jurosComSelic) {
    jurosAplicados = false;
    avisos.add("A Selic já engloba correção monetária e juros de mora (EC 113/2021, art. 3º): os juros escolhidos NÃO foram somados, para não cobrar juros em dobro.");
  } else if (e.indice === "selic" && jurosAplicados) {
    avisos.add("Atenção: Selic com juros de mora adicionais — só use se a decisão determinar expressamente.");
  }
  if (jurosAplicados && e.juros.tipo === "selic" && e.indice !== "selic" && e.indice !== "nenhum") {
    avisos.add(`Selic como juros já embute inflação; somada à correção pelo ${INDICE_LABEL[e.indice]} pode haver dupla correção. Para a taxa legal do art. 406 do CC (Lei 14.905/2024), use "Selic − IPCA".`);
  }
  const ctx: Ctx = { e, avisos, estimados: new Map(), jurosAplicados };

  const parcelas = [
    ...e.lancamentos.map((l) => calcularParcela(l, "lancamento", ctx)),
    ...(e.pagamentos ?? []).map((p) => calcularParcela(p, "pagamento", ctx)),
  ];
  for (const [k, meses] of ctx.estimados) {
    const lista = [...meses].sort().map(mesBR);
    const ult = ultimoMes(e.series[k]);
    avisos.add(`${SERIES_SGS[k].nome} ainda não publicado para ${lista.join(", ")}: repetimos o último índice disponível${ult ? ` (${mesBR(ult)})` : ""}. Refaça o cálculo quando sair.`);
  }
  const lanc = parcelas.filter((p) => p.tipo === "lancamento");
  const pags = parcelas.filter((p) => p.tipo === "pagamento");
  const principal = lanc.reduce((s, p) => s + p.valor, 0);
  const corrigido = lanc.reduce((s, p) => s + p.corrigido, 0);
  const juros = lanc.reduce((s, p) => s + p.juros, 0);
  const pagamentos = pags.reduce((s, p) => s + p.atualizado, 0);
  const saldo = corrigido + juros - pagamentos;
  const base = Math.max(0, saldo);
  const multa = base * (Number(e.multaPct) || 0) / 100;
  const sobreMulta = !!e.honorariosSobreMulta && multa > 0;
  const honorarios = (sobreMulta ? base + multa : base) * (Number(e.honorariosPct) || 0) / 100;
  if (sobreMulta && Number(e.honorariosPct)) avisos.add("Honorários calculados sobre o saldo + multa, por escolha explícita. No art. 523, § 1º, o STJ entende que a multa não entra na base dos honorários (REsp 1.757.033/DF).");
  const total = saldo + multa + honorarios;
  if (saldo < 0) avisos.add("Os pagamentos atualizados superam o débito: há saldo a favor do devedor.");

  return {
    parcelas, principal, corrigido, juros, pagamentos, saldo, multa, honorarios, total,
    totalCentavos: r2(total), jurosAplicados, avisos: [...avisos],
  };
}

/* ===================== saídas (CSV e texto) ===================== */

const num = (x: number, casas = 2) => x.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas, useGrouping: false });
const csvCell = (s: string) => (/[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** CSV (separador ";", vírgula decimal — abre direto no Excel em português). */
export function memoriaCSV(e: EntradaCalculo, r: ResultadoCalculo): string {
  const linhas: string[][] = [];
  linhas.push(["Memória de cálculo — atualização de débito judicial"]);
  linhas.push(["Gerado pelo advogando.io"]);
  linhas.push(["Data final", dataBR(e.dataFinal)]);
  linhas.push(["Correção", INDICE_LABEL[e.indice]]);
  linhas.push(["Juros", r.jurosAplicados ? JUROS_LABEL[e.juros.tipo] : "Não aplicados"]);
  linhas.push([]);
  linhas.push(["Tipo", "Descrição", "Data", "Mês", "Índice do mês (%)", "Estimado", "Fator acumulado", "Valor corrigido (R$)", "Juros do mês (%)", "Juros do mês (R$)", "Juros acumulados (%)"]);
  for (const p of r.parcelas) {
    const tipo = p.tipo === "pagamento" ? "Pagamento" : "Lançamento";
    for (const l of p.linhas) {
      linhas.push([
        tipo, p.descricao ?? "", dataBR(p.data), mesBR(l.mes), l.indicePct === null ? "" : num(l.indicePct, 4), l.estimado ? "sim" : "",
        num(l.fatorAcumulado, 8), num(l.valorCorrigido), num(l.jurosPct, 6), num(l.jurosValor), num(l.jurosAcumuladoPct, 6),
      ]);
    }
    linhas.push([tipo, p.descricao ?? "", dataBR(p.data), "Subtotal", "", "", num(p.fator, 8), num(p.corrigido), "", num(p.juros), num(p.jurosPct, 6)]);
  }
  linhas.push([]);
  linhas.push(["Resumo"]);
  linhas.push(["Principal", num(r.principal)]);
  linhas.push(["Corrigido", num(r.corrigido)]);
  linhas.push(["Juros de mora", num(r.juros)]);
  linhas.push(["(−) Pagamentos atualizados", num(r.pagamentos)]);
  linhas.push(["Saldo atualizado", num(r.saldo)]);
  linhas.push([`Multa (${num(Number(e.multaPct) || 0)}%)`, num(r.multa)]);
  linhas.push([`Honorários (${num(Number(e.honorariosPct) || 0)}%)`, num(r.honorarios)]);
  linhas.push(["Total", num(r.totalCentavos)]);
  linhas.push([]);
  for (const a of [...r.avisos, AVISO_GERAL]) linhas.push(["Aviso", a]);
  return "﻿" + linhas.map((l) => l.map(csvCell).join(";")).join("\r\n") + "\r\n";
}

/** Resumo em texto para colar em petição ou mensagem. */
export function resumoTexto(e: EntradaCalculo, r: ResultadoCalculo): string {
  const conv = e.juros.convencao ?? "pro_rata";
  const out: string[] = [];
  out.push(`Atualização de débito até ${dataBR(e.dataFinal)}`);
  out.push(`Correção monetária: ${INDICE_LABEL[e.indice]}${e.indice === "selic" ? (e.selicComposta ? " (composta)" : " (soma simples)") : ""}.`);
  if (r.jurosAplicados) {
    const taxa = e.juros.tipo === "personalizado" ? ` (${num(Number(e.juros.taxaMensal) || 0, 4)}% a.m.)` : "";
    const desde = dataValida(e.juros.desde) ? ` desde ${dataBR(e.juros.desde)}` : " desde a data de cada lançamento";
    const c = taxaFixa(e.juros) !== null ? `, ${conv === "pro_rata" ? "pro rata die" : "por mês cheio"}` : "";
    out.push(`Juros de mora: ${JUROS_LABEL[e.juros.tipo]}${taxa}${desde}${c}.`);
  } else out.push("Juros de mora: não aplicados.");
  out.push("");
  for (const p of r.parcelas) {
    const sinal = p.tipo === "pagamento" ? "(−) Pagamento" : "Lançamento";
    out.push(`${sinal}${p.descricao ? ` "${p.descricao}"` : ""} de ${brl(p.valor)} em ${dataBR(p.data)}: corrigido ${brl(p.corrigido)} (fator ${p.fator.toLocaleString("pt-BR", { maximumFractionDigits: 6 })}) + juros ${brl(p.juros)} = ${brl(p.atualizado)}`);
  }
  out.push("");
  out.push(`Principal: ${brl(r.principal)}`);
  out.push(`Corrigido: ${brl(r.corrigido)}`);
  out.push(`Juros de mora: ${brl(r.juros)}`);
  if (r.pagamentos) out.push(`(−) Pagamentos atualizados: ${brl(r.pagamentos)}`);
  out.push(`Saldo atualizado: ${brl(r.saldo)}`);
  if (Number(e.multaPct)) out.push(`Multa (${num(Number(e.multaPct))}%): ${brl(r.multa)}`);
  if (Number(e.honorariosPct)) out.push(`Honorários (${num(Number(e.honorariosPct))}%): ${brl(r.honorarios)}`);
  out.push(`TOTAL: ${brl(r.totalCentavos)}`);
  out.push("");
  for (const a of r.avisos) out.push(`Obs.: ${a}`);
  out.push(AVISO_GERAL);
  out.push("Gerado pelo advogando.io");
  return out.join("\n");
}
