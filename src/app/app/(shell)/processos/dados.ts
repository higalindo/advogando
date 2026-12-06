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

/**
 * Fase processual = processes.etapa (sempre preenchida; padrão "conhecimento").
 * Seis fases, na ordem da trilha. As chaves antigas "recursal" e "cumprimento" continuam
 * (o Board e o histórico usam); "instrucao" e "sentenca" valem depois da migração 20261210000500_1.
 */
export const FASES = [
  ["conhecimento", "Conhecimento"],
  ["instrucao", "Instrução"],
  ["sentenca", "Sentença"],
  ["recursal", "Recurso"],
  ["cumprimento", "Cumprimento de sentença"],
  ["encerrado", "Encerrado"],
] as const;
export type Fase = (typeof FASES)[number][0];
export const FASE_KEYS = FASES.map(([k]) => k) as unknown as readonly [Fase, ...Fase[]];
export const faseLabel = (k?: string | null) => FASES.find(([v]) => v === k)?.[1] ?? null;
/** Rótulo curto da trilha de fases. */
export const FASE_CURTA: Record<Fase, string> = {
  conhecimento: "Conhecimento", instrucao: "Instrução", sentenca: "Sentença", recursal: "Recurso", cumprimento: "Cumprimento", encerrado: "Encerrado",
};
/** Fases que o check antigo do banco recusa até a migração 20261210000500_1. */
export const FASES_NOVAS: readonly Fase[] = ["instrucao", "sentenca"];
export const isFase = (v: unknown): v is Fase => typeof v === "string" && (FASE_KEYS as readonly string[]).includes(v);

/**
 * Papel processual da parte (process_parties.papel). O polo sai do papel:
 * autor/requerente/... = ativo; réu/requerido/... = passivo; litisconsorte, interessado... = terceiro.
 */
export const PAPEIS = [
  ["autor", "Autor", "ativo"], ["reu", "Réu", "passivo"],
  ["requerente", "Requerente", "ativo"], ["requerido", "Requerido", "passivo"],
  ["reclamante", "Reclamante", "ativo"], ["reclamado", "Reclamado", "passivo"],
  ["exequente", "Exequente", "ativo"], ["executado", "Executado", "passivo"],
  ["embargante", "Embargante", "ativo"], ["embargado", "Embargado", "passivo"],
  ["agravante", "Agravante", "ativo"], ["agravado", "Agravado", "passivo"],
  ["apelante", "Apelante", "ativo"], ["apelado", "Apelado", "passivo"],
  ["impetrante", "Impetrante", "ativo"], ["impetrado", "Impetrado", "passivo"],
  ["litisconsorte", "Litisconsorte", "terceiro"], ["interessado", "Interessado", "terceiro"],
  ["terceiro_interessado", "Terceiro interessado", "terceiro"], ["assistente", "Assistente", "terceiro"],
  ["denunciado", "Denunciado", "terceiro"], ["outro", "Outro", "outro"],
] as const;
export type Papel = (typeof PAPEIS)[number][0];
export const PAPEL_KEYS = PAPEIS.map(([k]) => k) as unknown as readonly [Papel, ...Papel[]];
export const papelLabel = (k?: string | null) => PAPEIS.find(([v]) => v === k)?.[1] ?? null;
export const poloDoPapel = (k?: string | null): "ativo" | "passivo" | "terceiro" | "outro" =>
  (PAPEIS.find(([v]) => v === k)?.[2] as "ativo" | "passivo" | "terceiro" | "outro" | undefined) ?? "outro";
/** Papel padrão de cada polo (parte sem papel gravado). */
export const papelDoPolo = (p?: string | null): Papel => (p === "ativo" ? "autor" : p === "passivo" ? "reu" : p === "terceiro" ? "terceiro_interessado" : "outro");

/**
 * Título do processo: o nome curto, se houver; senão "Autor x Réu", com "e outros" quando há mais partes.
 * Sem partes: null (a tela mostra o número).
 */
export function tituloProcesso(nomeCurto: string | null | undefined, partes: { nome: string; polo: string }[]): string | null {
  const curto = String(nomeCurto ?? "").trim();
  if (curto) return curto;
  const ativos = partes.filter((p) => p.polo === "ativo");
  const passivos = partes.filter((p) => p.polo === "passivo");
  if (!ativos.length && !passivos.length) return null;
  const a = ativos[0] ? nomeExibicao(ativos[0].nome) : "Parte autora";
  const r = passivos[0] ? nomeExibicao(passivos[0].nome) : null;
  const outros = ativos.length > 1 || passivos.length > 1;
  return `${a}${r ? ` x ${r}` : ""}${outros ? " e outros" : ""}`;
}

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
