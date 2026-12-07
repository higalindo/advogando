import { NextResponse } from "next/server";
import { logActivity } from "@/lib/auth";
import { hojeBR } from "@/lib/sync";
import { rateLimit } from "@/lib/security";
import { finContext } from "@/components/app/financeiro/guard";
import { periodo } from "@/components/app/financeiro/reports";
import { METODO } from "@/components/app/financeiro/money";
import { centavosCSV, montarCSV } from "../../../_lib/divisao";
import { composicaoRecebimentos } from "../../../_lib/relatorios";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** CSV dos recebimentos com a composição (valor original, multa, juros, desconto, total): ?de&ate[&so=encargos]. */
export async function GET(req: Request) {
  const ctx = await finContext();
  if (!ctx.canFinance) return NextResponse.json({ error: "Sem acesso ao financeiro." }, { status: 403 });
  if (!ctx.fin.exportar) return NextResponse.json({ error: "Sua função não permite exportar relatórios do financeiro." }, { status: 403 });
  if (!(await rateLimit(`fin-export:${ctx.user.id}`, 30, 3600))) return NextResponse.json({ error: "Muitas exportações. Tente mais tarde." }, { status: 429 });
  const url = new URL(req.url);
  const { de, ate } = periodo(url.searchParams.get("de") ?? undefined, url.searchParams.get("ate") ?? undefined, hojeBR());
  const so = url.searchParams.get("so") === "encargos";
  const todas = await composicaoRecebimentos(ctx.supabase, ctx.office.id, de, ate);
  if (!todas) return NextResponse.json({ error: "Relatório indisponível (migração do financeiro pendente)." }, { status: 409 });
  const linhas = todas.filter((l) => !so || l.multa > 0 || l.juros > 0 || l.desconto > 0);
  const csv = montarCSV(
    ["Data", "Cliente", "Descrição", "Forma", "Recibo nº", "Valor original", "Multa", "Juros", "Desconto", "Total recebido", "Encargos"],
    linhas.map((l) => [
      l.data.split("-").reverse().join("/"), l.cliente, l.descricao, METODO[l.forma] ?? l.forma, l.recibo,
      centavosCSV(l.original), centavosCSV(l.multa), centavosCSV(l.juros), centavosCSV(l.desconto), centavosCSV(l.total), l.encargos,
    ]),
  );
  await logActivity(ctx.office.id, ctx.user.id, "fin.report.exported", "office", ctx.office.id, { r: "composicao", de, ate, linhas: linhas.length }).catch(() => null);
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="financeiro-encargos-${de}-a-${ate}.csv"`,
      "cache-control": "no-store",
    },
  });
}
