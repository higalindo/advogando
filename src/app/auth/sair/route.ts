import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { sameOrigin } from "@/lib/security";

/** Sair (POST, com checagem de origem para evitar logout forçado por terceiros). */
export async function POST(req: Request) {
  if (!(await sameOrigin())) return NextResponse.json({ error: "origem inválida" }, { status: 403 });
  const sb = await createClient();
  await sb.auth.signOut();
  return NextResponse.redirect(new URL("/entrar", req.url), { status: 303 });
}
