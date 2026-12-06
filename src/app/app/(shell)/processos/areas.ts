/**
 * Áreas do direito: fonte única para Processos, Board, cadastro pela publicação, IA e importação.
 * Módulo folha, sem imports (o Board e os testes em node o importam direto).
 * Os valores precisam bater com processes_area_check (lista atual em 20261208000500_1_processos_clientes.sql).
 */

export const AREAS = [
  ["civel", "Cível"],
  ["trabalhista", "Trabalhista"],
  ["previdenciario", "Previdenciário"],
  ["familia", "Família e sucessões"],
  ["consumidor", "Consumidor"],
  ["tributario", "Tributário"],
  ["criminal", "Criminal"],
  ["empresarial", "Empresarial"],
  ["administrativo", "Administrativo"],
  ["bancario", "Bancário"],
  ["imobiliario", "Imobiliário"],
  ["outra", "Outra"],
] as const;
export type Area = (typeof AREAS)[number][0];
export const AREA_KEYS = AREAS.map(([k]) => k) as unknown as readonly [Area, ...Area[]];
export const areaLabel = (k?: string | null) => AREAS.find(([v]) => v === k)?.[1] ?? null;
/** Áreas que só valem depois das migrações 20261208000500_1 (imobiliário) e 20261210000500_1 (bancário). */
export const AREAS_NOVAS: readonly Area[] = ["imobiliario", "bancario"];

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/**
 * Texto livre ("Direito Civil", "Previdenciária", "Penal", "Locação"...) → chave de AREAS.
 * Fonte única para a IA, a importação (planilha e Astrea) e o cadastro pela publicação.
 */
export const AREA_SINONIMOS: [RegExp, Area][] = [
  [/\b(civel|civil)\b/, "civel"],
  [/\btrabalh/, "trabalhista"],
  [/\bprevidenc/, "previdenciario"],
  [/\b(familia|sucess|inventario)/, "familia"],
  [/\bconsum/, "consumidor"],
  [/\b(tribut|fiscal)/, "tributario"],
  [/\b(criminal|penal)\b/, "criminal"],
  [/\b(empresar|comercial|falenc|societ)/, "empresarial"],
  [/\badministrativ/, "administrativo"],
  [/\b(bancari|banco|financiament|emprestimo|revisional)/, "bancario"],
  [/\b(imobil|imovel|imoveis|locacao|condomin|usucapi)/, "imobiliario"],
];

/** Chave da área a partir de texto livre ou da própria chave/rótulo. Sem correspondência: null. */
export function areaDeTexto(a?: string | null): Area | null {
  const n = semAcento(String(a ?? ""));
  if (!n) return null;
  const exata = AREAS.find(([k, l]) => k === n || semAcento(l) === n);
  if (exata) return exata[0];
  return AREA_SINONIMOS.find(([re]) => re.test(n))?.[1] ?? null;
}
