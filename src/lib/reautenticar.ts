import "server-only";
import { createClient as createSbClient } from "@supabase/supabase-js";
import { SENHA_MAX } from "@/lib/senha";

export type Conferencia = "ok" | "errada" | "captcha" | "limite";

/**
 * Confere a senha atual com um login à parte, num cliente que não guarda sessão nem mexe nos cookies.
 * A sessão aberta só para conferir é encerrada logo em seguida (escopo local: não derruba as outras).
 * Com a proteção anti-robô (Turnstile) ligada no Supabase Auth, o login exige o captchaToken vindo do formulário.
 * Usado na troca de senha e na troca de e-mail (src/app/app/_actions).
 */
export async function senhaAtualConfere(email: string, atual: string, captchaToken?: string): Promise<Conferencia> {
  if (typeof atual !== "string" || !atual || new TextEncoder().encode(atual).length > SENHA_MAX) return "errada";
  const verificador = createSbClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const token = typeof captchaToken === "string" && captchaToken ? captchaToken.slice(0, 4096) : undefined;
  const { data, error } = await verificador.auth.signInWithPassword({ email, password: atual, options: token ? { captchaToken: token } : undefined });
  if (error) {
    if (/captcha/i.test(error.message)) return "captcha";
    if (error.status === 429) return "limite";
    return "errada";
  }
  if (!data.session) return "errada";
  await verificador.auth.signOut({ scope: "local" }).catch(() => null);
  return "ok";
}
