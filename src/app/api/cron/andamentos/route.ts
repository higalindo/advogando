import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { syncAndamentos } from "@/lib/sync";
import { registrarSituacaoDatajud } from "@/lib/datajud-situacao";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";

export const runtime = "nodejs";
export const preferredRegion = "gru1";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Andamentos dos processos pela API pública do DataJud (CNJ).
 * Agenda (vercel.json, UTC): "0,20,40 8-10 * * *" = de 20 em 20 min das 5h às 7h40 (BRT), 9 rodadas. Cada processo é
 * lido no máximo 1 vez a cada 20 h; os há mais tempo sem leitura vão primeiro, então as rodadas seguintes só continuam
 * de onde a anterior parou (e não fazem nada quando todos já foram lidos). Sem DATAJUD_API_KEY, responde
 * { skipped: true } e não falha.
 * Depois da rodada, guarda por processo a situação da consulta (ok, vazio, não encontrado, fora da cobertura,
 * fonte indisponível) e a próxima tentativa, para a ficha explicar por que está sem dados.
 */
async function executar(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const inicio = new Date().toISOString();
  const r = await syncAndamentos({ budgetMs: 260_000 });
  const situacao = "skipped" in r && r.skipped ? null : await registrarSituacaoDatajud(inicio);
  return NextResponse.json({ ...r, situacao });
}

/** Exceção não tratada: responde 500 e avisa os admins da plataforma (1 alerta por cron a cada 6 h). */
export const GET = comAlertaDeFalha("andamentos", executar);
