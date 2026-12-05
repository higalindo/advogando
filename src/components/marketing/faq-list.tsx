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
        <details key={f.q} className="group p-5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
            {f.q}<span aria-hidden="true" className="text-xl leading-none text-muted transition group-open:rotate-45">+</span>
          </summary>
          <p className="mt-3 text-sm leading-6 text-ink-2">{f.a}</p>
        </details>
      ))}
    </div>
  );
}
