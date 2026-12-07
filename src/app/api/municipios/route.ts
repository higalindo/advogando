import { NextResponse } from "next/server";
import { IBGE_REVALIDATE_S, municipiosIbge, ufValida } from "@/lib/ibge";

export const runtime = "nodejs";
export const preferredRegion = "gru1";

/**
 * Municípios da UF (lista oficial do IBGE), para o autocompletar da cidade no cadastro.
 * GET /api/municipios?uf=SP → { uf, municipios: string[] }. Dado público: sem login, com cache longo
 * (30 dias no cache de dados do Next e no CDN). IBGE fora do ar → 503 (a tela usa a lista embutida do app).
 */
export async function GET(req: Request) {
  const uf = (new URL(req.url).searchParams.get("uf") ?? "").trim().toUpperCase();
  if (!ufValida(uf)) return NextResponse.json({ error: "UF inválida." }, { status: 400 });
  const municipios = await municipiosIbge(uf);
  if (!municipios) {
    return NextResponse.json({ error: "Lista do IBGE indisponível agora." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json({ uf, municipios }, {
    headers: { "Cache-Control": `public, max-age=86400, s-maxage=${IBGE_REVALIDATE_S}, stale-while-revalidate=86400` },
  });
}
