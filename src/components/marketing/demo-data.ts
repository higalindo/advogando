/**
 * Exemplo fictício usado nas demonstrações do site (hero e "veja funcionando").
 * O ato é a intimação do advogado do autor para a réplica (CPC, arts. 350 e 351): esse prazo corre,
 * de fato, da intimação publicada no DJEN.
 * Conta conferida: disponibilizada sex 27/11/2026 → publicação seg 30/11 → dia 1 ter 01/12
 * → 14 dias úteis até sex 18/12 → suspensão do art. 220 (20/12 a 20/01) → dia 15 = qui 21/01/2027.
 * Meta interna: 1 dia útil antes do fatal (o padrão de todo escritório novo), pulando a suspensão = sex 18/12.
 */
export const DEMO = {
  tribunal: "TJSP",
  processo: "1000123-45.2026.8.26.0100",
  orgao: "3ª Vara Cível",
  disponibilizacao: "27/11/2026",
  titulo: "Autor tem 15 dias para a réplica à contestação",
  textoAntes: "Vistos. Manifeste-se a parte autora, em ",
  trecho: "15 (quinze) dias",
  textoDepois: ", sobre a contestação e os documentos juntados pela ré (CPC, arts. 350 e 351). Intime-se.",
  textoCurto: ", sobre a contestação e documentos. Intime-se.",
  resumo: "A ré contestou a ação de cobrança e juntou documentos. O juiz abriu prazo de 15 dias úteis para o autor se manifestar (réplica).",
  resumoCurto: "O autor deve apresentar a réplica à contestação em 15 dias úteis.",
  providencia: "Preparar a réplica, rebatendo a contestação e os documentos da ré.",
  providenciaCurta: "preparar a réplica.",
  ato: "Réplica",
  fatal: "21/01/2027",
  meta: "18/12/2026",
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
