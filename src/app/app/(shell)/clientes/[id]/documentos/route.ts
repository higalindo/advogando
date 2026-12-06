import { NextResponse } from "next/server";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { createAdminClient } from "@/lib/supabase/server";
import { rateLimit, sameOrigin } from "@/lib/security";
import {
  DOC_BUCKET, DOC_COTA_BYTES, DOC_MAX_BYTES, caminhoDocumento, caminhoDocumentoValido, conferirDocumento, extensaoDe,
  nomeArquivoLimpo, tamanhoLegivel, tipoPelaExtensao,
} from "../../regras";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Documentos do cliente (aba Documentos da ficha). Arquivos no bucket privado "clientes-documentos"
 * (migração 20261210000600_1_paridade_clientes), sempre pelo servidor:
 *  - GET ?doc=<id>: abre o arquivo (URL assinada de 5 minutos, como download).
 *  - POST JSON { etapa: "url", name, size } → { path, token, contentType } para o navegador enviar direto ao Storage;
 *    depois { etapa: "confirmar", path, name } confere tamanho, tipo pelos bytes e o espaço do escritório, e grava a linha.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const isSocio = (role: string) => role === "owner" || role === "admin";

async function carregar(clientId: string, editar: boolean) {
  const ctx = await requireOffice();
  if (!UUID.test(clientId)) return { error: err("Cliente inválido.", 400) } as const;
  if (!(await can(ctx, "cliente.ver"))) return { error: err("Sua função não permite ver clientes.", 403) } as const;
  if (editar && !isSocio(ctx.role) && !(await can(ctx, "documento.enviar"))) return { error: err("Sua função não envia documentos.", 403) } as const;
  const { data } = await ctx.supabase.from("clients").select("id").eq("id", clientId).eq("office_id", ctx.office.id).maybeSingle();
  if (!data) return { error: err("Cliente não encontrado.", 404) } as const;
  return { ctx } as const;
}

/** Espaço já usado pelo escritório; null se a migração ainda não rodou. */
async function usado(ctx: Awaited<ReturnType<typeof requireOffice>>): Promise<number | null> {
  const { data, error } = await ctx.supabase.rpc("office_storage_bytes", { p_office: ctx.office.id });
  if (error) return null;
  return Number(data ?? 0) || 0;
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await carregar(id, false);
  if ("error" in r) return r.error;
  const docId = new URL(req.url).searchParams.get("doc");
  if (!docId || !UUID.test(docId)) return err("Documento inválido.", 400);
  const { data } = await r.ctx.supabase.from("client_documents").select("id, path, name")
    .eq("id", docId).eq("office_id", r.ctx.office.id).eq("client_id", id).maybeSingle();
  const doc = data as { id: string; path: string; name: string } | null;
  if (!doc || !caminhoDocumentoValido(r.ctx.office.id, doc.path)) return err("Documento não encontrado.", 404);
  const { data: url, error } = await createAdminClient().storage.from(DOC_BUCKET).createSignedUrl(doc.path, 300, { download: doc.name });
  if (error || !url?.signedUrl) return err("Não foi possível abrir o documento.", 500);
  return NextResponse.redirect(url.signedUrl, { status: 302, headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await sameOrigin())) return err("Origem inválida.", 403);
  const { id } = await params;
  const r = await carregar(id, true);
  if ("error" in r) return r.error;
  const { ctx } = r;
  if (ctx.preview) return err(PREVIEW_BLOCKED_MSG, 403);
  if (!officeHasAccess(ctx.office)) return err("Escritório em modo leitura. Assine um plano para continuar.", 403);
  const body = (await req.json().catch(() => null)) as { etapa?: string; name?: string; size?: number; path?: string } | null;
  if (!body) return err("Envio inválido.", 400);
  const admin = createAdminClient();

  if (body.etapa === "url") {
    if (!(await rateLimit(`cli-doc:${ctx.user.id}`, 60, 3600))) return err("Muitos envios nesta hora. Tente mais tarde.", 429);
    const size = Number(body.size);
    if (!Number.isFinite(size) || size <= 0) return err("Escolha um arquivo.", 400);
    if (size > DOC_MAX_BYTES) return err("Arquivo maior que 30 MB.", 413);
    const tipo = tipoPelaExtensao(String(body.name ?? ""));
    if (!tipo) return err("Envie PDF, imagem (JPG, PNG, HEIC), Word, Excel ou texto.", 415);
    const u = await usado(ctx);
    if (u === null) return err("Os documentos ficam disponíveis depois da atualização do banco.", 503);
    if (u + size > DOC_COTA_BYTES) return err(`Sem espaço: o escritório já usa ${tamanhoLegivel(u)} de ${tamanhoLegivel(DOC_COTA_BYTES)}.`, 413);
    const path = caminhoDocumento(ctx.office.id, tipo.ext);
    const { data, error } = await admin.storage.from(DOC_BUCKET).createSignedUploadUrl(path);
    if (error || !data?.token) return err("Não foi possível preparar o envio.", 500);
    return NextResponse.json({ path, token: data.token, contentType: tipo.mime });
  }

  if (body.etapa === "confirmar") {
    const path = String(body.path ?? "");
    if (!caminhoDocumentoValido(ctx.office.id, path)) return err("Arquivo inválido.", 400);
    // Confirmação repetida (duplo clique, nova tentativa): o arquivo já está guardado. Nunca apagar aqui um arquivo
    // que já pertence a um documento, senão a linha existente ficaria apontando para nada.
    const { data: ja } = await admin.from("client_documents").select("id, client_id").eq("path", path).eq("office_id", ctx.office.id).maybeSingle();
    if (ja) return (ja as { client_id: string }).client_id === id ? NextResponse.json({ ok: true }) : err("Arquivo inválido.", 400);
    const remover = () => admin.storage.from(DOC_BUCKET).remove([path]).catch(() => null);
    const arquivo = path.slice(ctx.office.id.length + 1);
    const { data: lista } = await admin.storage.from(DOC_BUCKET).list(ctx.office.id, { search: arquivo, limit: 5 });
    const meta = ((lista ?? []) as { name: string; metadata?: { size?: number; mimetype?: string } | null }[]).find((f) => f.name === arquivo);
    if (!meta) return err("O arquivo não chegou. Tente de novo.", 400);
    const size = Number(meta.metadata?.size ?? 0);
    if (!size) { await remover(); return err("Arquivo vazio.", 400); }
    if (size > DOC_MAX_BYTES) { await remover(); return err("Arquivo maior que 30 MB.", 413); }
    // Só os primeiros bytes (sem baixar o arquivo inteiro) para conferir o tipo pelo conteúdo.
    const { data: s } = await admin.storage.from(DOC_BUCKET).createSignedUrl(path, 60);
    let amostra = new Uint8Array();
    if (s?.signedUrl) {
      const res = await fetch(s.signedUrl, { headers: { range: "bytes=0-4095" }, cache: "no-store" }).catch(() => null);
      if (res && (res.ok || res.status === 206)) amostra = new Uint8Array(await res.arrayBuffer()).slice(0, 4096);
    }
    const ext = extensaoDe(path);
    const tipo = conferirDocumento(amostra, `arquivo.${ext}`);
    if (!tipo || tipo.ext !== ext) { await remover(); return err("O conteúdo não confere com o tipo do arquivo. Envie PDF, imagem, Word, Excel ou texto.", 415); }
    const mimeGravado = String(meta.metadata?.mimetype ?? "").split(";")[0].trim().toLowerCase();
    if (mimeGravado && mimeGravado !== tipo.mime) { await remover(); return err("Arquivo inválido.", 415); }
    const u = await usado(ctx);
    if (u !== null && u + size > DOC_COTA_BYTES) { await remover(); return err("Sem espaço no escritório para este arquivo.", 413); }
    const nome = nomeArquivoLimpo(body.name, ext);
    const { data: row, error } = await admin.from("client_documents")
      .insert({ office_id: ctx.office.id, client_id: id, path, name: nome, mime: tipo.mime, size_bytes: size, created_by: ctx.user.id })
      .select("id").single();
    if (error?.code === "23505") return NextResponse.json({ ok: true }); // outra confirmação simultânea já gravou
    if (error || !row) { await remover(); return err("Não foi possível guardar o documento.", 500); }
    await logActivity(ctx.office.id, ctx.user.id, "client.document_added", "client", id, { documento: (row as { id: string }).id, size, mime: tipo.mime }).catch(() => null);
    return NextResponse.json({ ok: true });
  }

  return err("Envio inválido.", 400);
}
