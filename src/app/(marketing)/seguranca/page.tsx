import type { Metadata } from "next";
import Link from "next/link";
import { Lock, KeyRound, History, EyeOff, Download, CreditCard, ServerCog, UserCheck, CircleAlert } from "lucide-react";
import { FaqList } from "@/components/marketing/faq-list";
import { Breadcrumb, CtaBand, IconTile, Overline, SectionHeader } from "@/components/marketing/section";
import { Escudo } from "@/components/illustrations";
import { JsonLd } from "@/components/json-ld";
import { EXTENSAO_CHROME_URL, SITE } from "@/lib/site";
import { breadcrumbLd, pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Segurança, sigilo e LGPD",
  description: `Como o ${SITE.name} protege os dados do escritório: isolamento, acesso por função, trilha de auditoria, limites da IA, exportação e LGPD.`,
  path: "/seguranca",
});

const ITEMS = [
  { icon: Lock, t: "Isolamento por escritório", d: "Os dados ficam separados por escritório, e regras no próprio banco (Row Level Security) impedem que um escritório leia dados de outro." },
  { icon: KeyRound, t: "Acesso por função", d: "Só sócios trocam ou cancelam o plano; IA, trilha de auditoria e exportação dependem das permissões que o escritório concede (por padrão, só os sócios). A equipe entra por convite com o próprio e-mail; não há senha compartilhada." },
  { icon: History, t: "Trilha de auditoria", d: "Inclusão de OAB, convites, assinatura e exportações ficam registrados com a pessoa e o horário. Por padrão, só sócios consultam." },
  { icon: EyeOff, t: "IA com limites claros", d: "Só o necessário para cada tarefa vai para o provedor de IA e, quando o provedor oferece a opção, configuramos para que não seja usado em treino. O escritório pode desligar a IA; a captura e a contagem continuam." },
  { icon: ServerCog, t: "Criptografia", d: "Conexões sempre por HTTPS (TLS) e dados criptografados em repouso pelo provedor de banco de dados." },
  { icon: CreditCard, t: "Pagamento fora dos nossos servidores", d: "Os pagamentos no cartão de crédito são processados pela Stripe. O número do cartão não passa pelo nosso sistema." },
  { icon: Download, t: "Portabilidade", d: "Exporte processos, clientes, prazos, publicações, agenda, tarefas e financeiro em JSON ou CSV, a qualquer momento." },
  { icon: UserCheck, t: "Decisão humana", d: "Nenhum prazo vira definitivo sem a confirmação de alguém do escritório. A IA sugere; o advogado decide." },
];

const FAQ = [
  { q: "Quem é o controlador dos dados dos meus clientes?", a: `O escritório. O ${SITE.name} atua como operador: trata esses dados apenas para prestar o serviço contratado, conforme a LGPD.` },
  { q: "A IA guarda o texto das minhas publicações?", a: "O texto é enviado apenas para a tarefa pedida (como gerar o resumo) e, quando o provedor oferece a opção, configuramos para que não seja usado no treinamento de modelos. O provedor pode reter o conteúdo por prazo limitado, conforme as políticas dele. Você pode desligar a IA em Escritório › IA." },
  { q: "O que acontece com meus dados se eu cancelar?", a: "O escritório fica em modo leitura. Mantemos os dados por pelo menos 90 dias após o encerramento para você exportar, e depois eles podem ser eliminados, salvo obrigação legal de guarda." },
  { q: "Como exerço meus direitos de titular?", a: `Escreva para ${SITE.legal.dpoEmail}. Respondemos pedidos de acesso, correção, portabilidade e eliminação.` },
];

export default function SegurancaPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 pt-12 sm:pt-16">
      <JsonLd data={breadcrumbLd([{ name: "Segurança e LGPD", path: "/seguranca" }])} />
      <Breadcrumb items={[{ href: "/", label: "Início" }, { label: "Segurança e LGPD" }]} />
      <div className="mt-10 grid items-center gap-10 lg:grid-cols-[1fr_auto]">
        <div>
          <Overline>Segurança e LGPD</Overline>
          <h1 className="mt-5 max-w-3xl font-display text-[2.25rem] leading-[1.04] font-semibold tracking-[-0.03em] text-ink sm:text-[3rem] lg:text-[3.75rem]">Segurança, sigilo e LGPD.<br /><em className="font-serif font-medium italic text-brand-700">Sem letra miúda.</em></h1>
          <p className="mt-6 max-w-2xl text-[1.0625rem] leading-7 text-ink-2">
            Advogado lida com informação sensível todo dia. Por isso explicamos aqui como os dados do escritório são guardados, quem pode ver e o que vai para a IA.
          </p>
        </div>
        <Escudo size={200} className="hidden text-ink-2 lg:block" />
      </div>

      <ul className="revela-grupo mt-16 grid gap-4 sm:grid-cols-2">
        {ITEMS.map(({ icon, t, d }) => (
          <li key={t} className="cartao-vivo flex gap-4 rounded-[14px] border border-line bg-sheet p-6 shadow-sheet">
            <IconTile icon={icon} />
            <div>
              <h2 className="text-[1rem] leading-6 font-semibold text-ink">{t}</h2>
              <p className="mt-1.5 max-w-[60ch] text-small text-ink-2">{d}</p>
            </div>
          </li>
        ))}
      </ul>

      <section aria-labelledby="limites" className="revela-tela mt-14 rounded-[14px] border border-warn/30 bg-warn-50/70 p-6 sm:p-8">
        <h2 id="limites" className="flex items-center gap-2.5 text-title-2 text-ink"><CircleAlert className="size-5 shrink-0 text-warn" aria-hidden />Limites que preferimos dizer antes</h2>
        <ul className="revela-grupo mt-4 space-y-2.5 text-small text-ink-2">
          {[
            "O serviço depende da disponibilidade do DJEN. Se o diário ficar fora do ar, o app mostra a hora da última consulta bem-sucedida.",
            `Não capturamos sozinhos o Domicílio Judicial Eletrônico nem intimações abertas apenas no portal do tribunal. Essas você traz pelo Colar intimação${EXTENSAO_CHROME_URL ? " ou pela extensão para o Chrome" : ""}.`,
            "O provedor de IA pode processar o texto fora do Brasil. Se preferir, desligue a IA.",
          ].map((x) => <li key={x} className="flex gap-2.5"><span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-warn" />{x}</li>)}
        </ul>
      </section>

      <section aria-labelledby="faq-seg" className="mt-24 grid gap-10 lg:grid-cols-[1fr_1.6fr] lg:gap-20">
        <div className="revela">
          <SectionHeader id="faq-seg" eyebrow="LGPD" title="Perguntas sobre dados" voice="e sobre a IA." />
          <p className="mt-4 text-small text-ink-2">Detalhes completos na <Link href="/privacidade" className="font-semibold text-brand-700 underline underline-offset-4">Política de privacidade</Link> e nos <Link href="/termos" className="font-semibold text-brand-700 underline underline-offset-4">Termos de uso</Link>.</p>
        </div>
        <FaqList items={FAQ} />
      </section>

      <div className="mt-24">
        <CtaBand title="Comece o dia sabendo o que chegou e o que vence." note="Sem fidelidade · cancele quando quiser" />
      </div>
    </div>
  );
}
