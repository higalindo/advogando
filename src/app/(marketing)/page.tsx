import { noApp } from "@/lib/dominio";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ShieldCheck, Users, Contact, Wallet, Download, Check, X, Lock, EyeOff, History, KeyRound, ArrowRight, CircleAlert,
  type LucideIcon,
} from "lucide-react";
import { Contador } from "@/components/marketing/contador";
import { HeroDemo } from "@/components/marketing/hero-demo";
import { PhoneAlerts } from "@/components/marketing/phone-alerts";
import { VideoTour } from "@/components/marketing/video-tour";
import { Pricing } from "@/components/marketing/pricing";
import { FaqList } from "@/components/marketing/faq-list";
import { InboxScreen } from "@/components/marketing/app-screens";
import { PrazoContagem, AgendaSemana, QuadroMini } from "@/components/marketing/feature-examples";
import { SectionHeader, IconTile, CtaBand, Overline, NumberedList, Exemplo } from "@/components/marketing/section";
import { Escudo } from "@/components/illustrations";
import { JsonLd } from "@/components/json-ld";
import { FAQ } from "@/lib/faq";
import { preco } from "@/lib/plans";
import { SITE } from "@/lib/site";
import { cheapestPlan, pageMeta, softwareApplicationLd, webPageLd } from "@/lib/seo";
import { getAllPosts } from "@/lib/blog";

const HOME_TITLE = `${SITE.name}: software jurídico com IA para DJEN e prazos`;
const HOME_DESCRIPTION = "Software jurídico que busca suas publicações no DJEN pela OAB, resume com IA e sugere o prazo com a conta explicada. Agenda, board, processos e financeiro.";
const base = pageMeta({ title: HOME_TITLE, description: HOME_DESCRIPTION, path: "/" });
export const metadata: Metadata = {
  ...base,
  title: { absolute: HOME_TITLE },
  openGraph: { ...base.openGraph, title: HOME_TITLE },
  twitter: { ...base.twitter, title: HOME_TITLE },
};

/** Ritmo vertical das seções do site (respiro largo, como uma página impressa). */
const SECAO = "mx-auto max-w-6xl px-4 py-24 lg:py-32";

const STEPS = [
  { t: "Hoje", d: "Você informa sua OAB e cadastra o cartão. Nada é cobrado hoje e não há nada para instalar." },
  { t: "Em poucos minutos", d: "O histórico recente aparece na caixa de publicações, já resumido e com os prazos sugeridos." },
  { t: "A cada dia útil", d: "O que sai no DJEN chega lido. Você confere a conta e confirma com um clique." },
  { t: "No 8º dia", d: "Gostou, a assinatura começa. Se não, cancele antes em Escritório › Plano e nada é cobrado." },
];

const PUBLICACOES = [
  { t: "Abas que organizam o dia", d: "Separada em Para ler, A confirmar, Leia e decida e Lidas. Nada se perde no meio do diário." },
  { t: "Resumo em linguagem direta", d: "Título que diz o que aconteceu, resumo curto, providência sugerida e o trecho de prazo, ordem, data e valor marcado no texto." },
  { t: "Processos que se cadastram sozinhos", d: "Publicação de processo novo cria a ficha, com partes e tribunal. Você só completa o que quiser." },
];

type Feature = { icon: LucideIcon; t: string; d: string };
const ESCRITORIO: Feature[] = [
  { icon: Contact, t: "Clientes", d: "CPF ou CNPJ validado na hora, ligado aos processos de cada cliente." },
  { icon: Wallet, t: "Financeiro básico", d: "Lançamentos do escritório junto dos processos, sem planilha à parte." },
  { icon: Users, t: "Equipe por convite", d: "Estagiários e secretaria entram por e-mail, cada um com a sua função." },
  { icon: Download, t: "Seus dados são seus", d: "Exporte processos, clientes, prazos, publicações, agenda e financeiro em JSON ou CSV." },
];

const LEMBRETES = [
  { t: "Meta interna", d: "Dias úteis antes do fatal, como o escritório definir." },
  { t: "Véspera", d: "Um dia útil antes do vencimento." },
  { t: "Dia fatal", d: "De manhã, com reforço à tarde se não houve baixa." },
  { t: "Vencido", d: "Repete por até 5 dias até alguém dar baixa." },
];

const COMPARE: { item: string; manual: string; nosso: string }[] = [
  { item: "Ler o diário", manual: "Alguém abre o DJEN e procura a OAB todo dia", nosso: "Chega sozinho, já lido, todo dia útil" },
  { item: "Entender a publicação", manual: "Leitura do texto inteiro, uma por uma", nosso: "Título e resumo, com o trecho do prazo destacado" },
  { item: "Contar o prazo", manual: "Conta de cabeça ou em planilha, sem registro", nosso: "Conta dia a dia, com cada dia pulado e o motivo" },
  { item: "Suspensão e feriados", manual: "Depende de lembrar de cada um", nosso: "Suspensão de fim de ano e feriados aplicados por regra" },
  { item: "Quem cuida do quê", manual: "Recado no grupo ou na planilha", nosso: "Cartão no Board com responsável e status" },
  { item: "Lembrar do vencimento", manual: "Alarme no celular de cada um", nosso: "Lembretes na meta, na véspera e no dia, para a equipe" },
  { item: "Conferência", manual: "Difícil saber quem conferiu", nosso: "Prazo só vira definitivo com confirmação, e fica registrado" },
];

const SEGURANCA = [
  { icon: Lock, t: "Isolamento por escritório", d: "Regras no próprio banco de dados impedem que um escritório veja dados de outro." },
  { icon: KeyRound, t: "Acesso por função", d: "Sócios cuidam de plano, IA, auditoria e exportação. A equipe entra por convite e usa o dia a dia." },
  { icon: History, t: "Trilha de auditoria", d: "Inclusão de OAB, convites, assinatura e exportações ficam registrados, com quem fez e quando." },
  { icon: EyeOff, t: "IA sob seu controle", d: "Só o necessário para cada tarefa vai para a IA e, quando o provedor permite, fica fora de treino. O sócio pode desligar." },
];

/** O que fica à mostra em cada prazo sugerido (vai junto do exemplo de contagem). */
const TRANSPARENCIA = [
  "Trecho do texto que fixou o prazo, destacado",
  "Cada dia que não contou, com o motivo legal",
  "Aviso quando feriado local pode prorrogar a data",
  "Nada de prazo definitivo sem confirmação humana",
];

export default function Home() {
  const posts = getAllPosts().slice(0, 3);
  const entrada = cheapestPlan();

  /** Fatos objetivos do serviço, em números (cada um aparece só aqui com esse destaque). */
  const FATOS = [
    { v: "Todo dia", d: "DJEN consultado pela sua OAB, diariamente" },
    { v: "30 dias", conta: 30, resto: " dias", d: "de publicações já no primeiro acesso" },
    { v: preco(entrada.priceCents), sufixo: "/mês", d: `no plano ${entrada.name}, para 1 OAB` },
    { v: "Ilimitados", d: "usuários em todos os planos" },
  ];

  return (
    <>
      <JsonLd data={[softwareApplicationLd(), webPageLd({ name: HOME_TITLE, description: HOME_DESCRIPTION, path: "/" })]} />

      {/* Hero */}
      <div className="paper-glow">
        <section aria-labelledby="hero-titulo" className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-20 pt-12 lg:min-h-[calc(100dvh-4rem)] lg:grid-cols-[1.1fr_1fr] lg:gap-14 lg:pb-24 lg:pt-16">
          <div className="min-w-0">
            <Overline tone="brand">Software jurídico para DJEN e prazos</Overline>
            <h1 id="hero-titulo" className="mt-7 font-display text-[2.5rem] leading-[1] font-semibold tracking-[-0.035em] text-ink sm:text-[3.5rem] lg:text-[4rem]">
              O diário lido.<br />O prazo contado.<br />
              <em className="font-serif font-medium italic text-brand-700">Você só confere.</em>
            </h1>
            <p className="mt-8 max-w-[29rem] text-[1.125rem] leading-[1.8rem] text-ink-2">
              O {SITE.name} busca suas publicações no DJEN pela OAB, resume cada uma com IA e sugere o prazo mostrando a conta dia a dia. Você confirma e recebe os lembretes até o vencimento.
            </p>
            <div className="mt-10 flex flex-wrap items-center gap-x-3 gap-y-3 sm:gap-x-4">
              <Link href={noApp("/comecar")} className="btn-primary px-6 py-3.5 text-[0.9375rem]">Testar 7 dias grátis</Link>
              <a href="#demonstracao" className="btn-ghost px-5 py-3.5 text-[0.9375rem]">Ver demonstração <ArrowRight className="size-4" aria-hidden /></a>
            </div>
            <p className="mt-5 text-small text-muted">7 dias grátis. Depois, <Link href="#planos" className="font-semibold text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink">a partir de {preco(cheapestPlan().priceCents)}/mês</Link>. Cancele quando quiser.</p>
          </div>
          <div className="min-w-0"><HeroDemo /></div>
        </section>
      </div>

      {/* Fatos em números */}
      <section aria-label={`O ${SITE.name} em números`} className="border-y border-line bg-sheet">
        <dl className="revela-grupo mx-auto grid max-w-6xl grid-cols-2 gap-3 px-4 py-6 sm:gap-4 md:py-10 lg:grid-cols-4">
          {FATOS.map((f) => (
            <div key={f.v} className="flex min-w-0 flex-col gap-2 rounded-[14px] border border-line bg-canvas p-4 sm:p-6">
              <dt className="flex flex-wrap items-baseline gap-x-1 font-display text-[1.625rem] leading-none font-semibold tracking-[-0.02em] text-ink tabular-nums sm:text-[2.125rem]">
                <span className="numero-brilho">{f.conta ? <><Contador valor={f.conta} />{f.resto}</> : f.v}</span>{f.sufixo && <span className="font-sans text-small font-normal tracking-normal text-muted">{f.sufixo}</span>}
              </dt>
              <dd className="text-small text-muted">{f.d}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Demonstração */}
      <section id="demonstracao" aria-labelledby="demo-titulo" className={`${SECAO} scroll-mt-20`}>
        <SectionHeader
          id="demo-titulo"
          size="lg"
          aside
          className="revela"
          eyebrow="Veja funcionando"
          title="Um dia com o Advogando,"
          voice="do começo ao fim."
          lead="Em menos de quatro minutos: a publicação chegando, o prazo contado, a agenda, o board, a ficha do processo, o celular, a extensão do Chrome e o financeiro. Telas reais, dados fictícios."
        />
        <div className="revela-tela mt-14"><VideoTour /></div>
        <p className="revela mt-8 text-center text-[0.9375rem] text-ink-2">
          Prefere clicar você mesmo?{" "}
          <Link href="/demonstracao" className="font-medium text-brand-700 underline-offset-4 hover:underline">Abra a demonstração navegável, sem criar conta</Link>
        </p>
      </section>

      {/* Publicações */}
      <section id="recursos" aria-labelledby="pub-titulo" className="scroll-mt-20 border-y border-line bg-sheet">
        <div className={`${SECAO} grid items-start gap-14 lg:grid-cols-[1fr_1.1fr] lg:gap-20`}>
          <div className="revela min-w-0 lg:sticky lg:top-28">
            <SectionHeader id="pub-titulo" size="lg" eyebrow="Publicações" title="Uma caixa só para o DJEN," voice="com o resumo pronto." />
            <p className="mt-6 max-w-md text-[1.0625rem] leading-7 text-ink-2">
              Cada comunicação chega com título claro e o trecho importante marcado. A primeira leitura já vem feita.
            </p>
            <NumberedList items={PUBLICACOES} className="mt-10" />
            <p className="mt-5 flex items-start gap-2 text-small text-muted"><CircleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />Ainda não capturamos o Domicílio Judicial Eletrônico nem intimações abertas só no portal do tribunal.</p>
          </div>
          <div className="revela-tela min-w-0">
            <InboxScreen />
          </div>
        </div>
      </section>

      {/* Prazos: a conta à mostra + agenda e quadro */}
      <section aria-labelledby="prazos-titulo" className={SECAO}>
        <SectionHeader
          id="prazos-titulo"
          size="lg"
          aside
          className="revela"
          eyebrow="Prazos"
          title="A data segue a lei,"
          voice="e mostra a conta."
          lead="Nada de palpite: regras fixas, com cada dia à mostra. Confirmado, o prazo vai para a Agenda e vira cartão no Board."
        />
        <div className="mt-16 grid gap-5">
          <article className="revela-tela grid gap-8 rounded-[20px] border border-line bg-sheet p-5 shadow-sheet sm:p-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-14">
            <div className="min-w-0">
              <h3 className="font-display text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.015em] text-ink">Prazo com a conta,<br /><em className="font-serif font-medium italic text-ink-2">dia por dia.</em></h3>
              <p className="mt-4 max-w-md text-body text-ink-2">Dias úteis (CPC, art. 219), suspensão de prazos de 20/12 a 20/01 (art. 220), feriados nacionais e da Justiça Federal, dias corridos no penal e prazo em dobro.</p>
              <ul className="mt-6 space-y-2.5">
                {TRANSPARENCIA.map((x) => (
                  <li key={x} className="flex items-start gap-2.5 text-small text-ink-2"><Check className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden />{x}</li>
                ))}
              </ul>
              <Link href="/calculadora-de-prazo-processual" className="btn-link mt-7 inline-flex items-center gap-1.5">Testar a conta na calculadora grátis <ArrowRight className="size-4" aria-hidden /></Link>
            </div>
            <div className="min-w-0">
              <PrazoContagem />
            </div>
          </article>
          <article className="revela-tela cartao-vivo grid min-w-0 gap-8 rounded-[20px] border border-line bg-sheet p-5 shadow-sheet sm:p-10 lg:grid-cols-[0.75fr_1.25fr] lg:items-center lg:gap-14">
            <div className="min-w-0">
              <h3 className="font-display text-[1.5rem] leading-[1.2] font-semibold tracking-[-0.01em] text-ink">A semana numa tela.</h3>
              <p className="mt-3 max-w-md text-body text-ink-2">Prazos, audiências e compromissos da equipe. O que ainda é sugestão aparece tracejado até alguém confirmar.</p>
            </div>
            <div className="min-w-0"><AgendaSemana /></div>
          </article>
          <article className="revela-tela cartao-vivo grid min-w-0 gap-8 rounded-[20px] border border-line bg-sheet p-5 shadow-sheet sm:p-10 lg:grid-cols-[0.75fr_1.25fr] lg:items-center lg:gap-14">
            <div className="min-w-0">
              <h3 className="font-display text-[1.5rem] leading-[1.2] font-semibold tracking-[-0.01em] text-ink">Cada prazo vira um cartão.</h3>
              <p className="mt-3 max-w-md text-body text-ink-2">Com responsável e etapa: A fazer, Em andamento, Conferência e Cumprido. Todo mundo vê o que falta.</p>
            </div>
            <div className="min-w-0"><QuadroMini /></div>
          </article>
        </div>
        <Exemplo className="mt-4 text-right" />
      </section>

      {/* Celular e lembretes (seção escura) */}
      <section aria-labelledby="celular-titulo" className="relative overflow-hidden bg-panel text-white">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(50rem_30rem_at_85%_40%,rgb(14_159_142/0.16),transparent_70%)]" />
        <div className={`${SECAO} relative grid items-center gap-16 lg:grid-cols-[1.1fr_0.9fr]`}>
          <div className="revela min-w-0">
            <SectionHeader id="celular-titulo" tone="dark" size="lg" eyebrow="Avisos e lembretes" title="Saiu no DJEN?" voice="O aviso chega antes do café." />
            <p className="mt-6 max-w-lg text-[1.0625rem] leading-7 text-white/75">
              Cada publicação nova vira notificação no celular, com as partes e a frase mais importante do resumo. Toda manhã, depois da busca diária das publicações, chega o resumo do dia.
            </p>
            <ol className="revela-grupo mt-10 grid gap-3 sm:grid-cols-2">
              {LEMBRETES.map((l, i) => (
                <li key={l.t} className="rounded-[14px] border border-white/12 bg-white/[0.05] p-4">
                  <p className={`flex items-center gap-2 text-ui font-semibold ${i === 3 ? "text-[#ffb4a8]" : "text-white"}`}>
                    <span aria-hidden className={`relative size-2 rounded-full ${i === 3 ? "bg-[#ff8a78] text-[#ff8a78]" : "bg-panel-accent text-panel-accent"}`}>
                      <span className="sx-radar rv-espera absolute inset-0 rounded-full border border-current" style={{ animationDelay: `${500 + i * 220}ms` }} />
                    </span>{l.t}
                  </p>
                  <p className="mt-1.5 text-small text-white/70">{l.d}</p>
                </li>
              ))}
            </ol>
            <p className="mt-6 text-small text-white/60">Funciona no computador, no iPhone e no Android: basta adicionar o {SITE.name} à tela inicial e permitir as notificações.</p>
          </div>
          <PhoneAlerts />
        </div>
      </section>

      {/* O resto do escritório */}
      <section aria-labelledby="escritorio-titulo" className="border-y border-line bg-sheet">
        <div className={SECAO}>
          <SectionHeader id="escritorio-titulo" size="lg" className="revela" eyebrow="Para o escritório todo" title="O resto do escritório," voice="sem planilha paralela." />
          <ul className="revela-grupo mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {ESCRITORIO.map(({ icon, t, d }) => (
              <li key={t} className="cartao-vivo rounded-[14px] border border-line bg-canvas p-6">
                <IconTile icon={icon} />
                <h3 className="mt-5 text-[1rem] leading-6 font-semibold text-ink">{t}</h3>
                <p className="mt-1.5 text-small text-ink-2">{d}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Comparação: lista que se ajusta à tela (sem rolagem lateral no celular) */}
      <section aria-labelledby="compara-titulo" className={SECAO}>
        <SectionHeader
          id="compara-titulo"
          size="lg"
          aside
          className="revela"
          eyebrow="Antes e depois"
          title="Planilha e diário manual,"
          voice={<>ou o {SITE.name}.</>}
          lead="O que muda na rotina de quem hoje lê o diário e controla prazo em planilha."
        />
        <div className="mt-14 overflow-hidden rounded-[18px] border border-line bg-sheet shadow-sheet">
          <div aria-hidden className="hidden grid-cols-[12rem_1fr_1fr] border-b border-line bg-canvas md:grid">
            <p className="px-6 py-4 text-overline text-muted">Tarefa</p>
            <p className="px-6 py-4 text-overline text-muted">Planilha e diário manual</p>
            <p className="bg-brand-50 px-6 py-4 text-overline text-brand-700">Com o {SITE.name}</p>
          </div>
          <ul className="revela-grupo divide-y divide-line">
            {COMPARE.map((r) => (
              <li key={r.item} className="grid gap-3 p-5 md:grid-cols-[12rem_1fr_1fr] md:gap-0 md:p-0">
                <h3 className="font-display text-[1.0625rem] font-semibold text-ink md:px-6 md:py-5 md:text-[0.9375rem]">{r.item}</h3>
                <p className="flex gap-2.5 text-small text-muted md:px-6 md:py-5 md:text-[0.875rem]">
                  <X className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
                  <span><span className="font-medium text-ink-2 md:sr-only">Manual: </span>{r.manual}</span>
                </p>
                <p className="flex gap-2.5 rounded-[10px] bg-brand-50 p-3 text-small text-ink md:rounded-none md:px-6 md:py-5 md:text-[0.875rem]">
                  <Check className="sx-pop rv-espera mt-0.5 size-4 shrink-0 text-brand-700" style={{ animationDelay: "380ms" }} aria-hidden />
                  <span><span className="font-semibold text-brand-700 md:sr-only">Com o {SITE.name}: </span>{r.nosso}</span>
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Como funciona o teste */}
      <section aria-labelledby="como-titulo" className="border-y border-line bg-sheet">
        <div className={SECAO}>
          <SectionHeader id="como-titulo" size="lg" className="revela" eyebrow="Como funciona o teste" title="Da OAB ao primeiro prazo," voice="no mesmo dia." />
          <ol className="revela-grupo mt-16 grid gap-10 md:grid-cols-4 md:gap-8">
            {STEPS.map((s, i) => (
              <li key={s.t} className="relative">
                <div className="flex items-center gap-3">
                  <span aria-hidden className="sx-pop rv-espera grid size-10 shrink-0 place-items-center rounded-full bg-ink font-display text-[1rem] font-semibold text-on-primary tabular-nums" style={{ animationDelay: `${150 + i * 80}ms` }}>{i + 1}</span>
                  {i < STEPS.length - 1 && (
                    <span aria-hidden className="hidden flex-1 opacity-50 md:block">
                      <span className="sx-linha rv-espera block h-px bg-[repeating-linear-gradient(90deg,var(--color-line-strong)_0_3px,transparent_3px_8px)]" style={{ animationDelay: `${450 + i * 80}ms` }} />
                    </span>
                  )}
                </div>
                <h3 className="mt-5 font-display text-[1.1875rem] leading-[1.625rem] text-ink">{s.t}</h3>
                <p className="mt-2 text-small text-ink-2">{s.d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Segurança e LGPD */}
      <section aria-labelledby="seguranca-titulo" className={SECAO}>
        <div className="revela grid items-end gap-8 lg:grid-cols-[1fr_auto]">
          <div>
            <SectionHeader id="seguranca-titulo" size="lg" eyebrow="Segurança e LGPD" title="Sigilo profissional," voice="levado a sério." />
            <Link href="/seguranca" className="btn-ghost mt-8">Como protegemos seus dados <ArrowRight className="size-4" aria-hidden /></Link>
          </div>
          <Escudo size={160} className="hidden text-ink-2 lg:block" />
        </div>
        <ul className="revela-grupo mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {SEGURANCA.map(({ icon, t, d }) => (
            <li key={t} className="cartao-vivo rounded-[14px] border border-line bg-sheet p-6 shadow-sheet">
              <IconTile icon={icon} />
              <h3 className="mt-5 text-[1rem] leading-6 font-semibold text-ink">{t}</h3>
              <p className="mt-1.5 text-small text-ink-2">{d}</p>
            </li>
          ))}
        </ul>
        <div className="mt-4">
          <div className="rounded-[14px] border border-line bg-sheet p-6 shadow-sheet sm:p-7">
            <h3 className="flex items-center gap-2 text-ui font-semibold text-ink"><ShieldCheck className="size-5 text-brand-700" aria-hidden /> O que fazemos</h3>
            <p className="mt-2 text-small text-ink-2">Conexões e dados criptografados, pagamentos processados pela Stripe (o número do cartão não passa por nós) e exportação completa quando você quiser.</p>
          </div>
        </div>
      </section>

      {/* Planos */}
      <section id="planos" aria-labelledby="planos-titulo" className="scroll-mt-20 border-y border-line bg-sheet">
        <div className={SECAO}>
          <SectionHeader
            id="planos-titulo"
            size="lg"
            aside
            className="revela"
            eyebrow="Planos"
            title="Pague pelo número de OABs."
            voice="A equipe entra sem custo."
            lead="Todos os recursos em todos os planos, para a equipe inteira."
          />
          <div className="revela-tela mt-16"><Pricing /></div>
          <p className="mt-8 text-center"><Link href="/planos" className="btn-link">Comparar planos linha a linha e ver dúvidas de cobrança</Link></p>
        </div>
      </section>

      {/* FAQ */}
      <section id="perguntas" aria-labelledby="faq-titulo" className={`${SECAO} grid scroll-mt-20 gap-12 lg:grid-cols-[1fr_1.6fr] lg:gap-20`}>
        <div className="revela">
          <SectionHeader id="faq-titulo" size="lg" eyebrow="Dúvidas" title="O que perguntam" voice="antes de testar." />
          <p className="mt-6 max-w-sm text-small text-ink-2">
            Não achou sua dúvida? Veja <Link href="/perguntas-frequentes" className="font-semibold text-brand-700 underline underline-offset-4">todas as perguntas</Link> ou use o chat no canto da tela.
          </p>
        </div>
        <FaqList items={FAQ} />
      </section>

      {/* Blog */}
      {posts.length > 0 && (
        <section aria-labelledby="blog-titulo" className="mx-auto max-w-6xl px-4 pb-24">
          <div className="flex flex-wrap items-end justify-between gap-4 border-t border-line pt-16">
            <SectionHeader id="blog-titulo" eyebrow="Blog" title="Guias sobre prazos e DJEN" />
            <Link href="/blog" className="btn-link shrink-0">Ver todos os guias</Link>
          </div>
          <ul className="revela-grupo mt-10 grid gap-4 md:grid-cols-3">
            {posts.map((p) => (
              <li key={p.slug}>
                <Link href={`/blog/${p.slug}`} className="group flex h-full flex-col rounded-[14px] border border-line bg-sheet p-6 shadow-sheet transition-settle hover:-translate-y-0.5 hover:shadow-raised focus-visible:outline-2 focus-visible:outline-brand">
                  <p className="text-overline text-muted">{p.category}</p>
                  <h3 className="mt-3 font-display text-[1.25rem] leading-[1.625rem] font-semibold text-ink group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4">{p.title}</h3>
                  <p className="mt-3 line-clamp-2 text-small text-muted">{p.description}</p>
                  <span className="mt-auto inline-flex items-center gap-1.5 pt-6 text-ui text-ink-2 group-hover:text-brand-700">Ler o guia <ArrowRight className="size-4" aria-hidden /></span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* CTA final */}
      <section aria-labelledby="cta-titulo" className="mx-auto max-w-6xl px-4">
        <CtaBand
          id="cta-titulo"
          title="Comece o dia sabendo o que chegou e o que vence."
          lead="O Advogando lê o DJEN por você, resume cada publicação com IA e entrega o prazo contado na sua agenda. Menos planilha, mais tempo para o que importa: seus clientes."
          note="Sem fidelidade · cancele em Escritório › Plano, sem multa"
        />
      </section>
    </>
  );
}
