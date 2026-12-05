/**
 * CPF e CNPJ: normalização, dígitos verificadores e máscara.
 * Sem dependências de servidor — pode ser usado em componentes do cliente.
 *
 * CNPJ alfanumérico (IN RFB 2.229/2024, a partir de 07/2026): as 12 primeiras posições
 * aceitam 0-9 e A-Z; os 2 DVs continuam numéricos. Cada caractere vale (código ASCII − 48).
 */

export type DocTipo = "cpf" | "cnpj";

/** Só dígitos. */
export const onlyDigits = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "");

/** Mantém 0-9 e A-Z (maiúsculas), como o documento é guardado no banco. */
export const normalizeDoc = (s: string | null | undefined) => String(s ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");

const allSame = (s: string) => /^(.)\1*$/.test(s);

export function isValidCPF(input: string) {
  const d = onlyDigits(input);
  if (d.length !== 11 || allSame(d)) return false;
  const dv = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

const cnpjVal = (c: string) => c.charCodeAt(0) - 48;

export function isValidCNPJ(input: string) {
  const d = normalizeDoc(input);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(d) || allSame(d)) return false;
  const dv = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < len; i++) sum += cnpjVal(d[i]) * weights[i];
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}

/** Tipo provável pelo tamanho (11 = CPF, 14 = CNPJ). */
export function docTipo(input: string): DocTipo | null {
  const d = normalizeDoc(input);
  if (d.length === 11 && /^\d+$/.test(d)) return "cpf";
  if (d.length === 14) return "cnpj";
  return null;
}

export type DocCheck =
  | { ok: true; tipo: DocTipo | null; valor: string | null }
  | { ok: false; error: string };

/**
 * Valida o documento do cliente. Vazio é aceito (campo opcional) e devolve valor null.
 * `valor` é o que vai para o banco (normalizado, sem máscara).
 */
export function validarDocumento(input: string | null | undefined): DocCheck {
  const d = normalizeDoc(input);
  if (!d) return { ok: true, tipo: null, valor: null };
  if (d.length === 11 && /^\d+$/.test(d)) {
    return isValidCPF(d) ? { ok: true, tipo: "cpf", valor: d } : { ok: false, error: "CPF inválido. Confira os números." };
  }
  if (d.length === 14) {
    return isValidCNPJ(d) ? { ok: true, tipo: "cnpj", valor: d } : { ok: false, error: "CNPJ inválido. Confira os caracteres." };
  }
  return { ok: false, error: "Informe um CPF (11 dígitos) ou CNPJ (14 caracteres)." };
}

export function maskCPF(input: string) {
  const d = onlyDigits(input).slice(0, 11);
  return d
    .replace(/^(\d{3})(\d)/, "$1.$2")
    .replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d{1,2})$/, ".$1-$2");
}

export function maskCNPJ(input: string) {
  const d = normalizeDoc(input).slice(0, 14);
  return d
    .replace(/^(\w{2})(\w)/, "$1.$2")
    .replace(/^(\w{2})\.(\w{3})(\w)/, "$1.$2.$3")
    .replace(/^(\w{2})\.(\w{3})\.(\w{3})(\w)/, "$1.$2.$3/$4")
    .replace(/\/(\w{4})(\w{1,2})$/, "/$1-$2");
}

/**
 * Máscara progressiva para digitação: até 11 dígitos formata como CPF;
 * com letra ou mais de 11 caracteres, como CNPJ.
 */
export function maskDoc(input: string | null | undefined) {
  const d = normalizeDoc(input);
  if (!d) return "";
  if (d.length <= 11 && /^\d+$/.test(d)) return maskCPF(d);
  return maskCNPJ(d);
}

/** Formata documento já salvo (CPF ou CNPJ completo); outros valores voltam como vieram. */
export function formatDoc(input: string | null | undefined) {
  const t = docTipo(String(input ?? ""));
  if (t === "cpf") return maskCPF(String(input));
  if (t === "cnpj") return maskCNPJ(String(input));
  return String(input ?? "");
}

/** Telefone brasileiro: (11) 91234-5678 ou (11) 1234-5678. Progressiva. */
export function maskPhone(input: string | null | undefined) {
  let d = onlyDigits(input);
  if (d.startsWith("55") && d.length > 11) d = d.slice(2);
  d = d.slice(0, 11);
  if (d.length <= 2) return d ? `(${d}` : "";
  const ddd = d.slice(0, 2), rest = d.slice(2);
  if (rest.length <= 4) return `(${ddd}) ${rest}`;
  const head = rest.length === 9 ? rest.slice(0, 5) : rest.slice(0, 4);
  return `(${ddd}) ${head}-${rest.slice(head.length)}`;
}

/** Normaliza texto para busca: minúsculas e sem acentos (mesma regra da coluna clients.search_text). */
export function normalizeBusca(s: string | null | undefined) {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** CEP: 00000-000 (progressiva). */
export function maskCEP(input: string | null | undefined) {
  const d = onlyDigits(input).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}
