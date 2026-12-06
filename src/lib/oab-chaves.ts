/**
 * Chave da OAB no registro de testes grátis (tabela trial_registry): `oab:UF:número sem zeros à esquerda`.
 * Mesmo formato usado antes, para que os testes já registrados continuem valendo.
 *  - `claim`: a chave gravada quando a OAB entra num escritório em teste;
 *  - `check`: `claim` + variantes antigas com zeros à esquerda (registros anteriores à normalização).
 * Devolve null se não houver dígitos.
 */
export function oabTrialKeys(uf: string, numero: string): { claim: string; check: string[] } | null {
  const u = String(uf ?? "").trim().toUpperCase();
  const num = String(numero ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (!u || !num) return null;
  const claim = `oab:${u}:${num}`;
  const check = [claim];
  for (let len = num.length + 1; len <= 10; len++) check.push(`oab:${u}:${num.padStart(len, "0")}`);
  return { claim, check };
}
