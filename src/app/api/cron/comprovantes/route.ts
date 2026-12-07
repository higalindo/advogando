import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { createAdminClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/components/app/financeiro/guard";
import { BUCKET_COMPROVANTES as BUCKET, momentoDoArquivo } from "@/components/app/financeiro/comprovante-path";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** Arquivo sem despesa só é apagado depois deste tempo (o envio direto ao Storage é confirmado em seguida). */
const IDADE_MINIMA_MS = 2 * 60 * 60 * 1000;
/** Para antes do maxDuration, deixando o resto para o dia seguinte. */
const ORCAMENTO_MS = 240_000;
const PAGINA = 1000;

type Item = { name: string; id: string | null; created_at?: string | null };

/**
 * Cron diário (vercel.json): apaga do bucket "fin-comprovantes" os arquivos com mais de 2 h que não estão
 * em nenhum fin_expenses.receipt_path (envios abandonados antes da confirmação, trocas que falharam no meio).
 * Estrutura do bucket: `${officeId}/${expenseId}/${timestamp}.${ext}`.
 * Se a lista de comprovantes em uso não puder ser lida inteira, não apaga nada.
 */
async function executar(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sb = createAdminClient();
  const inicio = Date.now();
  const limite = inicio - IDADE_MINIMA_MS;
  const errors: string[] = [];

  let emUso: Set<string>;
  try {
    const rows = await fetchAllRows<{ receipt_path: string | null }>(
      (from, to) => sb.from("fin_expenses").select("receipt_path").not("receipt_path", "is", null).order("id").range(from, to),
      5_000_000,
    );
    emUso = new Set(rows.map((r) => r.receipt_path).filter((p): p is string => !!p));
  } catch (e) {
    console.error("cron comprovantes: leitura das despesas", (e as Error).message);
    return NextResponse.json({ error: "Não foi possível ler os comprovantes em uso." }, { status: 500 });
  }

  /** Lista uma pasta inteira (paginada). */
  async function listar(pasta: string): Promise<Item[]> {
    const out: Item[] = [];
    for (let offset = 0; ; offset += PAGINA) {
      const { data, error } = await sb.storage.from(BUCKET).list(pasta, { limit: PAGINA, offset, sortBy: { column: "name", order: "asc" } });
      if (error) throw new Error(`${pasta || "/"}: ${error.message}`);
      const itens = (data ?? []) as Item[];
      out.push(...itens);
      if (itens.length < PAGINA) break;
    }
    return out;
  }

  let verificados = 0, apagados = 0, interrompido = false;
  try {
    const escritorios = (await listar("")).filter((i) => i.id === null);
    outer: for (const of of escritorios) {
      const despesas = (await listar(of.name)).filter((i) => i.id === null);
      for (const de of despesas) {
        if (Date.now() - inicio > ORCAMENTO_MS) { interrompido = true; break outer; }
        const pasta = `${of.name}/${de.name}`;
        let arquivos: Item[];
        try { arquivos = (await listar(pasta)).filter((i) => i.id !== null); }
        catch (e) { errors.push((e as Error).message); continue; }
        const apagar: string[] = [];
        for (const a of arquivos) {
          verificados++;
          const caminho = `${pasta}/${a.name}`;
          if (emUso.has(caminho)) continue;
          const criado = a.created_at ? Date.parse(a.created_at) : NaN;
          const momento = Number.isFinite(criado) ? criado : momentoDoArquivo(a.name);
          // Sem data confiável não apaga (melhor sobrar um arquivo do que perder um comprovante).
          if (momento == null || !Number.isFinite(momento) || momento >= limite) continue;
          apagar.push(caminho);
        }
        for (let i = 0; i < apagar.length; i += 100) {
          let lote = apagar.slice(i, i + 100);
          // Confere de novo logo antes de apagar: um envio confirmado depois da leitura inicial não pode ser perdido.
          const { data: ligados, error: chkErr } = await sb.from("fin_expenses").select("receipt_path").in("receipt_path", lote);
          if (chkErr) { errors.push(`conferir ${pasta}: ${chkErr.message}`); continue; }
          const ligadosSet = new Set(((ligados ?? []) as { receipt_path: string | null }[]).map((r) => r.receipt_path));
          lote = lote.filter((p) => !ligadosSet.has(p));
          if (!lote.length) continue;
          const { error } = await sb.storage.from(BUCKET).remove(lote);
          if (error) errors.push(`remover ${pasta}: ${error.message}`);
          else apagados += lote.length;
        }
      }
    }
  } catch (e) {
    errors.push((e as Error).message);
  }

  if (errors.length) console.error("cron comprovantes", errors.slice(0, 20));
  return NextResponse.json({ verificados, apagados, interrompido, errors: errors.length }, { status: errors.length ? 500 : 200 });
}

/** Exceção não tratada: responde 500 e avisa os admins da plataforma (1 alerta por cron a cada 6 h). */
export const GET = comAlertaDeFalha("comprovantes", executar);
