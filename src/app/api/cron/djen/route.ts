import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { syncDjen, rechecarCancelamentos } from "@/lib/sync";
import { buscasSemCartao } from "@/lib/djen-inicial";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";
import { inicioDaBuscaDeHoje } from "@/lib/djen-agenda";

export const runtime = "nodejs";
export const preferredRegion = "gru1"; // DJEN bloqueia IPs fora do Brasil
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const ORCAMENTO_MS = 285_000; // folga para responder antes dos 300 s
const SEM_CARTAO_MAX_MS = 60_000; // teto da rodada sem cartão (a captura de quem tem acesso vem antes)

/**
 * Agenda (vercel.json, horários em UTC = BRT+3; regra em src/lib/djen-agenda.ts):
 *  - busca diária nos dias úteis às 9h (BRT), com retomadas às 9h20 e 9h40 → "0,20,40 12 * * 1-5"
 *  - de hora em hora das 10h às 20h (BRT), só retomada                     → "0 13-23 * * 1-5"
 * Cada OAB é buscada uma vez por dia: as rodadas depois das 9h só pegam as que ainda não concluíram desde as 9h
 * (faltou tempo ou deu erro) e as recém-incluídas (carga inicial). Sem busca no fim de semana. Fora disso, só a
 * busca manual (1 por dia por escritório, em Escritório › Captura).
 *
 * 1) Captura diária: só escritórios com teste (cartão cadastrado) ou assinatura ativos.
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
  const result = await syncDjen("cron", { pendentesDesde: inicioDaBuscaDeHoje() });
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
