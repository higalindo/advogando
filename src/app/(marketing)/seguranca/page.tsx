import type { Metadata } from "next";
import Link from "next/link";
import { Lock, KeyRound, History, EyeOff, Download, CreditCard, ServerCog, UserCheck } from "lucide-react";
import { FaqList } from "@/components/marketing/faq-list";
import { JsonLd } from "@/components/json-ld";
import { SITE, abs } from "@/lib/site";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Segurança, sigilo e LGPD",
  description: `Como o ${SITE.name} protege os dados do escritório: isolamento por escritório, acesso por função, trilha de auditoria, IA sem uso para treino, exportação completa e LGPD.`,
  path: "/seguranca",
});

const ITEMS = [
  { icon: Lock, t: "Isolamento por escritório", d: "Os dados ficam separados por escritório, e regras no próprio banco (Row Level Security) impedem que um escritório leia dados de outro." },
  { icon: KeyRound, t: "Acesso por função", d: "Sócios administram plano, IA, trilha de auditoria e exportação. A equipe entra por convite com o próprio e-mail; não há senha compartilhada." },
  { icon: History, t: "Trilha de auditoria", d: "Inclusão de OAB, convites, assinatura e exportações ficam registrados com a pessoa e o horário. Só sócios consultam." },
  { icon: EyeOff, t: "IA com limites claros", d: "Somente o texto da publicação, que já é público no DJEN, vai para o provedor de IA, sem autorização de uso para treino. O sócio pode desligar os resumos; a captura e a contagem continuam." },
  { icon: ServerCog, t: "Criptografia", d: "Conexões sempre por HTTPS (TLS) e dados criptografados em repouso pelo provedor de banco de dados." },
  { icon: CreditCard, t: "Pagamento fora dos nossos servidores", d: "Cartão e Pix são processados pelo Pagar.me. O número do cartão não passa pelo nosso sistema." },
  { icon: Download, t: "Portabilidade", d: "Exporte processos, clientes, prazos, publicações, agenda, tarefas e financeiro em JSON ou CSV, a qualquer momento." },
  { icon: UserCheck, t: "Decisão humana", d: "Nenhum prazo vira definitivo sem a confirmação de alguém do escritório. A IA sugere; o advogado decide." },
];

const FAQ = [
  { q: "Quem é o controlador dos dados dos meus clientes?", a: `O escritório. O ${SITE.name} atua como operador: trata esses dados apenas para prestar o serviço contratado, conforme a LGPD.` },
  { q: "A IA guarda o texto das minhas publicações?", a: "Não autorizamos o uso para treino de modelos. O texto é enviado apenas para gerar o resumo, e você pode desligar a IA em Escritório › IA." },
  { q: "O que acontece com meus dados se eu cancelar?", a: "O escritório fica em modo leitura. Mantemos os dados por pelo menos 90 dias após o encerramento para você exportar, e depois eles podem ser eliminados, salvo obrigação legal de guarda." },
  { q: "Como exerço meus direitos de titular?", a: `Escreva para ${SITE.legal.dpoEmail}. Respondemos pedidos de acesso, correção, portabilidade e eliminação.` },
];

export default function SegurancaPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-16">
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "BreadcrumbList",
        itemListElement: [{ "@type": "ListItem", position: 1, name: "Início", item: abs("/") }, { "@type": "ListItem", position: 2, name: "Segurança e LGPD", item: abs("/seguranca") }],
      }} />
      <nav aria-label="Trilha" className="text-sm text-muted"><Link href="/" className="hover:underline">Início</Link> › <span aria-current="page">Segurança e LGPD</span></nav>
      <h1 className="mt-4 max-w-3xl font-display text-5xl leading-tight">Segurança, sigilo e LGPD</h1>
      <p className="mt-5 max-w-3xl text-lg leading-8 text-ink-2">
        Advogado lida com informação sensível todo dia. Por isso explicamos aqui, sem letra miúda, como os dados do escritório são guardados, quem pode ver e o que vai para a IA.
      </p>
      <ul className="mt-12 grid gap-4 sm:grid-cols-2">
        {ITEMS.map(({ icon: Icon, t, d }) => (
          <li key={t} className="card flex gap-4 p-6">
            <Icon className="mt-1 h-6 w-6 shrink-0 text-brand-700" aria-hidden />
            <div>
              <h2 className="font-semibold">{t}</h2>
              <p className="mt-1 text-sm leading-6 text-ink-2">{d}</p>
            </div>
          </li>
        ))}
      </ul>

      <section aria-labelledby="limites" className="mt-12 rounded-2xl border border-line bg-sheet p-6">
        <h2 id="limites" className="font-display text-3xl">Limites que preferimos dizer antes</h2>
        <ul className="mt-4 list-disc space-y-2 pl-6 text-sm leading-6 text-ink-2">
          <li>O serviço depende da disponibilidade do DJEN. Se o diário ficar fora do ar, o app mostra a hora da última consulta bem-sucedida.</li>
          <li>Não capturamos o Domicílio Judicial Eletrônico nem intimações abertas apenas no portal do tribunal.</li>
          <li>O provedor de IA pode processar o texto fora do Brasil. Se preferir, desligue a IA.</li>
        </ul>
      </section>

      <section aria-labelledby="faq-seg" className="mx-auto mt-16 max-w-3xl">
        <h2 id="faq-seg" className="mb-6 font-display text-3xl">Perguntas sobre dados</h2>
        <FaqList items={FAQ} />
        <p className="mt-6 text-sm text-ink-2">Detalhes completos na <Link href="/privacidade" className="font-semibold text-brand-700 underline">Política de privacidade</Link> e nos <Link href="/termos" className="font-semibold text-brand-700 underline">Termos de uso</Link>.</p>
      </section>

      <div className="mt-16 text-center">
        <Link href="/comecar" className="btn-primary px-6 py-3 text-base">Testar 7 dias grátis, sem cartão</Link>
      </div>
    </div>
  );
}
