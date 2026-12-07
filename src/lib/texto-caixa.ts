/**
 * O DJEN (e às vezes o DataJud) manda textos em caixa alta que só sobem as letras SEM acento:
 * "AçãO TRABALHISTA - RITO SUMARíSSIMO". Se o texto já está todo em maiúsculas nas letras comuns
 * e sobrou letra acentuada minúscula, sobe tudo: "AÇÃO TRABALHISTA - RITO SUMARÍSSIMO".
 * Texto em caixa mista (ex.: "Ação Trabalhista") fica como está. Puro: servidor e cliente.
 */
export function corrigirCaixaAlta<T extends string | null | undefined>(s: T): T {
  if (!s) return s;
  const comuns = s.match(/[A-Za-z]/g) ?? [];
  if (comuns.length < 2 || comuns.some((c) => c >= "a" && c <= "z")) return s;
  if (!/[à-öø-ÿ]/.test(s)) return s;
  return s.toLocaleUpperCase("pt-BR") as T;
}
