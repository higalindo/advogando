import { NextResponse } from "next/server";
import { requireOffice, logActivity } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { rateLimitKey } from "@/lib/security";
import { csvIndicadores, lerPeriodo } from "@/lib/indicadores";
import { membrosDoEscritorio } from "../../processos/membros";
import { carregarIndicadores } from "../dados";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** CSV dos indicadores: ?dias=7|30|90[&quem=eu]. Equipe exige indicadores.ver; "eu" é sempre permitido. */
export async function GET(req: Request) {
  const ctx = await requireOffice();
  const url = new URL(req.url);
  const dias = lerPeriodo(url.searchParams.get("dias"));
  const podeEquipe = await can(ctx, "indicadores.ver");
  const equipe = podeEquipe && url.searchParams.get("quem") !== "eu";
  if (!(await rateLimitKey("indicadores-csv", ctx.user.id, 30, 3600))) {
    return NextResponse.json({ error: "Muitas exportações nesta hora. Tente mais tarde." }, { status: 429 });
  }
  const [{ dados, erro }, membros] = await Promise.all([
    carregarIndicadores(ctx, { dias, pessoa: equipe ? null : ctx.user.id }),
    membrosDoEscritorio(ctx.supabase, ctx.office.id, ctx.user.id),
  ]);
  if (!dados) return NextResponse.json({ error: erro ?? "Indicadores indisponíveis." }, { status: 503 });
  const nomes = new Map(membros.map((m) => [m.id, m.nome]));
  const csv = csvIndicadores(dados, (uid) => (!uid ? "Sem responsável" : nomes.get(uid) ?? "Saiu da equipe"));
  await logActivity(ctx.office.id, ctx.user.id, "indicadores.exported", "office", ctx.office.id, { dias, equipe }).catch(() => null);
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="indicadores-${equipe ? "equipe" : "meus"}-${dados.desde}-a-${dados.ate}.csv"`,
      "cache-control": "no-store",
    },
  });
}
