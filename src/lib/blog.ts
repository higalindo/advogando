import "server-only";
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { marked } from "marked";

export type Post = {
  slug: string;
  title: string;
  description: string;
  date: string;
  updated?: string;
  category: string;
  order: number;              // desempate na listagem (menor aparece antes)
  keywords: string[];
  readingMinutes: number;
  summary: string[];          // "Em resumo" (featured snippet / IA)
  faq: { q: string; a: string }[];
  sources: { label: string; url: string }[];
  html: string;
};

const DIR = path.join(process.cwd(), "content", "blog");

function load(file: string): Post {
  const raw = fs.readFileSync(path.join(DIR, file), "utf8");
  const { data, content } = matter(raw);
  const words = content.split(/\s+/).length;
  return {
    slug: file.replace(/\.md$/, ""),
    title: data.title,
    description: data.description,
    date: data.date,
    updated: data.updated,
    category: data.category ?? "Guias",
    order: typeof data.order === "number" ? data.order : 99,
    keywords: data.keywords ?? [],
    readingMinutes: Math.max(2, Math.round(words / 200)),
    summary: data.summary ?? [],
    faq: data.faq ?? [],
    sources: data.sources ?? [],
    html: marked.parse(content, { async: false }) as string,
  };
}

export function getAllPosts(): Post[] {
  if (!fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR).filter((f) => f.endsWith(".md")).map(load)
    // Mais recente primeiro; empate de data → "order" do front matter, depois título (ordem estável entre builds)
    .sort((a, b) => (b.updated ?? b.date).localeCompare(a.updated ?? a.date) || a.order - b.order || a.title.localeCompare(b.title, "pt-BR"));
}

export function getPost(slug: string): Post | null {
  if (!/^[a-z0-9-]+$/.test(slug)) return null;
  const file = `${slug}.md`;
  return fs.existsSync(path.join(DIR, file)) ? load(file) : null;
}
