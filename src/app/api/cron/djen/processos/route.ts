import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { monitorarProcessosManuais } from "@/lib/djen-monitor";

export const runtime = "nodejs";
export const preferredRegion = "gru1"; // DJEN bloqueia IPs fora do Brasil
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Processos cadastrados à mão (sem publicação vinda de OAB do escritório): consulta diária no DJEN
 * pelo número, até 60 processos por rodada, em rodízio (os há mais tempo sem consulta primeiro).
 * Agenda (vercel.json, UTC): "30 3 * * *" (0h30 BRT), fora do horário da captura por OAB e da rechecagem,
 * para não disputar o limite de 20 requisições/minuto por IP.
 */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await monitorarProcessosManuais({ budgetMs: 270_000, limite: 60 }));
}
