import { SITE } from "@/lib/site";
import { ANNUAL_FREE_MONTHS, BILLING_GRACE_DAYS, EXTRA_OAB_CENTS, EXTRA_OAB_PLAN, PLANS, TRIAL_RULE, brl, planTotalCents } from "@/lib/plans";

export type FaqItem = { q: string; a: string };

/** Perguntas gerais (home e /perguntas-frequentes). */
export const FAQ: FaqItem[] = [
  { q: "Como funciona o teste grátis?", a: `${TRIAL_RULE} Se o plano não for cancelado durante o teste, a primeira cobrança (a mensalidade ou, no plano anual, o valor do ano) é feita automaticamente no 8º dia. O teste vale uma vez por e-mail, CPF/CNPJ, cartão e OAB. A mesma OAB pode estar em mais de um escritório: se ela já teve o teste em outra conta, avisamos ao incluí-la e, se você concordar, o escritório começa sem teste (ou o teste em andamento termina) e o plano é cobrado na hora no cartão de crédito. Se o cartão for recusado, nada é cobrado e a OAB não é incluída.` },
  { q: "De onde vêm as publicações?", a: "Do DJEN, o Diário de Justiça Eletrônico Nacional do CNJ, consultado pela sua OAB de hora em hora nos dias úteis (6h às 20h) e uma vez às 9h no sábado e no domingo. Ao cadastrar a OAB, buscamos também os últimos 30 dias." },
  { q: "A IA decide o prazo?", a: "Não. A IA lê a publicação e indica quantos dias o ato concede. A data é calculada por regras fixas (dias úteis, feriados, suspensão de fim de ano, prazo em dobro) e aparece com a conta dia a dia. O prazo só vira definitivo quando alguém do escritório confirma." },
  { q: "Como funcionam os lembretes de prazo?", a: "Depois de confirmado, o prazo gera avisos no celular (notificação do web app) e no sino do app: na meta interna, na véspera, no dia fatal e se vencer sem baixa. Toda manhã, por volta das 7h, chega um resumo do que vence." },
  { q: "O que conta como OAB no plano?", a: "Cada inscrição monitorada na captura. Os usuários do escritório são ilimitados, inclusive estagiários e equipe sem OAB." },
  { q: `O que o ${SITE.name} não acompanha?`, a: "O Domicílio Judicial Eletrônico e intimações abertas só no portal do tribunal (PJe, eproc, e-SAJ). As movimentações públicas do DataJud aparecem na ficha do processo quando disponíveis, mas não geram prazo: prazos e lembretes nascem só das publicações do DJEN e das intimações coladas. Dizemos isso antes de você assinar. Para essas intimações, use \"Colar intimação\" (em Publicações ou no + Novo): você cola o texto ou envia o PDF, informa a data da ciência e o prazo entra como sugerido, para alguém confirmar." },
  { q: "Feriados locais entram na conta?", a: "Entram os feriados nacionais, os da Justiça Federal e os calendários de tribunal cadastrados. Feriado municipal e suspensão de uma vara específica só podem prorrogar a data; por isso o prazo mostra um aviso para conferir no tribunal." },
  { q: "Os processos precisam ser cadastrados um a um?", a: "Não. Quando chega uma publicação de processo novo, ele é criado automaticamente, com número e tribunal. Você liga o cliente e escreve anotações quando quiser. Ao cadastrar um processo à mão, buscamos as publicações dos últimos 30 dias." },
  { q: "Como crio a conta e entro?", a: "Com a sua conta do Google ou com e-mail e senha (você digita o e-mail duas vezes, para evitar erro). Não é preciso confirmar o e-mail para começar: logo depois de criar a conta, você informa o escritório, a cidade, o celular e a OAB, e cadastra o cartão do teste. Enviamos um link para confirmar que o e-mail é seu, sem bloquear nada. Para trocar o e-mail depois, use Senha e acesso, no menu da sua conta. Esqueceu a senha? Na tela de entrar, clique em Esqueci a senha e enviamos um link para criar outra." },
  { q: "Preciso instalar algo?", a: "Não. Funciona no navegador. No celular, toque em \"Adicionar à tela inicial\" para usar como app e receber os avisos." },
  { q: "Como pago e como cancelo?", a: "Só no cartão de crédito, por mês ou por ano (no anual, 2 meses grátis), sem fidelidade. Os pagamentos são processados pela Stripe. No teste de 7 dias, nada é cobrado até o 8º dia. Cancele em Escritório › Plano, em 1 clique e sem multa; o acesso continua até o fim do período pago." },
  { q: "Meus dados estão seguros?", a: "Cada escritório só enxerga os próprios dados (isolamento no banco), as conexões são criptografadas, o acesso é por função e as ações ficam numa trilha de auditoria. Você exporta tudo em Escritório › Exportar. Tratamos dados conforme a LGPD." },
  { q: "Posso desligar a IA?", a: "Sim. O sócio pode desligar os resumos em Escritório › IA. A captura e a contagem de prazo continuam funcionando." },
];

/** Perguntas de cobrança (página /planos). */
export const FAQ_COBRANCA: FaqItem[] = [
  { q: "Preciso de cartão para testar?", a: `Sim. ${TRIAL_RULE} O cartão é validado pela Stripe ao ser cadastrado, sem cobrança. O pagamento é só no cartão de crédito; não aceitamos Pix nem boleto.` },
  { q: "O que acontece quando o teste acaba?", a: "No 8º dia vem a primeira cobrança no cartão e tudo continua funcionando. Se você cancelou antes, nada é cobrado: o escritório fica em modo leitura e a captura pausa. Seus dados continuam lá e podem ser exportados." },
  { q: "Como é a cobrança?", a: "Antecipada, só no cartão de crédito, com renovação automática: todo mês no plano mensal ou uma vez por ano no anual. Os pagamentos são processados pela Stripe, e o número do cartão não passa pelos nossos servidores." },
  { q: "Como funciona o plano anual?", a: `Você paga 10 mensalidades e usa 12 meses: ${ANNUAL_FREE_MONTHS} meses grátis. O valor do ano é cobrado de uma vez no cartão e renova a cada ano. Ex.: ${PLANS.autonomo.name} ${brl(planTotalCents("autonomo", 0, "annual"))}/ano, em vez de ${brl(PLANS.autonomo.priceCents * 12)}. As OABs adicionais do plano ${PLANS[EXTRA_OAB_PLAN].name} seguem a mesma conta.` },
  { q: "Posso trocar do mensal para o anual?", a: "Sim, quando quiser, em Escritório › Plano. O valor do ano é cobrado na hora no cartão salvo, e o ano começa a contar no fim do mês que você já pagou: você não perde nenhum dia." },
  { q: "Tem fidelidade ou multa?", a: "Não. Cancele em Escritório › Plano quando quiser. O acesso continua até o fim do período já pago (mês ou ano); não há reembolso proporcional do período em curso. Se mudar de ideia até 7 dias depois da primeira cobrança, peça o reembolso ao suporte." },
  { q: `Posso pagar por mais OABs no plano ${PLANS[EXTRA_OAB_PLAN].name}?`, a: `Sim. O plano ${PLANS[EXTRA_OAB_PLAN].name} inclui 10 OABs e aceita OABs extras por ${brl(EXTRA_OAB_CENTS)}/mês cada.` },
  { q: "Quantas pessoas podem usar?", a: "Quantas o escritório precisar, em qualquer plano. O preço muda só pelo número de OABs monitoradas no DJEN." },
  { q: "E se o pagamento falhar?", a: `O escritório continua usando normalmente por até ${BILLING_GRACE_DAYS} dias depois do vencimento para regularizar. Depois disso, fica em modo leitura até o pagamento.` },
  { q: "O preço pode mudar?", a: "Qualquer reajuste é avisado com 30 dias de antecedência, como está nos termos de uso." },
];
