import { SITE } from "@/lib/site";
import { BILLING_GRACE_DAYS, EXTRA_OAB_CENTS, EXTRA_OAB_PLAN, PLANS, TRIAL_RULE, brl } from "@/lib/plans";

export type FaqItem = { q: string; a: string };

/** Perguntas gerais (home e /perguntas-frequentes). */
export const FAQ: FaqItem[] = [
  { q: "Como funciona o teste grátis?", a: `${TRIAL_RULE} Se o plano não for cancelado durante o teste, a primeira mensalidade é cobrada automaticamente no 8º dia. O teste vale uma vez por e-mail, CPF/CNPJ e cartão. A mesma OAB pode estar em mais de um escritório.` },
  { q: "De onde vêm as publicações?", a: "Do DJEN, o Diário de Justiça Eletrônico Nacional do CNJ, consultado pela sua OAB de hora em hora nos dias úteis (6h às 20h) e uma vez às 9h no sábado e no domingo. Ao cadastrar a OAB, buscamos também os últimos 30 dias." },
  { q: "A IA decide o prazo?", a: "Não. A IA lê a publicação e indica quantos dias o ato concede. A data é calculada por regras fixas (dias úteis, feriados, suspensão de fim de ano, prazo em dobro) e aparece com a conta dia a dia. O prazo só vira definitivo quando alguém do escritório confirma." },
  { q: "Como funcionam os lembretes de prazo?", a: "Depois de confirmado, o prazo gera avisos no celular (notificação do web app) e no sino do app: na meta interna, na véspera, no dia fatal e se vencer sem baixa. Toda manhã, por volta das 7h, chega um resumo do que vence." },
  { q: "O que conta como OAB no plano?", a: "Cada inscrição monitorada na captura. Os usuários do escritório são ilimitados, inclusive estagiários e equipe sem OAB." },
  { q: `O que o ${SITE.name} não acompanha?`, a: "O Domicílio Judicial Eletrônico e intimações abertas só no portal do tribunal (PJe, eproc, e-SAJ). Também não acompanhamos andamentos processuais que não viram publicação no DJEN. Dizemos isso antes de você assinar." },
  { q: "Feriados locais entram na conta?", a: "Entram os feriados nacionais, os da Justiça Federal e os calendários de tribunal cadastrados. Feriado municipal e suspensão de uma vara específica só podem prorrogar a data; por isso o prazo mostra um aviso para conferir no tribunal." },
  { q: "Os processos precisam ser cadastrados um a um?", a: "Não. Quando chega uma publicação de processo novo, ele é criado automaticamente, com número e tribunal. Você liga o cliente e escreve anotações quando quiser. Ao cadastrar um processo à mão, buscamos as publicações dos últimos 30 dias." },
  { q: "Preciso instalar algo?", a: "Não. Funciona no navegador. No celular, toque em \"Adicionar à tela inicial\" para usar como app e receber os avisos." },
  { q: "Como pago e como cancelo?", a: "Cartão de crédito ou Pix, mensal, sem fidelidade. O teste de 7 dias é no cartão: nada é cobrado até o 8º dia. No Pix não há teste; a assinatura começa com o pagamento. Cancele em Escritório › Plano, em 1 clique e sem multa; o acesso continua até o fim do período pago." },
  { q: "Meus dados estão seguros?", a: "Cada escritório só enxerga os próprios dados (isolamento no banco), as conexões são criptografadas, o acesso é por função e as ações ficam numa trilha de auditoria. Você exporta tudo em Escritório › Exportar. Tratamos dados conforme a LGPD." },
  { q: "Posso desligar a IA?", a: "Sim. O sócio pode desligar os resumos em Escritório › IA. A captura e a contagem de prazo continuam funcionando." },
];

/** Perguntas de cobrança (página /planos). */
export const FAQ_COBRANCA: FaqItem[] = [
  { q: "Preciso de cartão para testar?", a: `Sim. ${TRIAL_RULE} Ao cadastrar o cartão, fazemos uma autorização de R$ 1,00 para validar o cartão e o limite. Ela é cancelada na hora e não vira cobrança (alguns bancos mostram como pendente por alguns dias). Prefere Pix? Assine direto, sem teste: a assinatura começa com o pagamento.` },
  { q: "O que acontece quando o teste acaba?", a: "No 8º dia vem a primeira cobrança no cartão e tudo continua funcionando. Se você cancelou antes, nada é cobrado: o escritório fica em modo leitura e a captura pausa. Seus dados continuam lá e podem ser exportados." },
  { q: "Como é a cobrança?", a: "Mensal e antecipada. No cartão, a renovação é automática; no Pix, geramos uma cobrança a cada ciclo. Os pagamentos são processados pelo Pagar.me, e o número do cartão não passa pelos nossos servidores." },
  { q: "Tem fidelidade ou multa?", a: "Não. Cancele em Escritório › Plano quando quiser. O acesso continua até o fim do período já pago; não há reembolso proporcional do mês em curso. Se mudar de ideia até 7 dias depois da primeira cobrança, peça o reembolso ao suporte." },
  { q: `Posso pagar por mais OABs no plano ${PLANS[EXTRA_OAB_PLAN].name}?`, a: `Sim. O plano ${PLANS[EXTRA_OAB_PLAN].name} inclui 10 OABs e aceita OABs extras por ${brl(EXTRA_OAB_CENTS)}/mês cada.` },
  { q: "Quantas pessoas podem usar?", a: "Quantas o escritório precisar, em qualquer plano. O preço muda só pelo número de OABs monitoradas no DJEN." },
  { q: "E se o pagamento falhar?", a: `O escritório continua usando normalmente por até ${BILLING_GRACE_DAYS} dias depois do vencimento para regularizar. Depois disso, fica em modo leitura até o pagamento.` },
  { q: "O preço pode mudar?", a: "Qualquer reajuste é avisado com 30 dias de antecedência, como está nos termos de uso." },
];
