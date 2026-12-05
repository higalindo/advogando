import type { MetadataRoute } from "next";
import { abs } from "@/lib/site";
import { SITE_UPDATED } from "@/lib/seo";
import { getAllPosts } from "@/lib/blog";
import { LANDINGS } from "@/lib/landings";

export default function sitemap(): MetadataRoute.Sitemap {
  // Data fixa da última revisão do conteúdo (não muda a cada build)
  const updated = new Date(`${SITE_UPDATED}T12:00:00-03:00`);
  const posts = getAllPosts();
  const lastPost = posts.reduce((max, p) => ((p.updated ?? p.date) > max ? (p.updated ?? p.date) : max), SITE_UPDATED);
  const fixed: MetadataRoute.Sitemap = [
    { url: abs("/"), lastModified: updated, changeFrequency: "weekly", priority: 1 },
    { url: abs("/planos"), lastModified: updated, changeFrequency: "monthly", priority: 0.9 },
    { url: abs("/calculadora-de-prazo-processual"), lastModified: updated, changeFrequency: "monthly", priority: 0.9 },
    { url: abs("/seguranca"), lastModified: updated, changeFrequency: "monthly", priority: 0.7 },
    { url: abs("/blog"), lastModified: new Date(`${lastPost}T12:00:00-03:00`), changeFrequency: "weekly", priority: 0.8 },
    { url: abs("/perguntas-frequentes"), lastModified: updated, changeFrequency: "monthly", priority: 0.7 },
    { url: abs("/comecar"), lastModified: updated, changeFrequency: "monthly", priority: 0.7 },
    { url: abs("/termos"), lastModified: updated, changeFrequency: "yearly", priority: 0.2 },
    { url: abs("/privacidade"), lastModified: updated, changeFrequency: "yearly", priority: 0.2 },
  ];
  const landings = LANDINGS.map((l) => ({ url: abs(`/${l.slug}`), lastModified: updated, changeFrequency: "monthly" as const, priority: 0.8 }));
  const postUrls = posts.map((p) => ({ url: abs(`/blog/${p.slug}`), lastModified: new Date(`${p.updated ?? p.date}T12:00:00-03:00`), changeFrequency: "monthly" as const, priority: 0.7 }));
  return [...fixed, ...landings, ...postUrls];
}
