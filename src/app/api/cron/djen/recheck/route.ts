import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { rechecarCancelamentos } from "@/lib/sync";

export const runtime = "nodejs";
export const preferredRegion = "gru1"; // DJEN bloqueia IPs fora do Brasil
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Rechecagem diária de cancelamentos no DJEN (processos com publicação nos últimos 30 dias).
 * Agenda sugerida (vercel.json, UTC): "30 1 * * *" e "30 2 * * *" (22h30 e 23h30 BRT, fora da captura).
 * Retoma de onde parou; quando o dia termina, as chamadas seguintes no mesmo dia não fazem nada.
 */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await rechecarCancelamentos({ budgetMs: 270_000 }));
}
