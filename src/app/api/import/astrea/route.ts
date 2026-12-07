import { NextResponse } from "next/server";
import { inflateRawSync } from "node:zlib";
import { requireOffice } from "@/lib/auth";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { rateLimit, sameOrigin } from "@/lib/security";
import { can } from "@/lib/permissions";
import { lerBackupAstrea, ERRO_ZIP, MAX_ASTREA_BYTES } from "@/lib/import/astrea";
import { ZipError } from "@/lib/import/zip";

export const runtime = "nodejs";
export const maxDuration = 60;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: { "cache-control": "no-store" } });

/**
 * Lê o corpo aos pedaços e para assim que passar do limite (não confia no Content-Length:
 * envio em partes ou sem o cabeçalho também é barrado sem carregar tudo na memória).
 */
async function lerCorpo(req: Request, max: number): Promise<Uint8Array | "grande"> {
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return "grande";
    }
    partes.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of partes) { out.set(p, o); o += p.byteLength; }
  return out;
}

/** zlib com limite de saída. Passar do limite vira ZipError("too-big"), como no navegador. */
function inflar(d: Uint8Array, max: number): Uint8Array {
  try {
    return inflateRawSync(d, { maxOutputLength: Math.max(1, max) });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" || e instanceof RangeError) throw new ZipError("too-big");
    throw e;
  }
}

/**
 * Lê o backup do Astrea (.zip) no servidor, com o zlib. Usado quando o navegador não descompacta sozinho
 * (sem DecompressionStream). Não grava nada: devolve as planilhas reconhecidas em CSV para a prévia normal.
 * Corpo: o .zip cru (application/zip), até 30 MB.
 */
export async function POST(req: Request) {
  if (!(await sameOrigin())) return bad("Origem não permitida.", 403);
  const ctx = await requireOffice();
  if (ctx.preview) return bad(PREVIEW_BLOCKED_MSG, 403);
  if (!(await can(ctx, "dados.importar"))) return bad("Sua função não permite importar. Fale com um(a) sócio(a).", 403);
  if (!(await rateLimit(`import-astrea:${ctx.user.id}`, 10, 3600))) return bad("Muitas tentativas. Aguarde alguns minutos.", 429);
  const tam = Number(req.headers.get("content-length") ?? 0);
  if (tam > MAX_ASTREA_BYTES) return bad(ERRO_ZIP["too-big"], 413);
  let buf: Uint8Array | "grande";
  try {
    buf = await lerCorpo(req, MAX_ASTREA_BYTES);
  } catch {
    return bad("Envio inválido.");
  }
  if (buf === "grande") return bad(ERRO_ZIP["too-big"], 413);
  if (!buf.length) return bad("Arquivo vazio.");
  try {
    const r = await lerBackupAstrea(buf, inflar);
    return NextResponse.json(r, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const code = e instanceof ZipError ? e.message : "";
    if (!code) console.error("import astrea", (e as Error).message);
    return bad(ERRO_ZIP[code] ?? "Não conseguimos ler este backup. Confira se é o .zip exportado pelo Astrea.");
  }
}
