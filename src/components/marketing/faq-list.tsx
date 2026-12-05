import { Plus } from "lucide-react";
import { JsonLd } from "@/components/json-ld";

export function FaqList({ items, withSchema = true }: { items: { q: string; a: string }[]; withSchema?: boolean }) {
  return (
    <div className="divide-y divide-line rounded-2xl border border-line bg-sheet">
      {withSchema && (
        <JsonLd data={{
          "@context": "https://schema.org", "@type": "FAQPage",
          mainEntity: items.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
        }} />
      )}
      {items.map((f) => (
        <details key={f.q} className="group px-5 py-4 sm:px-6">
          <summary className="flex cursor-pointer list-none items-start justify-between gap-4 rounded-sm py-1 text-[0.9375rem] font-semibold leading-snug text-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
            {f.q}
            <Plus aria-hidden className="mt-0.5 size-4 shrink-0 text-muted transition-transform group-open:rotate-45" />
          </summary>
          <p className="mt-2 max-w-[68ch] pb-1 text-body text-ink-2">{f.a}</p>
        </details>
      ))}
    </div>
  );
}
