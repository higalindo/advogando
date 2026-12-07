import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { createAdminClient } from "@/lib/supabase/server";
import { rateLimit, sameOrigin } from "@/lib/security";
import { can } from "@/lib/permissions";
import { normalizeBusca, normalizeDoc } from "@/lib/doc";
import { parseCSV } from "@/lib/import/csv";
import { xlsxToRows, rowsToCsv, MAX_XLSX_BYTES } from "@/lib/import/xlsx";
import { areaDeTexto, parseValorBR } from "@/app/app/(shell)/processos/dados";
import { UFS } from "@/app/app/(shell)/clientes/qualificacao";
import {
  FIELDS, IMPORT_KINDS, normHeader, MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, guessMapping, sanitizeMapping, normalizeClientRow, normalizeProcessRow,
  type ImportKind, type Mapping, type PreviewResult, type PreviewRow, type ClientRow, type ProcessRow,
} from "@/lib/import/schema";

export const runtime = "nodejs";
export const maxDuration = 60;

type Ctx = Awaited<ReturnType<typeof requireOffice>>;
const bad = (error: string, status = 400, field?: string) => NextResponse.json(field ? { error, field } : { error }, { status, headers: { "cache-control": "no-store" } });
const nameKey = (s: string) => normalizeBusca(s).replace(/\s+/g, " ").trim();

async function fetchAll<T>(ctx: Ctx, table: string, cols: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await ctx.supabase.from(table).select(cols).eq("office_id", ctx.office.id).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as unknown as T[]));
    if (!data || data.length < 1000 || out.length >= 100_000) break;
  }
  return out;
}

/**
 * Colunas extras reconhecidas pelo título (fora do mapeamento da tela): qualificação do cliente
 * (migração 20261208000500_1) e área/valor da causa do processo. Usadas na planilha comum e no backup do Astrea.
 */
const EXTRAS_CLI: [string, string[], number][] = [
  ["tipo_pessoa", ["tipopessoa", "tipodepessoa", "pessoafisicajuridica", "pfpj"], 2],
  ["rg", ["rg", "identidade", "rgie"], 30],
  ["estado_civil", ["estadocivil"], 40],
  ["profissao", ["profissao", "ocupacao"], 120],
  ["nacionalidade", ["nacionalidade"], 60],
  ["cep", ["cep"], 8],
  ["logradouro", ["logradouro", "endereco", "rua"], 200],
  ["endereco_numero", ["endereconumero", "numeroendereco", "numerodoendereco"], 20],
  ["complemento", ["complemento"], 120],
  ["bairro", ["bairro"], 120],
  ["cidade", ["cidade", "municipio"], 120],
  ["uf", ["uf", "estado"], 2],
  ["razao_social", ["razaosocial"], 200],
  ["nome_fantasia", ["nomefantasia"], 200],
];
type Extras = Record<string, string | number | null>;

function colunasExtras(headers: string[], lista: [string, string[], number][]) {
  const h = headers.map(normHeader);
  const out: [string, number, number][] = [];
  for (const [col, sin, max] of lista) {
    const i = h.findIndex((x) => sin.includes(x));
    if (i >= 0) out.push([col, i, max]);
  }
  return out;
}

const ESTADO_CIVIL: [RegExp, string][] = [
  [/solteir/, "solteiro"], [/uniao|companheir|convivente/, "uniao_estavel"], [/casad/, "casado"],
  [/divorc/, "divorciado"], [/separad/, "separado"], [/viuv/, "viuvo"],
];

function extrasCliente(row: string[], cols: [string, number, number][], doc: string | null): Extras {
  const out: Extras = {};
  for (const [col, i, max] of cols) {
    const v = String(row[i] ?? "").replace(/\s+/g, " ").trim();
    if (!v) continue;
    const n = normalizeBusca(v);
    if (col === "tipo_pessoa") { out.tipo_pessoa = /jur|^pj$|empresa|cnpj/.test(n) ? "pj" : /fis|^pf$|cpf/.test(n) ? "pf" : null; continue; }
    if (col === "estado_civil") { out.estado_civil = ESTADO_CIVIL.find(([re]) => re.test(n))?.[1] ?? null; continue; }
    if (col === "cep") { const d = v.replace(/\D/g, ""); out.cep = d.length === 8 ? d : null; continue; }
    if (col === "uf") { const u = v.toUpperCase(); out.uf = (UFS as readonly string[]).includes(u) ? u : null; continue; }
    out[col] = v.slice(0, max);
  }
  if (!out.tipo_pessoa && doc) out.tipo_pessoa = doc.length === 14 ? "pj" : "pf";
  return out;
}

/** Coluna inexistente (migração pendente): PostgREST PGRST204 ou Postgres 42703. */
const colunaFaltando = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === "PGRST204" || e.code === "42703" || /column .* does not exist|could not find the .* column/i.test(e.message ?? ""));

type Plan = {
  preview: PreviewResult;
  clients: { line: number; data: ClientRow; extras: Extras }[];
  processes: { line: number; data: ProcessRow; clientId: string | null; newClientKey: string | null; extras: Extras }[];
  newClients: Map<string, string>; // chave normalizada → nome
};

async function plan(ctx: Ctx, kind: ImportKind, rows: string[][], mapping: Mapping, criarClientes: boolean): Promise<Plan> {
  const data = rows.slice(1);
  const out: PreviewRow[] = [];
  const counts = { novo: 0, duplicado: 0, erro: 0 };
  const result: Plan = { preview: { headers: rows[0] ?? [], mapping, total: data.length, counts, clientesNovos: 0, rows: out }, clients: [], processes: [], newClients: new Map() };
  const existingClients = await fetchAll<{ id: string; name: string; document: string | null }>(ctx, "clients", "id, name, document");
  const byDoc = new Map<string, string>(), byName = new Map<string, string>();
  for (const c of existingClients) {
    if (c.document) byDoc.set(normalizeDoc(c.document), c.id);
    const k = nameKey(c.name);
    if (k && !byName.has(k)) byName.set(k, c.id);
  }

  if (kind === "clientes") {
    const extrasCols = colunasExtras(rows[0] ?? [], EXTRAS_CLI);
    const seenDoc = new Set<string>(), seenName = new Set<string>();
    data.forEach((row, i) => {
      const line = i + 2;
      const r = normalizeClientRow(row, mapping);
      if (!r.ok) { counts.erro++; out.push({ line, status: "erro", msg: r.error, label: row.filter(Boolean).slice(0, 2).join(" · ") || "(linha vazia)" }); return; }
      const k = nameKey(r.data.name);
      const doc = r.data.document;
      const dup = doc ? byDoc.has(doc) || seenDoc.has(doc) : byName.has(k) || seenName.has(k);
      const sub = [doc ? (doc.length === 11 ? "CPF" : "CNPJ") + " " + doc : null, r.data.email, r.data.phone].filter(Boolean).join(" · ");
      if (dup) { counts.duplicado++; out.push({ line, status: "duplicado", msg: doc ? "Já existe cliente com este CPF/CNPJ." : "Já existe cliente com este nome.", label: r.data.name, sub }); return; }
      if (doc) seenDoc.add(doc); else seenName.add(k);
      counts.novo++;
      out.push({ line, status: "novo", label: r.data.name, sub });
      result.clients.push({ line, data: r.data, extras: extrasCliente(row, extrasCols, r.data.document) });
    });
    return result;
  }

  const hp = (rows[0] ?? []).map(normHeader);
  const iArea = hp.findIndex((x) => ["area", "areadodireito", "areajuridica", "areadeatuacao"].includes(x));
  const iValor = hp.findIndex((x) => ["valordacausa", "valorcausa"].includes(x));
  const existingProcs = await fetchAll<{ numero: string }>(ctx, "processes", "id, numero");
  const numeros = new Set(existingProcs.map((p) => p.numero));
  const seen = new Set<string>();
  data.forEach((row, i) => {
    const line = i + 2;
    const r = normalizeProcessRow(row, mapping);
    if (!r.ok) { counts.erro++; out.push({ line, status: "erro", msg: r.error, label: row.filter(Boolean).slice(0, 2).join(" · ") || "(linha vazia)" }); return; }
    const d = r.data;
    const sub = [d.tribunal, d.classe, d.cliente].filter(Boolean).join(" · ");
    if (numeros.has(d.numero) || seen.has(d.numero)) { counts.duplicado++; out.push({ line, status: "duplicado", msg: "Processo já cadastrado.", label: d.numero_mask, sub }); return; }
    seen.add(d.numero);
    let clientId: string | null = null, newClientKey: string | null = null, msg: string | undefined;
    if (d.cliente) {
      const doc = normalizeDoc(d.cliente);
      clientId = (doc.length >= 11 && byDoc.get(doc)) || byName.get(nameKey(d.cliente)) || null;
      if (!clientId) {
        if (criarClientes) {
          newClientKey = nameKey(d.cliente);
          if (!result.newClients.has(newClientKey)) result.newClients.set(newClientKey, d.cliente.replace(/\s+/g, " "));
          msg = "Cliente novo será cadastrado.";
        } else msg = "Cliente não encontrado: entra sem cliente.";
      }
    }
    counts.novo++;
    out.push({ line, status: "novo", msg, label: d.numero_mask, sub });
    const extras: Extras = {};
    if (iArea >= 0) extras.area = areaDeTexto(row[iArea]);
    if (iValor >= 0) { const v = parseValorBR(row[iValor]); extras.valor_causa_cents = v != null && Number.isFinite(v) ? v : null; }
    result.processes.push({ line, data: d, clientId, newClientKey, extras });
  });
  result.preview.clientesNovos = result.newClients.size;
  return result;
}

/** Liga ao processo as publicações (e prazos/eventos delas) que já chegaram com o mesmo número. */
async function linkPublications(ctx: Ctx, procs: { id: string; numero: string }[]) {
  const oid = ctx.office.id;
  for (let i = 0; i < procs.length; i += 200) {
    const part = procs.slice(i, i + 200);
    const { data: pubs } = await ctx.supabase.from("publications").select("id, numero_processo")
      .eq("office_id", oid).is("process_id", null).in("numero_processo", part.map((p) => p.numero)).limit(1000);
    const byNum = new Map<string, string[]>();
    for (const p of pubs ?? []) {
      const k = String(p.numero_processo);
      byNum.set(k, [...(byNum.get(k) ?? []), String(p.id)]);
    }
    for (const proc of part) {
      const ids = byNum.get(proc.numero);
      if (!ids?.length) continue;
      await ctx.supabase.from("publications").update({ process_id: proc.id }).eq("office_id", oid).in("id", ids);
      const { data: dls } = await ctx.supabase.from("deadlines").update({ process_id: proc.id }).eq("office_id", oid).in("publication_id", ids).is("process_id", null).select("id");
      const dlIds = (dls ?? []).map((d) => String(d.id));
      if (dlIds.length) await ctx.supabase.from("events").update({ process_id: proc.id }).eq("office_id", oid).in("deadline_id", dlIds).is("process_id", null);
    }
  }
}

/**
 * Importação de planilha CSV (clientes ou processos).
 * POST { op: "preview" | "commit", kind, fileName, text, mapping?, criarClientes? }
 *  - preview: reconhece colunas, valida cada linha e diz o que é novo, repetido ou com erro. Não grava nada.
 *  - commit: grava as linhas novas num lote (import_batches) que pode ser desfeito por 7 dias.
 */
export async function POST(req: Request) {
  if (!(await sameOrigin())) return bad("Origem não permitida.", 403);
  const ctx = await requireOffice();
  if (!(await can(ctx, "dados.importar"))) return bad("Sua função não permite importar. Fale com um(a) sócio(a).", 403);

  let body: { op?: string; kind?: string; fileName?: string; text?: string; data?: string; mapping?: unknown; criarClientes?: boolean; origem?: string };
  try { body = await req.json(); } catch { return bad("Envio inválido."); }
  // Partes do backup do Astrea podem passar da cota da importação comum (um backup médio passa de 20 partes).
  // "origem" vem do navegador, então não é confiável: toda requisição conta numa cota total por usuário
  // (60 gravações / 150 prévias por hora), e a importação comum segue também com a cota menor dela.
  // Mandar origem "astrea" à toa só troca a cota comum pela total; nunca soma as duas.
  const astrea = body.origem === "astrea";
  const dentroDaCota = async (comum: { nome: string; max: number }, total: { nome: string; max: number }) =>
    (astrea || (await rateLimit(`${comum.nome}:${ctx.user.id}`, comum.max, 3600))) &&
    (await rateLimit(`${total.nome}:${ctx.user.id}`, total.max, 3600));
  const LIM_PREVIA = { comum: { nome: "import-preview", max: 60 }, total: { nome: "import-preview-total", max: 150 } };
  const LIM_GRAVAR = { comum: { nome: "import", max: 20 }, total: { nome: "import-total", max: 60 } };

  // .xlsx: converte a primeira aba em texto CSV; a tela segue com a prévia normal. Não grava nada.
  if (body.op === "xlsx") {
    if (!(await rateLimit(`import-xlsx:${ctx.user.id}`, 30, 3600))) return bad("Muitas tentativas. Aguarde alguns minutos.", 429);
    const b64 = typeof body.data === "string" ? body.data : "";
    if (!b64 || b64.length > Math.ceil(MAX_XLSX_BYTES / 3) * 4 + 8) return bad("Planilha grande demais (até 2 MB). Divida em partes ou salve como CSV.", 400, "file");
    try {
      const { rows, sheet } = xlsxToRows(Buffer.from(b64, "base64"), MAX_IMPORT_ROWS + 2);
      if (rows.length < 2) return bad("A primeira aba precisa de uma linha de títulos e ao menos uma linha de dados.", 400, "file");
      return NextResponse.json({ text: rowsToCsv(rows), sheet, linhas: rows.length - 1 }, { headers: { "cache-control": "no-store" } });
    } catch (e) {
      console.error("import xlsx", (e as Error).message);
      return bad("Não conseguimos ler esta planilha. Confira se é .xlsx (Excel 2007 ou mais novo) ou salve como CSV.", 400, "file");
    }
  }

  const op = body.op === "commit" ? "commit" : "preview";
  // "Ver o app como esta função": a prévia segue liberada; gravar, não.
  if (op === "commit" && ctx.preview) return bad(PREVIEW_BLOCKED_MSG, 403);
  const kind = IMPORT_KINDS.find((k) => k === body.kind);
  if (!kind) return bad("Escolha o que importar.", 400, "kind");
  const text = typeof body.text === "string" ? body.text : "";
  if (!text.trim()) return bad("Arquivo vazio.", 400, "file");
  if (text.length > MAX_IMPORT_BYTES) return bad("Arquivo grande demais (até 3 MB). Divida em partes.", 400, "file");
  const fileName = String(body.fileName ?? "planilha.csv").slice(0, 120);

  const rows = parseCSV(text, { maxRows: MAX_IMPORT_ROWS + 2 });
  if (rows.length < 2) return bad("A planilha precisa de uma linha de títulos e ao menos uma linha de dados.", 400, "file");
  if (rows.length - 1 > MAX_IMPORT_ROWS) return bad(`Até ${MAX_IMPORT_ROWS.toLocaleString("pt-BR")} linhas por vez. Divida o arquivo.`, 400, "file");
  const headers = rows[0];
  const mapping = body.mapping ? sanitizeMapping(kind, body.mapping, headers.length) : guessMapping(kind, headers);
  const obrig = FIELDS[kind].find((f) => f.required && mapping[f.key] == null);

  if (op === "preview") {
    if (!(await dentroDaCota(LIM_PREVIA.comum, LIM_PREVIA.total))) return bad("Muitas tentativas. Aguarde alguns minutos.", 429);
    if (obrig) {
      const empty: PreviewResult = { headers, mapping, total: rows.length - 1, counts: { novo: 0, duplicado: 0, erro: 0 }, clientesNovos: 0, rows: [] };
      return NextResponse.json({ ...empty, missing: obrig.key }, { headers: { "cache-control": "no-store" } });
    }
    try {
      const p = await plan(ctx, kind, rows, mapping, !!body.criarClientes);
      return NextResponse.json(p.preview, { headers: { "cache-control": "no-store" } });
    } catch (e) {
      console.error("import preview", (e as Error).message);
      return bad("Não foi possível conferir a planilha agora.", 500);
    }
  }

  // ---------- commit ----------
  if (!officeHasAccess(ctx.office)) return bad("Seu escritório está em modo leitura. Assine um plano para importar.", 403);
  if (obrig) return bad(`Indique a coluna de "${obrig.label}".`, 400, "mapping");
  if (!(await dentroDaCota(LIM_GRAVAR.comum, LIM_GRAVAR.total))) return bad("Muitas importações nesta hora. Tente mais tarde.", 429);

  let p: Plan;
  try { p = await plan(ctx, kind, rows, mapping, !!body.criarClientes); }
  catch (e) { console.error("import plan", (e as Error).message); return bad("Não foi possível conferir a planilha agora.", 500); }
  const novos = kind === "clientes" ? p.clients.length : p.processes.length;
  if (!novos) return bad("Nenhuma linha nova para importar.");

  const admin = createAdminClient();
  const { data: batch, error: bErr } = await admin.from("import_batches")
    .insert({ office_id: ctx.office.id, kind, file_name: fileName, total: rows.length - 1, created_by: ctx.user.id })
    .select("id").single();
  if (bErr || !batch) return bad("Importação indisponível: atualização do banco pendente. Avise o suporte.", 503);
  const batchId = String(batch.id);
  const oid = ctx.office.id;

  let clientsCreated = 0, created = 0;
  const failAll = async (msg: string) => {
    // desfaz o que entrou para não deixar importação pela metade
    await admin.from("processes").delete().eq("office_id", oid).eq("import_batch_id", batchId);
    await admin.from("clients").delete().eq("office_id", oid).eq("import_batch_id", batchId);
    await admin.from("import_batches").delete().eq("id", batchId).eq("office_id", oid);
    return bad(msg, 500);
  };

  // clientes (os da planilha de clientes ou os novos citados na planilha de processos)
  const clientRows: (ClientRow & Extras)[] = kind === "clientes"
    ? p.clients.map((c) => ({ ...c.data, ...c.extras }))
    : [...p.newClients.values()].map((name) => ({ name: name.slice(0, 160), document: null, email: null, phone: null, notes: null }));
  const basicoCli = (c: ClientRow & Extras): ClientRow => ({ name: c.name, document: c.document, email: c.email, phone: c.phone, notes: c.notes });
  const newClientIds = new Map<string, string>();
  for (let i = 0; i < clientRows.length; i += 500) {
    const meta = { office_id: oid, created_by: ctx.user.id, import_batch_id: batchId };
    let { data, error } = await ctx.supabase.from("clients").insert(clientRows.slice(i, i + 500).map((c) => ({ ...c, ...meta }))).select("id, name");
    // Sem as colunas de qualificação (migração pendente): grava só o básico.
    if (error && colunaFaltando(error)) ({ data, error } = await ctx.supabase.from("clients").insert(clientRows.slice(i, i + 500).map((c) => ({ ...basicoCli(c), ...meta }))).select("id, name"));
    if (error) return failAll("Não foi possível gravar os clientes. Nada foi importado.");
    for (const c of data ?? []) { const k = nameKey(String(c.name)); if (!newClientIds.has(k)) newClientIds.set(k, String(c.id)); }
    clientsCreated += data?.length ?? 0;
  }
  if (kind === "clientes") created = clientsCreated;

  if (kind === "processos") {
    const inserted: { id: string; numero: string }[] = [];
    for (let i = 0; i < p.processes.length; i += 500) {
      const part = p.processes.slice(i, i + 500).map(({ data: d, clientId, newClientKey, extras }) => ({
        office_id: oid, numero: d.numero, numero_mask: d.numero_mask, tribunal: d.tribunal, classe: d.classe, orgao: d.orgao,
        polo: d.polo, status: d.status, notes: d.notes, responsible_id: ctx.user.id, import_batch_id: batchId,
        client_id: clientId ?? (newClientKey ? newClientIds.get(newClientKey) ?? null : null),
        ...extras,
      }));
      let { data, error } = await ctx.supabase.from("processes").upsert(part, { onConflict: "office_id,numero", ignoreDuplicates: true }).select("id, numero");
      // Área nova recusada pelo check antigo (migração pendente) ou coluna ausente: grava sem área/valor.
      if (error && (error.code === "23514" || colunaFaltando(error))) {
        const sem = part.map((x) => { const y: Record<string, unknown> = { ...x }; delete y.area; delete y.valor_causa_cents; return y; });
        ({ data, error } = await ctx.supabase.from("processes").upsert(sem, { onConflict: "office_id,numero", ignoreDuplicates: true }).select("id, numero"));
      }
      if (error) return failAll("Não foi possível gravar os processos. Nada foi importado.");
      inserted.push(...((data ?? []) as { id: string; numero: string }[]));
    }
    created = inserted.length;
    try { await linkPublications(ctx, inserted); } catch (e) { console.error("import link", (e as Error).message); }
  }

  const skipped = p.preview.counts.duplicado + p.preview.counts.erro;
  await admin.from("import_batches").update({ created_count: created, clients_created: kind === "processos" ? clientsCreated : 0, skipped }).eq("id", batchId).eq("office_id", oid);
  await logActivity(oid, ctx.user.id, "import.done", "import", batchId, { kind, arquivo: fileName, criados: created, clientes_criados: kind === "processos" ? clientsCreated : undefined, ignorados: skipped });
  revalidatePath("/app", "layout");
  return NextResponse.json({ ok: true, batchId, created, clientsCreated: kind === "processos" ? clientsCreated : 0, skipped }, { headers: { "cache-control": "no-store" } });
}
