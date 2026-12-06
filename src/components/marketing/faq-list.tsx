import { Plus } from "lucide-react";
import { JsonLd } from "@/components/json-ld";

export function FaqList({ items, withSchema = true }: { items: { q: string; a: string }[]; withSchema?: boolean }) {
  return (
    <div className="divide-y divide-line border-y border-line">
      {withSchema && (
        <JsonLd data={{
          "@context": "https://schema.org", "@type": "FAQPage",
          mainEntity: items.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
        }} />
      )}
      {items.map((f) => (
        <details key={f.q} className="group py-4">
          <summary className="flex cursor-pointer list-none items-start justify-between gap-4 rounded-sm py-1 font-display text-[1.0625rem] leading-[1.5rem] font-semibold text-ink transition-quick hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
            {f.q}
            <span aria-hidden className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border border-line bg-sheet text-ink-2 transition-transform duration-200 group-open:rotate-45 group-open:border-brand-100 group-open:bg-brand-50 group-open:text-brand-700"><Plus className="size-3.5" /></span>
          </summary>
          <p className="mt-2 max-w-[64ch] pb-2 pr-10 text-[0.9375rem] leading-[1.5rem] text-ink-2">{f.a}</p>
        </details>
      ))}
    </div>
  );
}
