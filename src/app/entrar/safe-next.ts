/**
 * Destino seguro depois do login (parâmetro ?next=). Usado no formulário, no /auth/callback e no middleware.
 * Só aceita caminho interno da MESMA origem. Recusa caracteres de controle (tab, CR, LF etc., que o
 * navegador remove e transformam "/\t/evil.example" em "//evil.example"), barra invertida e "//".
 */
export const DEFAULT_NEXT = "/app/hoje";

export function safeNext(raw: string | null | undefined, origin: string, fallback = DEFAULT_NEXT): string {
  if (!raw || raw.length > 2048) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F-\u009F\\]/.test(raw)) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  try {
    const base = new URL(origin);
    const u = new URL(raw, base);
    if (u.origin !== base.origin) return fallback;
    const path = u.pathname + u.search + u.hash;
    if (!path.startsWith("/") || path.startsWith("//")) return fallback;
    // Não volta para a tela de login nem para o cadastro (evita laço)
    if (u.pathname === "/entrar" || u.pathname === "/comecar") return fallback;
    return path;
  } catch {
    return fallback;
  }
}
