import { NextResponse, type NextRequest } from "next/server";
import { requireOffice } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/**
 * Baixa/abre um documento do processo: confere (pela RLS e pelo escritório) que o documento é deste
 * processo e redireciona para uma URL assinada de 60 segundos.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const doc = req.nextUrl.searchParams.get("doc") ?? "";
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(id) || !uuid.test(doc)) return new NextResponse("Documento não encontrado.", { status: 404 });
  const { supabase, office } = await requireOffice();
  const { data: d } = await supabase.from("process_documents").select("path, name")
    .eq("id", doc).eq("process_id", id).eq("office_id", office.id).maybeSingle();
  if (!d || !String(d.path).startsWith(`${office.id}/${id}/`)) return new NextResponse("Documento não encontrado.", { status: 404 });
  const baixar = req.nextUrl.searchParams.get("baixar") === "1";
  const { data, error } = await createAdminClient().storage.from("processos-documentos")
    .createSignedUrl(String(d.path), 60, baixar ? { download: String(d.name) } : undefined);
  if (error || !data?.signedUrl) return new NextResponse("Não foi possível abrir o documento.", { status: 500 });
  return NextResponse.redirect(data.signedUrl, { status: 303, headers: { "Cache-Control": "no-store" } });
}
