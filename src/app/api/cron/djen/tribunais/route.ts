import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { atualizarTribunaisDjen, conferirCadernos } from "@/lib/djen-monitor";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";

export const runtime = "nodejs";
export const preferredRegion = "gru1"; // DJEN bloqueia IPs fora do Brasil
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const ORCAMENTO_MS = 280_000;

/**
 * Uma vez por dia:
 *  1. /comunicacao/tribunal → cache do último envio por tribunal (aviso "TJxx não publica desde dd/mm");
 *  2. /caderno → versão do caderno dos últimos 3 dias úteis dos tribunais em uso; se mudou (reprocessamento),
 *     reconsulta aquele dia para as OABs dos escritórios que recebem daquele tribunal.
 * Agenda (vercel.json, UTC): "30 5 * * *" (2h30 BRT).
 */
async function executar(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const t0 = Date.now();
  const tribunais = await atualizarTribunaisDjen();
  const cadernos = await conferirCadernos({ budgetMs: ORCAMENTO_MS - (Date.now() - t0) - 10_000 });
  return NextResponse.json({ tribunais, cadernos });
}

/** Exceção não tratada: responde 500 e avisa os admins da plataforma (1 alerta por cron a cada 6 h). */
export const GET = comAlertaDeFalha("djen/tribunais", executar);
