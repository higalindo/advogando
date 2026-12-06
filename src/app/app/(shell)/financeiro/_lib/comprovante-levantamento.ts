/**
 * Comprovante de levantamento no bucket "fin-comprovantes": `${officeId}/levantamentos/${levId}/${timestamp}.${ext}`.
 * O caminho é sempre gerado pelo servidor. Antes de usar um `receipt_path` lido do banco com o service role
 * (assinar URL, apagar), confira com caminhoLevantamentoValido: a coluna pode ter sido adulterada.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ARQUIVO = /^(\d{10,16})\.(pdf|jpg|png|webp|heic)$/;

export const pastaLevantamento = (officeId: string, levId: string) => `${officeId}/levantamentos/${levId}`;

/** true se `p` é um arquivo deste levantamento deste escritório (sem "../", extensão permitida). */
export function caminhoLevantamentoValido(officeId: string, levId: string, p: unknown): p is string {
  if (typeof p !== "string" || !UUID.test(officeId) || !UUID.test(levId)) return false;
  const prefixo = `${pastaLevantamento(officeId, levId)}/`;
  return p.startsWith(prefixo) && ARQUIVO.test(p.slice(prefixo.length));
}

/** Momento (ms) em que o arquivo foi gerado, lido do nome; null se fora do padrão. */
export function momentoArquivoLevantamento(nome: string): number | null {
  const m = ARQUIVO.exec(nome);
  return m ? Number(m[1]) : null;
}
