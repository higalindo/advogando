import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Calculadora } from "./calculadora";
import { FaqList } from "@/components/marketing/faq-list";
import { Breadcrumb, CtaBand, SectionHeader } from "@/components/marketing/section";
import { JsonLd } from "@/components/json-ld";
import { abs } from "@/lib/site";
import { ORG_ID, SITE_ID, breadcrumbLd, pageMeta } from "@/lib/seo";

const PATH = "/calculadora-de-prazo-processual";
const TITLE = "Calculadora de prazo processual grátis";
const DESCRIPTION = "Calcule o prazo pela disponibilização no DJEN: dias úteis, suspensão de 20/12 a 20/01, feriados, prazo em dobro e penal. Grátis, com a conta explicada.";

export const metadata: Metadata = pageMeta({ title: TITLE, description: DESCRIPTION, path: PATH });

const FAQ = [
  { q: "Como a calculadora conta o prazo?", a: "A partir da disponibilização no DJEN: a publicação é o 1º dia útil seguinte e o dia 1 é o dia útil depois da publicação. Depois conta os dias úteis, pulando fins de semana, feriados e a suspensão de 20/12 a 20/01." },
  { q: "Considera feriados?", a: "Sim: os nacionais e, se você marcar, os da Justiça Federal (Lei 5.010/66). Para anos fora da nossa tabela, os feriados nacionais são gerados por regra (datas fixas e as móveis pela Páscoa). Feriados estaduais, municipais e portarias do tribunal não entram; eles só podem prorrogar a data." },
  { q: "Serve para trabalhista e Juizado?", a: "Sim. CLT e Juizados Especiais também contam em dias úteis, com a mesma suspensão de fim de ano." },
  { q: "E prazo penal?", a: "Marque \"dias corridos\". A calculadora aplica a suspensão do art. 798-A do CPP (salvo réu preso) e prorroga o vencimento que cair sem expediente." },
  { q: "É grátis? Meus dados são enviados?", a: "É grátis e roda no seu navegador. Nada do que você digita é enviado." },
];

/** Passo a passo real de uso da calculadora (marcado como HowTo). */
const PASSOS = [
  { t: "Informe a data de disponibilização", d: "Copie da comunicação no DJEN a data em que o texto foi disponibilizado. Não use a data da publicação: a calculadora deduz a publicação sozinha." },
  { t: "Informe o prazo em dias", d: "Digite o número de dias que o ato concede ou use um atalho (5, 10, 15 dias). Se o prazo for em dobro, informe o prazo simples e marque a opção." },
  { t: "Escolha a contagem", d: "Dias úteis para processos regidos pelo CPC, CLT e Juizados; dias corridos para o processo penal. Marque Justiça Federal se o processo tramita lá." },
  { t: "Confira a conta dia a dia", d: "O resultado mostra a publicação, o dia 1, cada dia que ficou de fora com o motivo e a data final. Confira com o calendário do tribunal antes de protocolar." },
];

const GUIAS = [
  { href: "/blog/como-contar-prazo-processual-em-dias-uteis", t: "Como contar prazo processual em dias úteis" },
  { href: "/blog/prazos-recursais-no-cpc-tabela", t: "Prazos recursais no CPC: tabela com os recursos mais usados" },
  { href: "/blog/prazo-em-dobro-fazenda-mp-defensoria-litisconsortes", t: "Prazo em dobro: Fazenda, MP, Defensoria e litisconsortes" },
  { href: "/blog/feriado-local-como-comprovar-no-recurso", t: "Feriado local: como comprovar no recurso" },
  { href: "/blog/prazos-penais-em-dias-corridos-cpp-798", t: "Prazos penais em dias corridos (CPP, art. 798)" },
  { href: "/blog/disponibilizacao-x-publicacao-no-djen", t: "Disponibilização x publicação no DJEN" },
];

export default function CalculadoraPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 pt-12 sm:pt-16">
      <JsonLd data={[
        {
          "@context": "https://schema.org", "@type": "WebApplication", "@id": `${abs(PATH)}#app`, name: "Calculadora de prazo processual", url: abs(PATH), description: DESCRIPTION,
          applicationCategory: "UtilitiesApplication", operatingSystem: "Web", browserRequirements: "Requer JavaScript", inLanguage: "pt-BR", isAccessibleForFree: true,
          offers: { "@type": "Offer", price: "0", priceCurrency: "BRL" }, provider: { "@id": ORG_ID }, isPartOf: { "@id": SITE_ID },
        },
        {
          "@context": "https://schema.org", "@type": "HowTo", name: "Como calcular um prazo processual a partir do DJEN", description: "Passo a passo para calcular a data final de um prazo com a calculadora gratuita.",
          inLanguage: "pt-BR", totalTime: "PT1M", tool: [{ "@type": "HowToTool", name: "Calculadora de prazo processual" }],
          step: PASSOS.map((p, i) => ({ "@type": "HowToStep", position: i + 1, name: p.t, text: p.d, url: `${abs(PATH)}#passo-${i + 1}` })),
        },
        breadcrumbLd([{ name: "Calculadora de prazo", path: PATH }]),
      ]} />
      <Breadcrumb items={[{ href: "/", label: "Início" }, { label: "Calculadora de prazo" }]} />
      <SectionHeader
        as="h1"
        eyebrow="Ferramenta grátis"
        title="Calculadora de prazo processual"
        voice="com a conta à mostra."
        lead="Informe a data de disponibilização no DJEN e o número de dias. A conta aparece passo a passo, com cada dia que ficou de fora."
        className="mt-10 max-w-3xl"
      />
      <div className="mt-12"><Calculadora /></div>
      <p className="mt-4 max-w-3xl text-caption text-muted">Ferramenta de apoio. Confira sempre o calendário do tribunal e o texto da intimação. Quer entender cada regra? Leia o guia <Link href="/blog/como-contar-prazo-processual-em-dias-uteis" className="font-semibold text-brand-700 underline underline-offset-4">como contar prazo processual em dias úteis</Link>.</p>

      <section aria-labelledby="como-usar" className="mt-28">
        <SectionHeader id="como-usar" className="revela" eyebrow="Passo a passo" title="Como calcular o prazo" voice="em quatro passos." />
        <ol className="revela-grupo mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {PASSOS.map((p, i) => (
            <li key={p.t} id={`passo-${i + 1}`} className="cartao-vivo rounded-[14px] border border-line bg-sheet p-6 shadow-sheet">
              <span aria-hidden className="mono text-small font-medium text-brand-700">{String(i + 1).padStart(2, "0")}</span>
              <h3 className="mt-3 font-display text-[1.1875rem] leading-[1.625rem] font-semibold text-ink">{p.t}</h3>
              <p className="mt-1.5 text-small text-ink-2">{p.d}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="faq-calc" className="mt-28 grid gap-10 lg:grid-cols-[1fr_1.6fr] lg:gap-20">
        <SectionHeader id="faq-calc" className="revela" eyebrow="Como funciona" title="Perguntas sobre a calculadora" />
        <FaqList items={FAQ} />
      </section>

      <nav aria-labelledby="guias-prazo" className="mt-28">
        <h2 id="guias-prazo" className="revela font-display text-[1.75rem] leading-[1.12] font-semibold tracking-[-0.02em] text-ink sm:text-[2.25rem]">Guias para conferir a conta</h2>
        <ul className="revela-grupo mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {GUIAS.map((g) => (
            <li key={g.href}>
              <Link href={g.href} className="card cartao-vivo group flex h-full items-center justify-between gap-3 p-4 text-ui text-ink">
                {g.t}<ArrowRight className="size-4 shrink-0 text-muted transition-[color,translate] duration-300 group-hover:translate-x-0.5 group-hover:text-brand-700" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="mt-24">
        <CtaBand title="Quer a conta feita sozinha, a cada publicação?" lead="O sistema lê suas publicações do DJEN e sugere o prazo com a mesma conta, para você conferir e confirmar." note="7 dias grátis · 1ª cobrança só no 8º dia · cancele em 1 clique" />
      </div>
      <p className="mt-4 text-center text-small"><Link href="/controle-de-prazos" className="btn-link">Como funciona o controle de prazos no app</Link> · <Link href="/planos" className="btn-link">Planos e preços</Link></p>
    </div>
  );
}
