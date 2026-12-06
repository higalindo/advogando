import type { Metadata } from "next";
import { SITE, legalIdentity } from "@/lib/site";
import { pageMeta, breadcrumbLd } from "@/lib/seo";
import { JsonLd } from "@/components/json-ld";
import { BILLING_GRACE_DAYS, CARD_RENEWAL_TOLERANCE_DAYS } from "@/lib/plans";

export const metadata: Metadata = pageMeta({
  title: "Termos de uso",
  description: `Termos de uso do ${SITE.name}: teste grátis, planos, pagamento, cancelamento, inadimplência, responsabilidades e limites do serviço.`,
  path: "/termos",
});

// ATENÇÃO: revisar com advogado antes de publicar. Razão social, CNPJ e foro vêm de
// NEXT_PUBLIC_LEGAL_NAME, NEXT_PUBLIC_LEGAL_CNPJ e NEXT_PUBLIC_LEGAL_FORO.
export default function Termos() {
  return (
    <article className="mx-auto max-w-[calc(720px+2rem)] px-4 pt-12 sm:pt-16">
      <JsonLd data={breadcrumbLd([{ name: "Termos de uso", path: "/termos" }])} />
      <p className="overline-rule text-overline text-muted">Institucional</p>
      <h1 className="mt-5 font-display text-[2.25rem] leading-[1.04] font-semibold tracking-[-0.03em] text-ink sm:text-[3rem]">Termos de uso</h1>
      <p className="mt-4 font-serif text-[1.1875rem] leading-[1.75rem] italic text-brand-700">As regras do serviço, em linguagem direta.</p>
      <dl className="mt-8 grid gap-x-6 gap-y-2 rounded-[14px] border border-line bg-sheet p-5 text-small shadow-sheet sm:grid-cols-[auto_1fr] sm:p-6">
        <dt className="text-muted">Versão</dt><dd className="mono text-ink">05/12/2026</dd>
        <dt className="text-muted">Fornecedor</dt><dd className="text-ink">{legalIdentity()}</dd>
      </dl>
      <div className="prose-adv text-document mt-6 max-w-[720px]!">
      <h2>1. O serviço</h2>
      <p>O {SITE.name} é um software que consulta o Diário de Justiça Eletrônico Nacional (DJEN) pelas inscrições na OAB informadas pelo escritório, organiza as comunicações, gera resumos com inteligência artificial, sugere prazos processuais com a memória de cálculo e envia lembretes dos prazos confirmados. Inclui agenda, quadro de tarefas, processos, clientes, financeiro básico e exportação de dados. O {SITE.name} não presta serviço jurídico.</p>
      <h2>2. Ferramenta de apoio</h2>
      <p>Os resumos e os prazos sugeridos são apoio à decisão. A conferência das intimações, a contagem final e o cumprimento dos prazos são responsabilidade exclusiva do advogado. O serviço não captura o Domicílio Judicial Eletrônico nem intimações abertas apenas nos portais dos tribunais, e pode não refletir feriados locais ou suspensões específicas.</p>
      <h2>3. Teste grátis</h2>
      <p>O teste grátis dura 7 dias e começa quando o cartão de crédito é cadastrado em Escritório › Plano. Nada é cobrado durante o teste. O cartão é validado pela Stripe ao ser cadastrado, sem cobrança. A primeira cobrança do plano escolhido (a mensalidade, no plano mensal, ou o valor do ano, no plano anual) é feita automaticamente no 8º dia, salvo se a assinatura for cancelada durante o teste. O teste é concedido uma única vez por e-mail, CPF/CNPJ do pagador, cartão e inscrição na OAB. A mesma OAB pode ser cadastrada em mais de um escritório, mas o teste dela é um só: se uma OAB que já teve o teste em outra conta for cadastrada ou incluída, avisamos antes e pedimos a sua concordância. Concordando, o escritório começa sem teste (no cadastro) ou o teste em andamento termina na hora (ao incluir a OAB durante o teste, inclusive como OAB adicional de um plano com mais OABs), e o plano é cobrado no ato no cartão de crédito. Ao incluir a OAB durante o teste, o teste termina quando o pagamento é confirmado; se o cartão for recusado, nada é cobrado, a OAB não é incluída e o teste continua. Sem concordância, a OAB não é incluída. Cancelado o teste, o acesso continua até o fim dele; depois, o escritório fica em modo leitura e a captura é pausada.</p>
      <h2 id="assinatura">4. Planos, pagamento e cancelamento</h2>
      <p>Os planos podem ser mensais ou anuais, cobrados antecipadamente e somente no cartão de crédito, com renovação automática ao fim de cada período. Os pagamentos são processados pela Stripe; o número do cartão não passa pelos nossos servidores. No plano anual, você tem 12 meses pelo preço de 10 mensalidades (inclusive as OABs adicionais), cobrados de uma vez, e a renovação é anual. É possível trocar do plano mensal para o anual a qualquer momento em Escritório › Plano: o valor do ano é cobrado na hora no cartão cadastrado e o período anual começa a contar a partir do fim do mês já pago. Não há fidelidade nem multa. O cancelamento pode ser feito a qualquer momento por um sócio em Escritório › Plano e interrompe as cobranças futuras. Cancelada durante o teste, nada é cobrado. Cancelada depois de uma cobrança, o acesso continua até o fim do período já pago, sem reembolso proporcional do período em curso (mês ou ano), salvo quando a lei exigir.</p>
      <p>Direito de arrependimento (art. 49 do Código de Defesa do Consumidor): em até 7 dias contados da primeira cobrança, você pode desistir da assinatura e pedir a devolução integral desse valor pelo suporte (<a href={`mailto:${SITE.email}`}>{SITE.email}</a>). O valor é estornado pelo mesmo meio de pagamento.</p>
      <h2>5. Inadimplência</h2>
      <p>Sem pagamento, o escritório mantém o uso por até {BILLING_GRACE_DAYS} dias depois do vencimento; na renovação por cartão de crédito, somam-se mais {CARD_RENEWAL_TOLERANCE_DAYS} dias de tolerância para a confirmação do pagamento. Depois disso fica em modo leitura e a captura é pausada, até a regularização. Os dados são mantidos por pelo menos 90 dias após o encerramento, podendo ser exportados.</p>
      <h2>6. Uso adequado</h2>
      <p>O usuário declara ter legitimidade para monitorar as inscrições cadastradas e compromete-se a não usar o serviço para fins ilícitos, nem tentar acessar dados de outros escritórios.</p>
      <h2>7. Disponibilidade</h2>
      <p>O serviço depende da disponibilidade do DJEN e de provedores terceiros. Avisamos no app quando a captura estiver atrasada ou indisponível.</p>
      <h2>8. Alterações e foro</h2>
      <p>Mudanças relevantes destes termos e de preços serão comunicadas com 30 dias de antecedência.{" "}
        {SITE.legal.foro ? <>Fica eleito o foro de {SITE.legal.foro}, ressalvado o direito do consumidor de demandar no foro do seu domicílio.</> : <>Eventuais disputas serão resolvidas no foro do domicílio do contratante.</>}
      </p>
      <p>Contato: <a href={`mailto:${SITE.email}`}>{SITE.email}</a></p>
      </div>
    </article>
  );
}
