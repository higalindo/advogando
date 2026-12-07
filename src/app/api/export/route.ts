import { NextResponse } from "next/server";
import { ZipWriter, streamFrom } from "@/lib/zip-stream";
import { requireOffice, logActivity } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { rateLimit, rateLimitKey } from "@/lib/security";
import { can, permsFor, type Perm } from "@/lib/permissions";
import { podeVerFinanceiro } from "@/components/app/financeiro/guard";
import { auditTitle, auditDetail, auditOrFilter } from "@/app/app/(shell)/escritorio/lib";
import { EXPORT_TABLES, EXPORT_SPECS, type ExportTable } from "@/app/app/(shell)/escritorio/export-spec";

export const runtime = "nodejs";
// Pacote com documentos: até ~4 minutos (DOC_PRAZO_MS); planilhas e JSON terminam bem antes.
export const maxDuration = 300;

const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

/** Os links de download abrem direto no navegador: erro numa página simples, com caminho de volta. */
const erro = (msg: string, status: number) =>
  new NextResponse(
    `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Exportação · Advogando</title>` +
    `<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#1c1917;line-height:1.5}a{display:inline-block;margin-top:1rem;padding:.6rem 1rem;border-radius:.75rem;background:#1c1917;color:#fff;text-decoration:none}</style></head>` +
    `<body><h1 style="font-size:1.25rem">Não foi possível exportar</h1><p>${escHtml(msg)}</p><a href="/app/escritorio?parte=exportar">Voltar para Exportar</a></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );

const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return "";
  let s = typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // evita injeção de fórmula no Excel
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCSV = (cols: string[], rows: Record<string, unknown>[]) =>
  "﻿" + [cols.join(";"), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(";"))].join("\r\n");

/* ---------------- Documentos (Storage) ---------------- */

/** Buckets com arquivos do escritório, todos com caminho `${officeId}/...`. Certidões (bucket "certidoes") são do DJEN, não do escritório. */
const DOC_BUCKETS = [
  { bucket: "fin-comprovantes", pasta: "comprovantes", rotulo: "Comprovantes de despesas" },
  { bucket: "suporte-anexos", pasta: "suporte", rotulo: "Anexos de chamados do suporte" },
] as const;
const DOC_MAX_ARQUIVOS = 3000;
const DOC_MAX_BYTES = 800 * 1024 * 1024; // 800 MB de documentos por pacote
const DOC_PRAZO_MS = 240_000;            // desde o início do GET: para de incluir documentos perto do limite da função
const COMPRIMIDOS = /\.(pdf|jpe?g|png|webp|heic|zip|gz|docx|xlsx)$/i;

type DocRef = { bucket: string; pasta: string; path: string; size: number | null };

/** Lista recursiva (até 3 níveis) de arquivos de um bucket sob o prefixo do escritório. */
async function listarDocumentos(admin: ReturnType<typeof createAdminClient>, officeId: string): Promise<{ docs: DocRef[]; erros: string[] }> {
  const docs: DocRef[] = [];
  const erros: string[] = [];
  for (const b of DOC_BUCKETS) {
    const fila: { prefix: string; depth: number }[] = [{ prefix: officeId, depth: 0 }];
    while (fila.length && docs.length < DOC_MAX_ARQUIVOS) {
      const { prefix, depth } = fila.shift()!;
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await admin.storage.from(b.bucket).list(prefix, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
        if (error) { erros.push(`${b.rotulo}: ${error.message}`); break; }
        for (const it of data ?? []) {
          const full = `${prefix}/${it.name}`;
          // pasta: id nulo e sem metadados
          if (!it.id && !it.metadata) { if (depth < 3) fila.push({ prefix: full, depth: depth + 1 }); continue; }
          if (!full.startsWith(`${officeId}/`) || full.includes("..")) continue;
          const size = Number((it.metadata as { size?: number } | null)?.size ?? NaN);
          docs.push({ bucket: b.bucket, pasta: b.pasta, path: full, size: Number.isFinite(size) ? size : null });
          if (docs.length >= DOC_MAX_ARQUIVOS) break;
        }
        if (!data || data.length < 1000 || docs.length >= DOC_MAX_ARQUIVOS) break;
      }
    }
  }
  return { docs, erros };
}

/* ---------------- Auditoria ---------------- */

type AuditFilters = { quem?: string | null; acao?: string | null; de?: string | null; ate?: string | null };
const isDate = (s?: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

async function auditRows(officeId: string, f: AuditFilters) {
  const admin = createAdminClient();
  const rows: { created_at: string; user_id: string | null; action: string; entity: string | null; entity_id: string | null; meta: unknown }[] = [];
  for (let from = 0; ; from += 1000) {
    let q = admin.from("activity_log").select("created_at, user_id, action, entity, entity_id, meta").eq("office_id", officeId);
    if (f.quem && /^[0-9a-f-]{36}$/i.test(f.quem)) q = q.eq("user_id", f.quem);
    const filtroAcao = auditOrFilter(f.acao);
    if (filtroAcao) q = q.or(filtroAcao);
    if (isDate(f.de)) q = q.gte("created_at", `${f.de}T00:00:00-03:00`);
    if (isDate(f.ate)) q = q.lte("created_at", `${f.ate}T23:59:59.999-03:00`);
    const { data } = await q.order("created_at", { ascending: false }).range(from, from + 999);
    rows.push(...((data ?? []) as unknown as typeof rows));
    if (!data || data.length < 1000 || rows.length >= 50_000) break;
  }
  const ids = [...new Set(rows.map((r) => r.user_id).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await admin.from("profiles").select("id, full_name, email").in("id", ids.slice(i, i + 200));
    for (const p of data ?? []) names.set(String(p.id), String(p.full_name || p.email));
  }
  const fmt = (ts: string) => new Date(ts).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
  return rows.map((r) => ({
    quando: fmt(r.created_at), quem: r.user_id ? names.get(r.user_id) ?? "pessoa removida" : "sistema",
    o_que: auditTitle(r.action), detalhe: auditDetail(r), acao: r.action,
  }));
}
const AUDIT_COLS = ["quando", "quem", "o_que", "detalhe", "acao"];

const LEIA_ME = (nome: string, quando: string, contagens: string) => `Exportação do escritório ${nome}
Gerada em ${quando} (horário de Brasília).

ATENÇÃO: SIGILO PROFISSIONAL E LGPD
Este pacote contém dados de clientes e processos protegidos por sigilo profissional (Estatuto da
Advocacia, art. 7º, II) e dados pessoais (Lei 13.709/2018). Guarde em local seguro, não envie por
canais abertos e apague cópias que não forem mais necessárias.

O que tem aqui
${contagens}

Formato
- Planilhas CSV separadas por ponto e vírgula, em UTF-8 (abrem no Excel com acentos).
- As colunas "cliente" e "processo" trazem o nome do cliente e o número do processo ligados à linha.
- dados.json traz tudo num único arquivo, com os identificadores (id, client_id, process_id) para outros sistemas.
- Valores em centavos (colunas terminadas em _cents). Datas no formato AAAA-MM-DD.
- Prazos: auto_agendado = true quando o prazo entrou sozinho pela leitura da publicação (modo automático);
  revisado_em = quando alguém da equipe conferiu e clicou em Manter.
- documentos/ traz os arquivos guardados no Advogando (comprovantes de despesas e anexos de chamados),
  quando o pacote é gerado por titular ou sócio. documentos/LISTA.txt diz o que entrou e o que ficou de fora.
`;

/**
 * Exportação dos dados do escritório (permissão "dados.exportar"). Só sai o que é do escritório e
 * só as áreas que a pessoa pode ver (financeiro exige "fin.ver"; clientes, "cliente.ver"; publicações, "pub.ver").
 * GET ?format=json|csv|zip[&table=...]. Com table=activity_log aceita os filtros quem, acao, de e ate.
 */
export async function GET(req: Request) {
  // Prazo dos documentos contado desde o início da requisição (as leituras das tabelas também gastam tempo).
  const inicio = Date.now();
  const ctx = await requireOffice();
  if (!(await can(ctx, "dados.exportar"))) return erro("Sua função não permite exportar. Fale com um(a) sócio(a).", 403);
  const url = new URL(req.url);
  const fmtParam = url.searchParams.get("format");
  const format = fmtParam === "csv" ? "csv" : fmtParam === "zip" ? "zip" : "json";
  // Planilhas avulsas (uma por tabela) têm limite próprio, maior: baixar várias não esgota o do pacote completo.
  const dentroDoLimite = format === "csv"
    ? await rateLimit(`export-csv:${ctx.user.id}`, 60, 3600)
    : await rateLimit(`export:${ctx.user.id}`, 20, 3600);
  if (!dentroDoLimite) {
    return erro(format === "csv" ? "Muitas planilhas baixadas nesta hora. Tente de novo em alguns minutos." : "Muitas exportações completas nesta hora. Tente de novo mais tarde.", 429);
  }
  const stamp = new Date().toISOString().slice(0, 10);
  const admin = createAdminClient();
  const perms = await permsFor(ctx);
  // Financeiro: mesma regra das telas e do RLS (fin.ver E office_members.can_finance). A leitura aqui é
  // pela service role, então o corte de can_finance feito por um(a) sócio(a) precisa valer também na exportação.
  const verFin = await podeVerFinanceiro(ctx);
  const pode = (t: ExportTable) => {
    const perm = EXPORT_SPECS[t].perm;
    if (!perm) return true;
    return perm === "fin.ver" ? verFin : perms.has(perm as Perm);
  };

  /** Todas as linhas da tabela (páginas de 1000). null se a tabela ainda não existe no banco. */
  async function fetchAll(table: ExportTable): Promise<Record<string, unknown>[] | null> {
    const rows: Record<string, unknown>[] = [];
    const spec = EXPORT_SPECS[table];
    let select = spec.selectNovas ? `${spec.select}, ${spec.selectNovas}` : spec.select;
    for (let from = 0; ; from += 1000) {
      // service role com filtro explícito por escritório (a permissão foi conferida acima)
      const { data, error } = await admin.from(table).select(select).eq("office_id", ctx.office.id)
        .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, from + 999);
      if (error) {
        // Colunas novas ainda não criadas no banco: lê só as de sempre (elas saem vazias) em vez de perder a tabela.
        if (from === 0 && select !== spec.select && /42703|PGRST204|does not exist|could not find/i.test(`${error.code ?? ""} ${error.message}`)) {
          select = spec.select; from -= 1000; continue;
        }
        if (from === 0) { console.error("export", table, error.message); return null; }
        break;
      }
      rows.push(...((data ?? []) as unknown as Record<string, unknown>[]));
      if (!data || data.length < 1000 || rows.length >= 50_000) break;
    }
    return rows;
  }

  // nomes de cliente e número do processo para as colunas legíveis
  const lookups = { clientes: new Map<string, string>(), processos: new Map<string, string>(), titulos: new Map<string, string>() };
  const enrich = (rows: Record<string, unknown>[]) => rows.map((r) => ({
    ...r,
    cliente: r.client_id ? lookups.clientes.get(String(r.client_id)) ?? null : null,
    processo: r.process_id ? lookups.processos.get(String(r.process_id)) ?? null : null,
    titulo: r.entry_id ? lookups.titulos.get(String(r.entry_id)) ?? null : null,
  }));
  async function loadLookups(need: Set<ExportTable>, cache: Partial<Record<ExportTable, Record<string, unknown>[] | null>>) {
    const get = async (t: ExportTable) => (t in cache ? cache[t] ?? null : await fetchAll(t));
    if (need.has("clients") && perms.has("cliente.ver")) for (const c of (await get("clients")) ?? []) lookups.clientes.set(String(c.id), String(c.name ?? ""));
    if (need.has("processes")) for (const p of (await get("processes")) ?? []) lookups.processos.set(String(p.id), String(p.numero_mask ?? ""));
    if (need.has("financial_entries") && verFin) for (const e of (await get("financial_entries")) ?? []) lookups.titulos.set(String(e.id), String(e.description ?? ""));
  }

  const table = url.searchParams.get("table") ?? "";
  // registra só o que de fato sai (depois das checagens de tabela e permissão)
  // Documentos do Storage no pacote .zip: só titular e sócios (papel real; em "ver como função" o papel já vem reduzido).
  const socio = ctx.role === "owner" || ctx.role === "admin";
  // Opcional (documentos=1, como o botão da tela manda): sem o parâmetro, o pacote sai só com as tabelas.
  const comDocumentos = format === "zip" && socio && url.searchParams.get("documentos") === "1";
  // Documentos leem até 800 MB do Storage por pacote: cota própria, bem menor que a do pacote só com tabelas
  // (3 por hora por pessoa e 10 por dia por escritório).
  if (comDocumentos && !((await rateLimit(`export-docs:${ctx.user.id}`, 3, 3600)) && (await rateLimitKey("export-docs-office", ctx.office.id, 10, 86400)))) {
    return erro("Muitos pacotes com documentos neste período. Tente mais tarde ou gere o pacote sem documentos.", 429);
  }
  const registrar = () => logActivity(ctx.office.id, ctx.user.id, "export.downloaded", "office", ctx.office.id, { format, table: table || null, ...(format === "zip" ? { documentos: comDocumentos } : {}) });

  if (format === "csv") {
    if (table === "activity_log") {
      if (!(await can(ctx, "auditoria.ver"))) return erro("Sua função não permite ver a auditoria.", 403);
      await registrar();
      const rows = await auditRows(ctx.office.id, { quem: url.searchParams.get("quem"), acao: url.searchParams.get("acao"), de: url.searchParams.get("de"), ate: url.searchParams.get("ate") });
      return new NextResponse(toCSV(AUDIT_COLS, rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="advogando-auditoria-${stamp}.csv"`, "cache-control": "no-store" } });
    }
    const t = EXPORT_TABLES.find((x) => x === table);
    if (!t) return erro("Tabela inválida.", 400);
    if (!pode(t)) return erro("Sua função não dá acesso a estes dados.", 403);
    const rows = await fetchAll(t);
    if (rows === null) return erro("Estes dados ainda não estão disponíveis.", 404);
    await registrar();
    await loadLookups(new Set(EXPORT_SPECS[t].needs), {});
    return new NextResponse(toCSV(EXPORT_SPECS[t].csv, enrich(rows)), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="advogando-${EXPORT_SPECS[t].file}-${stamp}.csv"`, "cache-control": "no-store" } });
  }

  await registrar();
  const out: Record<string, unknown> = { escritorio: { nome: ctx.office.name, cidade: ctx.office.city, exportado_em: new Date().toISOString() } };
  const fetched: Partial<Record<ExportTable, Record<string, unknown>[] | null>> = {};
  for (const t of EXPORT_TABLES) {
    if (!pode(t)) continue;
    fetched[t] = await fetchAll(t);
    if (fetched[t]) out[t] = fetched[t];
  }

  if (format === "zip") {
    await loadLookups(new Set(EXPORT_TABLES), fetched);
    const files: { name: string; data: Buffer }[] = [];
    const linhas: string[] = [];
    for (const t of EXPORT_TABLES) {
      const rows = fetched[t];
      if (!rows) continue;
      const spec = EXPORT_SPECS[t];
      files.push({ name: `${spec.file}.csv`, data: Buffer.from(toCSV(spec.csv, enrich(rows)), "utf8") });
      linhas.push(`- ${spec.file}.csv (${spec.label}): ${rows.length.toLocaleString("pt-BR")} linha(s)${rows.length >= 50_000 ? " (limite de 50.000 atingido)" : ""}`);
    }
    const fora = EXPORT_TABLES.filter((t) => !pode(t)).map((t) => EXPORT_SPECS[t].label);
    if (fora.length) linhas.push(`- Fora do pacote (sua função não dá acesso): ${fora.join(", ")}`);
    if (perms.has("auditoria.ver")) {
      const audit = await auditRows(ctx.office.id, {});
      files.push({ name: "auditoria.csv", data: Buffer.from(toCSV(AUDIT_COLS, audit), "utf8") });
      linhas.push(`- auditoria.csv (Trilha de auditoria): ${audit.length.toLocaleString("pt-BR")} linha(s)`);
    }
    files.push({ name: "dados.json", data: Buffer.from(JSON.stringify(out, null, 2), "utf8") });

    // Documentos (comprovantes, anexos de chamados): só titular e sócios, e só se pedidos (documentos=1, padrão no botão).
    const docs = comDocumentos ? await listarDocumentos(admin, ctx.office.id) : { docs: [] as DocRef[], erros: [] as string[] };
    if (comDocumentos) {
      linhas.push(`- documentos/ (comprovantes e anexos): ${docs.docs.length.toLocaleString("pt-BR")} arquivo(s) encontrados; a lista do que entrou está em documentos/LISTA.txt`);
    } else if (!socio) {
      linhas.push("- Documentos (comprovantes e anexos): só titular e sócios exportam os arquivos.");
    }
    const quando = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
    files.unshift({ name: "LEIA-ME.txt", data: Buffer.from(LEIA_ME(ctx.office.name, quando, linhas.join("\n")), "utf8") });

    // Descrição dos comprovantes (despesa e processo) para a LISTA.txt
    const despesas = new Map<string, string>();
    if (docs.docs.some((d) => d.pasta === "comprovantes")) {
      for (const e of (await fetchAll("fin_expenses")) ?? []) {
        const proc = e.process_id ? lookups.processos.get(String(e.process_id)) : null;
        despesas.set(String(e.id), [String(e.description ?? ""), e.spent_on ? String(e.spent_on) : null, proc ? `processo ${proc}` : null].filter(Boolean).join(" · "));
      }
    }

    const zip = new ZipWriter();
    async function* gerar(): AsyncGenerator<Buffer> {
      for (const f of files) yield zip.entry(f.name, f.data);
      if (!comDocumentos) { yield zip.finish(); return; }
      const lista: string[] = [];
      const fora: string[] = [];
      let bytes = 0;
      for (const d of docs.docs) {
        const nome = `documentos/${d.pasta}/${d.path.slice(ctx.office.id.length + 1)}`;
        if (Date.now() - inicio > DOC_PRAZO_MS) { fora.push(`${nome} (tempo do pacote esgotado)`); continue; }
        if (d.size !== null && bytes + d.size > DOC_MAX_BYTES) { fora.push(`${nome} (limite de ${DOC_MAX_BYTES / 1024 / 1024} MB do pacote)`); continue; }
        const { data: blob, error } = await admin.storage.from(d.bucket).download(d.path);
        if (error || !blob) { fora.push(`${nome} (não foi possível ler)`); continue; }
        const buf = Buffer.from(await blob.arrayBuffer());
        if (bytes + buf.length > DOC_MAX_BYTES) { fora.push(`${nome} (limite de ${DOC_MAX_BYTES / 1024 / 1024} MB do pacote)`); continue; }
        bytes += buf.length;
        yield zip.entry(nome, buf, { store: COMPRIMIDOS.test(nome) });
        const pai = d.path.split("/")[1] ?? "";
        lista.push(`${nome}${d.pasta === "comprovantes" && despesas.get(pai) ? ` · despesa: ${despesas.get(pai)}` : ""}`);
      }
      const txt = [
        `Documentos do escritório ${ctx.office.name}`,
        "",
        `Incluídos (${lista.length}):`, ...lista.map((l) => `- ${l}`),
        ...(fora.length ? ["", `Fora deste pacote (${fora.length}). Gere outro pacote mais tarde ou fale com o suporte:`, ...fora.map((l) => `- ${l}`)] : []),
        ...(docs.erros.length ? ["", "Pastas que não puderam ser lidas:", ...docs.erros.map((l) => `- ${l}`)] : []),
        "", "Comprovantes ficam em documentos/comprovantes/<id da despesa>/; anexos de chamados em documentos/suporte/<id do chamado>/.",
      ].join("\r\n");
      yield zip.entry("documentos/LISTA.txt", Buffer.from(txt, "utf8"));
      yield zip.finish();
    }
    return new NextResponse(streamFrom(gerar()), { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="advogando-${stamp}.zip"`, "cache-control": "no-store" } });
  }

  return new NextResponse(JSON.stringify(out, null, 2), { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="advogando-${stamp}.json"`, "cache-control": "no-store" } });
}
