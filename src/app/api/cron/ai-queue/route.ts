import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { processAiQueue } from "@/lib/sync";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

async function executar(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await processAiQueue(150));
}

/** Exceção não tratada: responde 500 e avisa os admins da plataforma (1 alerta por cron a cada 6 h). */
export const GET = comAlertaDeFalha("ai-queue", executar);
