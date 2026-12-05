import type { Metadata } from "next";
import { SITE, legalIdentity } from "@/lib/site";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Termos de uso",
  description: `Termos de uso do ${SITE.name}: teste grátis, planos, pagamento, cancelamento, inadimplência, responsabilidades e limites do serviço.`,
  path: "/termos",
});

// ATENÇÃO: revisar com advogado antes de publicar. Razão social, CNPJ e foro vêm de
// NEXT_PUBLIC_LEGAL_NAME, NEXT_PUBLIC_LEGAL_CNPJ e NEXT_PUBLIC_LEGAL_FORO.
export default function Termos() {
  return (
    <article className="prose-adv mx-auto max-w-3xl px-4 py-16">
      <h1 className="font-display text-5xl">Termos de uso</h1>
      <p><em>Versão de 05/12/2026. Fornecedor: {legalIdentity()}.</em></p>
      <h2>1. O serviço</h2>
      <p>O {SITE.name} é um software que consulta o Diário de Justiça Eletrônico Nacional (DJEN) pelas inscrições na OAB informadas pelo escritório, organiza as comunicações, gera resumos com inteligência artificial, sugere prazos processuais com a memória de cálculo e envia lembretes dos prazos confirmados. Inclui agenda, quadro de tarefas, processos, clientes, financeiro básico e exportação de dados. O {SITE.name} não presta serviço jurídico.</p>
      <h2>2. Ferramenta de apoio</h2>
      <p>Os resumos e os prazos sugeridos são apoio à decisão. A conferência das intimações, a contagem final e o cumprimento dos prazos são responsabilidade exclusiva do advogado. O serviço não captura o Domicílio Judicial Eletrônico nem intimações abertas apenas nos portais dos tribunais, e pode não refletir feriados locais ou suspensões específicas.</p>
      <h2>3. Teste grátis</h2>
      <p>O teste de 7 dias, sem cartão, é concedido uma única vez por e-mail e por inscrição na OAB. Ao fim do teste sem assinatura, o escritório fica em modo leitura e a captura é pausada.</p>
      <h2>4. Planos e pagamento</h2>
      <p>Os planos são mensais, cobrados antecipadamente por cartão de crédito (renovação automática) ou Pix (cobrança gerada a cada ciclo), processados pelo Pagar.me. Não há fidelidade. O cancelamento é feito em Escritório › Plano e interrompe as renovações; o acesso continua até o fim do período pago, sem reembolso proporcional.</p>
      <h2>5. Inadimplência</h2>
      <p>Sem pagamento, o escritório mantém o uso por até 15 dias. Depois disso fica em modo leitura. Os dados são mantidos por pelo menos 90 dias após o encerramento, podendo ser exportados.</p>
      <h2>6. Uso adequado</h2>
      <p>O usuário declara ter legitimidade para monitorar as inscrições cadastradas e compromete-se a não usar o serviço para fins ilícitos, nem tentar acessar dados de outros escritórios.</p>
      <h2>7. Disponibilidade</h2>
      <p>O serviço depende da disponibilidade do DJEN e de provedores terceiros. Avisamos no app quando a captura estiver atrasada ou indisponível.</p>
      <h2>8. Alterações e foro</h2>
      <p>Mudanças relevantes destes termos e de preços serão comunicadas com 30 dias de antecedência.{" "}
        {SITE.legal.foro ? <>Fica eleito o foro de {SITE.legal.foro}, ressalvado o direito do consumidor de demandar no foro do seu domicílio.</> : <>Eventuais disputas serão resolvidas no foro do domicílio do contratante.</>}
      </p>
      <p>Contato: <a href={`mailto:${SITE.email}`}>{SITE.email}</a></p>
    </article>
  );
}
