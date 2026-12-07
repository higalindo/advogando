/**
 * Motor de prazos — DETERMINÍSTICO. A IA só sugere "quantos dias" e "qual regra";
 * a data sempre sai daqui, com cada passo explicado.
 *
 * Regras:
 *  - Lei 11.419/2006, art. 4º, §§3º e 4º: publicação = 1º dia útil seguinte à disponibilização;
 *    a contagem começa no 1º dia útil seguinte à publicação.
 *  - CPC art. 219: prazos processuais em dias úteis.  CPC art. 224: exclui o dia do começo.
 *  - CPC art. 220: suspensão de 20/12 a 20/01 (recesso / férias forenses).
 *  - CPC art. 183/186/229: prazo em dobro (Fazenda, Defensoria, litisconsortes c/ procuradores
 *    distintos em autos físicos).
 *  - CPP art. 798: prazos penais contínuos (corridos); vencendo em dia sem expediente,
 *    prorroga para o 1º dia útil.
 */

import type { Rito } from "@/lib/prazos-legais";

export type Contagem = "uteis" | "corridos";

/** `gerado`: veio da regra (feriadosNacionaisDoAno), não da tabela cadastrada. */
export type Holiday = { day: string; name: string; scope?: string; gerado?: boolean };

export type PrazoInput = {
  dataDisponibilizacao: string; // YYYY-MM-DD
  dias: number;
  contagem: Contagem;
  emDobro?: boolean;
  holidays: Holiday[];          // nacionais + do tribunal
  aplicarRecesso?: boolean;     // padrão: true
  reuPreso?: boolean;           // penal: réu preso / Maria da Penha / urgente → corre no recesso (CPP 798-A)
  metaDiasUteis?: number;       // margem interna antes do fatal; sem valor, 2 (só calculadora do site e demonstração; o painel passa a meta do escritório, ver src/lib/meta-interna.ts)
};

export type PrazoStep = { date: string; label: string; detail?: string; kind: "marco" | "pulado" | "contado" | "vencimento" };

export type PrazoResult = {
  dataPublicacao: string;
  dataInicio: string;
  dataFim: string;
  metaInterna: string;
  diasEfetivos: number;
  steps: PrazoStep[];
  resumo: string;
  avisos: string[];
};

const pad = (n: number) => String(n).padStart(2, "0");
export const toISO = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const fromISO = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const WEEKDAY = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
export const fmtBR = (iso: string) => {
  const d = fromISO(iso);
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} (${WEEKDAY[d.getUTCDay()]})`;
};

export function isRecesso(d: Date) {
  const m = d.getUTCMonth() + 1, day = d.getUTCDate();
  return (m === 12 && day >= 20) || (m === 1 && day <= 20);
}

function makeCalendar(holidays: Holiday[], aplicarRecesso: boolean) {
  const map = new Map(holidays.map((h) => [h.day, h.name]));
  const reason = (d: Date): string | null => {
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) return dow === 0 ? "domingo" : "sábado";
    const h = map.get(toISO(d));
    if (h) return `feriado: ${h}`;
    if (aplicarRecesso && isRecesso(d)) return "suspensão de prazos (CPC art. 220, 20/12 a 20/01)";
    return null;
  };
  const nextBusiness = (d: Date) => {
    let x = addDays(d, 1);
    while (reason(x)) x = addDays(x, 1);
    return x;
  };
  return { reason, nextBusiness };
}

export function calcularPrazo(input: PrazoInput): PrazoResult {
  const dias = input.dias * (input.emDobro ? 2 : 1);
  const avisos: string[] = [];
  const steps: PrazoStep[] = [];
  // Disponibilização/publicação seguem o expediente forense (sem recesso? O DJEN publica no recesso,
  // mas a contagem fica suspensa — tratamos o recesso só na contagem).
  const calExp = makeCalendar(input.holidays, false);
  const calCont = makeCalendar(input.holidays, input.contagem === "uteis" && input.aplicarRecesso !== false);

  const disp = fromISO(input.dataDisponibilizacao);
  steps.push({ date: toISO(disp), label: "Disponibilização no DJEN", kind: "marco" });

  // Publicação: 1º dia útil seguinte (pulando dias sem expediente)
  let pub = addDays(disp, 1);
  while (calExp.reason(pub)) {
    steps.push({ date: toISO(pub), label: "Sem expediente", detail: calExp.reason(pub)!, kind: "pulado" });
    pub = addDays(pub, 1);
  }
  steps.push({ date: toISO(pub), label: "Considera-se publicada", detail: "1º dia útil após a disponibilização (Lei 11.419/06, art. 4º, §3º)", kind: "marco" });

  let inicio: Date;
  let fim: Date;

  if (input.contagem === "uteis") {
    // Início: 1º dia útil após a publicação (no calendário de contagem, que inclui o recesso)
    let x = addDays(pub, 1);
    let counted = 0;
    let firstCounted: Date | null = null;
    while (counted < dias) {
      const r = calCont.reason(x);
      if (r) {
        steps.push({ date: toISO(x), label: "Não conta", detail: r, kind: "pulado" });
      } else {
        counted++;
        if (!firstCounted) firstCounted = x;
        steps.push({ date: toISO(x), label: `Dia ${counted}`, kind: "contado" });
      }
      if (counted < dias) x = addDays(x, 1);
    }
    inicio = firstCounted ?? x;
    fim = x;
  } else {
    // Corridos (CPP 798): exclui o dia do começo; começa no 1º dia útil (Súmula 310 STF);
    // suspende de 20/12 a 20/01 (CPP 798-A), salvo réu preso/urgente; se vencer sem expediente, prorroga.
    const suspende = input.aplicarRecesso !== false && !input.reuPreso;
    let x = calExp.nextBusiness(pub);
    let counted = 0;
    let first: Date | null = null;
    while (true) {
      if (suspende && isRecesso(x)) {
        steps.push({ date: toISO(x), label: "Não conta", detail: "suspensão de prazos (CPP art. 798-A, 20/12 a 20/01)", kind: "pulado" });
      } else if (counted === 0 && calExp.reason(x)) {
        // Retomada depois da suspensão em dia sem expediente: o 1º dia é o útil seguinte (Súmula 310 do STF)
        steps.push({ date: toISO(x), label: "Não conta", detail: `${calExp.reason(x)!} (o prazo começa no 1º dia útil, Súmula 310 do STF)`, kind: "pulado" });
      } else {
        counted++;
        if (!first) first = x;
        if (counted === 1 || counted === dias) steps.push({ date: toISO(x), label: `Dia ${counted}`, detail: counted === 1 ? "Dias corridos: conta sábados, domingos e feriados" : undefined, kind: "contado" });
      }
      if (counted >= dias) break;
      x = addDays(x, 1);
    }
    inicio = first ?? x;
    fim = x;
    if (calExp.reason(fim)) {
      steps.push({ date: toISO(fim), label: "Vencimento cairia sem expediente", detail: calExp.reason(fim)!, kind: "pulado" });
      // Com a suspensão do art. 798-A, a prorrogação também não pode cair entre 20/12 e 20/01:
      // vai para o 1º dia útil depois da suspensão (ex.: vence sáb 19/12 → 1º dia útil após 20/01).
      const prorrogado = calExp.nextBusiness(fim);
      if (suspende && isRecesso(prorrogado)) {
        fim = makeCalendar(input.holidays, true).nextBusiness(fim);
        avisos.push("Vencimento prorrogado para o 1º dia útil depois da suspensão de 20/12 a 20/01 (CPP arts. 798, §3º, e 798-A).");
      } else {
        fim = prorrogado;
        avisos.push("Vencimento prorrogado para o 1º dia útil seguinte (CPP art. 798, §3º).");
      }
    }
    if (input.reuPreso) avisos.push("Réu preso / medida urgente: o prazo corre durante o recesso.");
  }

  steps.push({ date: toISO(fim), label: "Vencimento", detail: `${dias} dias ${input.contagem === "uteis" ? "úteis" : "corridos"}${input.emDobro ? " (prazo em dobro)" : ""}`, kind: "vencimento" });

  // Meta interna: N dias úteis antes do fatal (calendário com recesso)
  const calMeta = makeCalendar(input.holidays, true);
  const metaDias = Math.max(0, Math.min(10, Math.trunc(Number.isFinite(input.metaDiasUteis) ? (input.metaDiasUteis as number) : 2)));
  let meta = fim;
  for (let n = 0; n < metaDias; ) {
    meta = addDays(meta, -1);
    if (!calMeta.reason(meta)) n++;
  }
  if (meta < inicio) meta = inicio;

  const de = toISO(disp), ate = toISO(fim);
  const anosGerados = [...new Set(input.holidays.filter((h) => h.gerado && h.day >= de && h.day <= ate).map((h) => h.day.slice(0, 4)))].sort();
  if (anosGerados.length) {
    avisos.push(`Feriados nacionais de ${anosGerados.join(" e ")} calculados por regra (datas fixas e as móveis pela Páscoa: Carnaval, Paixão e Corpus Christi), porque ainda não estão cadastrados. Confira no calendário do tribunal.`);
  }
  avisos.push("Feriados municipais e suspensões de expediente de uma vara específica não estão na conta — eles só podem prorrogar a data. Confira no tribunal.");

  return {
    dataPublicacao: toISO(pub),
    dataInicio: toISO(inicio),
    dataFim: toISO(fim),
    metaInterna: toISO(meta),
    diasEfetivos: dias,
    steps,
    resumo: `Disponibilizada em ${fmtBR(input.dataDisponibilizacao)}, publicada em ${fmtBR(toISO(pub))}. Contagem de ${dias} dias ${input.contagem === "uteis" ? "úteis" : "corridos"} a partir de ${fmtBR(toISO(inicio))}. Vence em ${fmtBR(toISO(fim))}.`,
    avisos,
  };
}

// ---------------------------------------------------------------------
// Feriados por regra (plano B para anos sem feriado cadastrado)
// ---------------------------------------------------------------------

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher), em UTC. */
export function pascoa(y: number): Date {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(y, month - 1, day));
}

/**
 * Feriados de âmbito NACIONAL do ano, por regra. Carnaval (seg e ter), Sexta-feira da Paixão e
 * Corpus Christi entram como nacionais (decisão do produto: o foro não tem expediente nesses dias).
 * Consciência Negra (20/11) só a partir de 2024 (Lei 14.759/2023).
 */
export function feriadosNacionaisDoAno(y: number): Holiday[] {
  const p = pascoa(y);
  const sh = (n: number) => toISO(addDays(p, n));
  const lista: [string, string][] = [
    [`${y}-01-01`, "Confraternização Universal"], [sh(-48), "Carnaval"], [sh(-47), "Carnaval"],
    [sh(-2), "Sexta-feira da Paixão"], [`${y}-04-21`, "Tiradentes"], [`${y}-05-01`, "Dia do Trabalho"],
    [sh(60), "Corpus Christi"], [`${y}-09-07`, "Independência"], [`${y}-10-12`, "N. Sra. Aparecida"],
    [`${y}-11-02`, "Finados"], [`${y}-11-15`, "Proclamação da República"],
    ...(y >= 2024 ? [[`${y}-11-20`, "Consciência Negra"] as [string, string]] : []),
    [`${y}-12-25`, "Natal"],
  ];
  return lista.map(([day, name]) => ({ day, name, scope: "NACIONAL", gerado: true }));
}

/** Feriados da Justiça Federal (Lei 5.010/66, art. 62) do ano, por regra. */
export function feriadosJFDoAno(y: number): Holiday[] {
  const p = pascoa(y);
  const sh = (n: number) => toISO(addDays(p, n));
  const lista: [string, string][] = [
    [sh(-4), "Semana Santa (Lei 5.010/66)"], [sh(-3), "Semana Santa (Lei 5.010/66)"],
    [`${y}-08-11`, "Lei 5.010/66"], [`${y}-11-01`, "Todos os Santos (Lei 5.010/66)"], [`${y}-12-08`, "Dia da Justiça (Lei 5.010/66)"],
  ];
  return lista.map(([day, name]) => ({ day, name, scope: "JF", gerado: true }));
}

/**
 * Completa a lista com os feriados por regra de cada ano em `anos` que não tem nenhuma linha do
 * âmbito NACIONAL (e, com `federal`, nenhuma linha JF). Anos já cadastrados ficam como estão.
 * Não repete datas que já estão na lista.
 */
export function completarFeriados(holidays: Holiday[], anos: number[], opts?: { federal?: boolean }): Holiday[] {
  const comNac = new Set(holidays.filter((h) => (h.scope ?? "NACIONAL") === "NACIONAL").map((h) => h.day.slice(0, 4)));
  const comJF = new Set(holidays.filter((h) => h.scope === "JF").map((h) => h.day.slice(0, 4)));
  const dias = new Set(holidays.map((h) => h.day));
  const extra: Holiday[] = [];
  for (const y of [...new Set(anos)]) {
    if (!Number.isInteger(y) || y < 1900 || y > 2200) continue;
    const novos = [
      ...(comNac.has(String(y)) ? [] : feriadosNacionaisDoAno(y)),
      ...(opts?.federal && !comJF.has(String(y)) ? feriadosJFDoAno(y) : []),
    ];
    for (const h of novos) if (!dias.has(h.day)) { dias.add(h.day); extra.push(h); }
  }
  return extra.length ? [...holidays, ...extra] : holidays;
}

/** Anos de `de` a `ate` (inclusive). */
export function anosEntre(de: number, ate: number): number[] {
  const out: number[] = [];
  for (let y = de; y <= ate; y++) out.push(y);
  return out;
}

/** Conjunto de datas (YYYY-MM-DD) a partir da lista de feriados, para `diasUteisAte`. */
export function feriadosSet(holidays: Holiday[]): Set<string> {
  return new Set(holidays.map((h) => h.day));
}

/**
 * Dias úteis de `deISO` (exclusivo) até `ateISO` (inclusivo) — "faltam N dias úteis".
 * Não contam sábados, domingos, as datas de `feriados` e, por padrão, a suspensão
 * de 20/12 a 20/01 (CPC art. 220), como no motor de contagem.
 * Mesma data → 0. Se `ateISO` for anterior a `deISO`, devolve o número negativo
 * de dias úteis já passados (de `ateISO` exclusivo até `deISO` inclusivo).
 */
export function diasUteisAte(deISO: string, ateISO: string, feriados: Set<string>, opts?: { recesso?: boolean }): number {
  const recesso = opts?.recesso !== false;
  const util = (d: Date) => {
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) return false;
    if (feriados.has(toISO(d))) return false;
    if (recesso && isRecesso(d)) return false;
    return true;
  };
  const a = fromISO(deISO), b = fromISO(ateISO);
  if (a.getTime() === b.getTime()) return 0;
  const ini = a < b ? a : b;
  const fim = a < b ? b : a;
  const sinal = a < b ? 1 : -1;
  let n = 0;
  for (let x = addDays(ini, 1); x <= fim; x = addDays(x, 1)) if (util(x)) n++;
  return n * sinal;
}

/**
 * Data em que a comunicação se considera publicada: 1º dia útil seguinte à
 * disponibilização no DJEN (Lei 11.419/06, art. 4º, §3º). A contagem começa no
 * dia útil seguinte a esta data (§4º) — ver `calcularPrazo`.
 */
export function dataPublicacaoDJEN(dataDisponibilizacao: string, holidays: Holiday[]): string {
  return toISO(makeCalendar(holidays, false).nextBusiness(fromISO(dataDisponibilizacao)));
}

// ---------------------------------------------------------------------
// Prazo em dobro por "para quem corre"
// ---------------------------------------------------------------------

/** Para quem o prazo corre (define se é em dobro). */
export type ParaQuem = "comum" | "fazenda" | "inss" | "mp" | "defensoria" | "litisconsortes";

export const PARA_QUEM: Record<ParaQuem, { label: string; dobro: boolean; fundamento: string | null }> = {
  comum: { label: "Parte comum (prazo simples)", dobro: false, fundamento: null },
  fazenda: { label: "Fazenda Pública (União, estado, município, autarquia ou fundação)", dobro: true, fundamento: "CPC art. 183" },
  inss: { label: "INSS", dobro: true, fundamento: "CPC art. 183 (autarquia federal)" },
  mp: { label: "Ministério Público", dobro: true, fundamento: "CPC art. 180" },
  defensoria: { label: "Defensoria Pública ou núcleo de prática jurídica", dobro: true, fundamento: "CPC art. 186" },
  litisconsortes: { label: "Litisconsortes com advogados de escritórios diferentes", dobro: true, fundamento: "CPC art. 229" },
};

export const PARA_QUEM_OPCOES = Object.keys(PARA_QUEM) as ParaQuem[];

export const isParaQuem = (v: unknown): v is ParaQuem => typeof v === "string" && Object.prototype.hasOwnProperty.call(PARA_QUEM, v);

/**
 * Decide se o prazo é em dobro para quem ele corre.
 *  - Litisconsortes com procuradores distintos: só em autos físicos (CPC art. 229, §2º). Processo
 *    eletrônico (padrão, pois a publicação veio do DJEN) não dobra.
 *  - Juizados Especiais da Fazenda e Federais: não há prazo diferenciado (Lei 12.153/09, art. 7º; Lei 10.259/01, art. 9º).
 */
export function regraDobro(paraQuem: ParaQuem, opts?: { autosEletronicos?: boolean; juizado?: boolean; rito?: Rito; recurso?: boolean }): {
  emDobro: boolean; fundamento: string | null; aviso: string | null;
} {
  const r = PARA_QUEM[paraQuem] ?? PARA_QUEM.comum;
  if (!r.dobro) return { emDobro: false, fundamento: null, aviso: null };
  const rito = opts?.rito;
  // Processo penal e JECRIM: só a Defensoria tem prazo em dobro (LC 80/94); MP, Fazenda e litisconsortes não.
  if (rito === "penal" || rito === "jecrim") {
    if (paraQuem === "defensoria") return { emDobro: true, fundamento: "LC 80/94, arts. 44, I, 89, I, e 128, I", aviso: "Prazo em dobro para a Defensoria Pública (LC 80/94). Não vale para advogado dativo." };
    return { emDobro: false, fundamento: "CPP art. 798", aviso: "No processo penal só a Defensoria Pública tem prazo em dobro: MP, Fazenda e litisconsortes contam o prazo simples." };
  }
  // ECA art. 152, §2º: vedado o dobro para a Fazenda Pública e o Ministério Público.
  if (rito === "eca" && paraQuem !== "defensoria") {
    return { emDobro: false, fundamento: "ECA art. 152, §2º", aviso: "Nos procedimentos do ECA não há prazo em dobro para a Fazenda Pública nem para o Ministério Público (art. 152, §2º)." };
  }
  if (rito === "trabalhista") {
    if (paraQuem === "litisconsortes") return { emDobro: false, fundamento: "OJ 310 da SDI-1 do TST", aviso: "Na Justiça do Trabalho litisconsortes não têm prazo em dobro (OJ 310 da SDI-1 do TST)." };
    if (paraQuem === "fazenda" || paraQuem === "inss") {
      if (opts?.recurso === false) return { emDobro: false, fundamento: "Decreto-Lei 779/69, art. 1º, III", aviso: "Na Justiça do Trabalho a Fazenda Pública só tem prazo em dobro para recorrer (Decreto-Lei 779/69, art. 1º, III)." };
      return { emDobro: true, fundamento: "Decreto-Lei 779/69, art. 1º, III", aviso: "Prazo em dobro da Fazenda na Justiça do Trabalho vale só para recurso (Decreto-Lei 779/69, art. 1º, III). Confira se é recurso." };
    }
  }
  if (paraQuem === "litisconsortes" && opts?.autosEletronicos !== false) {
    return { emDobro: false, fundamento: "CPC art. 229, §2º", aviso: "Litisconsortes com advogados diferentes não têm prazo em dobro em processo eletrônico (CPC art. 229, §2º)." };
  }
  if (opts?.juizado && (paraQuem === "fazenda" || paraQuem === "inss")) {
    return { emDobro: false, fundamento: "Lei 12.153/09, art. 7º; Lei 10.259/01, art. 9º", aviso: "Nos Juizados Especiais a Fazenda Pública não tem prazo em dobro." };
  }
  return {
    emDobro: true,
    fundamento: r.fundamento,
    aviso: paraQuem === "fazenda" || paraQuem === "inss" || paraQuem === "mp" || paraQuem === "defensoria"
      ? `Prazo em dobro (${r.fundamento}). Não dobra quando a lei fixa prazo próprio para o ente.`
      : null,
  };
}

/**
 * `calcularPrazo` com o dobro decidido por "para quem corre". Compatível: o resultado é um
 * `PrazoResult` com `emDobro` e `fundamentoDobro` a mais.
 */
export function calcularPrazoComDobro(
  input: Omit<PrazoInput, "emDobro"> & { paraQuem: ParaQuem; autosEletronicos?: boolean; juizado?: boolean },
): PrazoResult & { emDobro: boolean; fundamentoDobro: string | null; paraQuem: ParaQuem } {
  const { paraQuem, autosEletronicos, juizado, ...base } = input;
  const regra = regraDobro(paraQuem, { autosEletronicos, juizado });
  const r = calcularPrazo({ ...base, emDobro: regra.emDobro });
  const avisos = regra.aviso ? [regra.aviso, ...r.avisos] : r.avisos;
  return { ...r, avisos, emDobro: regra.emDobro, fundamentoDobro: regra.fundamento, paraQuem };
}

/** Processo de Juizado Especial (pela classe ou pelo órgão): Fazenda e INSS não têm prazo em dobro. */
export function ehJuizado(classe?: string | null, orgao?: string | null): boolean {
  return /juizado|\bje(c|f|crim|faz)\b|turma recursal/i.test(`${classe ?? ""} ${orgao ?? ""}`);
}

// ---------------------------------------------------------------------
// Triagem da publicação (categoria) — regras antes da IA
// ---------------------------------------------------------------------

export type CategoriaPub = "leia_decida" | "prazo" | "so_ciencia" | "pauta" | "outros";

export const CATEGORIAS_PUB: Record<CategoriaPub, { label: string; dica: string }> = {
  prazo: { label: "Prazo", dica: "Abre prazo: confira e confirme." },
  leia_decida: { label: "Leia e decida", dica: "Pede leitura e decisão, sem prazo identificado." },
  pauta: { label: "Pauta", dica: "Processo incluído em pauta de julgamento." },
  so_ciencia: { label: "Só ciência", dica: "Não exige providência." },
  outros: { label: "Outros", dica: "Atas e comunicações diversas." },
};

export const isCategoriaPub = (v: unknown): v is CategoriaPub => typeof v === "string" && Object.prototype.hasOwnProperty.call(CATEGORIAS_PUB, v);

/**
 * Categorias finas (2026-12-08): o tipo do ato. Ficam em ai_json.categoria_fina e o gatilho do banco
 * (migra\u00e7\u00e3o 20261208000300_1) refina publications.categoria a partir dela. Assim o sync continua gravando
 * s\u00f3 os 5 valores de CategoriaPub e nada quebra antes de a migra\u00e7\u00e3o ser aplicada.
 */
export type CategoriaFina = CategoriaPub | "sentenca" | "decisao" | "despacho" | "acordao" | "citacao" | "edital";
const FINAS: CategoriaFina[] = ["prazo", "sentenca", "decisao", "despacho", "acordao", "citacao", "pauta", "leia_decida", "so_ciencia", "edital", "outros"];
export const isCategoriaFina = (v: unknown): v is CategoriaFina => typeof v === "string" && (FINAS as string[]).includes(v);

/** Tipo do ato pelo tipo de comunica\u00e7\u00e3o/documento do DJEN (sem ler o texto). null = n\u00e3o d\u00e1 para dizer. */
export function categoriaPeloTipo(tipoComunicacao?: string | null, tipoDocumento?: string | null): CategoriaFina | null {
  const tc = semAcento(tipoComunicacao);
  const td = semAcento(tipoDocumento);
  if (/\bcitac/.test(tc) || /\bcitac/.test(td)) return "citacao";
  if (/\bedita/.test(tc) || /\bedita/.test(td)) return "edital";
  if (/\bacordao\b/.test(td)) return "acordao";
  if (/\bsentenca\b/.test(td)) return "sentenca";
  if (/\bdecisao\b/.test(td)) return "decisao";
  if (/\bdespacho\b/.test(td)) return "despacho";
  return null;
}

/**
 * Refina a categoria gravada (uma das 5 de CategoriaPub) com o tipo do ato. Regras (iguais \u00e0s do gatilho no banco):
 * "prazo" vira senten\u00e7a, decis\u00e3o, ac\u00f3rd\u00e3o, cita\u00e7\u00e3o ou edital; "leia_decida" vira qualquer ato.
 * "so_ciencia", "pauta" e "outros" ficam como est\u00e3o (nada a fazer continua em "S\u00f3 ci\u00eancia").
 */
export function refinarCategoria(atual: CategoriaPub, fina?: string | null): CategoriaFina {
  if (!isCategoriaFina(fina) || fina === atual) return atual;
  const pode: Partial<Record<CategoriaPub, CategoriaFina[]>> = {
    prazo: ["sentenca", "decisao", "acordao", "citacao", "edital"],
    leia_decida: ["sentenca", "decisao", "despacho", "acordao", "citacao", "edital"],
  };
  return pode[atual]?.includes(fina) ? fina : atual;
}

function semAcento(s?: string | null) {
  return (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export type PreClassificacao = {
  categoria: CategoriaPub;
  /** true = dispensa a IA (a regra já diz tudo). */
  pularIA: boolean;
  titulo: string;
  ato: string;
  resumo: string;
  urgencia: "alta" | "media" | "baixa";
  regra: string;
  /** Datas (YYYY-MM-DD) citadas no texto a partir da disponibilização (ex.: dia da sessão). */
  datas: string[];
};

const MESES: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

/**
 * Datas citadas no texto (dd/mm/aaaa, dd.mm.aaaa ou "10 de março de 2027"), sem repetição, em ordem.
 * `aPartirDe` (YYYY-MM-DD) descarta as anteriores (ex.: data do ajuizamento).
 */
export function datasNoTexto(texto?: string | null, aPartirDe?: string | null, max = 5): string[] {
  const t = semAcento(texto).slice(0, 20_000);
  const out = new Set<string>();
  const add = (d: number, m: number, y: number) => {
    if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return;
    const iso = `${y}-${pad(m)}-${pad(d)}`;
    if (toISO(fromISO(iso)) !== iso) return; // 31/02 etc.
    if (aPartirDe && iso < aPartirDe) return;
    out.add(iso);
  };
  for (const m of t.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/g)) add(Number(m[1]), Number(m[2]), Number(m[3]));
  for (const m of t.matchAll(/\b(\d{1,2})[oº]? de ([a-z]+) de (\d{4})\b/g)) {
    const mes = MESES[m[2]];
    if (mes) add(Number(m[1]), mes, Number(m[3]));
  }
  return [...out].sort().slice(0, max);
}

const dmyCurto = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * Pré-classificador determinístico pelo tipo de comunicação e de documento do DJEN.
 * Pauta e Lista de distribuição quase nunca abrem prazo: dispensam a IA.
 * Com `texto`, a pauta já traz a data da sessão no título e no resumo.
 * Devolve null quando só a leitura do texto pode decidir.
 */
export function preClassificarPublicacao(i: {
  tipoComunicacao?: string | null; tipoDocumento?: string | null;
  texto?: string | null; dataDisponibilizacao?: string | null;
}): PreClassificacao | null {
  const tc = semAcento(i.tipoComunicacao);
  const td = semAcento(i.tipoDocumento);
  if (/\bpauta\b/.test(tc) || /\bpauta\b/.test(td)) {
    const datas = datasNoTexto(i.texto, i.dataDisponibilizacao ?? null);
    const sessao = datas[0] ?? null;
    return {
      categoria: "pauta", pularIA: true, regra: "tipo:pauta", urgencia: "media", datas,
      titulo: sessao ? `Processo em pauta para ${dmyCurto(sessao)}` : "Processo incluído em pauta de julgamento",
      ato: "Pauta de julgamento",
      resumo: sessao
        ? `O processo entrou em pauta; a primeira data citada no texto é ${dmyCurto(sessao)}. Confira no texto o horário e a forma da sessão. Se for sustentar oralmente, veja o prazo de inscrição no regimento do tribunal.`
        : "O processo entrou em pauta de julgamento. Confira no texto a data e a forma da sessão. Se for sustentar oralmente, veja o prazo de inscrição no regimento do tribunal.",
    };
  }
  if (/lista de distribui/.test(tc) || /^(lista de )?distribuicao\b/.test(td)) {
    return {
      categoria: "so_ciencia", pularIA: true, regra: "tipo:distribuicao", urgencia: "baixa", datas: [],
      titulo: "Processo distribuído",
      ato: "Lista de distribuição",
      resumo: "Comunicação de distribuição ou redistribuição do processo. Não abre prazo.",
    };
  }
  return null;
}

/**
 * Categoria final depois da leitura (IA ou manual).
 * `sugerida` é a categoria que a IA propôs: vale quando é coerente com o resto da leitura
 * (nunca "prazo" sem prazo, nem "só ciência" quando há providência).
 */
export function categoriaPelaLeitura(l: {
  temPrazo: boolean; exigeProvidencia: boolean; tipoComunicacao?: string | null; sugerida?: string | null;
}): CategoriaPub {
  if (l.temPrazo) return "prazo";
  const s = isCategoriaPub(l.sugerida) ? l.sugerida : null;
  // Categoria fina da IA (sentença, despacho…) entra como a mais próxima das 5; o banco refina pelo ai_json.categoria_fina.
  if (s && s !== "prazo" && !(s === "so_ciencia" && l.exigeProvidencia)) return s;
  if (l.exigeProvidencia) return "leia_decida";
  return /^ata\b/.test(semAcento(l.tipoComunicacao)) ? "outros" : "so_ciencia";
}
