import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { conferirSaudeDjen, limparDadosAntigos } from "@/lib/saude-plataforma";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * Cron leve de saúde e retenção (vercel.json, UTC):
 *  - "45 * * * *": confere a captura do DJEN. Em dia útil, das 9h às 23h (Brasília), OAB ativa de escritório
 *    com acesso sem busca bem-sucedida há mais de 6 h gera alerta aos admins da plataforma (push + e-mail),
 *    no máximo 1 a cada 6 h (src/lib/alerta-plataforma.ts). Fora do horário, não faz nada.
 *  - "40 6 * * *" com ?modo=limpeza: retenção diária (chat do site 180 dias, rate_limits 30, webhook_events 90,
 *    djen_sync_runs 90; ver RETENCAO em src/lib/saude-plataforma.ts e a política de privacidade).
 * Falha de qualquer cron envolvido por comAlertaDeFalha também avisa os admins.
 */
async function executar(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const modo = new URL(req.url).searchParams.get("modo");
  if (modo === "limpeza") return NextResponse.json({ limpeza: await limparDadosAntigos() });
  return NextResponse.json({ djen: await conferirSaudeDjen() });
}

/** Exceção não tratada: responde 500 e avisa os admins da plataforma (1 alerta por cron a cada 6 h). */
export const GET = comAlertaDeFalha("saude", executar);
