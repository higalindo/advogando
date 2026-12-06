/**
 * Regras puras da busca do Ctrl K e da gaveta de processo (sem dependências: os testes em node importam direto).
 */

/** Busca só com 2 letras ou 4 números (menos que isso traz ruído demais). */
export function buscaValida(q: string): boolean {
  const t = String(q ?? "").trim();
  const digitos = t.replace(/\D/g, "").length;
  const letras = t.replace(/[\d\s.\-/()]/g, "").length;
  return letras >= 2 || digitos >= 4;
}

/** Dica para a busca curta demais (null = já dá para buscar ou está vazia). */
export function dicaBuscaCurta(q: string): string | null {
  const t = String(q ?? "").trim();
  if (!t || buscaValida(t)) return null;
  return "Digite ao menos 2 letras ou 4 números.";
}

type Parte = { nome: string | null | undefined; polo: string | null | undefined };

/**
 * Título do processo pelas partes: "Autora x Ré", com "e outros" quando há mais gente em algum polo.
 * Sem os dois polos, usa os nomes que houver; sem nenhum, null.
 */
export function tituloPorPartes(partes: Parte[]): string | null {
  const limpa = partes.filter((p) => p.nome && p.nome.trim()).map((p) => ({ nome: p.nome!.trim(), polo: String(p.polo ?? "") }));
  const ativos = limpa.filter((p) => p.polo === "ativo");
  const passivos = limpa.filter((p) => p.polo === "passivo");
  if (ativos.length && passivos.length) {
    const outros = ativos.length > 1 || passivos.length > 1;
    return `${ativos[0].nome} x ${passivos[0].nome}${outros ? " e outros" : ""}`;
  }
  if (!limpa.length) return null;
  return `${limpa[0].nome}${limpa.length > 1 ? " e outros" : ""}`;
}

/** Situação da publicação na caixa, em palavras curtas. */
export function situacaoNaCaixa(status: string | null | undefined): string {
  if (status === "nova") return "Na caixa";
  if (status === "arquivada") return "Lida, sem providência";
  if (status === "descartada") return "Descartada";
  return "Lida";
}
