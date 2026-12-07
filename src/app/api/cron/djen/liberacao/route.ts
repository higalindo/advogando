import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { rodarSondaLiberacao } from "@/lib/djen-liberacao-sonda";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";

export const runtime = "nodejs";
export const preferredRegion = "gru1"; // DJEN bloqueia IPs fora do Brasil
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * Sonda do horário de liberação da edição do DJEN: conta as comunicações com data de hoje (geral e alguns
 * tribunais) e guarda em site_settings.djen_liberacao para o painel admin (/admin/djen).
 * No máximo 5 requisições por rodada; sai sem chamar a API fora da janela, quando os alvos bateram o teto de
 * 10.000 ou, depois das 9h de Brasília, quando o total parou de aumentar (aí só confere uma vez por hora).
 * Agenda (vercel.json, UTC): minutos 0,10,20,30,40,50 das 3h às 15h e mais 16h00, seg a sex = 0h00 a 13h00 de Brasília.
 */
async function executar(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await rodarSondaLiberacao());
}

/** Exceção não tratada: responde 500 e avisa os admins da plataforma (1 alerta por cron a cada 6 h). */
export const GET = comAlertaDeFalha("djen/liberacao", executar);
