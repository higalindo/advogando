import type { Metadata } from "next";
import Link from "next/link";
import {
  Smartphone, ShieldCheck, Users, Contact, Wallet, Download, Check, X, Lock, EyeOff, History, KeyRound, ArrowRight, CircleAlert,
  type LucideIcon,
} from "lucide-react";
import { HeroDemo } from "@/components/marketing/hero-demo";
import { PhoneAlerts } from "@/components/marketing/phone-alerts";
import { FlowDemo } from "@/components/marketing/flow-demo";
import { Pricing } from "@/components/marketing/pricing";
import { FaqList } from "@/components/marketing/faq-list";
import { InboxScreen, NotificationsScreen } from "@/components/marketing/app-screens";
import { PrazoContagem, AgendaSemana, QuadroMini } from "@/components/marketing/feature-examples";
import { SectionHeader, IconTile, CtaBand, Overline, NumberedList, Exemplo } from "@/components/marketing/section";
import { Escudo } from "@/components/illustrations";
import { JsonLd } from "@/components/json-ld";
import { FAQ } from "@/lib/faq";
import { brl } from "@/lib/plans";
import { SITE } from "@/lib/site";
import { cheapestPlan, pageMeta, softwareApplicationLd, webPageLd } from "@/lib/seo";
import { getAllPosts } from "@/lib/blog";

const HOME_TITLE = `${SITE.name}: software jurídico com IA para DJEN e prazos`;
const HOME_DESCRIPTION = "Software jurídico que busca suas publicações no DJEN pela OAB, resume com IA e sugere o prazo com a conta explicada. 7 dias grátis; 1ª cobrança no 8º dia.";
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
  { t: "Em poucos minutos", d: "Buscamos no DJEN as publicações dos últimos 30 dias e resumimos cada uma." },
  { t: "Todo dia útil", d: "De hora em hora, das 6h às 20h, o que chega aparece lido, com o prazo contado." },
  { t: "Você decide", d: "Confere a conta e confirma. O prazo vai para a Agenda, vira cartão no Board e passa a gerar lembretes." },
];

const PUBLICACOES = [
  { t: "Uma caixa só para o DJEN", d: "Tudo separado em Para ler, Com prazo a confirmar, Lidas e Sem providência. Nada se perde no meio do diário." },
  { t: "Resumo em linguagem direta", d: "Título que diz o que aconteceu, resumo curto, providência sugerida e o trecho de prazo, ordem, data e valor marcado no texto." },
  { t: "Processos que se cadastram sozinhos", d: "Publicação de processo novo cria a ficha. Ao cadastrar um processo, buscamos os últimos 30 dias." },
];

type Feature = { icon: LucideIcon; t: string; d: string };
const ESCRITORIO: Feature[] = [
  { icon: Contact, t: "Clientes", d: "CPF ou CNPJ validado na hora, ligado aos processos de cada cliente." },
  { icon: Wallet, t: "Financeiro básico", d: "Lançamentos do escritório junto dos processos, sem planilha à parte." },
  { icon: Users, t: "Equipe sem custo extra", d: "Convide quem precisar por e-mail. O plano muda só pelo número de OABs." },
  { icon: Smartphone, t: "No celular", d: "Web app instalável no Android e no iPhone, com aviso de publicação e de prazo." },
  { icon: Download, t: "Seus dados são seus", d: "Exporte processos, clientes, prazos, publicações, agenda, tarefas e financeiro em JSON ou CSV." },
];

const LEMBRETES = [
  { t: "Meta interna", d: "Alguns dias úteis antes do fatal, no prazo que o escritório definir." },
  { t: "Véspera", d: "Um dia útil antes do vencimento." },
  { t: "Dia fatal", d: "De manhã, e um reforço à tarde se ainda não houve baixa." },
  { t: "Vencido", d: "Se o prazo passar sem baixa, o aviso se repete por até 5 dias." },
];

const COMPARE: { item: string; manual: string; nosso: string }[] = [
  { item: "Ler o diário", manual: "Alguém abre o DJEN e procura a OAB todo dia", nosso: "Consulta automática de hora em hora nos dias úteis" },
  { item: "Entender a publicação", manual: "Leitura do texto inteiro, uma por uma", nosso: "Título e resumo, com o trecho do prazo destacado" },
  { item: "Contar o prazo", manual: "Conta de cabeça ou em planilha, sem registro", nosso: "Conta dia a dia, com cada dia pulado e o motivo" },
  { item: "Recesso e feriados", manual: "Depende de lembrar de cada um", nosso: "Suspensão de fim de ano e feriados aplicados por regra" },
  { item: "Quem cuida do quê", manual: "Recado no grupo ou na planilha", nosso: "Cartão no Board com responsável e status" },
  { item: "Lembrar do vencimento", manual: "Alarme no celular de cada um", nosso: "Lembretes na meta, na véspera e no dia, para a equipe" },
  { item: "Conferência", manual: "Difícil saber quem conferiu", nosso: "Prazo só vira definitivo com confirmação, e fica registrado" },
];

const SEGURANCA = [
  { icon: Lock, t: "Isolamento por escritório", d: "Regras no próprio banco de dados impedem que um escritório veja dados de outro." },
  { icon: KeyRound, t: "Acesso por função", d: "Sócios cuidam de plano, IA, auditoria e exportação. A equipe entra por convite e usa o dia a dia." },
  { icon: History, t: "Trilha de auditoria", d: "Inclusão de OAB, convites, assinatura e exportações ficam registrados, com quem fez e quando." },
  { icon: EyeOff, t: "IA sob seu controle", d: "Só o texto da publicação vai para a IA, sem uso para treino. O sócio pode desligar." },
];

const TRANSPARENCIA = [
  "Trecho do texto que fixou o prazo, destacado",
  "Lista dos dias que não contaram, com o motivo legal",
  "Meta interna antes do fatal, ajustável pelo escritório",
  "Aviso quando feriado local pode prorrogar a data",
  "Aviso quando a publicação é cancelada no DJEN",
  "Nada de prazo definitivo sem confirmação humana",
];

export default function Home() {
  const posts = getAllPosts().slice(0, 3);
  const entrada = cheapestPlan();

  /** Fatos objetivos do serviço, em números (todos já ditos no site). */
  const FATOS = [
    { v: "6h–20h", d: "consulta ao DJEN de hora em hora, nos dias úteis" },
    { v: "30 dias", d: "de publicações buscados logo no cadastro" },
    { v: brl(entrada.priceCents), d: `por mês no plano ${entrada.name}, com 7 dias grátis` },
    { v: "Ilimitados", d: "usuários em todos os planos" },
  ];

  return (
    <>
      <JsonLd data={[softwareApplicationLd(), webPageLd({ name: HOME_TITLE, description: HOME_DESCRIPTION, path: "/" })]} />

      {/* Hero: título enorme em três linhas, a última na voz (itálico verde) */}
      <div className="paper-glow">
        <section aria-labelledby="hero-titulo" className="mx-auto grid max-w-6xl items-center gap-14 px-4 pb-24 pt-14 lg:min-h-[calc(100dvh-4rem)] lg:grid-cols-[1.1fr_1fr] lg:gap-14 lg:pb-28 lg:pt-16">
          <div>
            <Overline tone="brand">DJEN pela OAB · de hora em hora</Overline>
            <h1 id="hero-titulo" className="mt-7 font-display text-[2.5rem] leading-[1] font-semibold tracking-[-0.035em] text-ink sm:text-[3.5rem] lg:text-[4rem]">
              O diário lido.<br />O prazo contado.<br />
              <em className="font-serif font-medium italic text-brand-700">Você só confere.</em>
            </h1>
            <p className="mt-8 max-w-[29rem] text-[1.125rem] leading-[1.8rem] text-ink-2">
              O {SITE.name} busca suas publicações no DJEN, resume cada uma com IA e sugere o prazo mostrando a conta dia a dia. Você confirma e recebe os lembretes até o vencimento.
            </p>
            <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-4">
              <Link href="/comecar" className="btn-primary px-6 py-3.5 text-[0.9375rem]">Testar 7 dias grátis</Link>
              <a href="#demonstracao" className="group inline-flex items-center gap-1.5 rounded-sm text-ui text-ink underline decoration-line-strong/40 underline-offset-[6px] hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand">
                Ver funcionando <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
              </a>
            </div>
            <p className="mt-5 text-small text-muted">A partir de <span className="mono text-ink-2">{brl(entrada.priceCents)}</span>/mês · usuários ilimitados · cancele quando quiser</p>
            <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-2 text-small text-ink-2">
              {["Você confirma cada prazo", "Conta à mostra, sem palpite", "Seus dados exportáveis"].map((x) => (
                <li key={x} className="flex items-center gap-2"><Check className="size-4 shrink-0 text-brand-700" aria-hidden />{x}</li>
              ))}
            </ul>
          </div>
          <HeroDemo />
        </section>
      </div>

      {/* Fatos em números */}
      <section aria-label={`O ${SITE.name} em números`} className="border-y border-line bg-sheet">
        <dl className="mx-auto grid max-w-6xl grid-cols-2 gap-y-2 px-4 md:grid-cols-4 md:divide-x md:divide-line">
          {FATOS.map((f) => (
            <div key={f.v} className="flex flex-col-reverse justify-end gap-2 py-9 md:px-8 md:first:pl-0">
              <dt className="max-w-[15rem] text-small text-muted">{f.d}</dt>
              <dd className="font-display text-[2rem] leading-none font-semibold tracking-[-0.02em] text-ink tabular-nums">{f.v}</dd>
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
          eyebrow="Veja funcionando"
          title="Da publicação ao prazo,"
          voice="em três telas."
          lead="Navegue pelas etapas com o mouse ou com as setas do teclado. É o mesmo caminho que cada intimação faz no app."
        />
        <div className="mt-14"><FlowDemo /></div>
        <Exemplo className="mt-4 text-right" />
      </section>

      {/* Publicações */}
      <section id="recursos" aria-labelledby="pub-titulo" className="scroll-mt-20 border-y border-line bg-sheet">
        <div className={`${SECAO} grid items-start gap-14 lg:grid-cols-[1fr_1.1fr] lg:gap-20`}>
          <div className="min-w-0 lg:sticky lg:top-28">
            <SectionHeader id="pub-titulo" size="lg" eyebrow="Publicações" title="A IA lê o diário." voice="Você decide." />
            <p className="mt-6 max-w-md text-[1.0625rem] leading-7 text-ink-2">
              Cada comunicação do DJEN entra numa caixa só, com título claro e o trecho importante marcado. A primeira leitura já vem feita.
            </p>
            <NumberedList items={PUBLICACOES} className="mt-10" />
          </div>
          <div className="min-w-0">
            <InboxScreen />
            <Exemplo className="mt-4 text-right" />
          </div>
        </div>
      </section>

      {/* No celular (seção navy) */}
      <section aria-labelledby="celular-titulo" className="relative overflow-hidden bg-panel text-white">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(50rem_30rem_at_85%_40%,rgb(14_159_142/0.14),transparent_70%)]" />
        <div className={`${SECAO} relative grid items-center gap-16 lg:grid-cols-[1.1fr_0.9fr]`}>
          <div>
            <SectionHeader id="celular-titulo" tone="dark" size="lg" eyebrow="No celular" title="Saiu no DJEN?" voice="O aviso chega antes do café." />
            <p className="mt-6 max-w-lg text-[1.0625rem] leading-7 text-white/75">
              Cada publicação nova vira notificação no seu celular, com as partes do processo e a frase mais importante do resumo. Toque, confira a conta e confirme o prazo de onde estiver.
            </p>
            <ul className="mt-9 space-y-3.5 text-[0.9375rem] text-white/85">
              {["As partes no título, o resumo da IA no texto", "Funciona no computador, no iPhone e no Android", "Um toque abre a publicação já com o prazo contado", "Lembretes na meta interna, na véspera e no dia"].map((x) => (
                <li key={x} className="flex items-start gap-3"><Check className="mt-0.5 size-4 shrink-0 text-panel-accent" aria-hidden />{x}</li>
              ))}
            </ul>
          </div>
          <PhoneAlerts />
        </div>
      </section>

      {/* Prazos: exemplos animados em vez de lista */}
      <section aria-labelledby="prazos-titulo" className={SECAO}>
        <SectionHeader
          id="prazos-titulo"
          size="lg"
          aside
          eyebrow="Prazos"
          title="Do prazo contado"
          voice="ao prazo cumprido."
          lead="A conta fica à mostra, alguém confirma, e o prazo segue para a agenda e para o quadro da equipe."
        />
        <div className="mt-16 grid gap-5 lg:grid-cols-2">
          <article className="grid gap-8 rounded-[20px] border border-line bg-sheet p-6 shadow-sheet sm:p-10 lg:col-span-2 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-14">
            <div>
              <h3 className="font-display text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.015em] text-ink">Prazo com a conta,<br /><em className="font-serif font-medium italic text-ink-2">dia por dia.</em></h3>
              <p className="mt-4 max-w-md text-body text-ink-2">Disponibilização, publicação, dia 1, cada dia pulado com o motivo e a data fatal. A meta interna vem antes, ajustável pelo escritório.</p>
              <Link href="/calculadora-de-prazo-processual" className="btn-link mt-6 inline-flex items-center gap-1.5">Testar na calculadora grátis <ArrowRight className="size-4" aria-hidden /></Link>
            </div>
            <div>
              <PrazoContagem />
              <Exemplo className="mt-3 text-right" />
            </div>
          </article>
          <article className="flex flex-col rounded-[20px] border border-line bg-sheet p-6 shadow-sheet sm:p-8">
            <h3 className="font-display text-[1.5rem] leading-[1.2] font-semibold tracking-[-0.01em] text-ink">A semana numa tela.</h3>
            <p className="mt-3 max-w-md text-body text-ink-2">Prazos, audiências e compromissos da equipe. O que ainda é sugestão aparece tracejado até alguém confirmar.</p>
            <div className="mt-8 flex-1"><AgendaSemana /></div>
            <Exemplo className="mt-3 text-right" />
          </article>
          <article className="flex flex-col rounded-[20px] border border-line bg-sheet p-6 shadow-sheet sm:p-8">
            <h3 className="font-display text-[1.5rem] leading-[1.2] font-semibold tracking-[-0.01em] text-ink">Cada prazo vira um cartão.</h3>
            <p className="mt-3 max-w-md text-body text-ink-2">Com responsável e etapa: A fazer, Fazendo, Em revisão e Feito. Todo mundo vê o que falta.</p>
            <div className="mt-8 flex-1"><QuadroMini /></div>
            <Exemplo className="mt-3 text-right" />
          </article>
        </div>

        <div className="mt-24">
          <h3 className="font-display text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.015em] text-ink">O resto do escritório, <em className="font-serif font-medium italic text-ink-2">sem planilha paralela.</em></h3>
          <ul className="mt-10 grid gap-x-10 gap-y-9 border-t border-line pt-10 sm:grid-cols-2 lg:grid-cols-3">
            {ESCRITORIO.map(({ icon, t, d }) => (
              <li key={t} className="flex gap-4">
                <IconTile icon={icon} />
                <div>
                  <h4 className="text-[1rem] leading-6 font-semibold text-ink">{t}</h4>
                  <p className="mt-1 text-small text-ink-2">{d}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Como funciona */}
      <section aria-labelledby="como-titulo" className="border-y border-line bg-sheet">
        <div className={SECAO}>
          <SectionHeader id="como-titulo" size="lg" eyebrow="Como funciona o teste" title="Da OAB ao primeiro prazo," voice="no mesmo dia." />
          <ol className="mt-16 grid gap-10 md:grid-cols-4 md:gap-8">
            {STEPS.map((s, i) => (
              <li key={s.t} className="relative">
                <div className="flex items-center gap-3">
                  <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full border border-line bg-canvas font-display text-[1rem] font-semibold text-ink tabular-nums">{i + 1}</span>
                  {i < STEPS.length - 1 && <span aria-hidden className="hidden h-px flex-1 bg-[repeating-linear-gradient(90deg,var(--color-line-strong)_0_3px,transparent_3px_8px)] opacity-50 md:block" />}
                </div>
                <h3 className="mt-5 font-display text-[1.1875rem] leading-[1.625rem] text-ink">{s.t}</h3>
                <p className="mt-2 text-small text-ink-2">{s.d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Lembretes */}
      <section aria-labelledby="lembretes-titulo" className={`${SECAO} grid items-start gap-14 lg:grid-cols-2 lg:gap-20`}>
        <div>
          <SectionHeader id="lembretes-titulo" size="lg" eyebrow="Lembretes" title="O prazo confirmado" voice="não fica esquecido." />
          <p className="mt-6 max-w-xl text-[1.0625rem] leading-7 text-ink-2">
            O responsável pelo prazo (ou quem confirmou, ou os sócios) recebe avisos no celular e no sino do app. Toda manhã, por volta das 7h, chega um resumo do dia: prazos que vencem, prazos a confirmar e publicações novas.
          </p>
          <dl className="mt-10 divide-y divide-line border-y border-line">
            {LEMBRETES.map((l, i) => (
              <div key={l.t} className="grid gap-1 py-4 sm:grid-cols-[9rem_1fr] sm:gap-4">
                <dt className={`flex items-center gap-2.5 text-ui font-semibold ${i === 3 ? "text-danger" : "text-ink"}`}>
                  <span aria-hidden className={`size-2 rounded-full ${i === 3 ? "bg-danger" : "bg-brand-400"}`} />{l.t}
                </dt>
                <dd className="text-small text-ink-2">{l.d}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-5 text-small text-muted">Para receber no celular, basta adicionar o {SITE.name} à tela inicial e permitir as notificações.</p>
        </div>
        <div className="lg:pt-24">
          <NotificationsScreen />
          <Exemplo className="mt-4 text-right" />
        </div>
      </section>

      {/* Comparação */}
      <section aria-labelledby="compara-titulo" className="border-y border-line bg-sheet">
        <div className={SECAO}>
          <SectionHeader
            id="compara-titulo"
            size="lg"
            aside
            eyebrow="Antes e depois"
            title="Planilha e diário manual,"
            voice={<>ou o {SITE.name}.</>}
            lead="O que muda na rotina de quem hoje lê o diário e controla prazo em planilha."
          />
          <div className="relative mt-14 overflow-x-auto rounded-[14px] border border-line bg-sheet shadow-sheet">
            <table className="w-full min-w-[640px] text-[0.875rem]">
              <caption className="sr-only">Comparação entre controle manual e o {SITE.name}</caption>
              <thead>
                <tr className="border-b border-line bg-canvas">
                  <th scope="col" className="w-1/5 px-5 py-3.5 text-left text-overline text-muted">Tarefa</th>
                  <th scope="col" className="px-5 py-3.5 text-left text-overline text-muted">Planilha e diário manual</th>
                  <th scope="col" className="px-5 py-3.5 text-left text-overline text-brand-700">Com o {SITE.name}</th>
                </tr>
              </thead>
              <tbody>
                {COMPARE.map((r) => (
                  <tr key={r.item} className="border-t border-line align-top first:border-t-0">
                    <th scope="row" className="px-5 py-4 text-left font-display text-[0.9375rem] font-semibold text-ink">{r.item}</th>
                    <td className="px-5 py-4 text-muted"><span className="flex gap-2.5"><X className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden /><span><span className="sr-only">Manual: </span>{r.manual}</span></span></td>
                    <td className="bg-brand-50/50 px-5 py-4 text-ink"><span className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden /><span><span className="sr-only">{SITE.name}: </span>{r.nosso}</span></span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Transparência do cálculo (segunda seção navy) */}
      <section aria-labelledby="transparencia-titulo" className="bg-panel text-white">
        <div className={`${SECAO} grid gap-14 lg:grid-cols-2 lg:gap-20`}>
          <div>
            <SectionHeader id="transparencia-titulo" tone="dark" size="lg" eyebrow="A decisão continua sua" title="A IA lê. A conta segue a lei." voice="Você confirma." />
            <p className="mt-6 max-w-xl text-[1.0625rem] leading-7 text-white/75">
              A data do prazo nunca sai de um palpite da IA. Ela vem de regras fixas: dias úteis (CPC, art. 219), suspensão de 20/12 a 20/01 (art. 220), feriados nacionais e da Justiça Federal, dias corridos no penal e prazo em dobro. Você vê cada passo, e até alguém confirmar o prazo fica tracejado na Agenda.
            </p>
            <p className="mt-10">
              <Link href="/calculadora-de-prazo-processual" className="btn bg-on-primary px-5 py-3 text-ink hover:bg-white focus-visible:outline-white">
                Testar a mesma conta na calculadora grátis <ArrowRight className="size-4" aria-hidden />
              </Link>
            </p>
          </div>
          <ul className="grid gap-3 self-center text-small sm:grid-cols-2">
            {TRANSPARENCIA.map((x) => (
              <li key={x} className="flex gap-3 rounded-[14px] border border-white/12 bg-white/[0.04] p-5">
                <Check className="mt-0.5 size-4 shrink-0 text-panel-accent" aria-hidden /><span className="text-white/90">{x}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Segurança e LGPD */}
      <section aria-labelledby="seguranca-titulo" className={SECAO}>
        <div className="grid items-end gap-8 lg:grid-cols-[1fr_auto]">
          <div>
            <SectionHeader id="seguranca-titulo" size="lg" eyebrow="Segurança e LGPD" title="Sigilo profissional," voice="levado a sério." />
            <Link href="/seguranca" className="btn-ghost mt-8">Como protegemos seus dados <ArrowRight className="size-4" aria-hidden /></Link>
          </div>
          <Escudo size={176} className="hidden text-ink-2 lg:block" />
        </div>
        <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {SEGURANCA.map(({ icon, t, d }) => (
            <li key={t} className="rounded-[14px] border border-line bg-sheet p-6 shadow-sheet">
              <IconTile icon={icon} />
              <h3 className="mt-5 text-[1rem] leading-6 font-semibold text-ink">{t}</h3>
              <p className="mt-1.5 text-small text-ink-2">{d}</p>
            </li>
          ))}
        </ul>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="rounded-[14px] border border-line bg-sheet p-6 shadow-sheet sm:p-7">
            <h3 className="flex items-center gap-2 text-ui font-semibold text-ink"><ShieldCheck className="size-5 text-brand-700" aria-hidden /> O que fazemos</h3>
            <p className="mt-2 text-small text-ink-2">Conexões criptografadas, dados criptografados em repouso, pagamento direto no Pagar.me (o número do cartão não passa por nós) e exportação completa quando você quiser.</p>
          </div>
          <div className="rounded-[14px] border border-warn/30 bg-warn-50/60 p-6 sm:p-7">
            <h3 className="flex items-center gap-2 text-ui font-semibold text-ink"><CircleAlert className="size-5 text-warn" aria-hidden /> O que não fazemos (ainda)</h3>
            <p className="mt-2 text-small text-ink-2">Não capturamos o Domicílio Judicial Eletrônico nem intimações abertas só no portal do tribunal. Feriado municipal e suspensão de uma vara específica não entram sozinhos na conta: o prazo avisa para conferir.</p>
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
            eyebrow="Planos"
            title="Pague pelo número de OABs."
            voice="A equipe entra sem custo."
            lead="Todos os recursos em todos os planos. Só muda quantas OABs acompanhamos no DJEN."
          />
          <div className="mt-16"><Pricing /></div>
          <p className="mt-8 text-center"><Link href="/planos" className="btn-link">Comparar planos linha a linha e ver dúvidas de cobrança</Link></p>
        </div>
      </section>

      {/* FAQ */}
      <section id="perguntas" aria-labelledby="faq-titulo" className={`${SECAO} grid scroll-mt-20 gap-12 lg:grid-cols-[1fr_1.6fr] lg:gap-20`}>
        <div>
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
          <ul className="mt-10 grid gap-4 md:grid-cols-3">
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
          lead="Em poucos minutos você vê as publicações dos últimos 30 dias da sua OAB, resumidas e com o prazo contado."
          note="Sem fidelidade · cancele em Escritório › Plano, sem multa"
        />
      </section>
    </>
  );
}
