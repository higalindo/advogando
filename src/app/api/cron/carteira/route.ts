import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { retomarCarteiras } from "@/lib/carteira-oab";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";

export const runtime = "nodejs";
export const preferredRegion = "gru1"; // DJEN bloqueia IPs fora do Brasil
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Retoma as listas de "Trazer a carteira pela OAB" que pararam no meio (tempo da função, pausa do DJEN,
 * queda). Agenda (vercel.json, UTC): "20,40 9-23 * * *" — fora do minuto 0, em que roda a captura do DJEN.
 * Sem lista pendente, não chama nenhuma API.
 */
async function executar(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await retomarCarteiras({ budgetMs: 270_000 }));
}

/** Exceção não tratada: responde 500 e avisa os admins da plataforma (1 alerta por cron a cada 6 h). */
export const GET = comAlertaDeFalha("carteira", executar);
