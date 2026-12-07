import { NextResponse } from "next/server";
import { createClient, createAdminClient } from "@/lib/supabase/server";
import { certidaoUrl } from "@/lib/djen";
import { isUserBlocked, rateLimit } from "@/lib/security";
import { can } from "@/lib/permissions";

export const runtime = "nodejs";
export const preferredRegion = "gru1"; // o DJEN bloqueia IPs fora do Brasil
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH_RE = /^[A-Za-z0-9_-]{6,80}$/;
const BUCKET = "certidoes";
const MAX_BYTES = 10 * 1024 * 1024;

/**
 * Certidão oficial da comunicação no DJEN (PDF), servida pelo Advogando:
 *  - só para membros do escritório dono da publicação (RLS na leitura) e com a permissão "pub.ver";
 *  - primeiro procura a cópia no Storage (bucket privado "certidoes", por hash);
 *  - senão baixa do DJEN a partir de gru1, guarda a cópia e entrega;
 *  - se o DJEN falhar, redireciona para o link oficial (o navegador do usuário, no Brasil, costuma conseguir).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID_RE.test(id)) return NextResponse.json({ error: "Publicação não encontrada." }, { status: 404 });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Entre novamente." }, { status: 401 });
  if (await isUserBlocked(user.id)) return NextResponse.json({ error: "Acesso bloqueado. Fale com o suporte." }, { status: 403 });

  // RLS: só devolve a publicação se o usuário for membro do escritório
  const { data: pub } = await supabase.from("publications")
    .select("id, office_id, hash, numero_processo, data_disponibilizacao").eq("id", id).maybeSingle();
  if (!pub) return NextResponse.json({ error: "Publicação não encontrada." }, { status: 404 });
  // P1-2: ser membro não basta; a função precisa permitir ver publicações.
  if (!(await can({ supabase, office: { id: String(pub.office_id) }, user }, "pub.ver"))) {
    return NextResponse.json({ error: "Sua função não permite ver publicações. Peça acesso a um(a) sócio(a)." }, { status: 403 });
  }

  const hash = String(pub.hash ?? "");
  if (!HASH_RE.test(hash)) return NextResponse.json({ error: "Esta publicação não tem certidão no DJEN." }, { status: 404 });

  if (!(await rateLimit("certidao", 40, 60))) {
    return NextResponse.json({ error: "Muitas certidões em pouco tempo. Tente de novo em 1 minuto." }, { status: 429 });
  }

  const nome = `certidao-djen-${String(pub.numero_processo ?? pub.id).replace(/[^\w-]/g, "")}-${String(pub.data_disponibilizacao ?? "").slice(0, 10)}.pdf`;
  const path = `${hash}.pdf`;
  const admin = createAdminClient();

  // 1) Cópia guardada
  try {
    const { data: blob } = await admin.storage.from(BUCKET).download(path);
    if (blob && blob.size > 0) return pdf(await blob.arrayBuffer(), nome, "copia");
  } catch { /* sem cópia: segue para o DJEN */ }

  // 2) DJEN
  try {
    const res = await fetch(certidaoUrl(hash), {
      headers: { Accept: "application/pdf", "User-Agent": "Advogando/1.0 (+certidao de publicacao)" },
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const tipo = res.headers.get("content-type") ?? "";
    if (res.ok && /pdf/i.test(tipo)) {
      const ab = await res.arrayBuffer();
      const head = new Uint8Array(ab, 0, Math.min(4, ab.byteLength));
      const ehPdf = head.length === 4 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46; // %PDF
      if (ehPdf && ab.byteLength <= MAX_BYTES) {
        try {
          await admin.storage.from(BUCKET).upload(path, ab, { contentType: "application/pdf", upsert: true });
        } catch { /* guardar a cópia é melhor esforço */ }
        return pdf(ab, nome, "djen");
      }
    }
  } catch { /* cai no redirecionamento */ }

  // 3) Link oficial
  return NextResponse.redirect(certidaoUrl(hash), 302);
}

function pdf(body: ArrayBuffer, nome: string, origem: "copia" | "djen") {
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${nome}"`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "X-Certidao-Origem": origem,
    },
  });
}
