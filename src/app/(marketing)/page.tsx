import type { Metadata } from "next";
import Link from "next/link";
import {
  Inbox, Calculator, CalendarCheck2, KanbanSquare, Smartphone, ShieldCheck, Sparkles, Users,
  FolderOpen, Contact, Wallet, Download, BellRing, Check, X, Lock, EyeOff, History, KeyRound, ArrowRight, CircleAlert,
  type LucideIcon,
} from "lucide-react";
import { ProductMock } from "@/components/marketing/product-mock";
import { FlowDemo } from "@/components/marketing/flow-demo";
import { Pricing } from "@/components/marketing/pricing";
import { FaqList } from "@/components/marketing/faq-list";
import { InboxScreen, BoardScreen, NotificationsScreen } from "@/components/marketing/app-screens";
import { SectionHeader, IconTile, CtaBand } from "@/components/marketing/section";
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

const STEPS = [
  { t: "Hoje", d: "Você informa sua OAB e cadastra o cartão. Nada é cobrado hoje e não há nada para instalar." },
  { t: "Em poucos minutos", d: "Buscamos no DJEN as publicações dos últimos 30 dias e resumimos cada uma." },
  { t: "Todo dia útil", d: "De hora em hora, das 6h às 20h, o que chega aparece lido, com o prazo contado." },
  { t: "Você decide", d: "Confere a conta e confirma. O prazo vai para a Agenda, vira cartão no Board e passa a gerar lembretes." },
];

type Feature = { icon: LucideIcon; t: string; d: string };

/** Recursos agrupados pelo que o advogado faz no dia: ler, cumprir prazo, tocar o escritório. */
const GRUPOS: { id: string; eyebrow: string; titulo: string; lead: string; itens: Feature[]; tela?: "inbox" | "board" }[] = [
  {
    id: "grupo-publicacoes", eyebrow: "Publicações", titulo: "O diário chega lido",
    lead: "Cada comunicação do DJEN entra numa caixa só, com título claro e o trecho importante marcado.",
    tela: "inbox",
    itens: [
      { icon: Inbox, t: "Caixa de publicações", d: "Tudo do DJEN numa caixa só, separado em Para ler, Com prazo a confirmar, Lidas e Sem providência." },
      { icon: Sparkles, t: "Resumo com IA", d: "Título em linguagem direta, resumo, providência sugerida e destaques de prazo, ordem, data e valor no texto." },
      { icon: FolderOpen, t: "Processos automáticos", d: "Publicação de processo novo cria a ficha sozinha. Ao cadastrar um processo, buscamos os últimos 30 dias." },
    ],
  },
  {
    id: "grupo-prazos", eyebrow: "Prazos", titulo: "Do prazo contado ao prazo cumprido",
    lead: "A conta fica à mostra, alguém confirma, e o prazo segue para a agenda e para o quadro da equipe.",
    tela: "board",
    itens: [
      { icon: Calculator, t: "Prazo com a conta", d: "Disponibilização, publicação, dia 1, dias pulados com o motivo e data fatal. Meta interna ajustável." },
      { icon: BellRing, t: "Lembretes que chegam", d: "Aviso no celular e no sino na meta, na véspera, no dia fatal e se vencer. Resumo do dia toda manhã." },
      { icon: CalendarCheck2, t: "Agenda da equipe", d: "Prazos, audiências e compromissos. O que ainda é sugestão aparece tracejado até alguém confirmar." },
      { icon: KanbanSquare, t: "Board de tarefas", d: "Cada prazo vira cartão com responsável: A fazer, Fazendo, Em revisão e Feito." },
    ],
  },
  {
    id: "grupo-escritorio", eyebrow: "Escritório", titulo: "O resto do escritório, sem planilha paralela",
    lead: "Clientes, financeiro e equipe no mesmo lugar dos processos. Seus dados saem quando você quiser.",
    itens: [
      { icon: Contact, t: "Clientes", d: "Cadastro com CPF ou CNPJ validado na hora, ligado aos processos do cliente." },
      { icon: Wallet, t: "Financeiro básico", d: "Lançamentos do escritório no mesmo lugar dos processos, sem planilha à parte." },
      { icon: Users, t: "Equipe sem custo extra", d: "Convide quem precisar por e-mail. O plano muda só pelo número de OABs monitoradas." },
      { icon: Smartphone, t: "No celular", d: "Web app instalável no Android e no iPhone, com notificação de publicação nova e de prazo." },
      { icon: Download, t: "Seus dados são seus", d: "Exporte processos, clientes, prazos, publicações, agenda, tarefas e financeiro em JSON ou CSV." },
    ],
  },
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

      {/* Hero */}
      <section aria-labelledby="hero-titulo" className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-16 pt-12 lg:grid-cols-[1fr_1fr] lg:gap-16 lg:pt-20">
        <div>
          <p className="badge border-brand/30 bg-brand-50 text-brand-700">DJEN pela OAB · de hora em hora nos dias úteis</p>
          <h1 id="hero-titulo" className="mt-6 text-display text-ink sm:text-[2.75rem]">
            Cada intimação lida.<br /><em className="font-semibold text-brand-700">Cada prazo contado.</em>
          </h1>
          <p className="mt-5 max-w-xl text-[1.0625rem] leading-7 text-ink-2">
            O {SITE.name} busca suas publicações no DJEN, resume cada uma com IA e sugere o prazo mostrando a conta dia a dia. Você confere, confirma e recebe os lembretes até o vencimento.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/comecar" className="btn-primary px-5 py-3 text-[0.9375rem]">Testar 7 dias grátis</Link>
            <a href="#demonstracao" className="btn-ghost px-5 py-3 text-[0.9375rem]">Ver funcionando</a>
          </div>
          <p className="mt-4 text-small text-muted">A partir de <span className="mono text-ink-2">{brl(entrada.priceCents)}</span>/mês · usuários ilimitados · cancele quando quiser</p>
          <ul className="mt-8 grid gap-3 border-t border-line pt-6 text-small text-ink-2 sm:grid-cols-3">
            {["Você confirma cada prazo", "Conta à mostra, sem palpite", "Exporte seus dados quando quiser"].map((x) => (
              <li key={x} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden />{x}</li>
            ))}
          </ul>
        </div>
        <ProductMock />
      </section>

      {/* Fatos em números */}
      <section aria-label={`O ${SITE.name} em números`} className="border-y border-line bg-sheet">
        <dl className="mx-auto grid max-w-6xl grid-cols-2 divide-line px-4 md:grid-cols-4 md:divide-x">
          {FATOS.map((f) => (
            <div key={f.v} className="flex flex-col-reverse justify-end gap-1 py-6 md:px-6 md:first:pl-0">
              <dt className="text-small text-muted">{f.d}</dt>
              <dd className="mono text-[1.375rem] font-semibold tracking-tight text-ink">{f.v}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Demonstração */}
      <section id="demonstracao" aria-labelledby="demo-titulo" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-20">
        <SectionHeader
          id="demo-titulo"
          eyebrow="Veja funcionando"
          title="Da publicação ao prazo confirmado, em três telas"
          lead="Exemplo com dados fictícios. Navegue pelas etapas com o mouse ou com as setas do teclado."
          className="max-w-3xl"
        />
        <div className="mt-10"><FlowDemo /></div>
      </section>

      {/* Como funciona */}
      <section aria-labelledby="como-titulo" className="border-y border-line bg-sheet">
        <div className="mx-auto max-w-6xl px-4 py-20">
          <SectionHeader id="como-titulo" eyebrow="Como funciona o teste" title="Da OAB ao primeiro prazo, no mesmo dia" />
          <ol className="mt-12 grid gap-8 md:grid-cols-4 md:gap-6">
            {STEPS.map((s, i) => (
              <li key={s.t} className="relative md:pr-2">
                <div className="flex items-center gap-3">
                  <span aria-hidden className="mono grid size-8 shrink-0 place-items-center rounded-full bg-ink text-small font-semibold text-sheet">{i + 1}</span>
                  {i < STEPS.length - 1 && <span aria-hidden className="hidden h-px flex-1 bg-line md:block" />}
                </div>
                <h3 className="mt-4 text-[1rem] text-ink">{s.t}</h3>
                <p className="mt-1.5 text-small text-ink-2">{s.d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Recursos, agrupados */}
      <section id="recursos" aria-labelledby="recursos-titulo" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-20">
        <SectionHeader
          id="recursos-titulo"
          eyebrow="Tudo num lugar"
          title="Publicações, prazos e o escritório inteiro, sem planilha paralela"
          className="max-w-3xl"
        />
        <div className="mt-14 space-y-20">
          {GRUPOS.map((g, gi) => (
            <section key={g.id} aria-labelledby={g.id} className={`grid items-start gap-10 ${g.tela ? "lg:grid-cols-2 lg:gap-14" : ""}`}>
              <div className={g.tela && gi % 2 === 1 ? "lg:order-2" : ""}>
                <p className="eyebrow">{g.eyebrow}</p>
                <h3 id={g.id} className="mt-3 text-heading text-ink sm:text-[1.5rem]">{g.titulo}</h3>
                <p className="mt-3 max-w-xl text-body text-ink-2">{g.lead}</p>
                <ul className={`mt-8 grid gap-x-8 gap-y-6 ${g.tela ? "" : "sm:grid-cols-2 lg:grid-cols-3"}`}>
                  {g.itens.map(({ icon, t, d }) => (
                    <li key={t} className="flex gap-4">
                      <IconTile icon={icon} />
                      <div>
                        <h4 className="text-ui font-semibold text-ink">{t}</h4>
                        <p className="mt-1 text-small text-ink-2">{d}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
              {g.tela === "inbox" && <InboxScreen />}
              {g.tela === "board" && <div className="lg:order-1"><BoardScreen /></div>}
            </section>
          ))}
        </div>
      </section>

      {/* Lembretes */}
      <section aria-labelledby="lembretes-titulo" className="border-y border-line bg-sheet">
        <div className="mx-auto grid max-w-6xl items-start gap-12 px-4 py-20 lg:grid-cols-2 lg:gap-14">
          <div>
            <SectionHeader id="lembretes-titulo" eyebrow="Lembretes" title="O prazo confirmado não fica esquecido na agenda" />
            <p className="mt-4 max-w-xl text-body text-ink-2">
              O responsável pelo prazo (ou quem confirmou, ou os sócios) recebe avisos no celular e no sino do app. Toda manhã, por volta das 7h, chega um resumo do dia: prazos que vencem, prazos a confirmar e publicações novas.
            </p>
            <dl className="mt-8 divide-y divide-line border-y border-line">
              {LEMBRETES.map((l, i) => (
                <div key={l.t} className="grid gap-1 py-3.5 sm:grid-cols-[9rem_1fr] sm:gap-4">
                  <dt className={`flex items-center gap-2 text-ui font-semibold ${i === 3 ? "text-danger" : "text-ink"}`}>
                    <span aria-hidden className={`size-2 rounded-full ${i === 3 ? "bg-danger" : "bg-brand-400"}`} />{l.t}
                  </dt>
                  <dd className="text-small text-ink-2">{l.d}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 text-small text-muted">Para receber no celular, basta adicionar o {SITE.name} à tela inicial e permitir as notificações.</p>
          </div>
          <NotificationsScreen />
        </div>
      </section>

      {/* Comparação */}
      <section aria-labelledby="compara-titulo" className="mx-auto max-w-6xl px-4 py-20">
        <SectionHeader
          id="compara-titulo"
          eyebrow="Antes e depois"
          title={<>Planilha e diário manual, ou o {SITE.name}</>}
          lead="O que muda na rotina de quem hoje lê o diário e controla prazo em planilha."
          className="max-w-3xl"
        />
        <div className="relative mt-10 overflow-x-auto rounded-2xl border border-line bg-sheet">
          <table className="w-full min-w-[640px] text-[0.875rem]">
            <caption className="sr-only">Comparação entre controle manual e o {SITE.name}</caption>
            <thead>
              <tr className="border-b border-line bg-sunken">
                <th scope="col" className="w-1/5 px-5 py-3 text-left text-overline text-muted">Tarefa</th>
                <th scope="col" className="px-5 py-3 text-left text-overline text-muted">Planilha e diário manual</th>
                <th scope="col" className="px-5 py-3 text-left text-overline text-brand-700">Com o {SITE.name}</th>
              </tr>
            </thead>
            <tbody>
              {COMPARE.map((r) => (
                <tr key={r.item} className="border-t border-line align-top first:border-t-0">
                  <th scope="row" className="px-5 py-4 text-left font-semibold text-ink">{r.item}</th>
                  <td className="px-5 py-4 text-muted"><span className="flex gap-2.5"><X className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden /><span><span className="sr-only">Manual: </span>{r.manual}</span></span></td>
                  <td className="bg-brand-50/50 px-5 py-4 text-ink"><span className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden /><span><span className="sr-only">{SITE.name}: </span>{r.nosso}</span></span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Transparência do cálculo */}
      <section aria-labelledby="transparencia-titulo" className="bg-ink text-sheet">
        <div className="mx-auto grid max-w-6xl gap-12 px-4 py-20 lg:grid-cols-2 lg:gap-14">
          <div>
            <p className="text-overline opacity-75">A decisão continua sua</p>
            <h2 id="transparencia-titulo" className="mt-3 text-title">A IA lê. A conta segue a lei. Você confirma.</h2>
            <p className="mt-4 max-w-xl text-body opacity-85">
              A data do prazo nunca sai de um palpite da IA. Ela vem de regras fixas: dias úteis (CPC, art. 219), suspensão de 20/12 a 20/01 (art. 220), feriados nacionais e da Justiça Federal, dias corridos no penal e prazo em dobro. Você vê cada passo, e até alguém confirmar o prazo fica tracejado na Agenda.
            </p>
            <p className="mt-8">
              <Link href="/calculadora-de-prazo-processual" className="btn bg-sheet text-ink hover:bg-sunken focus-visible:outline-sheet">
                Testar a mesma conta na calculadora grátis <ArrowRight className="size-4" aria-hidden />
              </Link>
            </p>
          </div>
          <ul className="grid gap-3 self-center text-small sm:grid-cols-2">
            {TRANSPARENCIA.map((x) => (
              <li key={x} className="flex gap-3 rounded-lg border border-sheet/15 bg-sheet/5 p-4">
                <Check className="mt-0.5 size-4 shrink-0 text-[#7fe3d4]" aria-hidden /><span className="opacity-90">{x}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Segurança e LGPD */}
      <section aria-labelledby="seguranca-titulo" className="mx-auto max-w-6xl px-4 py-20">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <SectionHeader id="seguranca-titulo" eyebrow="Segurança e LGPD" title="Sigilo profissional levado a sério" />
          <Link href="/seguranca" className="btn-ghost">Como protegemos seus dados <ArrowRight className="size-4" aria-hidden /></Link>
        </div>
        <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {SEGURANCA.map(({ icon, t, d }) => (
            <li key={t} className="card p-5">
              <IconTile icon={icon} />
              <h3 className="mt-4 text-ui font-semibold text-ink">{t}</h3>
              <p className="mt-1.5 text-small text-ink-2">{d}</p>
            </li>
          ))}
        </ul>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="card p-5 sm:p-6">
            <h3 className="flex items-center gap-2 text-ui font-semibold text-ink"><ShieldCheck className="size-5 text-brand-700" aria-hidden /> O que fazemos</h3>
            <p className="mt-2 text-small text-ink-2">Conexões criptografadas, dados criptografados em repouso, pagamento direto no Pagar.me (o número do cartão não passa por nós) e exportação completa quando você quiser.</p>
          </div>
          <div className="card p-5 sm:p-6">
            <h3 className="flex items-center gap-2 text-ui font-semibold text-ink"><CircleAlert className="size-5 text-warn" aria-hidden /> O que não fazemos (ainda)</h3>
            <p className="mt-2 text-small text-ink-2">Não capturamos o Domicílio Judicial Eletrônico nem intimações abertas só no portal do tribunal. Feriado municipal e suspensão de uma vara específica não entram sozinhos na conta: o prazo avisa para conferir.</p>
          </div>
        </div>
      </section>

      {/* Planos */}
      <section id="planos" aria-labelledby="planos-titulo" className="scroll-mt-20 border-y border-line bg-sheet">
        <div className="mx-auto max-w-6xl px-4 py-20">
          <SectionHeader
            id="planos-titulo"
            eyebrow="Planos"
            title="Pague pelo número de OABs. A equipe entra sem custo."
            lead="Todos os recursos em todos os planos. Só muda quantas OABs acompanhamos no DJEN."
            className="max-w-3xl"
          />
          <div className="mt-12"><Pricing /></div>
          <p className="mt-6 text-center"><Link href="/planos" className="btn-link">Comparar planos linha a linha e ver dúvidas de cobrança</Link></p>
        </div>
      </section>

      {/* FAQ */}
      <section id="perguntas" aria-labelledby="faq-titulo" className="mx-auto grid max-w-6xl scroll-mt-20 gap-10 px-4 py-20 lg:grid-cols-[1fr_2fr]">
        <div>
          <SectionHeader id="faq-titulo" eyebrow="Dúvidas" title="Perguntas frequentes" />
          <p className="mt-4 text-small text-ink-2">
            Não achou sua dúvida? Veja <Link href="/perguntas-frequentes" className="font-semibold text-brand-700 underline underline-offset-4">todas as perguntas</Link> ou use o chat no canto da tela.
          </p>
        </div>
        <FaqList items={FAQ} />
      </section>

      {/* Blog */}
      {posts.length > 0 && (
        <section aria-labelledby="blog-titulo" className="mx-auto max-w-6xl px-4 pb-16">
          <div className="flex items-end justify-between gap-4 border-t border-line pt-12">
            <SectionHeader id="blog-titulo" eyebrow="Blog" title="Guias sobre prazos e DJEN" />
            <Link href="/blog" className="btn-link shrink-0">Ver todos</Link>
          </div>
          <ul className="mt-8 grid gap-4 md:grid-cols-3">
            {posts.map((p) => (
              <li key={p.slug}>
                <Link href={`/blog/${p.slug}`} className="card group flex h-full flex-col p-5 transition-colors hover:border-line-strong/60 focus-visible:outline-2 focus-visible:outline-brand">
                  <p className="eyebrow">{p.category}</p>
                  <h3 className="mt-2 text-[1.0625rem] font-display leading-snug text-ink group-hover:underline group-hover:underline-offset-4">{p.title}</h3>
                  <p className="mt-2 line-clamp-2 text-small text-muted">{p.description}</p>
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
