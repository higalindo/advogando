import { NextResponse } from "next/server";
import { finContext } from "@/components/app/financeiro/guard";
import { BUCKET_COMPROVANTES as BUCKET, caminhoValido, momentoDoArquivo, prefixoComprovante } from "@/components/app/financeiro/comprovante-path";
import { logActivity, officeHasAccess } from "@/lib/auth";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { createAdminClient } from "@/lib/supabase/server";
import { rateLimit, sameOrigin } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Envio direto ao Storage (URL assinada): até 10 MB, o mesmo limite do bucket. */
const MAX = 10 * 1024 * 1024;
/** Envio pelo corpo da requisição (fallback): limite das funções da Vercel (~4,5 MB). */
const MAX_DIRETO = 4 * 1024 * 1024;
/** Envio preparado e não confirmado vira lixo depois deste tempo. */
const PENDENTE_MS = 60 * 60 * 1000;
/** Máximo de envios em andamento (não confirmados) por despesa. */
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
const POR_EXT: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", heif: "image/heic" };

/**
 * Confere o tipo pelos bytes iniciais (magic bytes), nunca pela extensão nem pelo content-type do navegador.
 * PDF "%PDF-", JPEG FF D8 FF, PNG com a assinatura completa de 8 bytes, WEBP "RIFF....WEBP", HEIC/HEIF "ftyp" + marca.
 */
function sniff(b: Uint8Array): Tipo | null {
  const at = (i: number, ...xs: number[]) => b.length >= i + xs.length && xs.every((x, k) => b[i + k] === x);
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return TIPOS["application/pdf"];
  if (at(0, 0xff, 0xd8, 0xff)) return TIPOS["image/jpeg"];
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return TIPOS["image/png"];
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return TIPOS["image/webp"];
  if (at(4, 0x66, 0x74, 0x79, 0x70) && b.length >= 12) {
    const brand = String.fromCharCode(...b.slice(8, 12));
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return TIPOS["image/heic"];
  }
  return null;
}

const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const nomeLimpo = (s: unknown, ext: string) => String(s ?? "").replace(/[^\p{L}\p{N}._ -]/gu, "").trim().slice(0, 120) || `comprovante.${ext}`;

type Expense = { id: string; office_id: string; receipt_path: string | null; process_id: string | null; created_by: string | null };

async function loadExpense(id: string | null) {
  const ctx = await finContext();
  // "fin.despesas" sem "fin.ver": só as despesas que a própria pessoa lançou (igual à RLS).
  if (!ctx.canFinance && !ctx.fin.despesas) return { ctx, error: err("Sem acesso ao financeiro.", 403) } as const;
  if (!id || !UUID.test(id)) return { ctx, error: err("Despesa inválida.", 400) } as const;
  const { data } = await ctx.supabase.from("fin_expenses").select("id, office_id, receipt_path, process_id, created_by")
    .eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  const expense = data as Expense | null;
  // A despesa precisa ser do escritório de quem pede (RLS + filtro acima + conferência explícita).
  if (!expense || expense.office_id !== ctx.office.id) return { ctx, error: err("Despesa não encontrada.", 404) } as const;
  if (!ctx.canFinance && expense.created_by !== ctx.user.id) return { ctx, error: err("Despesa não encontrada.", 404) } as const;
  return { ctx, expense } as const;
}

type Loaded = Exclude<Awaited<ReturnType<typeof loadExpense>>, { error: unknown }>;

/** receipt_path atual, só se for um caminho legítimo desta despesa; caminho adulterado é ignorado e registrado. */
function comprovanteAtual(r: Loaded): string | null {
  const p = r.expense.receipt_path;
  if (!p) return null;
  if (caminhoValido(r.expense.office_id, r.expense.id, p)) return p;
  console.warn("[comprovante] receipt_path fora do padrão ignorado", { office: r.expense.office_id, expense: r.expense.id });
  return null;
}

/**
 * Apaga arquivos da pasta da despesa gerados antes de `antesDe` (envios não confirmados e comprovantes trocados),
 * exceto os de `manter`. Devolve quantos arquivos (fora de `manter`) continuam na pasta.
 */
async function limparPasta(admin: ReturnType<typeof createAdminClient>, r: Loaded, antesDe: number, manter: (string | null)[]): Promise<number> {
  const prefixo = prefixoComprovante(r.expense.office_id, r.expense.id);
  try {
    const { data } = await admin.storage.from(BUCKET).list(prefixo.slice(0, -1), { limit: 100 });
    const outros = ((data ?? []) as { name: string }[]).map((f) => ({ path: `${prefixo}${f.name}`, t: momentoDoArquivo(f.name) }))
      .filter((f) => !manter.includes(f.path));
    const apagar = outros.filter((f) => f.t == null || f.t < antesDe).map((f) => f.path);
    if (apagar.length) await admin.storage.from(BUCKET).remove(apagar);
    return outros.length - apagar.length;
  } catch {
    return 0;
  }
}

/** Liga o arquivo (já no bucket) à despesa e apaga o anterior e envios antigos não confirmados. */
async function vincular(r: Loaded, path: string, name: string, size: number, mime: string) {
  const admin = createAdminClient();
  if (!caminhoValido(r.ctx.office.id, r.expense.id, path)) return err("Arquivo inválido.", 400);
  // Grava com o service role, já conferido que a despesa é do escritório (a coluna não deve ser editável pelo cliente).
  const { data, error } = await admin.from("fin_expenses").update({ receipt_path: path, receipt_name: name })
    .eq("id", r.expense.id).eq("office_id", r.ctx.office.id).select("id");
  if (error || !data?.length) {
    await admin.storage.from(BUCKET).remove([path]).catch(() => null);
    return err("Não foi possível ligar o arquivo à despesa.", 500);
  }
  // Relê o caminho gravado agora: se outro envio desta despesa terminou ao mesmo tempo, o arquivo dele não é apagado.
  const { data: agora } = await admin.from("fin_expenses").select("receipt_path").eq("id", r.expense.id).eq("office_id", r.ctx.office.id).maybeSingle();
  const gravado = (agora as { receipt_path: string | null } | null)?.receipt_path ?? null;
  const manter = [path, caminhoValido(r.ctx.office.id, r.expense.id, gravado) ? gravado : null];
  const anterior = comprovanteAtual(r);
  if (anterior && !manter.includes(anterior)) await admin.storage.from(BUCKET).remove([anterior]).catch(() => null);
  await limparPasta(admin, r, momentoDoArquivo(path.split("/").pop() ?? "") ?? 0, manter);
  await logActivity(r.ctx.office.id, r.ctx.user.id, "fin.expense.receipt", "fin_expense", r.expense.id, { size, mime }).catch(() => null);
  return NextResponse.json({ ok: true });
}

/** Abre o comprovante (URL assinada de 5 minutos). */
export async function GET(req: Request) {
  const r = await loadExpense(new URL(req.url).searchParams.get("despesa"));
  if ("error" in r) return r.error;
  if (!r.expense.receipt_path) return err("Esta despesa não tem comprovante.", 404);
  const path = comprovanteAtual(r);
  if (!path) return err("Comprovante não encontrado.", 404);
  const { data, error } = await createAdminClient().storage.from(BUCKET).createSignedUrl(path, 300);
  if (error || !data?.signedUrl) return err("Não foi possível abrir o comprovante.", 500);
  return NextResponse.redirect(data.signedUrl, { status: 302, headers: { "cache-control": "no-store" } });
}

/**
 * Envia (ou troca) o comprovante da despesa. Dois jeitos:
 *  - JSON { etapa: "url", name, size, type } → { path, token } para o navegador enviar direto ao Storage (até 10 MB);
 *    depois JSON { etapa: "confirmar", path, name } confere o conteúdo (magic bytes) e liga à despesa.
 *  - multipart com o campo "file" (até 4 MB), passando pelo servidor.
 */
export async function POST(req: Request) {
  if (!(await sameOrigin())) return err("Origem inválida.", 403);
  const r = await loadExpense(new URL(req.url).searchParams.get("despesa"));
  if ("error" in r) return r.error;
  if (!r.ctx.fin.lancar && !(r.ctx.fin.despesas && r.expense.created_by === r.ctx.user.id)) return err("Sua função não permite lançar no financeiro.", 403);
  if (!officeHasAccess(r.ctx.office)) return err("Escritório em modo leitura.", 403);
  if (r.ctx.preview) return err(PREVIEW_BLOCKED_MSG, 403);
  const admin = createAdminClient();
  const prefixo = prefixoComprovante(r.ctx.office.id, r.expense.id);

  if ((req.headers.get("content-type") ?? "").includes("application/json")) {
    const body = (await req.json().catch(() => null)) as { etapa?: string; name?: string; size?: number; type?: string; path?: string } | null;
    if (!body) return err("Envio inválido.", 400);

    if (body.etapa === "url") {
      if (!(await rateLimit(`fin-upload:${r.ctx.user.id}`, 60, 3600))) return err("Muitos envios. Tente mais tarde.", 429);
      const size = Number(body.size);
      if (!Number.isFinite(size) || size <= 0) return err("Escolha um arquivo.", 400);
      if (size > MAX) return err("Arquivo maior que 10 MB.", 413);
      const ext = String(body.name ?? "").split(".").pop()?.toLowerCase() ?? "";
      const tipo = TIPOS[String(body.type ?? "").toLowerCase()] ?? (POR_EXT[ext] ? TIPOS[POR_EXT[ext]] : undefined);
      if (!tipo) return err("Envie PDF, JPG, PNG, WEBP ou HEIC.", 415);
      // Limpa envios esquecidos (mais de 1 h) e limita os que estão em andamento nesta despesa.
      const pendentes = await limparPasta(admin, r, Date.now() - PENDENTE_MS, [comprovanteAtual(r)]);
      if (pendentes >= MAX_PENDENTES) return err("Já há envios em andamento nesta despesa. Aguarde alguns minutos.", 429);
      const path = `${prefixo}${Date.now()}.${tipo.ext}`;
      const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
      if (error || !data?.token) return err("Não foi possível preparar o envio.", 500);
      return NextResponse.json({ path, token: data.token, contentType: tipo.mime });
    }

    if (body.etapa === "confirmar") {
      const path = String(body.path ?? "");
      // Só aceita caminho gerado acima para esta despesa deste escritório
      if (!caminhoValido(r.ctx.office.id, r.expense.id, path)) return err("Arquivo inválido.", 400);
      const { data: blob, error } = await admin.storage.from(BUCKET).download(path);
      if (error || !blob) return err("O arquivo não chegou. Tente de novo.", 400);
      if (blob.size > MAX) {
        await admin.storage.from(BUCKET).remove([path]).catch(() => null);
        return err("Arquivo maior que 10 MB.", 413);
      }
      const kind = sniff(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
      if (!kind || !path.endsWith(`.${kind.ext}`)) {
        await admin.storage.from(BUCKET).remove([path]).catch(() => null);
        return err("O conteúdo não é PDF, JPG, PNG, WEBP ou HEIC.", 415);
      }
      // O navegador escolhe o content-type do envio direto: grava de novo com o tipo conferido pelos bytes.
      if ((blob.type || "").split(";")[0].trim().toLowerCase() !== kind.mime) {
        const fix = await admin.storage.from(BUCKET).update(path, blob, { contentType: kind.mime, upsert: true });
        if (fix.error) {
          await admin.storage.from(BUCKET).remove([path]).catch(() => null);
          return err("Não foi possível guardar o arquivo.", 500);
        }
      }
      return vincular(r, path, nomeLimpo(body.name, kind.ext), blob.size, kind.mime);
    }
    return err("Envio inválido.", 400);
  }

  // Fallback: arquivo no corpo (até 4 MB)
  if (!(await rateLimit(`fin-upload:${r.ctx.user.id}`, 60, 3600))) return err("Muitos envios. Tente mais tarde.", 429);
  let file: File | null = null;
  try {
    const f = (await req.formData()).get("file");
    file = f instanceof File ? f : null;
  } catch {
    return err("Envio inválido.", 400);
  }
  if (!file || !file.size) return err("Escolha um arquivo.", 400);
  if (file.size > MAX_DIRETO) return err("Arquivo maior que 4 MB.", 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniff(bytes);
  if (!kind) return err("Envie PDF, JPG, PNG, WEBP ou HEIC.", 415);
  const path = `${prefixo}${Date.now()}.${kind.ext}`;
  const up = await admin.storage.from(BUCKET).upload(path, bytes, { contentType: kind.mime, upsert: false });
  if (up.error) return err("Não foi possível guardar o arquivo.", 500);
  return vincular(r, path, nomeLimpo(file.name, kind.ext), file.size, kind.mime);
}
