import type { Metadata } from "next";
import Link from "next/link";
import {
  Inbox, Calculator, CalendarCheck2, KanbanSquare, Smartphone, ShieldCheck, Sparkles, Users,
  FolderOpen, Contact, Wallet, Download, BellRing, Check, X, Lock, EyeOff, History, KeyRound,
} from "lucide-react";
import { ProductMock } from "@/components/marketing/product-mock";
import { FlowDemo } from "@/components/marketing/flow-demo";
import { Pricing } from "@/components/marketing/pricing";
import { FaqList } from "@/components/marketing/faq-list";
import { JsonLd } from "@/components/json-ld";
import { FAQ } from "@/lib/faq";
import { PLANS, PLAN_FEATURES, brl } from "@/lib/plans";
import { SITE, abs } from "@/lib/site";
import { pageMeta } from "@/lib/seo";
import { getAllPosts } from "@/lib/blog";

export const metadata: Metadata = {
  ...pageMeta({ title: "Software jurídico com IA para publicações e prazos", description: SITE.description, path: "/" }),
  title: { absolute: `${SITE.name}: software jurídico com IA para publicações e prazos` },
};

const STEPS = [
  { t: "Hoje", d: "Você informa sua OAB. Sem cartão, sem implantação, sem instalar nada." },
  { t: "Em poucos minutos", d: "Buscamos no DJEN as publicações dos últimos 30 dias e resumimos cada uma." },
  { t: "Todo dia útil", d: "De hora em hora, das 6h às 20h, o que chega aparece lido, com o prazo contado." },
  { t: "Você decide", d: "Confere a conta e confirma. O prazo vai para a Agenda, vira cartão no Board e passa a gerar lembretes." },
];

const FEATURES = [
  { icon: Inbox, t: "Caixa de publicações", d: "Tudo do DJEN numa caixa só, separado em Para ler, Com prazo a confirmar, Lidas e Sem providência." },
  { icon: Sparkles, t: "Resumo com IA", d: "Título em linguagem direta, resumo, providência sugerida e destaques de prazo, ordem, data e valor no texto." },
  { icon: Calculator, t: "Prazo com a conta", d: "Disponibilização, publicação, dia 1, dias pulados com o motivo e data fatal. Meta interna ajustável." },
  { icon: BellRing, t: "Lembretes que chegam", d: "Aviso no celular e no sino na meta, na véspera, no dia fatal e se vencer. Resumo do dia toda manhã." },
  { icon: CalendarCheck2, t: "Agenda da equipe", d: "Prazos, audiências e compromissos. O que ainda é sugestão aparece tracejado até alguém confirmar." },
  { icon: KanbanSquare, t: "Board de tarefas", d: "Cada prazo vira cartão com responsável: A fazer, Fazendo, Em revisão e Feito." },
  { icon: FolderOpen, t: "Processos automáticos", d: "Publicação de processo novo cria a ficha sozinha. Ao cadastrar um processo, buscamos os últimos 30 dias." },
  { icon: Contact, t: "Clientes", d: "Cadastro com CPF ou CNPJ validado na hora, ligado aos processos do cliente." },
  { icon: Wallet, t: "Financeiro básico", d: "Lançamentos do escritório no mesmo lugar dos processos, sem planilha à parte." },
  { icon: Users, t: "Equipe sem custo extra", d: "Convide quem precisar por e-mail. O plano muda só pelo número de OABs monitoradas." },
  { icon: Smartphone, t: "No celular", d: "Web app instalável no Android e no iPhone, com notificação de publicação nova e de prazo." },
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

export default function Home() {
  const posts = getAllPosts().slice(0, 3);
  const prices = Object.values(PLANS).map((p) => p.priceCents);
  return (
    <>
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "SoftwareApplication", "@id": abs("/#software"), name: SITE.name, url: SITE.url,
        applicationCategory: "BusinessApplication", applicationSubCategory: "Software jurídico", operatingSystem: "Web, Android, iOS", inLanguage: "pt-BR",
        description: SITE.description, featureList: PLAN_FEATURES, publisher: { "@id": abs("/#organizacao") },
        offers: {
          "@type": "AggregateOffer", priceCurrency: "BRL", lowPrice: (Math.min(...prices) / 100).toFixed(2), highPrice: (Math.max(...prices) / 100).toFixed(2), offerCount: prices.length,
          offers: Object.values(PLANS).map((p) => ({ "@type": "Offer", name: p.name, price: (p.priceCents / 100).toFixed(2), priceCurrency: "BRL", url: abs(`/comecar?plano=${p.code}`) })),
        },
      }} />

      {/* Hero */}
      <section aria-labelledby="hero-titulo" className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-16 pt-12 lg:grid-cols-[1.05fr_1fr] lg:pt-20">
        <div>
          <p className="badge border-brand/30 bg-brand-50 text-brand-700">DJEN pela OAB · de hora em hora nos dias úteis</p>
          <h1 id="hero-titulo" className="mt-5 font-display text-5xl leading-[1.05] tracking-tight sm:text-6xl">
            Cada intimação lida.<br /><em className="text-brand-700">Cada prazo contado.</em>
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-8 text-ink-2">
            O {SITE.name} busca suas publicações no DJEN, resume cada uma com IA e sugere o prazo mostrando a conta dia a dia. Você confere, confirma e recebe os lembretes até o vencimento.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/comecar" className="btn-primary px-6 py-3 text-base">Testar 7 dias grátis, sem cartão</Link>
            <a href="#demonstracao" className="btn-ghost px-6 py-3 text-base">Ver funcionando</a>
          </div>
          <p className="mt-4 text-sm text-muted">A partir de {brl(PLANS.mesa.priceCents)}/mês · usuários ilimitados · cancele quando quiser</p>
          <ul className="mt-6 grid gap-2 text-sm text-ink-2 sm:grid-cols-3">
            {["Você confirma cada prazo", "Conta à mostra, sem palpite", "Exporte seus dados quando quiser"].map((x) => (
              <li key={x} className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden />{x}</li>
            ))}
          </ul>
        </div>
        <ProductMock />
      </section>

      {/* Demonstração */}
      <section id="demonstracao" aria-labelledby="demo-titulo" className="scroll-mt-20 border-y border-line bg-sheet">
        <div className="mx-auto max-w-6xl px-4 py-16">
          <p className="eyebrow">Veja funcionando</p>
          <h2 id="demo-titulo" className="mt-2 max-w-3xl font-display text-4xl">Da publicação ao prazo confirmado, em três telas</h2>
          <p className="mt-3 max-w-2xl text-ink-2">Exemplo com dados fictícios. Navegue pelas etapas com o mouse ou com as setas do teclado.</p>
          <div className="mt-8"><FlowDemo /></div>
        </div>
      </section>

      {/* Como funciona */}
      <section aria-labelledby="como-titulo" className="mx-auto max-w-6xl px-4 py-16">
        <p className="eyebrow">Como funciona o teste</p>
        <h2 id="como-titulo" className="mt-2 font-display text-4xl">Da OAB ao primeiro prazo, no mesmo dia</h2>
        <ol className="mt-10 grid gap-6 md:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.t}>
              <span aria-hidden className="grid h-9 w-9 place-items-center rounded-full bg-ink font-semibold text-white">{i + 1}</span>
              <h3 className="mt-4 font-semibold">{s.t}</h3>
              <p className="mt-1 text-sm leading-6 text-ink-2">{s.d}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Recursos */}
      <section id="recursos" aria-labelledby="recursos-titulo" className="scroll-mt-20 border-y border-line bg-sheet">
        <div className="mx-auto max-w-6xl px-4 py-20">
          <p className="eyebrow">Tudo num lugar</p>
          <h2 id="recursos-titulo" className="mt-2 max-w-2xl font-display text-4xl">Publicações, prazos e o escritório inteiro, sem planilha paralela</h2>
          <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map(({ icon: Icon, t, d }) => (
              <li key={t} className="card p-5">
                <Icon className="h-6 w-6 text-brand-700" aria-hidden />
                <h3 className="mt-4 font-semibold">{t}</h3>
                <p className="mt-1 text-sm leading-6 text-ink-2">{d}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Lembretes */}
      <section aria-labelledby="lembretes-titulo" className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 lg:grid-cols-2">
        <div>
          <p className="eyebrow">Lembretes</p>
          <h2 id="lembretes-titulo" className="mt-2 font-display text-4xl">O prazo confirmado não fica esquecido na agenda</h2>
          <p className="mt-4 leading-7 text-ink-2">
            O responsável pelo prazo (ou quem confirmou, ou os sócios) recebe avisos no celular e no sino do app. Toda manhã, por volta das 7h, chega um resumo do dia: prazos que vencem, prazos a confirmar e publicações novas. Para receber no celular, basta adicionar o {SITE.name} à tela inicial e permitir as notificações.
          </p>
        </div>
        <ol className="relative space-y-4 border-l-2 border-line pl-6">
          {LEMBRETES.map((l, i) => (
            <li key={l.t} className="relative">
              <span aria-hidden className={`absolute -left-[33px] top-1.5 h-4 w-4 rounded-full border-2 ${i === 3 ? "border-danger bg-danger-50" : "border-brand-600 bg-brand-50"}`} />
              <div className="card p-4">
                <h3 className="font-semibold">{l.t}</h3>
                <p className="text-sm text-ink-2">{l.d}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* Comparação */}
      <section aria-labelledby="compara-titulo" className="border-y border-line bg-sheet">
        <div className="mx-auto max-w-6xl px-4 py-20">
          <p className="eyebrow">Antes e depois</p>
          <h2 id="compara-titulo" className="mt-2 max-w-3xl font-display text-4xl">Planilha e diário manual, ou o {SITE.name}</h2>
          <p className="mt-3 max-w-2xl text-ink-2">O que muda na rotina de quem hoje lê o diário e controla prazo em planilha.</p>
          <div className="relative mt-8 overflow-x-auto rounded-2xl border border-line">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">Comparação entre controle manual e o {SITE.name}</caption>
              <thead className="bg-sunken">
                <tr>
                  <th scope="col" className="p-4 text-left font-semibold">Tarefa</th>
                  <th scope="col" className="p-4 text-left font-semibold">Planilha e diário manual</th>
                  <th scope="col" className="p-4 text-left font-semibold">Com o {SITE.name}</th>
                </tr>
              </thead>
              <tbody>
                {COMPARE.map((r) => (
                  <tr key={r.item} className="border-t border-line align-top">
                    <th scope="row" className="p-4 text-left font-semibold">{r.item}</th>
                    <td className="p-4 text-ink-2"><span className="flex gap-2"><X className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />{r.manual}</span></td>
                    <td className="p-4 text-ink"><span className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden />{r.nosso}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Transparência do cálculo */}
      <section aria-labelledby="transparencia-titulo" className="bg-ink text-white">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-20 lg:grid-cols-2">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-white/70">A decisão continua sua</p>
            <h2 id="transparencia-titulo" className="mt-2 font-display text-4xl">A IA lê. A conta segue a lei. Você confirma.</h2>
            <p className="mt-4 leading-7 text-white/80">
              A data do prazo nunca sai de um palpite da IA. Ela vem de regras fixas: dias úteis (CPC, art. 219), suspensão de 20/12 a 20/01 (art. 220), feriados nacionais e da Justiça Federal, dias corridos no penal e prazo em dobro. Você vê cada passo, e até alguém confirmar o prazo fica tracejado na Agenda.
            </p>
            <p className="mt-6">
              <Link href="/calculadora-de-prazo-processual" className="btn bg-white text-[#0b1b33] hover:bg-white/90">Testar a mesma conta na calculadora grátis</Link>
            </p>
          </div>
          <ul className="space-y-3 text-sm text-white/90">
            {[
              "Trecho do texto que fixou o prazo, destacado",
              "Lista dos dias que não contaram, com o motivo legal",
              "Meta interna antes do fatal, ajustável pelo escritório",
              "Aviso quando feriado local pode prorrogar a data",
              "Aviso quando a publicação é cancelada no DJEN",
              "Nada de prazo definitivo sem confirmação humana",
            ].map((x) => (
              <li key={x} className="flex gap-3 rounded-xl border border-white/15 bg-white/5 p-4"><Check className="h-4 w-4 shrink-0 text-[#7fe3d4]" aria-hidden /><span>{x}</span></li>
            ))}
          </ul>
        </div>
      </section>

      {/* Segurança e LGPD */}
      <section aria-labelledby="seguranca-titulo" className="mx-auto max-w-6xl px-4 py-20">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow">Segurança e LGPD</p>
            <h2 id="seguranca-titulo" className="mt-2 max-w-2xl font-display text-4xl">Sigilo profissional levado a sério</h2>
          </div>
          <Link href="/seguranca" className="btn-ghost">Como protegemos seus dados</Link>
        </div>
        <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {SEGURANCA.map(({ icon: Icon, t, d }) => (
            <li key={t} className="card p-5">
              <Icon className="h-6 w-6 text-brand-700" aria-hidden />
              <h3 className="mt-4 font-semibold">{t}</h3>
              <p className="mt-1 text-sm leading-6 text-ink-2">{d}</p>
            </li>
          ))}
        </ul>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <div className="card p-5 text-sm leading-6 text-ink-2">
            <h3 className="flex items-center gap-2 font-semibold text-ink"><ShieldCheck className="h-5 w-5 text-brand-700" aria-hidden /> O que fazemos</h3>
            <p className="mt-2">Conexões criptografadas, dados criptografados em repouso, pagamento direto no Pagar.me (o número do cartão não passa por nós) e exportação completa quando você quiser.</p>
          </div>
          <div className="card p-5 text-sm leading-6 text-ink-2">
            <h3 className="font-semibold text-ink">O que não fazemos (ainda)</h3>
            <p className="mt-2">Não capturamos o Domicílio Judicial Eletrônico nem intimações abertas só no portal do tribunal. Feriado municipal e suspensão de uma vara específica não entram sozinhos na conta: o prazo avisa para conferir.</p>
          </div>
        </div>
      </section>

      {/* Planos */}
      <section id="planos" aria-labelledby="planos-titulo" className="scroll-mt-20 border-y border-line bg-sheet">
        <div className="mx-auto max-w-6xl px-4 py-20">
          <p className="eyebrow">Planos</p>
          <h2 id="planos-titulo" className="mt-2 font-display text-4xl">Pague pelo número de OABs. A equipe entra sem custo.</h2>
          <div className="mt-10"><Pricing /></div>
          <p className="mt-6 text-center"><Link href="/planos" className="btn-link">Comparar planos linha a linha e ver dúvidas de cobrança</Link></p>
        </div>
      </section>

      {/* FAQ */}
      <section id="perguntas" aria-labelledby="faq-titulo" className="mx-auto max-w-3xl scroll-mt-20 px-4 py-20">
        <h2 id="faq-titulo" className="mb-8 text-center font-display text-4xl">Perguntas frequentes</h2>
        <FaqList items={FAQ} />
      </section>

      {/* Blog */}
      {posts.length > 0 && (
        <section aria-labelledby="blog-titulo" className="mx-auto max-w-6xl px-4 pb-10">
          <div className="flex items-end justify-between">
            <h2 id="blog-titulo" className="font-display text-3xl">Guias sobre prazos e DJEN</h2>
            <Link href="/blog" className="btn-link">Ver todos</Link>
          </div>
          <ul className="mt-6 grid gap-4 md:grid-cols-3">
            {posts.map((p) => (
              <li key={p.slug}>
                <Link href={`/blog/${p.slug}`} className="card block h-full p-5 transition hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-brand">
                  <p className="eyebrow">{p.category}</p>
                  <h3 className="mt-2 font-semibold leading-snug">{p.title}</h3>
                  <p className="mt-2 line-clamp-2 text-sm text-muted">{p.description}</p>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* CTA final */}
      <section aria-labelledby="cta-titulo" className="mx-auto max-w-6xl px-4 pt-10">
        <div className="card flex flex-col items-center gap-4 bg-gradient-to-br from-brand-50 to-sheet p-10 text-center">
          <h2 id="cta-titulo" className="font-display text-4xl">Comece o dia sabendo o que chegou e o que vence.</h2>
          <p className="max-w-xl text-ink-2">Em poucos minutos você vê as publicações dos últimos 30 dias da sua OAB, resumidas e com o prazo contado.</p>
          <Link href="/comecar" className="btn-primary px-6 py-3 text-base">Testar 7 dias grátis, sem cartão</Link>
          <p className="text-xs text-muted">Sem fidelidade · cancele em Escritório › Plano, sem multa</p>
        </div>
      </section>
    </>
  );
}
