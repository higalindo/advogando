import { NextResponse } from "next/server";
import { logActivity } from "@/lib/auth";
import { hojeBR } from "@/lib/sync";
import { rateLimit } from "@/lib/security";
import { finContext } from "@/components/app/financeiro/guard";
import { periodo } from "@/components/app/financeiro/reports";
import { centavosCSV, montarCSV } from "../../_lib/divisao";
import { divisaoAmpla, relatorioDivisao } from "../../_lib/relatorios";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * CSV da divisão de honorários: ?de=AAAA-MM-DD&ate=AAAA-MM-DD[&pessoa=<user_id>] (máx. 24 meses).
 * Quem vê tudo (sócio ou fin.contratos) precisa de "fin.exportar"; os demais baixam só a própria parte.
 */
export async function GET(req: Request) {
  const ctx = await finContext();
  const ampla = divisaoAmpla(ctx);
  if (ampla && !ctx.fin.exportar) return NextResponse.json({ error: "Sua função não permite exportar relatórios do financeiro." }, { status: 403 });
  if (!(await rateLimit(`fin-divisao-csv:${ctx.user.id}`, 30, 3600))) return NextResponse.json({ error: "Muitas exportações. Tente mais tarde." }, { status: 429 });
  const url = new URL(req.url);
  const { de, ate } = periodo(url.searchParams.get("de") ?? undefined, url.searchParams.get("ate") ?? undefined, hojeBR());
  const p = url.searchParams.get("pessoa");
  const pessoa = ampla && p && UUID.test(p) ? p : null;
  try {
    const rel = await relatorioDivisao(ctx.office.id, de, ate, ampla ? pessoa : ctx.user.id);
    if (!rel.disponivel) return NextResponse.json({ error: "Divisão de honorários indisponível." }, { status: 409 });
    const linhas = rel.linhas.filter((l) => !pessoa || l.user_id === pessoa)
      .sort((a, b) => (a.data ?? "").localeCompare(b.data ?? "") || a.pessoa.localeCompare(b.pessoa, "pt-BR"));
    const csv = montarCSV(
      ["Pessoa", "Situação", "Data", "Descrição", "Cliente", "Percentual", "Valor"],
      linhas.map((l) => [
        l.pessoa, l.situacao === "recebido" ? "Recebido" : "A receber", l.data ? l.data.split("-").reverse().join("/") : "",
        l.descricao, l.cliente, String(l.pct).replace(".", ","), centavosCSV(l.valor),
      ]),
    );
    await logActivity(ctx.office.id, ctx.user.id, "fin.report.exported", "office", ctx.office.id, { r: "divisao", de, ate, linhas: linhas.length, propria: !ampla }).catch(() => null);
    return new NextResponse(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="financeiro-divisao-${de}-a-${ate}.csv"`,
        "cache-control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "Não foi possível gerar o relatório." }, { status: 500 });
  }
}
