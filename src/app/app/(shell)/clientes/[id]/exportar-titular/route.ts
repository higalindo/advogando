import { NextResponse } from "next/server";
import { requireOffice, logActivity } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { rateLimit } from "@/lib/security";
import { podeVerFinanceiro } from "@/components/app/financeiro/guard";
import { CAMPOS_QUALIFICACAO } from "../../qualificacao";
import { lerBloqueios } from "../../regras";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Exportar dados do titular (LGPD, art. 18): um arquivo JSON com o que o escritório guarda sobre este cliente.
 * Ficam de fora as anotações internas e as observações (sigilo profissional).
 * Exige "Ver clientes" e "Exportar os dados de um cliente" (ou "Exportar os dados", que cobre o escritório todo).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const voltar = (motivo: string) => NextResponse.redirect(new URL(`/app/clientes/${UUID.test(id) ? id : ""}?aba=privacidade&exportar=${motivo}`, req.url), 303);
  if (!UUID.test(id)) return NextResponse.redirect(new URL("/app/clientes", req.url), 303);
  const ctx = await requireOffice();
  if (!(await can(ctx, "cliente.ver")) || !((await can(ctx, "cliente.exportar")) || (await can(ctx, "dados.exportar")))) return voltar("negado");
  if (!(await rateLimit(`export-titular:${ctx.user.id}`, 20, 3600))) return voltar("limite");
  const { supabase, office } = ctx;

  const base = "id, name, document, email, phone, created_at, preferred_channel";
  const r0 = await supabase.from("clients").select(`${base}, ${CAMPOS_QUALIFICACAO.join(", ")}, canais_bloqueados, anonymized_at`).eq("id", id).eq("office_id", office.id).maybeSingle();
  const r1 = r0.error ? await supabase.from("clients").select(base).eq("id", id).eq("office_id", office.id).maybeSingle() : null;
  const cliente = ((r1 ? r1.data : r0.data) ?? null) as Record<string, unknown> | null;
  if (!cliente) return voltar("falha");

  const verFin = await podeVerFinanceiro(ctx).catch(() => false);
  const [procs, partes, eventos, tarefas, docs] = await Promise.all([
    supabase.from("processes").select("id, numero_mask, tribunal, classe, orgao, area, status, polo, created_at").eq("office_id", office.id).eq("client_id", id).limit(1000),
    supabase.from("process_parties").select("process_id, nome, polo, documento").eq("office_id", office.id).eq("client_id", id).limit(1000),
    supabase.from("events").select("title, kind, starts_at, all_day").eq("office_id", office.id).eq("client_id", id).order("starts_at").limit(1000),
    supabase.from("tasks").select("title, col, due_date").eq("office_id", office.id).eq("client_id", id).limit(1000),
    supabase.from("client_documents").select("name, mime, size_bytes, created_at").eq("office_id", office.id).eq("client_id", id).limit(5000),
  ]);
  let financeiro: Record<string, unknown> | null = null;
  if (verFin) {
    const [ents, contratos, levs] = await Promise.all([
      supabase.from("financial_entries").select("description, kind, amount_cents, due_date, paid_at, created_at").eq("office_id", office.id).eq("client_id", id).limit(5000),
      supabase.from("fin_contracts").select("kind, description, total_cents, installments, monthly_cents, success_pct, first_due, status, created_at").eq("office_id", office.id).eq("client_id", id).limit(1000),
      supabase.from("fin_levantamentos").select("kind, received_on, gross_cents, fee_cents, expenses_cents, client_cents, transfer_status, transferred_on").eq("office_id", office.id).eq("client_id", id).limit(1000),
    ]);
    financeiro = { lancamentos: ents.data ?? [], contratos: contratos.error ? [] : contratos.data ?? [], levantamentos: levs.error ? [] : levs.data ?? [] };
  }

  const { canais_bloqueados, ...dados } = cliente;
  const bloqueios = Object.entries(lerBloqueios(canais_bloqueados)).map(([canal, b]) => ({ canal, desde: b?.em ?? null, motivo: b?.motivo ?? null }));
  const pacote = {
    gerado_em: new Date().toISOString(),
    escritorio: office.name ?? null,
    aviso: "Dados pessoais do titular guardados pelo escritório. Anotações internas e observações da equipe não fazem parte desta exportação (sigilo profissional).",
    titular: dados,
    canais_bloqueados: bloqueios,
    processos: procs.data ?? [],
    participacoes_em_processos: partes.error ? [] : partes.data ?? [],
    compromissos: eventos.error ? [] : eventos.data ?? [],
    tarefas: tarefas.error ? [] : tarefas.data ?? [],
    documentos: docs.error ? [] : docs.data ?? [],
    ...(financeiro ? { financeiro } : {}),
  };

  await logActivity(office.id, ctx.user.id, "client.subject_export", "client", id).catch(() => null);
  const nome = String(cliente.name ?? "titular").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "titular";
  return new NextResponse(JSON.stringify(pacote, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="dados-do-titular-${nome}.json"`,
      "cache-control": "no-store",
    },
  });
}
