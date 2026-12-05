import type { Metadata } from "next";
import Link from "next/link";
import { FaqList } from "@/components/marketing/faq-list";
import { JsonLd } from "@/components/json-ld";
import { FAQ, FAQ_COBRANCA } from "@/lib/faq";
import { SITE } from "@/lib/site";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Perguntas frequentes",
  description: `Tire suas dúvidas sobre o ${SITE.name}: teste grátis, DJEN, contagem de prazos, lembretes, IA, planos, pagamento e segurança dos dados.`,
  path: "/perguntas-frequentes",
});

export default function FaqPage() {
  // Uma única marcação FAQPage por página (sem duplicar perguntas)
  const all = [...FAQ, ...FAQ_COBRANCA.filter((c) => !FAQ.some((f) => f.q === c.q))];
  return (
    <div className="mx-auto max-w-3xl px-4 py-16">
      <h1 className="font-display text-5xl">Perguntas frequentes</h1>
      <p className="mt-4 text-lg text-ink-2">Não achou sua dúvida? Use o chat no canto da tela ou escreva para <a href={`mailto:${SITE.email}`} className="font-semibold text-brand-700 underline">{SITE.email}</a>.</p>
      <h2 className="mb-4 mt-10 font-display text-3xl">Produto</h2>
      <FaqList items={FAQ} withSchema={false} />
      <h2 className="mb-4 mt-12 font-display text-3xl">Cobrança</h2>
      <FaqList items={FAQ_COBRANCA} withSchema={false} />
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "FAQPage",
        mainEntity: all.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
      }} />
      <div className="mt-10 text-center"><Link href="/comecar" className="btn-primary px-6 py-3">Testar 7 dias grátis, sem cartão</Link></div>
    </div>
  );
}
