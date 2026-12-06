/**
 * Regras da senha (iguais no navegador e no servidor). O Supabase guarda só o hash (bcrypt, até 72 bytes).
 * Regras simples e claras: tamanho é o que mais pesa; letra + número evita senhas só numéricas.
 */
export const SENHA_MIN = 8;
export const SENHA_MAX = 72;

const COMUNS = new Set([
  "12345678", "123456789", "1234567890", "password", "senha123", "senha1234", "qwerty123", "abc12345", "admin123",
  "advogado1", "advogado123", "advocacia1", "brasil123", "mudar123", "teste123", "11111111", "00000000", "a1b2c3d4",
]);

export type RegraSenha = { id: "tamanho" | "letra" | "numero"; texto: string; ok: boolean };

export function regrasSenha(senha: string): RegraSenha[] {
  return [
    { id: "tamanho", texto: `Pelo menos ${SENHA_MIN} caracteres`, ok: senha.length >= SENHA_MIN },
    { id: "letra", texto: "Uma letra", ok: /\p{L}/u.test(senha) },
    { id: "numero", texto: "Um número", ok: /\d/.test(senha) },
  ];
}

/** Devolve a mensagem de erro ou null se a senha serve. */
export function validarSenha(senha: string, email?: string | null): string | null {
  if (typeof senha !== "string" || !senha) return "Digite a nova senha.";
  if (new TextEncoder().encode(senha).length > SENHA_MAX) return `A senha pode ter até ${SENHA_MAX} caracteres.`;
  const falta = regrasSenha(senha).find((r) => !r.ok);
  if (falta) return `A senha precisa de: ${falta.texto.toLowerCase()}.`;
  if (/^\s|\s$/.test(senha)) return "A senha não pode começar nem terminar com espaço.";
  const baixa = senha.toLowerCase();
  if (COMUNS.has(baixa)) return "Essa senha é muito comum. Escolha outra.";
  const local = (email ?? "").split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 4 && baixa.includes(local)) return "A senha não pode conter o seu e-mail.";
  return null;
}
