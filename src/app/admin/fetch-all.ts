import "server-only";

/**
 * O PostgREST do Supabase devolve no máximo 1000 linhas por requisição (max_rows).
 * Este helper pagina até `cap` linhas. `build` recebe (from, to) e devolve a query com .range aplicado.
 */
export async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null }>, cap = 100_000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < cap; from += 1000) {
    const { data } = await build(from, from + 999);
    if (!data?.length) break;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}
