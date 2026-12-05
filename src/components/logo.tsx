import Link from "next/link";
import { SITE } from "@/lib/site";

export function Logo({ href = "/", light = false }: { href?: string; light?: boolean }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2" aria-label={`${SITE.name}, início`}>
      <span className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-brand to-ink font-display text-lg text-white">A</span>
      <span className={`font-display text-2xl ${light ? "text-white" : "text-ink"}`}>{SITE.name.toLowerCase()}</span>
    </Link>
  );
}
