import { NextResponse } from "next/server";
import { finContext } from "@/components/app/financeiro/guard";
import { BUCKET_COMPROVANTES as BUCKET } from "@/components/app/financeiro/comprovante-path";
import { caminhoLevantamentoValido, momentoArquivoLevantamento, pastaLevantamento } from "@/app/app/(shell)/financeiro/_lib/comprovante-levantamento";
import { logActivity, officeHasAccess } from "@/lib/auth";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { createAdminClient } from "@/lib/supabase/server";
import { rateLimit, sameOrigin } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Comprovante do levantamento (alvará, RPV, precatório): mesmo bucket privado e mesmas regras do comprovante
 * de despesa. Só quem acessa o financeiro do escritório abre (URL assinada de 5 minutos).
 *  GET  ?levantamento=<id>                          → abre o arquivo
 *  POST ?levantamento=<id> { etapa: "url", ... }    → URL assinada para envio direto (até 10 MB)
 *  POST ?levantamento=<id> { etapa: "confirmar" }   → confere os bytes e liga ao levantamento
 */
const MAX = 10 * 1024 * 1024;
const PENDENTE_MS = 60 * 60 * 1000;
const MAX_PENDENTES = 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Tipo = { ext: string; mime: string };
const TIPOS: Record<string, Tipo> = {
  "application/pdf": { ext: "pdf", mime: "application/pdf" },
  "image/jpeg": { ext: "jpg", mime: "image/jpeg" },
  "image/png": { ext: "png", mime: "image/png" },
  "image/webp": { ext: "webp", mime: "image/webp" },
  "image/heic": { ext: "heic", mime: "image/heic" },
  "image/heif": { ext: "heic", mime: "image/heic" },
};

function sniff(b: Uint8Array): Tipo | null {
  const at = (i: number, ...xs: number[]) => b.length >= i + xs.length && xs.every((x, k) => b[i + k] === x);
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return TIPOS["application/pdf"];
  if (at(0, 0xff, 0xd8, 0xff)) return TIPOS["image/jpeg"];
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return TIPOS["image/png"];
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return TIPOS["image/webp"];
  if (at(4, 0x66, 0x74, 0x79, 0x70) && b.length >= 12 && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(String.fromCharCode(...b.slice(8, 12)))) return TIPOS["image/heic"];
  return null;
}

const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const nomeLimpo = (s: unknown, ext: string) => String(s ?? "").replace(/[^\p{L}\p{N}._ -]/gu, "").trim().slice(0, 120) || `comprovante.${ext}`;

type Lev = { id: string; office_id: string; receipt_path: string | null };

async function carregar(id: string | null) {
  const ctx = await finContext();
  if (!ctx.canFinance) return { ctx, error: err("Sem acesso ao financeiro.", 403) } as const;
  if (!id || !UUID.test(id)) return { ctx, error: err("Levantamento inválido.", 400) } as const;
  const { data, error } = await ctx.supabase.from("fin_levantamentos").select("id, office_id, receipt_path").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  if (error) return { ctx, error: err("Comprovante de levantamento ainda indisponível (migração do financeiro pendente).", 503) } as const;
  const lev = data as Lev | null;
  if (!lev || lev.office_id !== ctx.office.id) return { ctx, error: err("Levantamento não encontrado.", 404) } as const;
  return { ctx, lev } as const;
}
type Carregado = Exclude<Awaited<ReturnType<typeof carregar>>, { error: unknown }>;

const atual = (r: Carregado) => (caminhoLevantamentoValido(r.lev.office_id, r.lev.id, r.lev.receipt_path) ? r.lev.receipt_path : null);

/** Apaga arquivos da pasta gerados antes de `antesDe`, exceto `manter`. Devolve quantos continuam (fora de `manter`). */
async function limparPasta(admin: ReturnType<typeof createAdminClient>, r: Carregado, antesDe: number, manter: (string | null)[]) {
  const pasta = pastaLevantamento(r.lev.office_id, r.lev.id);
  try {
    const { data } = await admin.storage.from(BUCKET).list(pasta, { limit: 100 });
    const outros = ((data ?? []) as { name: string }[]).map((f) => ({ path: `${pasta}/${f.name}`, t: momentoArquivoLevantamento(f.name) }))
      .filter((f) => !manter.includes(f.path));
    const apagar = outros.filter((f) => f.t == null || f.t < antesDe).map((f) => f.path);
    if (apagar.length) await admin.storage.from(BUCKET).remove(apagar);
    return outros.length - apagar.length;
  } catch {
    return 0;
  }
}

export async function GET(req: Request) {
  const r = await carregar(new URL(req.url).searchParams.get("levantamento"));
  if ("error" in r) return r.error;
  const path = atual(r);
  if (!path) return err("Este levantamento não tem comprovante.", 404);
  const { data, error } = await createAdminClient().storage.from(BUCKET).createSignedUrl(path, 300);
  if (error || !data?.signedUrl) return err("Não foi possível abrir o comprovante.", 500);
  return NextResponse.redirect(data.signedUrl, { status: 302, headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  if (!(await sameOrigin())) return err("Origem inválida.", 403);
  const r = await carregar(new URL(req.url).searchParams.get("levantamento"));
  if ("error" in r) return r.error;
  if (!r.ctx.fin.baixar && !r.ctx.fin.lancar) return err("Sua função não permite lançar no financeiro.", 403);
  if (!r.ctx.fin.contratos) return err("Sua função não permite cuidar de levantamentos e repasses.", 403);
  if (!officeHasAccess(r.ctx.office)) return err("Escritório em modo leitura.", 403);
  if (r.ctx.preview) return err(PREVIEW_BLOCKED_MSG, 403);
  const admin = createAdminClient();
  const pasta = pastaLevantamento(r.ctx.office.id, r.lev.id);
  const body = (await req.json().catch(() => null)) as { etapa?: string; name?: string; size?: number; type?: string; path?: string } | null;
  if (!body) return err("Envio inválido.", 400);

  if (body.etapa === "url") {
    if (!(await rateLimit(`fin-upload:${r.ctx.user.id}`, 60, 3600))) return err("Muitos envios. Tente mais tarde.", 429);
    const size = Number(body.size);
    if (!Number.isFinite(size) || size <= 0) return err("Escolha um arquivo.", 400);
    if (size > MAX) return err("Arquivo maior que 10 MB.", 413);
    const tipo = TIPOS[String(body.type ?? "").toLowerCase()];
    if (!tipo) return err("Envie PDF, JPG, PNG, WEBP ou HEIC.", 415);
    const pendentes = await limparPasta(admin, r, Date.now() - PENDENTE_MS, [atual(r)]);
    if (pendentes >= MAX_PENDENTES) return err("Já há envios em andamento neste levantamento. Aguarde alguns minutos.", 429);
    const path = `${pasta}/${Date.now()}.${tipo.ext}`;
    const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !data?.token) return err("Não foi possível preparar o envio.", 500);
    return NextResponse.json({ path, token: data.token, contentType: tipo.mime });
  }

  if (body.etapa === "confirmar") {
    const path = String(body.path ?? "");
    if (!caminhoLevantamentoValido(r.ctx.office.id, r.lev.id, path)) return err("Arquivo inválido.", 400);
    const { data: blob, error } = await admin.storage.from(BUCKET).download(path);
    if (error || !blob) return err("O arquivo não chegou. Tente de novo.", 400);
    if (blob.size > MAX) { await admin.storage.from(BUCKET).remove([path]).catch(() => null); return err("Arquivo maior que 10 MB.", 413); }
    const kind = sniff(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
    if (!kind || !path.endsWith(`.${kind.ext}`)) {
      await admin.storage.from(BUCKET).remove([path]).catch(() => null);
      return err("O conteúdo não é PDF, JPG, PNG, WEBP ou HEIC.", 415);
    }
    if ((blob.type || "").split(";")[0].trim().toLowerCase() !== kind.mime) {
      const fix = await admin.storage.from(BUCKET).update(path, blob, { contentType: kind.mime, upsert: true });
      if (fix.error) { await admin.storage.from(BUCKET).remove([path]).catch(() => null); return err("Não foi possível guardar o arquivo.", 500); }
    }
    // Grava com o service role (a coluna não é editável pelo usuário), já conferido que o levantamento é do escritório.
    const { data: upd, error: ue } = await admin.from("fin_levantamentos").update({ receipt_path: path, receipt_name: nomeLimpo(body.name, kind.ext) })
      .eq("id", r.lev.id).eq("office_id", r.ctx.office.id).select("id");
    if (ue || !upd?.length) { await admin.storage.from(BUCKET).remove([path]).catch(() => null); return err("Não foi possível ligar o arquivo ao levantamento.", 500); }
    const anterior = atual(r);
    if (anterior && anterior !== path) await admin.storage.from(BUCKET).remove([anterior]).catch(() => null);
    await limparPasta(admin, r, momentoArquivoLevantamento(path.split("/").pop() ?? "") ?? 0, [path]);
    await logActivity(r.ctx.office.id, r.ctx.user.id, "fin.levantamento.receipt", "fin_levantamento", r.lev.id, { size: blob.size, mime: kind.mime }).catch(() => null);
    return NextResponse.json({ ok: true });
  }
  return err("Envio inválido.", 400);
}
