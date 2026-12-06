import { ImageResponse } from "next/og";
import { getAllPosts, getPost } from "@/lib/blog";
import { SITE } from "@/lib/site";

/**
 * Imagem de compartilhamento de cada artigo (/blog/<slug>/og), gerada no build.
 * Usa a fonte embutida do next/og: nada é baixado da internet durante o build.
 */
export const dynamic = "force-static";
export const dynamicParams = false;
export function generateStaticParams() { return getAllPosts().map((p) => ({ slug: p.slug })); }

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const p = getPost((await params).slug);
  if (!p) return new Response("Não encontrado", { status: 404 });
  const size = p.title.length > 70 ? 54 : p.title.length > 45 ? 62 : 72;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72, background: "#0a0a0a", color: "#f7f4ee" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 30 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div style={{ width: 48, height: 48, borderRadius: 12, background: "#0e9f8e", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28, color: "#fff" }}>{SITE.name.charAt(0).toUpperCase()}</div>
            <span>{SITE.name}</span>
          </div>
          <span style={{ fontSize: 24, color: "#7fe3d4", textTransform: "uppercase", letterSpacing: 2 }}>{p.category}</span>
        </div>
        <div style={{ display: "flex", fontSize: size, lineHeight: 1.12, fontWeight: 700, maxWidth: 1040 }}>{p.title}</div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 24, opacity: 0.8 }}>
          <span>Blog · guias sobre prazos e DJEN</span>
          <span>{p.readingMinutes} min de leitura</span>
        </div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
