import type { MetadataRoute } from "next";
import { abs } from "@/lib/site";
import { SITE_UPDATED } from "@/lib/seo";
import { AUTHORS, TAG_MIN_POSTS, getAllPosts, getCategories, getTags, postModified } from "@/lib/blog";
import { LANDINGS } from "@/lib/landings";

const at = (d: string) => new Date(`${d}T12:00:00-03:00`);

/**
 * Todas as páginas públicas indexáveis. Datas vêm do front matter dos artigos (updated ?? date)
 * ou de SITE_UPDATED para as páginas fixas (não mudam a cada build).
 * Fora daqui de propósito: /entrar e /comecar (moram no host do painel), /app, /admin, /auth, /convite, tags com menos de TAG_MIN_POSTS artigos.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const posts = getAllPosts();
  const lastPost = posts.reduce((max, p) => (postModified(p) > max ? postModified(p) : max), SITE_UPDATED);
  const site = at(SITE_UPDATED);
  const fixed: MetadataRoute.Sitemap = [
    { url: abs("/"), lastModified: at(lastPost > SITE_UPDATED ? lastPost : SITE_UPDATED), changeFrequency: "weekly", priority: 1 },
    { url: abs("/planos"), lastModified: site, changeFrequency: "monthly", priority: 0.9 },
    { url: abs("/calculadora-de-prazo-processual"), lastModified: site, changeFrequency: "monthly", priority: 0.9 },
    { url: abs("/demonstracao"), lastModified: site, changeFrequency: "monthly", priority: 0.9 },
    { url: abs("/blog"), lastModified: at(lastPost), changeFrequency: "weekly", priority: 0.8 },
    { url: abs("/seguranca"), lastModified: site, changeFrequency: "monthly", priority: 0.6 },
    { url: abs("/extensao"), lastModified: site, changeFrequency: "monthly", priority: 0.6 },
    { url: abs("/perguntas-frequentes"), lastModified: site, changeFrequency: "monthly", priority: 0.7 },
    { url: abs("/termos"), lastModified: site, changeFrequency: "yearly", priority: 0.2 },
    { url: abs("/privacidade"), lastModified: site, changeFrequency: "yearly", priority: 0.2 },
  ];
  const landings = LANDINGS.map((l) => ({ url: abs(`/${l.slug}`), lastModified: site, changeFrequency: "monthly" as const, priority: 0.8 }));
  const postUrls = posts.map((p) => ({ url: abs(`/blog/${p.slug}`), lastModified: at(postModified(p)), changeFrequency: "monthly" as const, priority: 0.7 }));
  const categories = getCategories().map((c) => ({ url: abs(`/blog/categoria/${c.slug}`), lastModified: at(c.lastModified), changeFrequency: "weekly" as const, priority: 0.5 }));
  const tags = getTags().filter((t) => t.posts.length >= TAG_MIN_POSTS)
    .map((t) => ({ url: abs(`/blog/tag/${t.slug}`), lastModified: at(t.lastModified), changeFrequency: "monthly" as const, priority: 0.3 }));
  const authors = Object.keys(AUTHORS).map((slug) => {
    const own = posts.filter((p) => p.author.slug === slug);
    const last = own.reduce((m, p) => (postModified(p) > m ? postModified(p) : m), SITE_UPDATED);
    return { url: abs(`/blog/autor/${slug}`), lastModified: at(last), changeFrequency: "monthly" as const, priority: 0.3 };
  });
  return [...fixed, ...landings, ...postUrls, ...categories, ...tags, ...authors];
}
