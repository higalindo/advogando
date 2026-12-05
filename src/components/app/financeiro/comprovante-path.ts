/**
 * Caminho de comprovante no bucket "fin-comprovantes": `${officeId}/${expenseId}/${timestamp}.${ext}`.
 * O caminho é sempre gerado pelo servidor. Antes de usar um `receipt_path` lido do banco com o
 * service role (assinar URL, apagar), confira com caminhoValido: a coluna pode ter sido adulterada.
 */
export const BUCKET_COMPROVANTES = "fin-comprovantes";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ARQUIVO = /^(\d{10,16})\.(pdf|jpg|png|webp|heic)$/;

export function prefixoComprovante(officeId: string, expenseId: string) {
  return `${officeId}/${expenseId}/`;
}

/** true se `p` é um arquivo desta despesa deste escritório (sem "../", sem outro escritório, extensão permitida). */
export function caminhoValido(officeId: string, expenseId: string, p: unknown): p is string {
  if (typeof p !== "string" || !UUID.test(officeId) || !UUID.test(expenseId)) return false;
  const prefixo = prefixoComprovante(officeId, expenseId);
  return p.startsWith(prefixo) && ARQUIVO.test(p.slice(prefixo.length));
}

/** Momento (ms) em que o arquivo foi gerado, lido do nome; null se o nome não é do padrão. */
export function momentoDoArquivo(nome: string): number | null {
  const m = ARQUIVO.exec(nome);
  return m ? Number(m[1]) : null;
}
