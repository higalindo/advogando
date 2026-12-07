/**
 * Exibição do número da OAB com ponto de milhar: 44547 → 44.547; 123456 → 123.456; "12345A" (suplementar) → 12.345A.
 * Só para MOSTRAR: o banco, as chaves do teste grátis e as buscas no DJEN continuam com os dígitos puros.
 * Pura (sem dependências): serve em servidor e cliente.
 */
export function numeroOab(n: string | number | null | undefined): string {
  const bruto = String(n ?? "").trim();
  const s = bruto.toUpperCase().replace(/[^0-9A-Z]/g, "");
  const m = /^(\d+)([A-Z]?)$/.exec(s);
  if (!m) return bruto;
  const digitos = m[1].replace(/^0+(?=\d)/, "");
  return digitos.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + m[2];
}

/** "OAB/PR 44.547" */
export const rotuloOab = (uf: string | null | undefined, n: string | number | null | undefined) =>
  `OAB/${String(uf ?? "?").toUpperCase()} ${numeroOab(n)}`;
