import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { syncDjen, rechecarCancelamentos } from "@/lib/sync";
import { buscasSemCartao } from "@/lib/djen-inicial";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";

export const runtime = "nodejs";
export const preferredRegion = "gru1"; // DJEN bloqueia IPs fora do Brasil
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const ORCAMENTO_MS = 285_000; // folga para responder antes dos 300 s
const SEM_CARTAO_MAX_MS = 60_000; // teto da rodada sem cartão (a captura de quem tem acesso vem antes)

/**
 * Agenda (vercel.json, horários em UTC = BRT+3):
 *  - dias úteis, de hora em hora das 6h às 20h (BRT)  → "0 9-23 * * 1-5"
 *  - sábado e domingo às 9h (BRT)                     → "0 12 * * 0,6"
 *
 * 1) Captura de hora em hora: só escritórios com teste (cartão cadastrado) ou assinatura ativos.
 * 2) Escritórios sem cartão (teste reservado) nos 3 primeiros dias: no máximo 1 busca a cada 20 h por OAB
 *    (src/lib/djen-inicial.ts; a busca inicial roda logo após o cadastro, no onboarding).
 * 3) Se a captura terminou em dia e sobrou tempo, roda a rechecagem diária de cancelamentos (processos com
 *    publicação nos últimos 30 dias). A rechecagem guarda o ponto em que parou e continua nas rodadas seguintes
 *    até concluir o dia; depois disso, não roda mais no dia.
 * Todas usam o mesmo throttle do DJEN (mesma instância), sem disputar o limite por IP.
 * Há também /api/cron/djen/recheck (noite, fora do horário da captura) com o orçamento inteiro.
 */
async function executar(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const t0 = Date.now();
  const result = await syncDjen("cron");
  const emDia = !("skipped" in result) && result.pending === 0;

  let semCartao: unknown = null;
  let resta = ORCAMENTO_MS - (Date.now() - t0);
  if (emDia && resta > 30_000) {
    semCartao = await buscasSemCartao({ budgetMs: Math.min(resta - 15_000, SEM_CARTAO_MAX_MS) });
  }

  let recheck: unknown = null;
  resta = ORCAMENTO_MS - (Date.now() - t0);
  if (emDia && resta > 45_000) {
    recheck = await rechecarCancelamentos({ budgetMs: resta - 15_000 });
  }
  return NextResponse.json({ ...result, semCartao, recheck });
}

/** Exceção não tratada: responde 500 e avisa os admins da plataforma (1 alerta por cron a cada 6 h). */
export const GET = comAlertaDeFalha("djen", executar);
