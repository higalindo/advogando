import { ImageResponse } from "next/og";
import { SITE } from "@/lib/site";

export const alt = `${SITE.name}: publicações do DJEN resumidas e prazos contados`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Imagem de compartilhamento (WhatsApp, LinkedIn, Facebook) gerada no build. */
export default function OG() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72, background: "#0b1b33", color: "#f6f4ef", fontFamily: "serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 40 }}>
          <div style={{ width: 56, height: 56, borderRadius: 14, background: "#0e9f8e", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 34, color: "#fff" }}>{SITE.name.charAt(0).toUpperCase()}</div>
          {SITE.name}
        </div>
        <div style={{ display: "flex", flexDirection: "column", fontSize: 76, lineHeight: 1.05 }}>
          <span>Cada intimação lida.</span>
          <span style={{ color: "#5fd3c4" }}>Cada prazo contado.</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 28, opacity: 0.85, fontFamily: "sans-serif" }}>
          <span>DJEN pela OAB · resumo com IA · prazo explicado</span>
          <span>7 dias grátis, sem cartão</span>
        </div>
      </div>
    ),
    size,
  );
}
