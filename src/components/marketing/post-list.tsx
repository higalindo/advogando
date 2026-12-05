import Link from "next/link";
import type { Post } from "@/lib/blog";

const fmt = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });

/** Lista de artigos do blog (índice, categorias, tags e autor). Título do artigo em h2. */
export function PostList({ posts, headingLevel = "h2" }: { posts: Post[]; headingLevel?: "h2" | "h3" }) {
  const H = headingLevel;
  return (
    <ul className="mt-10 divide-y divide-line border-y border-line">
      {posts.map((p) => (
        <li key={p.slug}>
          <article className="group relative grid gap-2 py-7 sm:grid-cols-[9.5rem_1fr] sm:gap-8">
            <p className="text-caption text-muted sm:pt-1.5">
              <time dateTime={p.date} className="mono">{fmt(p.date)}</time>
            </p>
            <div>
              <p className="eyebrow">{p.category} · <span className="mono normal-case tracking-normal">{p.readingMinutes} min</span></p>
              <H className="mt-2 text-heading text-ink">
                <Link href={`/blog/${p.slug}`} className="rounded-sm after:absolute after:inset-0 group-hover:underline group-hover:underline-offset-4">{p.title}</Link>
              </H>
              <p className="mt-2 max-w-[65ch] text-body text-ink-2">{p.description}</p>
            </div>
          </article>
        </li>
      ))}
    </ul>
  );
}
