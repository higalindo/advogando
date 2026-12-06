import { ImageResponse } from "next/og";

/** Ícone do app gerado em código (sem arquivos binários no repositório). */
export function iconResponse(size: number, maskable = false) {
  const pad = maskable ? size * 0.18 : 0;
  return new ImageResponse(
    (
      <div style={{ width: size, height: size, display: "flex", alignItems: "center", justifyContent: "center", background: "#0a0a0a" }}>
        <div
          style={{
            width: size - pad * 2, height: size - pad * 2, borderRadius: maskable ? 0 : size * 0.22,
            background: "linear-gradient(135deg,#0e9f8e,#0a0a0a)", display: "flex", alignItems: "center", justifyContent: "center",
            color: "white", fontSize: (size - pad * 2) * 0.62, fontWeight: 800, fontFamily: "Georgia, serif",
          }}
        >
          A
        </div>
      </div>
    ),
    { width: size, height: size },
  );
}
