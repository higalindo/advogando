import { NextResponse } from "next/server";
import { requireOffice, logActivity } from "@/lib/auth";
import { rateLimit } from "@/lib/security";
import { can } from "@/lib/permissions";
import { xlsxBuffer, XLSX_MIME, type Celula } from "@/lib/xlsx-write";
import { lerFiltros, aplicarFiltros, clientesDaBusca, ABAS, type Aba, type FiltrosSP } from "../filtros";
import { areaLabel, faseLabel, formatValorBR, poloPalavra } from "../dados";
import { membrosDoEscritorio } from "../membros";

export const runtime = "nodejs";
export const maxDuration = 60;

const LIMITE = 20_000;

const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // evita fórmula ao abrir no Excel
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const br = (iso?: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");

type Row = {
  id: string; numero: string; numero_mask: string | null; tribunal: string | null; classe: string | null; orgao: string | null;
  area: string | null; etapa: string | null; status: string; polo: string | null; valor_causa_cents: number | null;
  client_name: string | null; responsible_id: string | null; prox_fim: string | null; prox_meta: string | null; prox_status: string | null;
  sugeridos: number; novas: number; ultima_mov: string | null; created_at: string; ultimo_andamento?: string | null; titulo?: string | null;
};

/** Coluna: título, valor para CSV/texto e (opcional) valor numérico para o XLSX. */
const COLS: [string, (r: Row, resp: Map<string, string>) => unknown, ((r: Row) => Celula)?][] = [
  ["Processo", (r) => r.titulo ?? ""],
  ["Número", (r) => r.numero_mask ?? r.numero],
  ["Tribunal", (r) => r.tribunal],
  ["Vara ou órgão", (r) => r.orgao],
  ["Classe", (r) => r.classe],
  ["Área", (r) => areaLabel(r.area)],
  ["Fase", (r) => faseLabel(r.etapa)],
  ["Situação", (r) => (r.status === "arquivado" ? "Arquivado" : r.status === "suspenso" ? "Suspenso" : "Ativo")],
  ["Cliente", (r) => r.client_name],
  ["Polo do cliente", (r) => poloPalavra(r.polo)],
  ["Valor da causa", (r) => (r.valor_causa_cents == null ? "" : formatValorBR(r.valor_causa_cents)),
    (r) => (r.valor_causa_cents == null ? null : r.valor_causa_cents / 100)],
  ["Responsável", (r, resp) => (r.responsible_id ? resp.get(r.responsible_id) ?? "" : "")],
  ["Próximo prazo", (r) => br(r.prox_fim)],
  ["Meta interna", (r) => br(r.prox_meta)],
  ["Prazo confirmado", (r) => (r.prox_fim ? (r.prox_status === "sugerido" ? "Não" : "Sim") : "")],
  ["Prazos a confirmar", (r) => r.sugeridos, (r) => r.sugeridos],
  ["Publicações novas", (r) => r.novas, (r) => r.novas],
  ["Última publicação", (r) => br(r.ultima_mov)],
  ["Último andamento", (r) => br(r.ultimo_andamento ? new Date(r.ultimo_andamento).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }) : null)],
  ["Cadastrado em", (r) => br(r.created_at ? new Date(r.created_at).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }) : null)],
];

/**
 * Planilha da lista de processos com a mesma aba, filtros e ordem da tela.
 * ?formato=xlsx: Excel (.xlsx); senão CSV (ponto e vírgula, UTF-8).
 */
export async function GET(req: Request) {
  const ctx = await requireOffice();
  // Erros voltam para a lista com o aviso (?exportar=...), em vez de baixar um arquivo com a mensagem.
  const voltar = (motivo: "negado" | "limite" | "falha") =>
    NextResponse.redirect(new URL(`/app/processos?exportar=${motivo}`, req.url), 303);
  if (!(await can(ctx, "dados.exportar"))) return voltar("negado");
  if (!(await rateLimit(`export-processos:${ctx.user.id}`, 20, 3600))) return voltar("limite");
  const url = new URL(req.url);
  const formato = url.searchParams.get("formato") === "xlsx" ? "xlsx" : "csv";
  const sp: FiltrosSP = {};
  for (const k of ["q", "aba", "trib", "area", "fase", "resp", "sem", "ordem", "dir", "parado"] as const) {
    const v = url.searchParams.get(k);
    if (v) sp[k] = v;
  }
  const verCli = ctx.role === "owner" || ctx.role === "admin" || (await can(ctx, "cliente.ver"));
  // Sem cliente.ver, não ordena pelo nome do cliente (a ordem revelaria os nomes).
  if (!verCli && sp.ordem === "cliente") delete sp.ordem;
  const f = lerFiltros(sp, ctx.user.id);
  const aba: Aba = f.abaPedida ?? "todos";
  // Sem cliente.ver a busca não olha search_text; CPF/CNPJ do cliente casa pelos clientes visíveis.
  const cli = { verClientes: verCli, clienteIds: await clientesDaBusca(ctx.supabase, ctx.office.id, f, verCli) };

  const rows: Row[] = [];
  // Visão antiga (sem titulo/encerrado, migração 20261210000500_1 pendente): repete sem as colunas novas.
  let legado = false;
  const COLS_BASE = "id, numero, numero_mask, tribunal, classe, orgao, area, etapa, status, polo, valor_causa_cents, client_name, responsible_id, prox_fim, prox_meta, prox_status, sugeridos, novas, ultima_mov, created_at";
  for (let from = 0; rows.length < LIMITE; from += 1000) {
    const consulta = () => aplicarFiltros(ctx.supabase.from("process_overview").select(legado ? COLS_BASE : `${COLS_BASE}, titulo`)
      .eq("office_id", ctx.office.id), f, aba, legado, cli).range(from, from + 999);
    let { data, error } = await consulta();
    if (error && from === 0 && !legado) { legado = true; ({ data, error } = await consulta()); }
    if (error) return voltar("falha");
    const lote = (data ?? []) as Row[];
    rows.push(...lote);
    if (lote.length < 1000) break;
  }
  const lista = rows.slice(0, LIMITE);

  // Andamento mais recente do DataJud (coluna da migração do DJEN; sem ela, a coluna sai vazia).
  const ids = lista.map((r) => r.id);
  const andamento = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await ctx.supabase.from("processes").select("id, ultimo_andamento_at")
      .eq("office_id", ctx.office.id).in("id", ids.slice(i, i + 300));
    if (error) break;
    for (const x of (data ?? []) as { id: string; ultimo_andamento_at: string | null }[]) if (x.ultimo_andamento_at) andamento.set(x.id, x.ultimo_andamento_at);
  }
  for (const r of lista) r.ultimo_andamento = andamento.get(r.id) ?? null;

  // cliente.ver: sem a permissão, a planilha sai sem o nome do cliente.
  if (!verCli) for (const r of lista) r.client_name = null;
  const membros = await membrosDoEscritorio(ctx.supabase, ctx.office.id, ctx.user.id);
  const resp = new Map(membros.map((m) => [m.id, m.nome]));

  await logActivity(ctx.office.id, ctx.user.id, "export.downloaded", "office", ctx.office.id, {
    format: formato, table: "processes", aba, linhas: lista.length,
  });
  const nomeAba = (ABAS.find(([k]) => k === aba)?.[0] ?? "todos").replace(/[^a-z]/g, "");
  const stamp = new Date().toISOString().slice(0, 10);

  if (formato === "xlsx") {
    const linhas: Celula[][] = [
      COLS.map(([h]) => h),
      ...lista.map((r) => COLS.map(([, fn, num]) => {
        if (num) return num(r);
        const v = fn(r, resp);
        return v === null || v === undefined ? null : String(v);
      })),
    ];
    const buf = xlsxBuffer(linhas, "Processos");
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "content-type": XLSX_MIME,
        "content-disposition": `attachment; filename="processos-${nomeAba}-${stamp}.xlsx"`,
        "cache-control": "no-store",
      },
    });
  }

  const csv = "\ufeff" + [
    COLS.map(([h]) => csvCell(h)).join(";"),
    ...lista.map((r) => COLS.map(([, fn]) => csvCell(fn(r, resp))).join(";")),
  ].join("\r\n");
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="processos-${nomeAba}-${stamp}.csv"`,
      "cache-control": "no-store",
    },
  });
}
