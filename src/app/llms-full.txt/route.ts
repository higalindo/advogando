import { abs } from "@/lib/site";
import { getAllPosts } from "@/lib/blog";
import { GET as llms } from "../llms.txt/route";

export const dynamic = "force-static";

/** llms-full.txt — o llms.txt + resumo e perguntas de cada artigo do blog (referenciado no robots.txt). */
export async function GET() {
  const base = await llms().text();
  const posts = getAllPosts().map((p) => [
    `### ${p.title}`,
    `${abs(`/blog/${p.slug}`)} — ${p.description}`,
    ...p.summary.map((s) => `- ${s}`),
    ...p.faq.map((f) => `- **${f.q}** ${f.a}`),
  ].join("\n")).join("\n\n");
  return new Response(`${base}\n## Artigos (resumo)\n\n${posts}\n`, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
