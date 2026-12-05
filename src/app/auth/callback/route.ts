import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/app/entrar/safe-next";

/** Retorno do OAuth (Google). Troca o code por sessão e redireciona só para caminhos internos. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  // Só caminhos internos da mesma origem: bloqueia "//x", "/\x", tab/CR/LF e qualquer outra origem
  const next = safeNext(url.searchParams.get("next"), url.origin);
  if (code) {
    const sb = await createClient();
    const { error } = await sb.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(next, url.origin));
  }
  return NextResponse.redirect(new URL("/entrar?erro=oauth", url.origin));
}
