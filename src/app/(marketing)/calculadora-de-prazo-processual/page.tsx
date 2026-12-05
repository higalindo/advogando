import type { Metadata } from "next";
import { Calculadora } from "./calculadora";
import { FaqList } from "@/components/marketing/faq-list";
import { JsonLd } from "@/components/json-ld";
import { SITE, abs } from "@/lib/site";
import { pageMeta } from "@/lib/seo";
import Link from "next/link";

export const metadata: Metadata = pageMeta({
  title: "Calculadora de prazo processual grátis (dias úteis e DJEN)",
  description: "Calcule o prazo processual a partir da data de disponibilização no DJEN: dias úteis, recesso de 20/12 a 20/01, feriados, prazo em dobro e penal. Grátis e com a conta explicada.",
  path: "/calculadora-de-prazo-processual",
});

const FAQ = [
  { q: "Como a calculadora conta o prazo?", a: "A partir da disponibilização no DJEN: a publicação é o 1º dia útil seguinte e o dia 1 é o dia útil depois da publicação. Depois conta os dias úteis, pulando fins de semana, feriados e a suspensão de 20/12 a 20/01." },
  { q: "Considera feriados?", a: "Sim: os nacionais e, se você marcar, os da Justiça Federal (Lei 5.010/66). Para anos fora da nossa tabela, os feriados nacionais são gerados por regra (datas fixas e as móveis pela Páscoa). Feriados estaduais, municipais e portarias do tribunal não entram; eles só podem prorrogar a data." },
  { q: "Serve para trabalhista e Juizado?", a: "Sim. CLT e Juizados Especiais também contam em dias úteis, com a mesma suspensão de fim de ano." },
  { q: "E prazo penal?", a: "Marque \"dias corridos\". A calculadora aplica a suspensão do art. 798-A do CPP (salvo réu preso) e prorroga o vencimento que cair sem expediente." },
  { q: "É grátis? Meus dados são enviados?", a: "É grátis e roda no seu navegador. Nada do que você digita é enviado." },
];

export default function CalculadoraPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-14">
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "WebApplication", name: "Calculadora de prazo processual", url: abs("/calculadora-de-prazo-processual"),
        applicationCategory: "UtilitiesApplication", operatingSystem: "Web", inLanguage: "pt-BR", isAccessibleForFree: true,
        offers: { "@type": "Offer", price: "0", priceCurrency: "BRL" }, provider: { "@type": "Organization", name: SITE.name, url: SITE.url },
      }} />
      <h1 className="font-display text-4xl sm:text-5xl">Calculadora de prazo processual</h1>
      <p className="mt-3 max-w-3xl text-lg text-ink-2">Informe a data de disponibilização no DJEN e o número de dias. A conta aparece passo a passo, com cada dia que ficou de fora.</p>
      <div className="mt-10"><Calculadora /></div>
      <p className="mt-4 text-xs text-muted">Ferramenta de apoio. Confira sempre o calendário do tribunal e o texto da intimação. Quer entender cada regra? Leia o guia <Link href="/blog/como-contar-prazo-processual-em-dias-uteis" className="font-semibold text-brand-700 underline">como contar prazo processual em dias úteis</Link>.</p>
      <section className="mx-auto mt-16 max-w-3xl">
        <h2 className="mb-6 font-display text-3xl">Perguntas sobre a calculadora</h2>
        <FaqList items={FAQ} />
      </section>
    </div>
  );
}
