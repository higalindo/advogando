/**
 * Listas e formatos do módulo de Processos. Sem dependências de servidor:
 * usado nas páginas, nos formulários (cliente) e em src/app/app/_actions/processos.ts.
 * Os valores precisam bater com os checks das migrações:
 *  - área: processes_area_check (lista atual em 20261208000500_1_processos_clientes.sql, com "imobiliario");
 *  - fase: é a coluna processes.etapa do Board (processes_etapa_check), a mesma etapa das colunas do Board.
 */

import { readAiSettings } from "../escritorio/lib";

/**
 * "Completar com IA" ligado? Respeita as preferências de IA do escritório (offices.ai_settings)
 * e o desligamento antigo (onboarding.ai_disabled), que readAiSettings já considera.
 */
export function iaProcessoLigada(office: unknown) {
  const s = readAiSettings(office);
  return s.resumo_processo && s.resumo_publicacao;
}

export { AREAS, AREA_KEYS, areaLabel, AREAS_NOVAS, AREA_SINONIMOS, areaDeTexto, type Area } from "./areas";

/** Fase processual = processes.etapa (sempre preenchida; padrão "conhecimento"). */
export const FASES = [
  ["conhecimento", "Conhecimento"],
  ["recursal", "Fase recursal"],
  ["cumprimento", "Cumprimento ou execução"],
  ["encerrado", "Encerrado"],
] as const;
export type Fase = (typeof FASES)[number][0];
export const FASE_KEYS = FASES.map(([k]) => k) as unknown as readonly [Fase, ...Fase[]];
export const faseLabel = (k?: string | null) => FASES.find(([v]) => v === k)?.[1] ?? null;

export const POLOS = [
  ["ativo", "Polo ativo (autor)"],
  ["passivo", "Polo passivo (réu)"],
  ["terceiro", "Terceiro"],
  ["outro", "Outro"],
] as const;
export type Polo = (typeof POLOS)[number][0];
export const POLO_KEYS = POLOS.map(([k]) => k) as unknown as readonly [Polo, ...Polo[]];
export const POLO_CURTO: Record<Polo, string> = { ativo: "Autor", passivo: "Réu", terceiro: "Terceiro", outro: "Outro" };

export const STATUS = [
  ["ativo", "Ativo"],
  ["suspenso", "Suspenso"],
  ["arquivado", "Arquivado (encerrado)"],
] as const;
export type StatusProcesso = (typeof STATUS)[number][0];

export type Origem = "manual" | "djen" | "ia";
export const ORIGEM_LABEL: Record<Origem, string> = { manual: "À mão", djen: "DJEN", ia: "Sugerido pela IA" };

/** Polo do DJEN (A, P, T, D...) para o nosso. */
export function poloDoDjen(p?: string | null): Polo {
  const c = String(p ?? "").trim().toUpperCase().charAt(0);
  return c === "A" ? "ativo" : c === "P" ? "passivo" : c === "T" ? "terceiro" : "outro";
}

/** Polo do cliente em palavras ("autor", "réu", "terceiro"). */
export const poloPalavra = (p?: string | null) => (p === "ativo" ? "autor" : p === "passivo" ? "réu" : p === "terceiro" ? "terceiro" : null);

/** "R$ 1.234,56" ou "1234,56" → centavos. Vazio → null. Inválido → NaN. */
export function parseValorBR(s: string | null | undefined): number | null {
  const t = String(s ?? "").replace(/[R$\s]/g, "").trim();
  if (!t) return null;
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$|^\d+(\.\d{1,2})?$/.test(t)) return NaN;
  // Com vírgula: ponto é milhar. Sem vírgula e com ponto seguido de 3 dígitos: milhar. Senão, ponto decimal.
  let norm: string;
  if (t.includes(",")) norm = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) norm = t.replace(/\./g, "");
  else norm = t;
  const n = Math.round(Number(norm) * 100);
  return Number.isFinite(n) && n >= 0 && n <= 9_999_999_999_999 ? n : NaN;
}

/** Centavos → "R$ 1.234,56". */
export function formatValorBR(cents: number | null | undefined) {
  if (cents == null) return "";
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** Centavos → "1.234,56" (para preencher campo). */
export function valorInput(cents: number | null | undefined) {
  if (cents == null) return "";
  return (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Máscara progressiva de dinheiro (digita só números: 123456 → 1.234,56). */
export function maskValorInput(s: string) {
  const d = s.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 15);
  if (!d) return "";
  const cents = d.padStart(3, "0");
  const int = cents.slice(0, -2).replace(/^0+(?=\d)/, "");
  return `${Number(int).toLocaleString("pt-BR")},${cents.slice(-2)}`;
}

/** Nome para comparar (sem acento, minúsculo, espaços simples). Igual a process_parties.nome_norm. */
export function nomeNorm(s: string | null | undefined) {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** "MARIA DA SILVA" → "Maria da Silva" (exibição). Mantém siglas curtas (S/A, LTDA, INSS). */
export function nomeExibicao(s: string) {
  const t = s.replace(/\s+/g, " ").trim();
  if (t !== t.toUpperCase()) return t;
  const minusculas = new Set(["da", "de", "do", "das", "dos", "e"]);
  return t.toLowerCase().split(" ").map((w, i) => {
    if (i > 0 && minusculas.has(w)) return w;
    if (/^(ltda|s\/a|me|epp|eireli|inss|mpf)$/i.test(w)) return w.toUpperCase();
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join(" ");
}
