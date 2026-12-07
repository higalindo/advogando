/**
 * Formatadores da demonstração (funções puras, sem "use client": servem ao servidor, aos testes e às telas).
 * As telas importam tudo isto de "@/components/demo/pecas", que reexporta este arquivo.
 *
 * Datas: sempre strings "AAAA-MM-DD" (dia civil em Brasília). Nunca use `new Date()` nas telas: o "hoje" da
 * demonstração é `dados.hoje`. Para formatar, o dia vira o meio-dia de Brasília e sai com o fuso America/Sao_Paulo,
 * então o resultado é o mesmo em qualquer navegador ou servidor.
 */

const FUSO = "America/Sao_Paulo";
const DIA_MS = 86_400_000;

/** "AAAA-MM-DD" → Date no meio-dia de Brasília (só para formatar). */
const noMeioDia = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00-03:00`);
const utc = (iso: string) => {
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Date.UTC(a, m - 1, d);
};
const doisDigitos = (n: number) => String(n).padStart(2, "0");
const fmt = (opcoes: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, ...opcoes });

const F_CURTA = fmt({ day: "2-digit", month: "2-digit" });
const F_COMPLETA = fmt({ day: "2-digit", month: "2-digit", year: "numeric" });
const F_LONGA = fmt({ day: "numeric", month: "long", year: "numeric" });
const F_SEMANA_CURTA = fmt({ weekday: "short" });
const F_SEMANA_LONGA = fmt({ weekday: "long" });
const F_MES = fmt({ month: "long" });
const F_MES_CURTO = fmt({ month: "short" });
const F_MOEDA = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const F_MOEDA_INTEIRA = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const F_NUMERO = new Intl.NumberFormat("pt-BR");

const semPonto = (s: string) => s.replace(".", "");
const espacos = (s: string) => s.replace(/[  ]/g, " ");

/** Dia de hoje em Brasília ("AAAA-MM-DD"). Só o SERVIDOR chama (page.tsx); as telas usam `dados.hoje`. */
export function hojeEmBrasilia(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);
}

/** Soma dias corridos: somarDias("2026-12-31", 1) → "2027-01-01". */
export function somarDias(iso: string, dias: number): string {
  const d = new Date(utc(iso) + dias * DIA_MS);
  return `${d.getUTCFullYear()}-${doisDigitos(d.getUTCMonth() + 1)}-${doisDigitos(d.getUTCDate())}`;
}

/** Dias corridos de `de` até `ate` (positivo se `ate` é depois). */
export function diferencaEmDias(de: string, ate: string): number {
  return Math.round((utc(ate) - utc(de)) / DIA_MS);
}

/** 0 = domingo ... 6 = sábado. */
export function numeroDoDiaDaSemana(iso: string): number {
  return new Date(utc(iso)).getUTCDay();
}

/** "07/12" */
export const dataCurta = (iso: string) => F_CURTA.format(noMeioDia(iso));
/** "07/12/2026" */
export const dataCompleta = (iso: string) => F_COMPLETA.format(noMeioDia(iso));
/** "7 de dezembro de 2026" */
export const dataLonga = (iso: string) => F_LONGA.format(noMeioDia(iso));
/** "seg" */
export const diaDaSemanaCurto = (iso: string) => semPonto(F_SEMANA_CURTA.format(noMeioDia(iso)));
/** "segunda-feira" */
export const diaDaSemana = (iso: string) => F_SEMANA_LONGA.format(noMeioDia(iso));
/** "seg, 07/12" */
export const dataComSemana = (iso: string) => `${diaDaSemanaCurto(iso)}, ${dataCurta(iso)}`;
/** "07/12 (seg)": formato das linhas da conta do prazo. */
export const dataNaConta = (iso: string) => `${dataCurta(iso)} (${diaDaSemanaCurto(iso)})`;
/** "dezembro de 2026" (aceita "AAAA-MM" ou "AAAA-MM-DD"). */
export const mesPorExtenso = (iso: string) => `${F_MES.format(noMeioDia(`${iso.slice(0, 7)}-15`))} de ${iso.slice(0, 4)}`;
/** "dez" (aceita "AAAA-MM" ou "AAAA-MM-DD"). */
export const mesCurto = (iso: string) => semPonto(F_MES_CURTO.format(noMeioDia(`${iso.slice(0, 7)}-15`)));
/** "2026-12" */
export const chaveDoMes = (iso: string) => iso.slice(0, 7);

/** "hoje", "amanhã", "ontem", "em 3 dias", "há 5 dias" (dias corridos em relação a `hoje`). */
export function dataRelativa(iso: string, hoje: string): string {
  const n = diferencaEmDias(hoje, iso);
  if (n === 0) return "hoje";
  if (n === 1) return "amanhã";
  if (n === -1) return "ontem";
  return n > 0 ? `em ${n} dias` : `há ${-n} dias`;
}

/** "14h" ou "13h20" a partir de "14:00" / "13:20". */
export function horaCurta(hora: string): string {
  const [h, m] = hora.split(":");
  return `${Number(h)}h${m && m !== "00" ? m : ""}`;
}

/** Centavos → "R$ 1.234,56". */
export const moeda = (centavos: number) => espacos(F_MOEDA.format(centavos / 100));
/** Centavos → "R$ 1.235" (sem centavos; para cartões de resumo e gráficos). */
export const moedaInteira = (centavos: number) => espacos(F_MOEDA_INTEIRA.format(Math.round(centavos / 100)));
/** 1234 → "1.234" */
export const numero = (n: number) => F_NUMERO.format(n);
/** 0.914 → "91%" */
export const porcentagem = (fracao: number) => `${Math.round(fracao * 100)}%`;

/** Número CNJ com máscara (NNNNNNN-DD.AAAA.J.TR.OOOO). Aceita com ou sem pontuação; fora do padrão, volta igual. */
export function formatarCNJ(numeroCnj: string): string {
  const d = numeroCnj.replace(/\D/g, "");
  if (d.length !== 20) return numeroCnj;
  return `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16)}`;
}

/** Iniciais para o avatar: "Helena Duarte" → "HD". Ignora "Dra.", "Dr." e partículas. */
export function iniciais(nome: string): string {
  const partes = nome.replace(/\b(Dra?\.|de|da|do|dos|das|e)\s/gi, "").trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return "?";
  const primeira = partes[0][0] ?? "";
  const ultima = partes.length > 1 ? partes[partes.length - 1][0] ?? "" : "";
  return (primeira + ultima).toUpperCase();
}

/** Texto sem acento e em minúsculas, para buscas ("Publicações" → "publicacoes"). */
export const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
