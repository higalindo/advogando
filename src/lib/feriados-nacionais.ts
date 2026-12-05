import type { Holiday } from "@/lib/prazos";

/** Cópia estática para a calculadora pública (sem banco). Manter em sincronia com o seed. */
export const FERIADOS_NACIONAIS: Holiday[] = [
  ["2026-01-01", "Confraternização Universal"], ["2026-02-16", "Carnaval"], ["2026-02-17", "Carnaval"],
  ["2026-04-03", "Sexta-feira da Paixão"], ["2026-04-21", "Tiradentes"], ["2026-05-01", "Dia do Trabalho"],
  ["2026-06-04", "Corpus Christi"], ["2026-09-07", "Independência"], ["2026-10-12", "N. Sra. Aparecida"],
  ["2026-11-02", "Finados"], ["2026-11-15", "Proclamação da República"], ["2026-11-20", "Consciência Negra"],
  ["2026-12-25", "Natal"], ["2027-01-01", "Confraternização Universal"], ["2027-02-08", "Carnaval"],
  ["2027-02-09", "Carnaval"], ["2027-03-26", "Sexta-feira da Paixão"], ["2027-04-21", "Tiradentes"],
  ["2027-05-01", "Dia do Trabalho"], ["2027-05-27", "Corpus Christi"], ["2027-09-07", "Independência"],
  ["2027-10-12", "N. Sra. Aparecida"], ["2027-11-02", "Finados"], ["2027-11-15", "Proclamação da República"],
  ["2027-11-20", "Consciência Negra"], ["2027-12-25", "Natal"],
].map(([day, name]) => ({ day, name, scope: "NACIONAL" }));

export const FERIADOS_JF: Holiday[] = [
  ["2026-04-01", "Semana Santa (Lei 5.010/66)"], ["2026-04-02", "Semana Santa (Lei 5.010/66)"],
  ["2026-08-11", "Lei 5.010/66"], ["2026-11-01", "Todos os Santos (Lei 5.010/66)"], ["2026-12-08", "Dia da Justiça (Lei 5.010/66)"],
  ["2027-03-24", "Semana Santa (Lei 5.010/66)"], ["2027-03-25", "Semana Santa (Lei 5.010/66)"],
  ["2027-08-11", "Lei 5.010/66"], ["2027-11-01", "Todos os Santos (Lei 5.010/66)"], ["2027-12-08", "Dia da Justiça (Lei 5.010/66)"],
].map(([day, name]) => ({ day, name, scope: "JF" }));
