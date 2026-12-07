import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { processAiQueue } from "@/lib/sync";
import { createAdminClient } from "@/lib/supabase/server";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";
import { leitoresParaFila, LOTE_POR_LEITOR } from "@/lib/fila-ia";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Fila da IA (vercel.json: a cada 5 min, o dia todo).
 * Sem ?leitor: é o despachante. Conta o que espera leitura e abre até MAX_LEITORES leitores em paralelo (cada um é
 * uma chamada própria desta rota com ?leitor=1, ou seja, uma função separada na Vercel), além de ler ele mesmo.
 * Cada leitor reserva o próprio lote no banco (reservar_publicacoes_ia, FOR UPDATE SKIP LOCKED): nunca dois leem a
 * mesma publicação, e a fila alterna entre escritórios. Cada leitor lê 6 por vez (AI_CONCORRENCIA em sync.ts).
 */
async function executar(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  if (url.searchParams.get("leitor") === "1") return NextResponse.json(await processAiQueue(LOTE_POR_LEITOR));

  const sb = createAdminClient();
  const { count } = await sb.from("publications").select("id", { count: "exact", head: true })
    .in("ai_status", ["pending", "error"]).lt("ai_attempts", 3).eq("ativo", true);
  const espera = count ?? 0;
  if (!espera) return NextResponse.json({ espera: 0, leitores: 0 });
  const leitores = leitoresParaFila(espera);
  const auth = req.headers.get("authorization") ?? "";
  const extras = Array.from({ length: leitores - 1 }, () =>
    fetch(`${url.origin}${url.pathname}?leitor=1`, { headers: { authorization: auth }, cache: "no-store" })
      .then((r) => r.ok ? r.json() : { erro: r.status })
      .catch((e: Error) => ({ erro: e.message })));
  const [proprio, ...outros] = await Promise.all([processAiQueue(LOTE_POR_LEITOR), ...extras]);
  return NextResponse.json({ espera, leitores, proprio, outros });
}

/** Exceção não tratada: responde 500 e avisa os admins da plataforma (1 alerta por cron a cada 6 h). */
export const GET = comAlertaDeFalha("ai-queue", executar);
