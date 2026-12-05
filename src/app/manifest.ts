import type { MetadataRoute } from "next";
import { SITE } from "@/lib/site";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE.name,
    short_name: SITE.name,
    description: "Suas publicações do DJEN lidas e seus prazos contados.",
    id: "/app/hoje",
    start_url: "/app/hoje?source=pwa",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0a1426",
    theme_color: "#0b1b33",
    lang: "pt-BR",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Hoje", url: "/app/hoje" },
      { name: "Publicações", url: "/app/publicacoes" },
      { name: "Agenda", url: "/app/agenda" },
    ],
  };
}
