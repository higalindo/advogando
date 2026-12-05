import { getAllPosts, postModified } from "@/lib/blog";
import { SITE, abs } from "@/lib/site";

export const dynamic = "force-static";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** CDATA não pode conter "]]>". */
const cdata = (s: string) => `<![CDATA[${s.replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
/** Links relativos do artigo viram absolutos (leitores de RSS não conhecem o domínio). */
const absolutize = (html: string) => html.replace(/(href|src)="\/(?!\/)/g, `$1="${SITE.url}/`);
const rfc822 = (d: string) => new Date(`${d}T12:00:00-03:00`).toUTCString();

/** RSS 2.0 completo: conteúdo integral, autor, categorias, data de atualização e link "self". */
export function GET() {
  const posts = getAllPosts();
  const last = posts.reduce((m, p) => (postModified(p) > m ? postModified(p) : m), "1970-01-01");
  const items = posts.map((p) => {
    const url = abs(`/blog/${p.slug}`);
    const cats = [p.category, ...p.tags.map((t) => t.label)].map((c) => `<category>${esc(c)}</category>`).join("");
    return `<item><title>${esc(p.title)}</title><link>${url}</link><guid isPermaLink="true">${url}</guid><pubDate>${rfc822(p.date)}</pubDate>`
      + `<dc:creator>${esc(p.author.name)}</dc:creator>${cats}<description>${esc(p.description)}</description>`
      + `<content:encoded>${cdata(absolutize(p.html))}</content:encoded></item>`;
  }).join("");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>`
    + `<title>${esc(`Blog do ${SITE.name}`)}</title><link>${abs("/blog")}</link>`
    + `<atom:link href="${abs("/blog/feed.xml")}" rel="self" type="application/rss+xml"/>`
    + `<description>${esc("Guias sobre prazos processuais, DJEN, intimações eletrônicas e rotina de escritório de advocacia.")}</description>`
    + `<language>pt-BR</language><copyright>${esc(`© ${new Date(`${last}T12:00:00Z`).getUTCFullYear()} ${SITE.name}`)}</copyright>`
    + `<lastBuildDate>${rfc822(last)}</lastBuildDate><ttl>720</ttl>`
    + `<image><url>${abs("/icon-512.png")}</url><title>${esc(`Blog do ${SITE.name}`)}</title><link>${abs("/blog")}</link></image>`
    + `${items}</channel></rss>`;
  return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
