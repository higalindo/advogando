import type { Metadata } from "next";
import Link from "next/link";
import { EyeOff, FileText, MousePointerClick, ShieldCheck, Timer, TextSelect } from "lucide-react";
import { FaqList } from "@/components/marketing/faq-list";
import { Breadcrumb, CtaBand, IconTile, NumberedList, Overline, SectionHeader } from "@/components/marketing/section";
import { JsonLd } from "@/components/json-ld";
import { EXTENSAO_CHROME_URL, SITE } from "@/lib/site";
import { breadcrumbLd, pageMeta } from "@/lib/seo";

const PATH = "/extensao";

export const metadata: Metadata = pageMeta({
  title: "Extensão para o Chrome: intimação do tribunal em um clique",
  description: `Abriu a intimação no PJe, eproc, e-SAJ, Projudi ou Domicílio? Com a extensão do ${SITE.name}, ela vai para a sua caixa com o prazo contado, sem copiar e colar.`,
  path: PATH,
});

const PASSOS = [
  { t: "Abra a intimação no sistema do tribunal", d: "PJe, eproc, e-SAJ, Projudi, Domicílio Judicial Eletrônico ou o Diário do tribunal. Selecione o inteiro teor, ou deixe o PDF aberto na aba." },
  { t: "Clique no ícone do Advogando", d: "Ou use o botão direito: “Enviar a intimação selecionada ao Advogando”. A extensão reconhece o sistema e o número do processo." },
  { t: "Confira a data e inclua na caixa", d: "O painel abre com o “Colar intimação” já preenchido. Você confere a data da ciência e clica em Incluir na caixa. A IA lê o ato e sugere o prazo, com a conta explicada." },
];

const RECURSOS = [
  { icon: TextSelect, t: "Texto selecionado ou página inteira", d: "Leva o inteiro teor que você selecionou. Sem seleção, você pode usar o texto da página e conferir no painel." },
  { icon: FileText, t: "PDF aberto na aba", d: "Intimação em PDF? A extensão lê o arquivo aberto (até 4 MB, com texto selecionável) e entrega ao painel." },
  { icon: MousePointerClick, t: "Cadastrar o processo sem digitar", d: "Selecione o número no site do tribunal e use “Cadastrar este processo no Advogando”: o cadastro abre com o número, traz do DJEN o que estiver publicado (partes, classe e vara) e, ao salvar, as publicações dos últimos 30 dias. Já cadastrado? Ele avisa." },
  { icon: Timer, t: "Prazo contado do jeito certo", d: "Ciência no portal ou publicação no Diário: a contagem usa o mesmo motor das publicações do DJEN, com feriados e suspensões." },
];

const FAQ = [
  { q: "A extensão lê o que eu faço no navegador?", a: "Não. Ela só lê a aba aberta quando você clica no ícone dela ou no item do menu do botão direito. Não acompanha a navegação, não lê outras abas e não guarda histórico." },
  { q: "A intimação vai direto para o sistema?", a: "Não. A extensão abre o painel com o “Colar intimação” preenchido. Nada é gravado até você conferir a data e clicar em Incluir na caixa. O prazo entra como sugerido, para alguém do escritório confirmar." },
  { q: "Preciso digitar minha senha na extensão?", a: `Não. A extensão não pede login: quem grava é o próprio painel do ${SITE.name}, com a sessão que você já tem no navegador. Se não estiver conectado, o painel pede para entrar e a intimação espera por 10 minutos.` },
  { q: "Funciona em quais sistemas?", a: "Nas páginas comuns dos sistemas dos tribunais. Ela reconhece sozinha PJe, eproc, e-SAJ, Projudi, Domicílio e os Diários; nos demais, você escolhe “Outro sistema”. Se a intimação abrir num quadro dentro da página, a extensão pede uma vez a sua permissão para ler os sites da Justiça (.jus.br), ou você usa o botão direito sobre o texto selecionado." },
  { q: "E as intimações que chegam pelo DJEN?", a: `Essas continuam chegando sozinhas, todo dia útil, pela sua OAB. A extensão é para o que fica fora do DJEN, como a ciência no portal do tribunal.` },
];

export default function ExtensaoPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 pt-12 sm:pt-16">
      <JsonLd data={breadcrumbLd([{ name: "Extensão para o Chrome", path: PATH }])} />
      <Breadcrumb items={[{ href: "/", label: "Início" }, { label: "Extensão para o Chrome" }]} />

      <div className="mt-10 max-w-3xl">
        <Overline>Extensão para o Chrome</Overline>
        <h1 className="mt-5 font-display text-[2.25rem] leading-[1.04] font-semibold tracking-[-0.03em] text-ink sm:text-[3rem] lg:text-[3.75rem]">
          A intimação do portal,<br /><em className="font-serif font-medium italic text-brand-700">na caixa em um clique.</em>
        </h1>
        <p className="mt-6 max-w-2xl text-[1.0625rem] leading-7 text-ink-2">
          Nem toda intimação passa pelo DJEN. Abriu uma no PJe, eproc, e-SAJ, Projudi ou Domicílio? A extensão leva o texto ou o PDF para o {SITE.name}, com o processo reconhecido e o prazo contado. Sem copiar e colar.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-3">
          {EXTENSAO_CHROME_URL ? (
            <a href={EXTENSAO_CHROME_URL} target="_blank" rel="noopener" className="btn-primary px-5 py-3.5 text-[0.9375rem]">Adicionar ao Chrome</a>
          ) : (
            <p className="rounded-xl border border-line bg-sheet px-4 py-3 text-small text-ink-2 shadow-sheet">Em breve na Chrome Web Store.</p>
          )}
          <Link href="/demonstracao" className="btn-ghost px-5 py-3.5 text-[0.9375rem]">Ver o painel funcionando</Link>
        </div>
        <p className="mt-3 text-caption text-muted">Sem custo para quem usa o {SITE.name}. Feita para o Google Chrome.</p>
      </div>

      <section aria-labelledby="como" className="mt-20 grid gap-10 lg:grid-cols-[1fr_1.3fr] lg:gap-20">
        <SectionHeader id="como" className="revela" eyebrow="Como funciona" title="Três passos," voice="e o prazo já está contado." />
        <NumberedList items={PASSOS} />
      </section>

      <ul className="revela-grupo mt-20 grid gap-4 sm:grid-cols-2">
        {RECURSOS.map(({ icon, t, d }) => (
          <li key={t} className="cartao-vivo flex gap-4 rounded-[14px] border border-line bg-sheet p-6 shadow-sheet">
            <IconTile icon={icon} />
            <div>
              <h2 className="text-[1rem] leading-6 font-semibold text-ink">{t}</h2>
              <p className="mt-1.5 max-w-[60ch] text-small text-ink-2">{d}</p>
            </div>
          </li>
        ))}
      </ul>

      <section aria-labelledby="privacidade-ext" className="revela-tela mt-14 rounded-[14px] border border-line bg-sheet p-6 shadow-sheet sm:p-8">
        <h2 id="privacidade-ext" className="flex items-center gap-2.5 text-title-2 text-ink"><ShieldCheck className="size-5 shrink-0 text-brand-700" aria-hidden />Sigilo do jeito que o advogado espera</h2>
        <ul className="revela-grupo mt-4 space-y-2.5 text-small text-ink-2">
          {[
            "Nos sites dos tribunais, só lê a aba aberta e só quando você clica. Ela fica ativa sempre apenas no painel do Advogando, para entregar a intimação ao Colar intimação.",
            "Não pede senha e não guarda nada fora do seu navegador: a intimação fica na memória da extensão até o painel abrir e é apagada assim que entregue, ou em 10 minutos se não for usada.",
            "Nada é gravado sem você conferir e clicar em Incluir na caixa.",
            "Sem anúncios, sem medição, sem envio a terceiros.",
          ].map((x) => <li key={x} className="flex gap-2.5"><EyeOff className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden />{x}</li>)}
        </ul>
        <p className="mt-4 text-small text-ink-2">Detalhes na <Link href="/privacidade#extensao" className="font-semibold text-brand-700 underline underline-offset-4">Política de privacidade</Link>.</p>
      </section>

      <section aria-labelledby="faq-ext" className="mt-24 grid gap-10 lg:grid-cols-[1fr_1.6fr] lg:gap-20">
        <div className="revela">
          <SectionHeader id="faq-ext" eyebrow="Dúvidas" title="Sobre a extensão" voice="antes de instalar." />
        </div>
        <FaqList items={FAQ} />
      </section>

      <div className="mt-24">
        <CtaBand title={EXTENSAO_CHROME_URL ? "Teste o Advogando com a extensão." : "Teste o Advogando enquanto a extensão chega."} note="7 dias grátis · sem fidelidade" />
      </div>
    </div>
  );
}
