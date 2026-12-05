import "server-only";
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { marked } from "marked";
import { SITE } from "@/lib/site";

export type Post = {
  slug: string;
  title: string;
  /** Título curto para <title> e redes (≤ 60 caracteres com o sufixo do site). Cai no title se ausente. */
  seoTitle: string;
  description: string;
  date: string;
  updated?: string;
  category: string;
  categorySlug: string;
  tags: { label: string; slug: string }[];
  author: Author;
  order: number;              // desempate na listagem (menor aparece antes)
  keywords: string[];
  readingMinutes: number;
  wordCount: number;
  summary: string[];          // "Em resumo" (featured snippet / IA)
  faq: { q: string; a: string }[];
  sources: { label: string; url: string }[];
  related: string[];          // slugs indicados no front matter (aparecem primeiro em "Leia também")
  toc: { id: string; text: string }[];
  html: string;
};

export type Author = {
  slug: string;
  name: string;
  role: string;
  /** Bio curta (cartão no fim do artigo e meta description da página do autor). */
  short: string;
  /** Parágrafos da página /blog/autor/<slug>. */
  bio: string[];
  /** Como os textos são feitos (página do autor). Sem credenciais inventadas. */
  method: string[];
};

/**
 * Autores do blog. Não há autor pessoa física com registro na OAB, por isso os textos
 * são assinados pela equipe editorial. Nunca acrescente número de OAB ou título que não exista.
 */
export const AUTHORS: Record<string, Author> = {
  "equipe-advogando": {
    slug: "equipe-advogando",
    name: `Equipe ${SITE.name}`,
    role: "Equipe editorial",
    short: `Guias sobre prazos processuais e DJEN escritos pela equipe do ${SITE.name}, com base na lei e em fontes oficiais.`,
    bio: [
      `A Equipe ${SITE.name} é o grupo que constrói o software e escreve este blog. Trabalhamos todos os dias com o texto das publicações do DJEN e com as regras de contagem de prazo que o sistema aplica, e é desse trabalho que saem os guias.`,
      "Escrevemos para advogados que querem conferir uma regra rapidamente: qual artigo se aplica, como contar, onde estão as exceções e o que costuma dar errado na prática.",
    ],
    method: [
      "Cada afirmação jurídica cita o artigo de lei, a resolução ou o precedente de onde vem, com link para a fonte oficial (Planalto, CNJ, STJ, STF ou TST) no fim do texto.",
      "Quando um ponto é controvertido ou depende do tribunal, dizemos isso no texto em vez de escolher um lado.",
      "Os exemplos usam datas fictícias e são conferidos com a mesma regra de contagem da calculadora do site.",
      "Revisamos os artigos quando a lei ou a jurisprudência muda, e a data de atualização aparece no topo de cada texto.",
      "Os textos são informativos e não substituem a análise do caso concreto por um advogado.",
    ],
  },
};
export const DEFAULT_AUTHOR = "equipe-advogando";

const DIR = path.join(process.cwd(), "content", "blog");

/** "Justiça do Trabalho" → "justica-do-trabalho" */
export const slugify = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const stripTags = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").trim();

/** Dá id aos h2/h3 (âncoras e sumário) e marca links externos. */
function enhanceHtml(html: string) {
  const used = new Set<string>();
  const toc: { id: string; text: string }[] = [];
  const out = html
    .replace(/<(h2|h3)>([\s\S]*?)<\/\1>/g, (_m, tag: string, inner: string) => {
      const text = stripTags(inner);
      let id = slugify(text).slice(0, 60) || "secao";
      while (used.has(id)) id += "-2";
      used.add(id);
      if (tag === "h2") toc.push({ id, text });
      return `<${tag} id="${id}">${inner}</${tag}>`;
    })
    .replace(/<a href="(https?:\/\/[^"]+)"/g, '<a href="$1" rel="noopener" target="_blank"');
  return { html: out, toc };
}

function load(file: string): Post {
  const raw = fs.readFileSync(path.join(DIR, file), "utf8");
  const { data, content } = matter(raw);
  const words = content.split(/\s+/).filter(Boolean).length;
  const category: string = data.category ?? "Guias";
  const { html, toc } = enhanceHtml(marked.parse(content, { async: false }) as string);
  const tags: string[] = data.tags ?? [];
  return {
    slug: file.replace(/\.md$/, ""),
    title: data.title,
    seoTitle: data.seoTitle ?? data.title,
    description: data.description,
    date: data.date,
    updated: data.updated,
    category,
    categorySlug: slugify(category),
    tags: tags.map((t) => ({ label: t, slug: slugify(t) })),
    author: AUTHORS[data.author ?? DEFAULT_AUTHOR] ?? AUTHORS[DEFAULT_AUTHOR],
    order: typeof data.order === "number" ? data.order : 99,
    keywords: data.keywords ?? [],
    readingMinutes: Math.max(2, Math.round(words / 200)),
    wordCount: words,
    summary: data.summary ?? [],
    faq: data.faq ?? [],
    sources: data.sources ?? [],
    related: data.related ?? [],
    toc,
    html,
  };
}

let cache: Post[] | null = null;

export function getAllPosts(): Post[] {
  if (cache && process.env.NODE_ENV === "production") return cache;
  if (!fs.existsSync(DIR)) return [];
  // Hoje em Brasília (AAAA-MM-DD). Post com data futura fica fora do site, do sitemap e do RSS:
  // data no futuro é informação falsa para o leitor e sinal ruim para buscadores.
  const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  cache = fs.readdirSync(DIR).filter((f) => f.endsWith(".md")).map(load)
    .filter((p) => p.date <= hoje)
    // Mais recente primeiro; empate de data → "order" do front matter, depois título (ordem estável entre builds)
    .sort((a, b) => (b.updated ?? b.date).localeCompare(a.updated ?? a.date) || a.order - b.order || a.title.localeCompare(b.title, "pt-BR"));
  return cache;
}

export function getPost(slug: string): Post | null {
  if (!/^[a-z0-9-]+$/.test(slug)) return null;
  return getAllPosts().find((p) => p.slug === slug) ?? null;
}

/** Data de referência do post (atualização, senão publicação). */
export const postModified = (p: Post) => p.updated ?? p.date;

/** "Leia também": primeiro os indicados no front matter, depois por tags e categoria em comum. */
export function getRelated(p: Post, n = 3): Post[] {
  const all = getAllPosts().filter((x) => x.slug !== p.slug);
  const tagSet = new Set(p.tags.map((t) => t.slug));
  const score = (x: Post) => {
    const fixed = p.related.indexOf(x.slug);
    if (fixed >= 0) return 1000 - fixed;
    return x.tags.filter((t) => tagSet.has(t.slug)).length * 2 + (x.categorySlug === p.categorySlug ? 3 : 0);
  };
  return all.map((x) => ({ x, s: score(x) })).sort((a, b) => b.s - a.s).slice(0, n).map((r) => r.x);
}

export type Taxon = { slug: string; label: string; posts: Post[]; lastModified: string };

function group(key: (p: Post) => { slug: string; label: string }[]): Taxon[] {
  const map = new Map<string, Taxon>();
  for (const p of getAllPosts()) {
    for (const k of key(p)) {
      const t = map.get(k.slug) ?? { slug: k.slug, label: k.label, posts: [], lastModified: "1970-01-01" };
      t.posts.push(p);
      if (postModified(p) > t.lastModified) t.lastModified = postModified(p);
      map.set(k.slug, t);
    }
  }
  return [...map.values()].sort((a, b) => b.posts.length - a.posts.length || a.label.localeCompare(b.label, "pt-BR"));
}

export const getCategories = () => group((p) => [{ slug: p.categorySlug, label: p.category }]);
export const getTags = () => group((p) => p.tags);

/** Tags com poucos artigos viram página fina: ficam fora do índice e do sitemap. */
export const TAG_MIN_POSTS = 2;

/** Textos de apresentação das categorias (h1/lead e meta description). */
export const CATEGORY_INFO: Record<string, { title: string; description: string; lead: string }> = {
  djen: {
    title: "DJEN e intimações eletrônicas",
    description: "Guias sobre o DJEN: Resolução CNJ 455, disponibilização e publicação, portal x diário, certidão, OAB suplementar e homônimos.",
    lead: "Como o Diário de Justiça Eletrônico Nacional funciona, de onde vem a intimação e qual data conta para o prazo.",
  },
  prazos: {
    title: "Prazos processuais: contagem e exceções",
    description: "Contagem de prazos no CPC, CLT, CPP e Juizados: dias úteis, dias corridos, prazo em dobro, feriados, recesso e prazos recursais.",
    lead: "Regras de contagem rito por rito, com o artigo de lei, exemplos com datas e as armadilhas mais comuns.",
  },
  gestao: {
    title: "Gestão de escritório de advocacia",
    description: "Rotina de controle de prazos, conferência dupla, meta interna e como escolher um software jurídico para o escritório.",
    lead: "Processos internos que evitam perder prazo e tiram trabalho repetitivo da equipe.",
  },
};
