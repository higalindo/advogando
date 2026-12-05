import { NextResponse } from "next/server";
import { logActivity } from "@/lib/auth";
import { hojeBR } from "@/lib/sync";
import { rateLimit } from "@/lib/security";
import { finContext } from "@/components/app/financeiro/guard";
import { gerarRelatorio, isRelatorio, periodo, relatorioCSV } from "@/components/app/financeiro/reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** CSV dos relatórios financeiros: ?r=<tipo>&de=AAAA-MM-DD&ate=AAAA-MM-DD (máx. 24 meses). */
export async function GET(req: Request) {
  const ctx = await finContext();
  if (!ctx.canFinance) return NextResponse.json({ error: "Sem acesso ao financeiro." }, { status: 403 });
  if (!(await rateLimit(`fin-export:${ctx.user.id}`, 30, 3600))) return NextResponse.json({ error: "Muitas exportações. Tente mais tarde." }, { status: 429 });
  const url = new URL(req.url);
  const r = url.searchParams.get("r");
  if (!isRelatorio(r)) return NextResponse.json({ error: "Relatório inválido." }, { status: 400 });
  const hoje = hojeBR();
  const { de, ate } = periodo(url.searchParams.get("de") ?? undefined, url.searchParams.get("ate") ?? undefined, hoje);
  try {
    const rel = await gerarRelatorio(ctx.supabase, ctx.office.id, r, de, ate, hoje);
    await logActivity(ctx.office.id, ctx.user.id, "fin.report.exported", "office", ctx.office.id, { r, de, ate, linhas: rel.linhas.length }).catch(() => null);
    return new NextResponse(relatorioCSV(rel), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="financeiro-${r}-${de}-a-${ate}.csv"`,
        "cache-control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "Não foi possível gerar o relatório." }, { status: 500 });
  }
}
