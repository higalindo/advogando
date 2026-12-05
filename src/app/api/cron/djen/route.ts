import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { syncDjen, rechecarCancelamentos } from "@/lib/sync";

export const runtime = "nodejs";
export const preferredRegion = "gru1"; // DJEN bloqueia IPs fora do Brasil
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const ORCAMENTO_MS = 285_000; // folga para responder antes dos 300 s

/**
 * Agenda (vercel.json, horários em UTC = BRT+3):
 *  - dias úteis, de hora em hora das 6h às 20h (BRT)  → "0 9-23 * * 1-5"
 *  - sábado e domingo às 9h (BRT)                     → "0 12 * * 0,6"
 *
 * Depois da captura, se ela terminou em dia e sobrou tempo, roda a rechecagem diária de
 * cancelamentos (processos com publicação nos últimos 30 dias). A rechecagem guarda o ponto
 * em que parou e continua nas rodadas seguintes até concluir o dia; depois disso, não roda mais no dia.
 * As duas usam o mesmo throttle do DJEN (mesma instância), sem disputar o limite por IP.
 * Há também /api/cron/djen/recheck (noite, fora do horário da captura) com o orçamento inteiro.
 */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const t0 = Date.now();
  const result = await syncDjen("cron");

  let recheck: unknown = null;
  const resta = ORCAMENTO_MS - (Date.now() - t0);
  const emDia = !("skipped" in result) && result.pending === 0;
  if (emDia && resta > 45_000) {
    recheck = await rechecarCancelamentos({ budgetMs: resta - 15_000 });
  }
  return NextResponse.json({ ...result, recheck });
}
