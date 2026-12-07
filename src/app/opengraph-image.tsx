import { ImageResponse } from "next/og";
import { SITE } from "@/lib/site";

export const alt = `${SITE.name}: publicações do DJEN resumidas e prazos contados`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Fonte do nome da marca (a mesma do logo). Se o download falhar, a imagem sai com a fonte padrão. */
async function jakarta(peso: 500 | 700): Promise<ArrayBuffer | null> {
  try {
    const css = await (await fetch(`https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@${peso}`, { headers: { "user-agent": "Mozilla/4.0" } })).text();
    const url = css.match(/src: url\((https:[^)]+\.ttf)\)/)?.[1];
    if (!url) return null;
    const r = await fetch(url);
    return r.ok ? await r.arrayBuffer() : null;
  } catch {
    return null;
  }
}

/** Imagem de compartilhamento (WhatsApp, LinkedIn, Facebook): símbolo novo (A com o visto verde) sobre grafite. */
export default async function OG() {
  const [f500, f700] = await Promise.all([jakarta(500), jakarta(700)]);
  const fonts = [
    ...(f500 ? [{ name: "Jakarta", data: f500, weight: 500 as const, style: "normal" as const }] : []),
    ...(f700 ? [{ name: "Jakarta", data: f700, weight: 700 as const, style: "normal" as const }] : []),
  ];
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72, background: "#18191a", color: "#e4e6eb", fontFamily: "Jakarta, sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <svg width="72" height="72" viewBox="0 0 64 64">
            <rect width="64" height="64" rx="15" fill="#f7f4ee" />
            <path d="M18 52 L32 12 L39 32" stroke="#1c1e21" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M22 38 L30 46 L50 24" stroke="#3a9e86" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </svg>
          <span style={{ fontSize: 52, fontWeight: 700, letterSpacing: "-0.035em", color: "#f7f4ee" }}>{SITE.name.toLowerCase()}</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", fontSize: 80, fontWeight: 700, lineHeight: 1.05, letterSpacing: "-0.03em" }}>
          <span style={{ color: "#f7f4ee" }}>Cada intimação lida.</span>
          <span style={{ color: "#6cc2aa" }}>Cada prazo contado.</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 28, fontWeight: 500, color: "#b0b3b8" }}>
          <span>DJEN pela OAB · resumo com IA · prazo explicado</span>
          <span style={{ display: "flex", padding: "10px 22px", borderRadius: 999, background: "#3a9e86", color: "#0c1c18", fontWeight: 700 }}>7 dias grátis</span>
        </div>
      </div>
    ),
    { ...size, fonts },
  );
}
