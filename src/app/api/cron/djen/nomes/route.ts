import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { buscarPossiveisPorNome } from "@/lib/djen-monitor";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";

export const runtime = "nodejs";
export const preferredRegion = "gru1"; // DJEN bloqueia IPs fora do Brasil
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Possíveis publicações por nome exato (advogados do escritório e clientes vigiados).
 * Cada nome é buscado no máximo uma vez por semana; a rodada diária só pega os nomes "vencidos",
 * até 60 por vez (rodízio). Agenda (vercel.json, UTC): "30 4 * * *" (1h30 BRT).
 */
async function executar(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await buscarPossiveisPorNome({ budgetMs: 270_000, limite: 60 }));
}

/** Exceção não tratada: responde 500 e avisa os admins da plataforma (1 alerta por cron a cada 6 h). */
export const GET = comAlertaDeFalha("djen/nomes", executar);
