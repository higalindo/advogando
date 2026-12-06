import "server-only";

/**
 * O PostgREST do Supabase devolve no máximo 1000 linhas por requisição (max_rows).
 * Este helper pagina até `cap` linhas. `build` recebe (from, to) e devolve a query com .range aplicado.
 * Se alguma página falhar, para e devolve `incompleto: true` junto com o que já leu
 * (a página mostra o aviso em vez de números baixos sem explicação).
 */
export async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error?: unknown }>,
  cap = 100_000,
): Promise<{ rows: T[]; incompleto: boolean }> {
  const rows: T[] = [];
  for (let from = 0; from < cap; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) return { rows, incompleto: true };
    if (!data?.length) break;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return { rows, incompleto: false };
}
