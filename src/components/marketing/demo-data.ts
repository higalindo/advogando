/**
 * Exemplo fictício usado nas demonstrações do site (hero e "veja funcionando").
 * Conta conferida: disponibilizada sex 27/11/2026 → publicação seg 30/11 → dia 1 ter 01/12
 * → 14 dias úteis até sex 18/12 → suspensão do art. 220 (20/12 a 20/01) → dia 15 = qui 21/01/2027.
 * Meta interna: 2 dias úteis antes do fatal, pulando a suspensão = qui 17/12.
 */
export const DEMO = {
  tribunal: "TJSP",
  processo: "1000123-45.2026.8.26.0100",
  orgao: "3ª Vara Cível",
  disponibilizacao: "27/11/2026",
  titulo: "Réu tem 15 dias para contestar a ação de cobrança",
  textoAntes: "Vistos. Recebo a inicial. Cite-se a parte ré para, querendo, oferecer contestação no prazo de ",
  trecho: "15 (quinze) dias",
  textoDepois: ", sob pena de revelia. Dispensada a audiência de conciliação, diante do desinteresse declarado pelo autor. Intime-se.",
  resumo: "O juiz recebeu a petição inicial e mandou citar o réu para contestar em 15 dias úteis, sob pena de revelia. Não haverá audiência de conciliação.",
  providencia: "Acompanhar a citação e preparar a réplica quando a contestação chegar.",
  fatal: "21/01/2027",
  meta: "17/12/2026",
  conta: [
    { k: "Disponibilização no DJEN", v: "27/11 (sex)" },
    { k: "Publicação (1º dia útil seguinte)", v: "30/11 (seg)" },
    { k: "Dia 1 do prazo", v: "01/12 (ter)" },
    { k: "Dias 1 a 14", v: "01/12 a 18/12" },
    { k: "Fora da conta: fins de semana", v: "05-06/12, 12-13/12 e 19/12" },
    { k: "Fora da conta: suspensão (CPC, art. 220)", v: "20/12 a 20/01" },
    { k: "Dia 15 · data fatal", v: "21/01 (qui)", strong: true },
  ],
} as const;
