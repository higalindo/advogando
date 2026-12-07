import Link from "next/link";
import type { Post } from "@/lib/blog";

const fmt = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });

/** Lista de artigos do blog (índice, categorias, tags e autor). Título do artigo em h2. */
export function PostList({ posts, headingLevel = "h2" }: { posts: Post[]; headingLevel?: "h2" | "h3" }) {
  const H = headingLevel;
  return (
    <ul className="revela-grupo mt-10 divide-y divide-line border-y border-line">
      {posts.map((p) => (
        <li key={p.slug}>
          <article className="group relative grid gap-2 py-9 sm:grid-cols-[10rem_1fr] sm:gap-10">
            <p className="text-caption text-muted sm:pt-1.5">
              <time dateTime={p.date} className="mono">{fmt(p.date)}</time>
            </p>
            <div>
              <p className="text-overline text-brand-700">{p.category} · <span className="mono normal-case tracking-normal">{p.readingMinutes} min</span></p>
              <H className="mt-3 font-display text-[1.5rem] leading-[1.875rem] font-semibold tracking-[-0.01em] text-ink">
                <Link href={`/blog/${p.slug}`} className="rounded-sm decoration-brand transition-colors duration-200 after:absolute after:inset-0 group-hover:text-brand-700 group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4">{p.title}</Link>
              </H>
              <p className="mt-3 max-w-[62ch] text-[0.9375rem] leading-6 text-ink-2">{p.description}</p>
            </div>
          </article>
        </li>
      ))}
    </ul>
  );
}
