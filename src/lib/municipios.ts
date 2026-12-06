/**
 * Municípios do Brasil (lista oficial do IBGE, API de localidades, baixada em 06/12/2026).
 * Dados em src/data/municipios-br.json no formato "Nome|UF". Funções puras: servem no servidor (validação)
 * e no navegador (sugestões), onde a lista é carregada sob demanda com carregarMunicipios().
 */
export type Municipio = { nome: string; uf: string; chave: string };

/** Minúsculas, sem acento, sem pontuação e com espaços simples: "São João d'Aliança" → "sao joao d alianca". */
export function normalizarCidade(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function parseMunicipios(lista: readonly string[]): Municipio[] {
  return lista.map((l) => {
    const i = l.lastIndexOf("|");
    const nome = l.slice(0, i);
    return { nome, uf: l.slice(i + 1), chave: normalizarCidade(nome) };
  });
}

let cache: Promise<Municipio[]> | null = null;
/** Carrega a lista uma vez (import dinâmico: fica fora do bundle principal). */
export function carregarMunicipios(): Promise<Municipio[]> {
  cache ??= import("@/data/municipios-br.json").then((m) => parseMunicipios((m.default ?? m) as unknown as string[]));
  return cache;
}

/**
 * Sugestões para o que foi digitado: primeiro as que começam com o texto, depois as que têm uma palavra
 * começando com ele, depois as que contêm. Com UF, filtra pelo estado.
 */
export function buscarMunicipios(todos: readonly Municipio[], texto: string, opts: { uf?: string; limite?: number } = {}): Municipio[] {
  const q = normalizarCidade(texto);
  const limite = opts.limite ?? 8;
  if (q.length < 2) return [];
  const uf = opts.uf?.toUpperCase();
  const comeca: Municipio[] = [], palavra: Municipio[] = [], contem: Municipio[] = [];
  for (const m of todos) {
    if (uf && m.uf !== uf) continue;
    if (m.chave.startsWith(q)) comeca.push(m);
    else if (m.chave.includes(" " + q)) palavra.push(m);
    else if (q.length >= 3 && m.chave.includes(q)) contem.push(m);
  }
  const porTamanho = (a: Municipio, b: Municipio) => a.chave.length - b.chave.length || a.nome.localeCompare(b.nome, "pt-BR");
  return [...comeca.sort(porTamanho), ...palavra.sort(porTamanho), ...contem.sort(porTamanho)].slice(0, limite);
}

/** Acha o município exato (sem diferenciar acento/maiúscula). Com UF, exige o estado. */
export function acharMunicipio(todos: readonly Municipio[], nome: string, uf?: string): Municipio | null {
  const q = normalizarCidade(nome);
  if (!q) return null;
  const u = uf?.toUpperCase();
  const achados = todos.filter((m) => m.chave === q && (!u || m.uf === u));
  return achados.length === 1 ? achados[0] : achados.find((m) => !u || m.uf === u) ?? null;
}

/** Lê "Cidade/UF" ou "Cidade - UF" (como o escritório guarda). */
export function separarCidadeUf(s: string | null | undefined): { cidade: string; uf: string } {
  const t = (s ?? "").trim();
  const m = t.match(/^(.*?)[\s]*[/\-–][\s]*([A-Za-z]{2})$/);
  return m ? { cidade: m[1].trim(), uf: m[2].toUpperCase() } : { cidade: t, uf: "" };
}

/** Uso no servidor: valida e devolve o nome oficial (com acentos) ou null. */
export async function validarMunicipio(nome: string, uf?: string): Promise<Municipio | null> {
  const todos = await carregarMunicipios();
  return acharMunicipio(todos, nome, uf);
}

/** Para o Pix (BR Code): sem acento, só letras/números/espaço, até `max` caracteres. "São José dos Pinhais" → "Sao Jose dos Pi". */
export function cidadeSemAcento(c: string, max = 15): string {
  return c
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}
