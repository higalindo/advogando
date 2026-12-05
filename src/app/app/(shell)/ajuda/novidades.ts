import "server-only";
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { marked } from "marked";

export type Novidade = { slug: string; title: string; date: string; tags: string[]; html: string };

const DIR = path.join(process.cwd(), "content", "novidades");

function isoDate(v: unknown): string {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  const s = String(v ?? "");
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : "";
}

let cache: Novidade[] | null = null;

/** Novidades do produto (content/novidades/*.md), da mais recente para a mais antiga. Conteúdo do próprio repositório. */
export function getNovidades(limit = 6): Novidade[] {
  if (!cache) {
    try {
      cache = fs.readdirSync(DIR)
        .filter((f) => f.endsWith(".md"))
        .map((f) => {
          const { data, content } = matter(fs.readFileSync(path.join(DIR, f), "utf8"));
          return {
            slug: f.replace(/\.md$/, ""),
            title: String(data.title ?? f),
            date: isoDate(data.date),
            tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
            html: marked.parse(content, { async: false }) as string,
          };
        })
        .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title, "pt-BR"));
    } catch {
      return [];
    }
  }
  return (cache ?? []).slice(0, limit);
}
