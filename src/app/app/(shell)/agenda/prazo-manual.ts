/**
 * Lançamento manual de prazo: mesma conta determinística do motor (src/lib/prazos.ts),
 * com dois marcos possíveis (disponibilização no DJEN ou intimação/ciência), prazo em dobro
 * por "para quem corre" e a opção de informar a data fatal direto.
 * Arquivo puro (sem server-only): usado pela server action e pode ser testado isolado.
 */
import { calcularPrazo, fromISO, toISO, fmtBR, isRecesso, type Contagem, type Holiday, type PrazoStep } from "@/lib/prazos";

export const DOBRO_OPCOES = [
  { v: "nao", label: "Não. Prazo simples", fund: "" },
  { v: "fazenda", label: "Fazenda Pública (União, estado, município, autarquia, fundação)", fund: "CPC, art. 183" },
  { v: "inss", label: "INSS", fund: "CPC, art. 183 (autarquia federal)" },
  { v: "mp", label: "Ministério Público", fund: "CPC, art. 180" },
  { v: "defensoria", label: "Defensoria Pública", fund: "CPC, art. 186" },
  { v: "litisconsorte", label: "Litisconsortes com advogados de escritórios diferentes (autos físicos)", fund: "CPC, art. 229" },
] as const;

export type DobroPara = (typeof DOBRO_OPCOES)[number]["v"];
export const DOBRO_VALORES = DOBRO_OPCOES.map((o) => o.v) as [DobroPara, ...DobroPara[]];

export type Marco = "disponibilizacao" | "intimacao";
export type ModoPrazo = "calcular" | "data";

export type PrazoManualInput = {
  modo: ModoPrazo;
  marco: Marco;
  dataBase?: string | null;   // YYYY-MM-DD (disponibilização ou intimação)
  dias?: number | null;
  contagem?: Contagem;
  dobroPara: DobroPara;
  dataFim?: string | null;    // modo "data"
  holidays: Holiday[];
  metaDiasUteis: number;
};

export type PrazoManualResult = {
  dataInicio: string | null;
  dataFim: string;
  metaInterna: string;
  diasEfetivos: number | null;
  steps: PrazoStep[];
  resumo: string;
  avisos: string[];
};

const DAY = 86_400_000;
const addDays = (iso: string, n: number) => toISO(new Date(fromISO(iso).getTime() + n * DAY));

/** Data ISO válida e dentro de um intervalo razoável. */
export function isISODate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const y = Number(s.slice(0, 4));
  return y >= 2000 && y <= 2100 && toISO(fromISO(s)) === s;
}

/** Motivo de o dia não ter expediente (fim de semana ou feriado do conjunto); null se é dia útil. */
function semExpediente(iso: string, holidays: Holiday[]): string | null {
  const dow = fromISO(iso).getUTCDay();
  if (dow === 0) return "domingo";
  if (dow === 6) return "sábado";
  const h = holidays.find((x) => x.day === iso);
  return h ? `feriado: ${h.name}` : null;
}

/** Meta interna: N dias úteis antes do fatal (fim de semana, feriado e recesso não contam). */
export function metaAntesDoFim(fimISO: string, holidays: Holiday[], n: number, inicioISO?: string | null) {
  const hs = new Set(holidays.map((h) => h.day));
  let meta = fromISO(fimISO);
  const alvo = Math.max(0, Math.min(10, Math.trunc(n)));
  for (let k = 0; k < alvo; ) {
    meta = new Date(meta.getTime() - DAY);
    const dow = meta.getUTCDay();
    if (dow !== 0 && dow !== 6 && !hs.has(toISO(meta)) && !isRecesso(meta)) k++;
  }
  if (inicioISO && meta < fromISO(inicioISO)) meta = fromISO(inicioISO);
  return toISO(meta);
}

export function fundamentoDobro(v: DobroPara) {
  return DOBRO_OPCOES.find((o) => o.v === v)?.fund ?? "";
}

export function calcularPrazoManual(i: PrazoManualInput): PrazoManualResult {
  const emDobro = i.dobroPara !== "nao";
  const avisosDobro: string[] = [];
  if (i.dobroPara === "fazenda" || i.dobroPara === "inss") {
    avisosDobro.push("Nos Juizados Especiais não há prazo em dobro para a Fazenda Pública (Lei 10.259/01, art. 9º; Lei 12.153/09, art. 7º).");
  }
  if (i.dobroPara === "litisconsorte") {
    avisosDobro.push("Em processo eletrônico, litisconsortes com advogados diferentes não têm prazo em dobro (CPC, art. 229, §2º).");
  }
  if (emDobro && i.dobroPara !== "litisconsorte") {
    avisosDobro.push("Não há dobro quando a lei fixa prazo próprio para o ente (CPC, art. 183, §2º, e art. 180, §2º).");
  }

  if (i.modo === "data") {
    const fim = String(i.dataFim);
    const motivo = semExpediente(fim, i.holidays);
    const avisos = [
      ...(motivo ? [`A data informada cai em ${motivo}. Confira: prazo que vence sem expediente se prorroga para o 1º dia útil seguinte.`] : []),
      ...(isRecesso(fromISO(fim)) ? ["A data informada cai no recesso (20/12 a 20/01), quando os prazos ficam suspensos (CPC, art. 220)."] : []),
      "Data informada pelo escritório: não foi calculada aqui. Confira no tribunal.",
    ];
    return {
      dataInicio: null,
      dataFim: fim,
      metaInterna: metaAntesDoFim(fim, i.holidays, i.metaDiasUteis),
      diasEfetivos: null,
      steps: [{ date: fim, label: "Vencimento", detail: "Data informada pelo escritório", kind: "vencimento" }],
      resumo: `Vencimento informado pelo escritório: ${fmtBR(fim)}.`,
      avisos,
    };
  }

  const base = String(i.dataBase);
  const dias = Math.max(1, Math.min(365, Math.trunc(Number(i.dias) || 0)));
  const contagem: Contagem = i.contagem === "corridos" ? "corridos" : "uteis";

  if (i.marco === "disponibilizacao") {
    const r = calcularPrazo({ dataDisponibilizacao: base, dias, contagem, emDobro, holidays: i.holidays, metaDiasUteis: i.metaDiasUteis });
    return { dataInicio: r.dataInicio, dataFim: r.dataFim, metaInterna: r.metaInterna, diasEfetivos: r.diasEfetivos, steps: r.steps, resumo: r.resumo, avisos: [...avisosDobro, ...r.avisos] };
  }

  // Intimação/ciência: o motor trata "publicação" como o 1º dia útil após a disponibilização.
  // Passando a véspera da intimação, a "publicação" cai na própria intimação (se for dia útil)
  // ou no 1º dia útil seguinte (CPC, art. 224, §1º); a contagem começa no dia útil seguinte (art. 224).
  const r = calcularPrazo({ dataDisponibilizacao: addDays(base, -1), dias, contagem, emDobro, holidays: i.holidays, metaDiasUteis: i.metaDiasUteis });
  const steps: PrazoStep[] = [{ date: base, label: "Intimação (ciência)", kind: "marco" }];
  for (const s of r.steps.slice(1)) {
    if (s.kind === "marco" && s.label === "Considera-se publicada") {
      if (s.date !== base) steps.push({ date: s.date, label: "Começo adiado", detail: "1º dia útil após a intimação (CPC, art. 224, §1º)", kind: "marco" });
      continue;
    }
    steps.push(s);
  }
  const unidade = contagem === "uteis" ? "úteis" : "corridos";
  return {
    dataInicio: r.dataInicio,
    dataFim: r.dataFim,
    metaInterna: r.metaInterna,
    diasEfetivos: r.diasEfetivos,
    steps,
    resumo: `Intimação em ${fmtBR(base)}. Contagem de ${r.diasEfetivos} dias ${unidade}${emDobro ? " (em dobro)" : ""} a partir de ${fmtBR(r.dataInicio)}. Vence em ${fmtBR(r.dataFim)}.`,
    avisos: [...avisosDobro, ...r.avisos],
  };
}
