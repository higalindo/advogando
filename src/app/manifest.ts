import type { MetadataRoute } from "next";
import { SITE } from "@/lib/site";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE.name,
    short_name: SITE.name,
    description: "Suas publicações do DJEN lidas e seus prazos contados.",
    // id continua o antigo: mudar o id faria o aparelho tratar como outro app instalado.
    id: "/app/hoje",
    start_url: "/hoje?source=pwa",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#18191a",
    theme_color: "#18191a",
    lang: "pt-BR",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Hoje", url: "/hoje" },
      { name: "Publicações", url: "/publicacoes" },
      { name: "Agenda", url: "/agenda" },
    ],
  };
}
