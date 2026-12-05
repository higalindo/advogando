import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireUser, requireOffice } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { sameOrigin } from "@/lib/security";
import { ANEXO_MAX_BYTES, type Anexo } from "../status";

/*
 * Anexos dos chamados de suporte (bucket privado "suporte-anexos").
 *  POST ?chamado=<id>  multipart "file" → guarda e devolve { ok, anexo } (a mensagem grava a lista depois).
 *  GET  ?chamado=<id>&arquivo=<path> → confere o acesso e redireciona para URL assinada de 5 minutos.
 * Quem pode: quem abriu, sócios do escritório e o admin da plataforma (só leitura).
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUCKET = "suporte-anexos";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const err = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: { "cache-control": "no-store" } });

/**
 * Confere o tipo pelo conteúdo (não pela extensão nem pelo content-type do navegador), com as mesmas
 * assinaturas do upload de comprovantes do financeiro: PDF "%PDF-", JPEG FF D8 FF, PNG com a assinatura
 * completa de 8 bytes e WEBP "RIFF....WEBP".
 */
function sniff(b: Uint8Array): { ext: string; mime: Anexo["mime"] } | null {
  const at = (i: number, ...xs: number[]) => b.length >= i + xs.length && xs.every((x, k) => b[i + k] === x);
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return { ext: "pdf", mime: "application/pdf" };
  if (at(0, 0xff, 0xd8, 0xff)) return { ext: "jpg", mime: "image/jpeg" };
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { ext: "png", mime: "image/png" };
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return { ext: "webp", mime: "image/webp" };
  return null;
}

/** Arquivo "poliglota" (cabeçalho de imagem/PDF válido com HTML ou script logo depois): recusa se houver marcação nos primeiros 4 KB. */
const MARCACAO = /<\s*(?:html|head|body|script|svg|iframe|object|embed|!doctype)\b/i;
const temMarcacao = (b: Uint8Array) => MARCACAO.test(new TextDecoder("latin1").decode(b.subarray(0, 4096)));

type Ticket = { id: string; office_id: string; user_id: string };

/** Chamado visível para a pessoa logada no escritório atual (dono ou sócio). */
async function ticketDoEscritorio(id: string) {
  const ctx = await requireOffice();
  const { data } = await ctx.supabase.from("support_tickets").select("id, office_id, user_id").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  const t = data as Ticket | null;
  const socio = ctx.role === "owner" || ctx.role === "admin";
  if (!t || (t.user_id !== ctx.user.id && !socio)) return { ctx, ticket: null };
  return { ctx, ticket: t };
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get("chamado") ?? "";
  const path = url.searchParams.get("arquivo") ?? "";
  if (!UUID.test(id) || !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[\w.-]{1,80}$/i.test(path) || path.split("/")[1] !== id) {
    return err("Anexo inválido.", 400);
  }

  // Admin da plataforma (mesma regra de requirePlatformAdmin: banco + lista do ambiente) lê qualquer chamado.
  const { user, profile } = await requireUser();
  const allow = (process.env.PLATFORM_ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const staff = !!profile?.is_platform_admin && allow.includes((user.email ?? "").toLowerCase());

  const admin = createAdminClient();
  let ticket: Ticket | null = null;
  if (staff) {
    const { data } = await admin.from("support_tickets").select("id, office_id, user_id").eq("id", id).maybeSingle();
    ticket = data as Ticket | null;
  } else {
    ticket = (await ticketDoEscritorio(id)).ticket;
  }
  if (!ticket || !path.startsWith(`${ticket.office_id}/${ticket.id}/`)) return err("Anexo não encontrado.", 404);

  const { data, error } = await admin.storage.from(BUCKET).createSignedUrl(path, 300);
  if (error || !data?.signedUrl) return err("Não foi possível abrir o anexo.", 404);
  return NextResponse.redirect(data.signedUrl, { status: 302, headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  if (!(await sameOrigin())) return err("Origem inválida.", 403);
  const id = new URL(req.url).searchParams.get("chamado") ?? "";
  if (!UUID.test(id)) return err("Chamado inválido.", 400);
  const { ctx, ticket } = await ticketDoEscritorio(id);
  if (!ticket) return err("Chamado não encontrado.", 404);

  const admin = createAdminClient();
  try {
    const { data: allowed } = await admin.rpc("hit_rate_limit", { p_bucket: `ticket-upload:${ctx.user.id}`, p_max: 30, p_window_seconds: 3600 });
    if (allowed === false) return err("Muitos arquivos em pouco tempo. Tente de novo em uma hora.", 429);
  } catch { /* sem rate limit não bloqueia o suporte */ }

  let file: File | null = null;
  try {
    const f = (await req.formData()).get("file");
    file = f instanceof File ? f : null;
  } catch {
    return err("Envio inválido.", 400);
  }
  if (!file || !file.size) return err("Escolha um arquivo.", 400);
  if (file.size > ANEXO_MAX_BYTES) return err("Arquivo maior que 4 MB. Reduza a imagem ou envie em partes.", 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniff(bytes);
  if (!kind) return err("Envie PNG, JPG, WEBP ou PDF.", 415);
  if (temMarcacao(bytes)) return err("O arquivo tem conteúdo não permitido. Envie uma imagem ou PDF comum.", 415);

  const path = `${ticket.office_id}/${ticket.id}/${Date.now()}-${randomUUID().slice(0, 8)}.${kind.ext}`;
  const up = await admin.storage.from(BUCKET).upload(path, bytes, { contentType: kind.mime, upsert: false });
  if (up.error) return err("Não foi possível guardar o arquivo agora.", 500);

  const name = file.name.replace(/[^\p{L}\p{N}._ ()-]/gu, "").trim().slice(0, 100) || `arquivo.${kind.ext}`;
  const anexo: Anexo = { path, name, size: file.size, mime: kind.mime };
  return NextResponse.json({ ok: true, anexo }, { headers: { "cache-control": "no-store" } });
}
