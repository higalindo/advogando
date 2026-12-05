import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { syncAndamentos } from "@/lib/sync";

export const runtime = "nodejs";
export const preferredRegion = "gru1";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Andamentos dos processos pela API pública do DataJud (CNJ).
 * Agenda sugerida (vercel.json, UTC): "0 8 * * *" (5h BRT). Cada processo é lido no máximo
 * 1 vez a cada 20 h; os há mais tempo sem leitura vão primeiro. Sem DATAJUD_API_KEY, responde
 * { skipped: true } e não falha.
 */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await syncAndamentos({ budgetMs: 270_000 }));
}
