/**
 * Banco de perguntas e respostas do chat do site (visitante que ainda não é cliente).
 * Tudo o que se afirma aqui sai do código, de src/lib/plans.ts, dos termos/privacidade, de src/lib/faq.ts,
 * src/lib/help-articles.ts, src/lib/landings.ts ou das páginas do site. Preços e números vêm de plans.ts.
 * As respostas NÃO trazem o convite final ao teste: o motor (./motor.ts) acrescenta.
 * Sem dependências de servidor: pode ser importado no cliente e nos testes.
 */
import type { ChatItem } from "./tipos";
import { SITE, legalIdentity } from "@/lib/site";
import {
  ANNUAL_FREE_MONTHS, ANNUAL_MONTHS_CHARGED, BILLING_GRACE_DAYS, CARD_RENEWAL_TOLERANCE_DAYS, EXTRA_OAB_CENTS, EXTRA_OAB_PLAN,
  PLANS, PLAN_FEATURES, TRIAL_DAYS, extraOabCycleCents, planTotalCents, preco,
} from "@/lib/plans";

/* ---------------- Ajudantes (preços sempre de plans.ts) ---------------- */

const N = SITE.name;
const planosPorPreco = () => Object.values(PLANS).sort((a, b) => a.priceCents - b.priceCents);
const entrada = () => planosPorPreco()[0];
const oabs = (n: number) => (n === 1 ? "1 OAB" : `até ${n} OABs`);
const banca = () => PLANS[EXTRA_OAB_PLAN];
const mensal = (cents: number) => `${preco(cents)}/mês`;
const anual = (code: keyof typeof PLANS) => `${preco(planTotalCents(code, 0, "annual"))}/ano`;
const oitavoDia = () => `${TRIAL_DAYS + 1}º dia`;
const listaPlanos = () =>
  planosPorPreco().map((p) => `• ${p.name}: ${mensal(p.priceCents)} (${oabs(p.oabs)})`).join("\n");
const listaPlanosAnual = () =>
  planosPorPreco().map((p) => `• ${p.name}: ${anual(p.code)} em vez de ${preco(p.priceCents * 12)}`).join("\n");
// "em todos os tribunais" (PLAN_FEATURES, usado também no site) ganha no chat a ressalva do DJEN/STF.
const recursos = () =>
  PLAN_FEATURES
    .map((f) => `• ${f.replace(/em todos os tribunais$/, "em todos os tribunais que publicam no DJEN (o STF não publica lá)")}`)
    .join("\n");

/* ---------------- Perguntas ---------------- */

export const PERGUNTAS: ChatItem[] = [
  /* ======================= PRODUTO ======================= */
  {
    id: "como-funciona",
    categoria: "produto",
    pergunta: `Como o ${N} funciona?`,
    variacoes: [
      "como funciona", "como funciona o sistema", "como funciona isso", "o que o advogando faz", "pra que serve",
      "para que serve o advogando", "me explica como funciona", "como funciona a plataforma", "como e o funcionamento",
      "qual a funcao do sistema", "como vcs funcionam", "o que voces fazem",
    ],
    palavras: ["funciona", "funcionamento", "serve", "plataforma", "sistema"],
    resposta: () =>
      `Você cadastra sua OAB e o ${N} busca suas publicações no DJEN (o diário eletrônico nacional do CNJ) diariamente. ` +
      "Cada publicação chega resumida com IA, com o trecho importante destacado e o prazo sugerido, mostrando a conta dia a dia. " +
      "Você confere e confirma: o prazo vai para a Agenda, vira cartão no Board e passa a gerar lembretes no celular até o vencimento. " +
      "Junto disso você tem processos, clientes, financeiro e a equipe toda no mesmo lugar, sem planilha paralela.",
    destaque: 10,
    relacionadas: ["de-onde-vem-publicacoes", "como-prazo-e-calculado", "teste-gratis-como-funciona"],
  },
  {
    id: "o-que-tem",
    categoria: "produto",
    pergunta: "Quais funções o sistema tem?",
    variacoes: [
      "quais as funcionalidades", "o que tem no sistema", "quais recursos", "funcoes do advogando", "o que vem no plano",
      "o que esta incluso", "tem o que", "lista de funcionalidades", "quais ferramentas tem", "o que ele faz alem das publicacoes",
    ],
    palavras: ["funcionalidades", "recursos", "ferramentas", "incluso", "funcoes"],
    resposta: () =>
      `Todos os planos têm todos os recursos, para a equipe inteira:\n${recursos()}\n` +
      "Além disso: colar intimação de outros sistemas, calculadora de atualização de débitos, fluxos de trabalho, regras da caixa, indicadores, " +
      "trazer a carteira pela OAB, importação de planilha e explicação em linguagem simples para o cliente.",
    relacionadas: ["como-funciona", "diferenca-planos", "financeiro-o-que-tem"],
  },
  {
    id: "para-quem-e",
    categoria: "produto",
    pergunta: `Para quem é o ${N}?`,
    variacoes: [
      "serve pra advogado autonomo", "advogo sozinho serve pra mim", "e pra escritorio pequeno", "serve para escritorio",
      "funciona para departamento juridico", "sou advogado sozinho", "e indicado pra quem", "atende escritorio grande",
      "serve pra quem esta comecando", "sou recem formado serve",
    ],
    palavras: ["autonomo", "sozinho", "escritorio", "pequeno", "departamento", "quem"],
    resposta: () =>
      "É feito para quem advoga sozinho ou com uma equipe pequena, e atende também sociedades de advogados e departamentos jurídicos. " +
      `Quem advoga por conta própria costuma começar no plano ${entrada().name}, com ${oabs(entrada().oabs)}. ` +
      "Escritórios com equipe convidam quantas pessoas quiserem: o preço muda só pelo número de OABs monitoradas.",
    relacionadas: ["qual-plano-escolher", "usuarios-ilimitados", "quanto-custa"],
  },
  {
    id: "o-que-nao-faz",
    categoria: "produto",
    pergunta: `O que o ${N} não faz?`,
    variacoes: [
      "o que nao faz", "quais as limitacoes", "tem alguma limitacao", "o que o sistema nao cobre", "o que fica de fora",
      "pega domicilio judicial", "pega tudo", "captura tudo mesmo", "limites do advogando", "o que ele nao pega",
    ],
    palavras: ["limitacao", "limite", "nao faz", "fora", "cobre"],
    resposta: () =>
      "Dizemos isso antes de você assinar:\n" +
      "• Não capturamos o Domicílio Judicial Eletrônico nem intimações abertas só no portal do tribunal (PJe, eproc, e-SAJ). Publicações do STF também não estão no DJEN.\n" +
      `• O ${N} é um software: não presta serviço jurídico, não protocola petições e não substitui a leitura do processo nem a consulta às fontes oficiais.\n` +
      "• O prazo só vira definitivo quando alguém do escritório confere e confirma.\n" +
      "Para intimações de fora do DJEN, use \"Colar intimação\": o prazo entra pela mesma conta.",
    relacionadas: ["domicilio-judicial", "colar-intimacao", "substitui-conferencia"],
  },
  {
    id: "diferenca-planilha",
    categoria: "produto",
    pergunta: "Qual a vantagem em relação à planilha e ao diário manual?",
    variacoes: [
      "uso planilha hoje", "por que trocar a planilha", "controlo prazo no excel", "vale a pena sair da planilha",
      "leio o diario todo dia na mao", "qual a vantagem", "por que usar o advogando", "o que muda na rotina",
      "diferenca de fazer manual", "porque eu pagaria se faço no excel",
    ],
    palavras: ["planilha", "excel", "manual", "vantagem", "diario"],
    resposta: () =>
      "O que muda na rotina:\n" +
      "• Ler o diário: em vez de procurar a OAB todo dia, a publicação chega sozinha, já lida.\n" +
      "• Contar o prazo: em vez de conta de cabeça ou planilha, você vê a conta dia a dia, com cada dia pulado e o motivo.\n" +
      "• Quem cuida do quê: cartão no Board com responsável e status, em vez de recado no grupo.\n" +
      "• Lembrar do vencimento: lembretes na meta interna, na véspera e no dia, para a equipe, e fica registrado quem conferiu.",
    relacionadas: ["como-funciona", "migrar-dados", "lembretes-prazo"],
  },
  {
    id: "substitui-conferencia",
    categoria: "produto",
    pergunta: "Posso parar de conferir os sistemas dos tribunais?",
    variacoes: [
      "substitui o pje", "posso confiar 100%", "nao preciso mais olhar o diario", "dispensa conferir no tribunal",
      "substitui a consulta oficial", "e garantido que pega tudo", "posso deixar de olhar o tribunal", "voces garantem que nao perco prazo",
    ],
    palavras: ["substitui", "garantia", "confiar", "conferir", "tribunal"],
    resposta: () =>
      `O ${N} é uma ferramenta de apoio e não substitui as fontes oficiais. ` +
      "O DJEN, os portais dos tribunais e o Domicílio Judicial Eletrônico continuam valendo para fins processuais, e intimações fora do DJEN não chegam sozinhas. " +
      "O que fazemos é tirar a leitura diária e a conta manual das suas costas, com a memória de cálculo à mostra para você conferir e confirmar.",
    relacionadas: ["o-que-nao-faz", "ia-errar-prazo", "colar-intimacao"],
  },
  {
    id: "tela-hoje",
    categoria: "produto",
    pergunta: "O que eu vejo quando entro no sistema?",
    variacoes: [
      "tela inicial", "como e a tela principal", "tem um painel do dia", "dashboard", "o que aparece quando abro",
      "tela hoje", "resumo do dia no sistema", "pagina inicial do app",
    ],
    palavras: ["tela", "inicial", "painel", "dashboard", "hoje"],
    resposta: () =>
      "A tela Hoje reúne o que pede atenção: prazos sugeridos para confirmar, publicações para ler e decidir, " +
      "prazos vencidos ou que vencem hoje e os compromissos dos próximos 7 dias. " +
      "Ela também mostra a hora da última conferência no DJEN e avisa se a captura ficar sem notícia.",
    relacionadas: ["indicadores", "abas-caixa", "agenda"],
  },
  {
    id: "indicadores",
    categoria: "produto",
    pergunta: "Tem relatórios ou indicadores da equipe?",
    variacoes: [
      "tem relatorio", "indicadores de prazo", "relatorio de produtividade", "consigo ver desempenho da equipe",
      "metricas do escritorio", "graficos", "quantos prazos cumpridos", "relatorio por pessoa",
    ],
    palavras: ["indicadores", "relatorio", "metricas", "desempenho", "produtividade"],
    resposta: () =>
      "Sim. Em Indicadores você vê os prazos do período (7, 30 ou 90 dias), a caixa de publicações por idade, chegadas e triagens por dia e os números por pessoa, e pode baixar em CSV. " +
      "Por padrão, só os sócios veem os números de toda a equipe; cada pessoa sempre vê os próprios. " +
      "No financeiro há relatórios próprios, como a divisão de honorários.",
    relacionadas: ["funcoes-permissoes", "financeiro-o-que-tem", "tela-hoje"],
  },

  /* ======================= PUBLICAÇÕES ======================= */
  {
    id: "de-onde-vem-publicacoes",
    categoria: "publicacoes",
    pergunta: "De onde vêm as publicações?",
    variacoes: [
      "de onde vem as publicacoes", "como voces pegam as intimacoes", "qual a fonte das publicacoes", "puxa do djen",
      "pega do diario oficial", "como captura as publicacoes", "de onde sai a intimacao", "voces leem o diario",
      "pega publicacao pela oab", "como chega a publicacao", "busca no dje",
    ],
    palavras: ["djen", "publicacoes", "intimacoes", "fonte", "captura", "diario"],
    resposta: () =>
      "Do DJEN, o Diário de Justiça Eletrônico Nacional do CNJ, consultado pela sua OAB. " +
      "A consulta é feita diariamente. " +
      "Ao cadastrar a OAB, trazemos também as publicações dos últimos 30 dias.",
    destaque: 7,
    relacionadas: ["frequencia-captura", "quais-tribunais", "domicilio-judicial"],
  },
  {
    id: "frequencia-captura",
    categoria: "publicacoes",
    pergunta: "Com que frequência vocês consultam o DJEN?",
    variacoes: [
      "de quanto em quanto tempo atualiza", "atualiza toda hora", "qual horario da captura", "consulta no fim de semana",
      "demora pra aparecer a publicacao", "atualiza em tempo real", "quantas vezes por dia", "frequencia de busca",
      "posso buscar agora", "forcar busca no djen", "busca manual de publicacoes",
    ],
    palavras: ["frequencia", "horario", "hora", "atualiza", "fim de semana"],
    resposta: () =>
      "Diariamente, pela sua OAB. " +
      "Se precisar, você pode pedir uma busca manual em outro horário em Escritório › Captura › \"Buscar agora\" (1 por dia por escritório). " +
      "Você vê no app a hora da última conferência e é avisado se o DJEN ficar fora do ar. " +
      "Cada publicação nova também pode virar notificação no celular.",
    relacionadas: ["de-onde-vem-publicacoes", "djen-fora-do-ar", "notificacoes-celular"],
  },
  {
    id: "quais-tribunais",
    categoria: "publicacoes",
    pergunta: "Quais tribunais vocês acompanham?",
    variacoes: [
      "pega todos os tribunais", "funciona pro trt", "pega tjsp", "justica federal tambem", "pega stj", "pega stf",
      "trabalhista entra", "eleitoral tambem", "quais tribunais", "funciona em qualquer estado", "pega trf",
      "pega publicacoes de qualquer tribunal", "publicacoes do tj", "publicacoes do trt",
    ],
    palavras: ["tribunais", "tj", "trt", "trf", "tre", "stj", "stf", "estado"],
    resposta: () =>
      "Todos os que publicam no DJEN: TJs, TRFs, TRTs, TREs e tribunais superiores entram na mesma caixa de entrada, de qualquer estado. " +
      "As publicações do STF não estão no DJEN, então não chegam. " +
      "Intimações abertas só no portal do tribunal ou pelo Domicílio Judicial Eletrônico também não passam pelo DJEN.",
    relacionadas: ["de-onde-vem-publicacoes", "domicilio-judicial", "colar-intimacao"],
  },
  {
    id: "publicacoes-antigas",
    categoria: "publicacoes",
    pergunta: "Vocês trazem publicações antigas?",
    variacoes: [
      "pega publicacao antiga", "pega o historico", "traz os ultimos dias", "e as publicacoes de antes de assinar",
      "busca retroativa", "quanto tempo para tras", "pega o mes passado", "tem historico de publicacoes",
      "ver publicacoes do ano passado", "ver publicacoes antigas",
    ],
    palavras: ["antigas", "historico", "retroativo", "30 dias", "passado"],
    resposta: () =>
      "Sim: ao cadastrar a OAB, trazemos as publicações dos últimos 30 dias, já resumidas e com os prazos sugeridos. " +
      "As que já chegam com o prazo vencido vão direto para Lidas, sem alerta, com a data em que venceram; só os prazos ainda em aberto pedem sua atenção. " +
      "Ao cadastrar um processo à mão, também buscamos as publicações dele dos últimos 30 dias. " +
      "Para montar a lista de processos, \"Trazer a carteira pela OAB\" olha os últimos 90 dias de publicações.",
    relacionadas: ["trazer-carteira-oab", "de-onde-vem-publicacoes", "quanto-tempo-comecar"],
  },
  {
    id: "resumo-ia-publicacao",
    categoria: "publicacoes",
    pergunta: "Como é o resumo da publicação?",
    variacoes: [
      "como vem a publicacao", "o resumo e bom", "a ia resume a intimacao", "como fica a publicacao no sistema",
      "vem o texto inteiro", "mostra o inteiro teor", "o que aparece em cada publicacao", "resumo automatico",
    ],
    palavras: ["resumo", "texto", "inteiro teor", "destaque", "providencia"],
    resposta: () =>
      "Cada publicação chega com um título em linguagem simples, um resumo curto, a providência sugerida e os trechos de prazo, ordem, data e valor destacados no texto. " +
      "O texto integral fica logo abaixo, para você ler sempre que quiser. " +
      "O resumo é um apoio e não substitui a leitura do inteiro teor.",
    relacionadas: ["o-que-ia-faz", "abas-caixa", "ia-errar-prazo"],
  },
  {
    id: "abas-caixa",
    categoria: "publicacoes",
    pergunta: "Como a caixa de publicações é organizada?",
    variacoes: [
      "como organiza as publicacoes", "tem abas", "caixa de entrada", "como sei o que ja li", "separar lidas e nao lidas",
      "como faco a triagem", "marcar como lida", "publicacao sem providencia",
    ],
    palavras: ["caixa", "abas", "triagem", "lidas", "organiza"],
    resposta: () =>
      "A caixa é separada em Para ler, A confirmar, Leia e decida e Lidas, para nada se perder no meio do diário. " +
      "A equipe pode marcar como lida ou sem providência, e o que tem prazo vai para confirmação. " +
      "Com as regras da caixa, você ainda dá responsável, etiqueta ou urgência automaticamente ao que chega.",
    relacionadas: ["regras-caixa", "resumo-ia-publicacao", "confirmar-prazo"],
  },
  {
    id: "domicilio-judicial",
    categoria: "publicacoes",
    pergunta: "Vocês capturam o Domicílio Judicial Eletrônico?",
    variacoes: [
      "pega domicilio judicial", "domicilio judicial eletronico", "citacao do domicilio eletronico", "pega citacao do domicilio",
      "intimacao aberta so no portal entra", "intimacao que so aparece no portal do tribunal", "captura do portal do tribunal",
    ],
    palavras: ["domicilio", "portal", "citacao"],
    resposta: () =>
      `O ${N} busca no DJEN. O que não passa por ele não chega sozinho: o Domicílio Judicial Eletrônico e as intimações abertas só no portal do tribunal. ` +
      "Para elas existe o \"Colar intimação\": você cola o texto ou envia o PDF, informa a data da ciência e o prazo entra como sugerido, pela mesma conta das publicações do DJEN.",
    relacionadas: ["colar-intimacao", "pje-eproc-esaj", "o-que-nao-faz"],
  },
  {
    id: "pje-eproc-esaj",
    categoria: "publicacoes",
    pergunta: "Funciona para quem usa PJe, eproc ou e-SAJ?",
    variacoes: [
      "funciona com pje", "integra com pje", "pega intimacao do pje", "funciona com o eproc", "pega eproc", "pega esaj",
      "pega projudi", "meu tribunal usa pje", "uso eproc serve", "funciona para quem usa esaj",
    ],
    palavras: ["pje", "eproc", "esaj", "projudi"],
    resposta: () =>
      "Sim. O que os tribunais publicam no DJEN chega pela sua OAB, seja qual for o sistema processual (PJe, eproc, e-SAJ, Projudi). " +
      "A exceção são as intimações abertas só no portal do tribunal, sem publicação no DJEN, e as do Domicílio Judicial Eletrônico: " +
      "para essas, use \"Colar intimação\" e o prazo entra pela mesma conta. " +
      `O ${N} não protocola petições nem pratica atos processuais.`,
    relacionadas: ["quais-tribunais", "domicilio-judicial", "colar-intimacao"],
  },
  {
    id: "colar-intimacao",
    categoria: "publicacoes",
    pergunta: "Posso lançar uma intimação que recebi por outro sistema?",
    variacoes: [
      "colar intimacao", "como lanco intimacao do pje", "enviar pdf da intimacao", "intimacao que nao veio do djen",
      "cadastrar intimacao manual", "lancar prazo manualmente", "subir pdf de intimacao", "intimacao por email entra",
      "posso digitar um prazo",
    ],
    palavras: ["colar", "pdf", "manual", "intimacao", "lancar"],
    resposta: () =>
      "Sim. Use \"Colar intimação\" (em Publicações ou no + Novo): cole o texto ou envie o PDF e informe a data da ciência ou da disponibilização. " +
      "A intimação passa pela mesma leitura e pelo mesmo cálculo das publicações do DJEN e o prazo entra como sugerido, para alguém confirmar. " +
      "Vale para PJe, eproc, e-SAJ, Projudi, Domicílio ou o diário do tribunal.",
    relacionadas: ["domicilio-judicial", "como-prazo-e-calculado", "confirmar-prazo"],
  },
  {
    id: "possiveis-publicacoes-nome",
    categoria: "publicacoes",
    pergunta: "Vocês acompanham publicações pelo nome?",
    variacoes: [
      "pega publicacao pelo nome", "busca pelo nome do advogado", "e se a oab sair errada", "homonimo",
      "publicacao sem a oab", "monitorar nome do cliente", "pega pelo nome da parte", "nome do advogado sem oab",
    ],
    palavras: ["nome", "homonimo", "oab errada", "possiveis"],
    resposta: () =>
      "Sim, como apoio. Em Possíveis publicações aparecem comunicações do DJEN que citam o nome exato de um advogado do escritório sem a OAB cadastrada, ou de um cliente vigiado. " +
      "A equipe confere e aceita (vira publicação) ou descarta, por exemplo quando é um homônimo. " +
      "Publicações com OAB, nome ou número digitados de forma diferente na origem podem não ser encontradas.",
    relacionadas: ["de-onde-vem-publicacoes", "o-que-nao-faz", "regras-caixa"],
  },
  {
    id: "regras-caixa",
    categoria: "publicacoes",
    pergunta: "Dá para distribuir as publicações automaticamente?",
    variacoes: [
      "regras da caixa", "distribuir publicacao para a equipe", "atribuir responsavel automatico", "filtrar publicacoes",
      "etiquetas nas publicacoes", "marcar urgente automatico", "automatizar triagem", "cada advogado recebe as suas",
    ],
    palavras: ["regras", "distribuir", "responsavel", "etiqueta", "urgente", "automatico"],
    resposta: () =>
      "Sim, com as regras da caixa (Escritório › Regras da caixa). Você combina condições como tribunal, vara, termos do texto, tipo do ato, OAB, cliente ou processo. " +
      "E escolhe as ações: dar responsável, aplicar etiquetas, marcar como urgente ou mandar para \"Sem providência\". " +
      "Por segurança, \"Sem providência\" nunca vale para publicação com prazo, e uma pessoa sempre pode devolver a publicação à caixa.",
    relacionadas: ["abas-caixa", "funcoes-permissoes", "fluxos-trabalho"],
  },
  {
    id: "publicacao-cancelada",
    categoria: "publicacoes",
    pergunta: "E se a publicação for cancelada no DJEN?",
    variacoes: [
      "publicacao cancelada", "tribunal cancelou a publicacao", "publicacao republicada", "intimacao tornada sem efeito",
      "e se o djen retificar", "publicacao excluida do diario",
    ],
    palavras: ["cancelada", "retificada", "republicada", "sem efeito"],
    resposta: () =>
      "Se a publicação for cancelada no DJEN, o prazo ligado a ela sai da agenda e você vê o motivo informado pelo tribunal. " +
      "Republicações e retificações dependem do que a fonte oficial divulga, por isso vale sempre conferir no tribunal os atos mais sensíveis.",
    relacionadas: ["de-onde-vem-publicacoes", "substitui-conferencia", "agenda"],
  },
  {
    id: "djen-fora-do-ar",
    categoria: "publicacoes",
    pergunta: "E se o DJEN ficar fora do ar?",
    variacoes: [
      "djen caiu", "djen fora do ar", "e quando o djen cai", "djen instavel", "e se a captura falhar", "como sei se a busca rodou", "sistema do cnj instavel",
      "e se nao chegar publicacao", "saude da captura",
    ],
    palavras: ["fora do ar", "instavel", "falha", "captura", "saude"],
    resposta: () =>
      "A saúde da captura fica à mostra: você vê a hora da última conferência e é avisado no app se o DJEN ficar fora do ar ou a captura atrasar. " +
      "O DJEN é mantido pelo CNJ, fora do nosso controle, então nesses períodos vale acompanhar direto na fonte oficial.",
    relacionadas: ["frequencia-captura", "substitui-conferencia", "tela-hoje"],
  },

  /* ======================= PRAZOS ======================= */
  {
    id: "como-prazo-e-calculado",
    categoria: "prazos",
    pergunta: "Como o prazo é calculado?",
    variacoes: [
      "como conta o prazo", "como calcula o prazo", "contagem de prazo", "conta dias uteis", "como chega na data fatal",
      "calculo do prazo processual", "mostra a conta", "qual regra de contagem", "como sabe o vencimento", "prazo e automatico",
    ],
    palavras: ["prazo", "calculo", "contagem", "dias uteis", "data fatal"],
    resposta: () =>
      "A IA só lê o texto e sugere quantos dias o ato concede e se a contagem é em dias úteis ou corridos. " +
      "A data sai de regras fixas: considera-se publicada no 1º dia útil após a disponibilização e o prazo começa no dia útil seguinte (Lei 11.419/2006, art. 4º; CPC, art. 219). " +
      "Pulamos sábados, domingos, feriados nacionais, feriados do tribunal cadastrados e a suspensão de 20/12 a 20/01. " +
      "Em cada prazo, \"Como contamos\" mostra o calendário dia a dia, com cada dia que ficou de fora e o motivo.",
    relacionadas: ["ia-decide-prazo", "feriados-locais", "confirmar-prazo"],
  },
  {
    id: "ia-decide-prazo",
    categoria: "prazos",
    pergunta: "É a IA que decide o prazo?",
    variacoes: [
      "a ia calcula o prazo", "posso confiar no prazo da ia", "quem define a data", "o prazo e chute da ia",
      "a inteligencia artificial conta o prazo", "ia decide a data fatal", "prazo gerado por ia",
    ],
    palavras: ["ia", "decide", "prazo", "data", "confiar"],
    resposta: () =>
      "Não. A IA lê a publicação e indica quantos dias o ato concede. " +
      "A data é calculada por regras fixas (dias úteis, feriados, suspensão de fim de ano, prazo em dobro) e aparece com a conta dia a dia. " +
      "O prazo só vira definitivo quando alguém do escritório confirma.",
    relacionadas: ["como-prazo-e-calculado", "ia-errar-prazo", "confirmar-prazo"],
  },
  {
    id: "ia-errar-prazo",
    categoria: "prazos",
    pergunta: "E se a IA errar o número de dias?",
    variacoes: [
      "e se errar o prazo", "a ia pode errar", "prazo errado", "e se o calculo estiver errado", "quem responde se errar",
      "posso corrigir o prazo", "ajustar prazo errado", "o sistema erra",
    ],
    palavras: ["errar", "erro", "errado", "corrigir", "ajustar"],
    resposta: () =>
      "A data nunca vira definitiva sem você: o prazo fica \"a confirmar\" até alguém conferir, e o trecho do texto que fixou o prazo aparece destacado. " +
      "Se algo estiver diferente, use \"Ajustar o prazo\" para mudar os dias, o tipo de contagem ou marcar em dobro, e a data é recalculada na hora. " +
      "A contagem final e o cumprimento do prazo continuam sendo do advogado.",
    relacionadas: ["confirmar-prazo", "prazo-em-dobro", "substitui-conferencia"],
  },
  {
    id: "confirmar-prazo",
    categoria: "prazos",
    pergunta: "Por que preciso confirmar o prazo?",
    variacoes: [
      "como confirmo o prazo", "quem confirma o prazo", "prazo sugerido", "prazo tracejado", "o que e prazo a confirmar",
      "estagiario pode confirmar prazo", "como dou baixa no prazo", "baixa de prazo cumprido",
    ],
    palavras: ["confirmar", "sugerido", "baixa", "tracejado", "definitivo"],
    resposta: () =>
      "Porque a contagem final é do advogado. Prazos sugeridos aparecem tracejados na Agenda até alguém confirmar. " +
      "Ao confirmar, o prazo vira compromisso firme na Agenda e cartão no Board, e passa a gerar lembretes. " +
      "Por padrão, Sócio(a) e Advogado(a) confirmam; a baixa depende do acesso “Dar baixa” da função; os demais podem ajustar a contagem e lançar prazo para alguém confirmar (isso é configurável por função).",
    relacionadas: ["funcoes-permissoes", "lembretes-prazo", "board-tarefas"],
  },
  {
    id: "meta-interna",
    categoria: "prazos",
    pergunta: "O que é a meta interna?",
    variacoes: [
      "meta interna", "prazo interno", "data de seguranca antes do fatal", "prazo com folga", "antecipar o prazo",
      "consigo definir prazo interno", "quantos dias antes do vencimento",
    ],
    palavras: ["meta", "interno", "folga", "antecedencia"],
    resposta: () =>
      "É uma data alguns dias úteis antes do vencimento, para revisar e protocolar com folga. " +
      "Por padrão fica 2 dias úteis antes, e o(a) sócio(a) muda o número em Escritório › Preferências › Prazos (de 0 a 10 dias úteis); os prazos em aberto são recalculados. " +
      "A meta interna também gera lembrete.",
    relacionadas: ["lembretes-prazo", "como-prazo-e-calculado", "fluxos-trabalho"],
  },
  {
    id: "prazo-em-dobro",
    categoria: "prazos",
    pergunta: "Vocês consideram prazo em dobro?",
    variacoes: [
      "prazo em dobro", "fazenda publica prazo dobrado", "defensoria prazo em dobro", "litisconsorte prazo dobro",
      "ministerio publico prazo", "conta em dobro", "como marcar prazo em dobro",
    ],
    palavras: ["dobro", "fazenda", "defensoria", "litisconsortes", "ministerio publico"],
    resposta: () =>
      "Sim. Quando o prazo corre em dobro (por exemplo, Fazenda Pública, Ministério Público, Defensoria ou litisconsortes com advogados diferentes em autos físicos), " +
      "marque \"em dobro\" em \"Ajustar o prazo\" (CPC, arts. 180, 183, 186 e 229). " +
      "A data é recalculada na hora e o ajuste aparece também na Agenda e no Board.",
    relacionadas: ["como-prazo-e-calculado", "ia-errar-prazo", "prazo-penal"],
  },
  {
    id: "feriados-locais",
    categoria: "prazos",
    pergunta: "Feriados locais entram na conta?",
    variacoes: [
      "considera feriado municipal", "feriado estadual", "feriado da comarca", "suspensao de prazo do tribunal",
      "portaria do tribunal", "ponto facultativo", "feriado local entra", "feriados forenses",
    ],
    palavras: ["feriado", "municipal", "estadual", "suspensao", "portaria", "comarca"],
    resposta: () =>
      "Entram os feriados nacionais, os da Justiça Federal e os calendários de tribunal cadastrados. " +
      "Feriado municipal e suspensão de uma vara específica só podem prorrogar a data; por isso o prazo mostra um aviso para conferir no tribunal. " +
      "Se faltar algum, abra um chamado com o ato do tribunal e incluímos no calendário; enquanto isso, dá para ajustar o prazo.",
    relacionadas: ["como-prazo-e-calculado", "recesso-forense", "falar-com-suporte"],
  },
  {
    id: "recesso-forense",
    categoria: "prazos",
    pergunta: "O recesso de fim de ano é considerado?",
    variacoes: [
      "recesso forense", "suspensao de dezembro", "20 de dezembro a 20 de janeiro", "ferias forenses", "art 220 cpc",
      "prazo no fim do ano", "recesso conta",
    ],
    palavras: ["recesso", "dezembro", "janeiro", "suspensao", "220"],
    resposta: () =>
      "Sim. Na contagem em dias úteis, a suspensão de prazos de 20/12 a 20/01 (CPC, art. 220) é aplicada por regra, junto com sábados, domingos e feriados. " +
      "No calendário dia a dia do prazo, esses dias aparecem como não contados, com o motivo.",
    relacionadas: ["como-prazo-e-calculado", "feriados-locais", "prazo-penal"],
  },
  {
    id: "prazo-penal",
    categoria: "prazos",
    pergunta: "Funciona para prazo penal em dias corridos?",
    variacoes: [
      "prazo penal", "dias corridos", "processo criminal", "cpp prazo", "conta dias corridos", "advogado criminalista serve",
      "juizado prazo",
    ],
    palavras: ["penal", "criminal", "corridos", "cpp"],
    resposta: () =>
      "Sim. A IA sugere se a contagem é em dias úteis ou corridos, e no penal a regra é de dias corridos (CPP, art. 798). " +
      "Se precisar, você troca o tipo de contagem em \"Ajustar o prazo\" e a data é recalculada.",
    relacionadas: ["como-prazo-e-calculado", "prazo-em-dobro", "ia-errar-prazo"],
  },
  {
    id: "lembretes-prazo",
    categoria: "prazos",
    pergunta: "Como funcionam os lembretes de prazo?",
    variacoes: [
      "lembrete de prazo", "avisa antes do vencimento", "alerta de prazo", "me avisa no dia", "notificacao de prazo",
      "lembra de prazo vencido", "tem alarme", "quem recebe o lembrete", "avisa por email",
    ],
    palavras: ["lembrete", "aviso", "alerta", "vencimento", "fatal", "vespera"],
    resposta: () =>
      "Depois de confirmado, o prazo gera avisos no celular e no sino do app:\n" +
      "• Meta interna: dias úteis antes do fatal, como o escritório definir.\n" +
      "• Véspera: um dia útil antes do vencimento.\n" +
      "• Dia fatal: de manhã, com reforço à tarde se não houve baixa.\n" +
      "• Vencido: repete por até 5 dias até alguém dar baixa.\n" +
      "Recebe o responsável (sem responsável, quem confirmou; sem ninguém, os sócios). Os avisos do dia fatal e de vencido não podem ser desligados.",
    relacionadas: ["resumo-da-manha", "notificacoes-celular", "controle-prazos-socios"],
  },
  {
    id: "controle-prazos-socios",
    categoria: "prazos",
    pergunta: "O sócio consegue acompanhar os prazos da equipe?",
    variacoes: [
      "socio ve os prazos de todos", "ver os prazos de todo mundo", "prazos da equipe toda", "controle de prazos da equipe", "aviso de prazo sem baixa", "gestor recebe alerta",
      "quero saber se o estagiario cumpriu", "supervisionar prazos", "prazo vencido sem baixa avisa quem",
    ],
    palavras: ["socio", "controle", "equipe", "supervisionar", "sem baixa"],
    resposta: () =>
      "Sim. Além do responsável, as pessoas escolhidas (por padrão, os sócios) recebem no dia do vencimento, a partir de um horário (padrão 15h), os prazos fatais do dia ainda sem baixa. " +
      "Também recebem os prazos que venceram sem baixa. Isso se configura em Escritório › Preferências. " +
      "O Board e os Indicadores mostram quem está cuidando de quê.",
    relacionadas: ["lembretes-prazo", "indicadores", "board-tarefas"],
  },
  {
    id: "calculadora-prazo-gratis",
    categoria: "prazos",
    pergunta: "Tem uma calculadora de prazo processual?",
    variacoes: [
      "calculadora de prazo", "calcular prazo gratis", "simular prazo", "contador de prazo", "calculadora de dias uteis",
      "testar a conta do prazo", "calculadora gratis",
    ],
    palavras: ["calculadora", "simular", "contador", "gratis"],
    resposta: () =>
      "Sim. No site há uma calculadora de prazo processual grátis (em /calculadora-de-prazo-processual), que mostra a conta dia a dia. " +
      "Dentro do app o prazo já vem calculado a partir de cada publicação, sem digitar nada.",
    relacionadas: ["como-prazo-e-calculado", "calculadora-debitos", "como-funciona"],
  },

  /* ======================= AGENDA E BOARD ======================= */
  {
    id: "agenda",
    categoria: "agenda-board",
    pergunta: "Como funciona a Agenda?",
    variacoes: [
      "tem agenda", "agenda da equipe", "agenda compartilhada", "como vejo os prazos da semana", "calendario",
      "marcar compromisso", "agenda de audiencias", "ver agenda de todos",
    ],
    palavras: ["agenda", "calendario", "compromisso", "semana"],
    resposta: () =>
      "Na Agenda ficam prazos, audiências e compromissos da equipe, numa tela só. " +
      "O que ainda é sugestão aparece tracejado até alguém confirmar; o confirmado fica firme. " +
      "Dá para assinar a agenda no Google Agenda, no Outlook ou no iPhone/Mac.",
    relacionadas: ["google-agenda", "board-tarefas", "audiencia-sugerida"],
  },
  {
    id: "google-agenda",
    categoria: "agenda-board",
    pergunta: "Integra com o Google Agenda ou Outlook?",
    variacoes: [
      "sincroniza com google agenda", "integra com google calendar", "outlook", "agenda do iphone", "exportar agenda",
      "ver prazos no meu calendario", "ics", "sincronizar agenda",
    ],
    palavras: ["google agenda", "outlook", "calendar", "iphone", "sincronizar", "ics"],
    resposta: () =>
      "Sim, por assinatura de calendário: o app gera um endereço que você adiciona no Google Agenda, no Outlook ou no iPhone/Mac. " +
      "Entram prazos (fatal e meta interna) e compromissos dos últimos 30 dias até um ano à frente, sem observações nem textos de publicação. " +
      "O caminho é de ida: mudar o evento lá não altera nada aqui, e cada aplicativo busca novidades no seu ritmo (o Google pode levar de horas a um dia).",
    relacionadas: ["agenda", "lembretes-prazo", "integracoes"],
  },
  {
    id: "board-tarefas",
    categoria: "agenda-board",
    pergunta: "O que é o Board?",
    variacoes: [
      "board", "kanban", "quadro de tarefas", "como distribuo tarefas", "gestao de tarefas", "controle de quem faz o que",
      "tarefas da equipe", "tem kanban",
    ],
    palavras: ["board", "kanban", "quadro", "tarefas", "responsavel"],
    resposta: () =>
      "É o quadro de tarefas do escritório. Cada prazo confirmado vira um cartão com responsável e etapa: A fazer, Em andamento, Conferência e Cumprido. " +
      "Arraste entre as colunas para mostrar o andamento; quem preparou a peça move para Conferência. " +
      "Levar o cartão do prazo para Cumprido registra a baixa (precisa do acesso “Dar baixa” e, com conferência obrigatória, de outra pessoa ter conferido).",
    relacionadas: ["fluxos-trabalho", "agenda", "confirmar-prazo"],
  },
  {
    id: "fluxos-trabalho",
    categoria: "agenda-board",
    pergunta: "Dá para criar tarefas automáticas a partir do prazo?",
    variacoes: [
      "fluxo de trabalho", "tarefas automaticas", "automatizar tarefas", "workflow", "checklist por tipo de prazo",
      "ao confirmar contestacao criar tarefas", "modelo de tarefas", "automacao",
    ],
    palavras: ["fluxo", "automatico", "workflow", "checklist", "modelo"],
    resposta: () =>
      "Sim, com os fluxos de trabalho (Escritório › Fluxos de trabalho). O escritório diz o que fazer para cada tipo de prazo, por exemplo minutar 5 dias úteis antes, revisar 2 dias antes e protocolar 1 dia antes. " +
      "Quando alguém confirma o prazo, as tarefas entram no Board com responsável, data, coluna e checklist, ligadas ao prazo e ao processo. " +
      "Se o prazo mudar de data, o Board pergunta o que fazer com as tarefas abertas. Os modelos sugeridos vêm desligados, e você liga quando quiser.",
    relacionadas: ["board-tarefas", "confirmar-prazo", "meta-interna"],
  },
  {
    id: "audiencia-sugerida",
    categoria: "agenda-board",
    pergunta: "As audiências entram na agenda sozinhas?",
    variacoes: [
      "audiencia vai pra agenda", "pega data de audiencia", "audiencia automatica", "agenda audiencia da publicacao",
      "pauta de audiencia", "detecta audiencia",
    ],
    palavras: ["audiencia", "pauta", "agenda", "automatica"],
    resposta: () =>
      "Quase: quando uma publicação traz uma audiência, ela vira compromisso sugerido na Agenda. " +
      "Quem põe na agenda é uma pessoa, em \"Confirmar na agenda\", depois de conferir a data e a hora no texto.",
    relacionadas: ["agenda", "resumo-ia-publicacao", "confirmar-prazo"],
  },
  {
    id: "resumo-da-manha",
    categoria: "agenda-board",
    pergunta: "O que é o resumo da manhã?",
    variacoes: [
      "resumo diario", "resumo da manha", "recebo um resumo do dia", "email todo dia", "aviso de manha",
      "resumo do que vence", "relatorio diario por email",
    ],
    palavras: ["resumo", "manha", "diario", "email"],
    resposta: () =>
      "Toda manhã, depois da busca diária das publicações, chega um resumo do escritório com o que vence, o que falta confirmar e as publicações novas. " +
      "Você escolhe o horário e liga ou desliga em Avisos › Preferências. " +
      "Ele chega no celular e no sino do app.",
    relacionadas: ["lembretes-prazo", "notificacoes-celular", "tela-hoje"],
  },

  /* ======================= PROCESSOS E CLIENTES ======================= */
  {
    id: "processos-automaticos",
    categoria: "processos-clientes",
    pergunta: "Preciso cadastrar os processos um a um?",
    variacoes: [
      "cadastrar processos", "processo cadastra sozinho", "tenho que digitar os processos", "como cadastro meus processos",
      "processo novo entra automatico", "ficha do processo", "gestao de processos", "controle de processos",
    ],
    palavras: ["processos", "cadastrar", "automatico", "ficha"],
    resposta: () =>
      "Não. Quando chega publicação de um processo novo, ele é criado automaticamente, com número e tribunal. " +
      "Na ficha você liga o cliente, escreve observações e vê todas as publicações e prazos dele. " +
      "Para trazer o resto da carteira, use \"Trazer a carteira pela OAB\" ou importe uma planilha.",
    relacionadas: ["trazer-carteira-oab", "migrar-dados", "datajud-andamentos"],
  },
  {
    id: "trazer-carteira-oab",
    categoria: "processos-clientes",
    pergunta: "Como trago minha carteira de processos?",
    variacoes: [
      "trazer carteira", "importar meus processos pela oab", "puxar todos os meus processos", "carteira de processos",
      "listar processos da minha oab", "buscar processos pela oab", "importar processos automatico",
    ],
    palavras: ["carteira", "importar", "oab", "processos"],
    resposta: () =>
      "Com \"Trazer a carteira pela OAB\": montamos, em segundo plano, a lista dos processos que aparecem nas publicações do DJEN da OAB nos últimos 90 dias, completada pelo DataJud (classe, assunto, órgão julgador). " +
      "Você revisa e confirma o que importar; nada entra sozinho. " +
      "Processos sem publicação nesse período você cadastra à mão ou por planilha.",
    relacionadas: ["migrar-dados", "processos-automaticos", "datajud-andamentos"],
  },
  {
    id: "datajud-andamentos",
    categoria: "processos-clientes",
    pergunta: "Vocês mostram os andamentos do processo?",
    variacoes: [
      "acompanha andamento", "mostra movimentacao do processo", "datajud", "andamentos processuais", "acompanhamento processual",
      "ve a movimentacao", "consulta processual", "acompanha processo sem publicacao",
    ],
    palavras: ["andamentos", "movimentacao", "datajud", "acompanhamento"],
    resposta: () =>
      "A ficha do processo mostra as movimentações públicas do DataJud, a base do CNJ, quando disponíveis (a consulta é feita em rodízio diário). " +
      "Nem todo processo aparece lá (segredo de justiça, ainda não indexado ou tribunal fora da cobertura), e o app mostra o motivo provável. " +
      "Mas não acompanhamos andamentos como fonte de prazo: prazos e lembretes nascem só das publicações do DJEN e das intimações que você cola.",
    relacionadas: ["processos-automaticos", "processo-parado", "o-que-nao-faz"],
  },
  {
    id: "processo-parado",
    categoria: "processos-clientes",
    pergunta: "O sistema avisa quando um processo está parado?",
    variacoes: [
      "processo parado", "aviso de processo sem movimentacao", "processo esquecido", "alerta de processo inativo",
      "processo sem andamento ha muito tempo", "lembrar de processo parado",
    ],
    palavras: ["parado", "inativo", "sem movimentacao", "esquecido"],
    resposta: () =>
      "Sim. Toda segunda de manhã, o responsável de cada processo recebe a lista dos que estão sem movimentação nem publicação há mais de 60 dias (o número é configurável). " +
      "Processos arquivados ou encerrados não entram, e dá para silenciar um processo por alguns dias.",
    relacionadas: ["datajud-andamentos", "controle-prazos-socios", "lembretes-prazo"],
  },
  {
    id: "cadastro-clientes",
    categoria: "processos-clientes",
    pergunta: "Como funciona o cadastro de clientes?",
    variacoes: [
      "cadastro de clientes", "tem crm", "cadastrar cliente", "valida cpf", "valida cnpj", "cnpj alfanumerico",
      "ficha do cliente", "contatos dos clientes", "buscar cliente",
    ],
    palavras: ["clientes", "cpf", "cnpj", "cadastro", "contato"],
    resposta: () =>
      "Só o nome é obrigatório. CPF e CNPJ são validados pelos dígitos verificadores, inclusive o CNPJ com letras, e não dá para cadastrar o mesmo documento duas vezes. " +
      "A busca aceita parte do nome (com ou sem acento), do documento ou do telefone. " +
      "Na ficha, botões de WhatsApp, ligação e e-mail destacam o canal preferido do cliente, e cada cliente fica ligado aos seus processos.",
    relacionadas: ["explicar-ao-cliente", "migrar-dados", "financeiro-o-que-tem"],
  },
  {
    id: "explicar-ao-cliente",
    categoria: "processos-clientes",
    pergunta: "Dá para explicar a publicação ao cliente em linguagem simples?",
    variacoes: [
      "explicar ao cliente", "mandar resumo pro cliente", "mensagem para o cliente", "traduzir juridiques",
      "enviar no whatsapp do cliente", "informar o cliente da decisao", "texto simples para cliente",
    ],
    palavras: ["cliente", "explicar", "whatsapp", "linguagem simples", "mensagem"],
    resposta: () =>
      "Sim, com \"Explicar ao cliente\". A IA sugere um texto em linguagem simples, sem juridiquês, sem dados de terceiros e sem prometer resultado. " +
      "Uma pessoa do escritório revisa e aprova antes do envio, que pode ser pelo WhatsApp. " +
      "Com a IA desligada, há um modelo para preencher à mão.",
    relacionadas: ["o-que-ia-faz", "cadastro-clientes", "desligar-ia"],
  },
  {
    id: "calculadora-debitos",
    categoria: "processos-clientes",
    pergunta: "Tem calculadora de atualização de débitos judiciais?",
    variacoes: [
      "calculadora de debitos", "atualizacao monetaria", "calculo de correcao", "calcular juros e correcao", "selic ipca-e",
      "calculo de cumprimento de sentenca", "atualizar valor da condenacao", "calculo judicial", "igpm inpc",
    ],
    palavras: ["calculadora", "correcao", "juros", "selic", "ipca", "debito", "atualizacao"],
    resposta: () =>
      "Sim. Em Calculadora você informa o valor e a data-base (ou várias parcelas), a data final e o índice: IPCA-E, INPC, IGP-M, IPCA ou Selic, com índices do Banco Central atualizados diariamente. " +
      "Ela aplica juros de mora, multa e honorários, abate pagamentos parciais e mostra a memória mês a mês; dá para exportar em CSV, imprimir ou copiar o resumo. " +
      "É uma estimativa: confira com a decisão judicial, pois critérios variam por tribunal e tema.",
    relacionadas: ["calculadora-prazo-gratis", "financeiro-o-que-tem", "o-que-tem"],
  },

  /* ======================= FINANCEIRO ======================= */
  {
    id: "financeiro-o-que-tem",
    categoria: "financeiro",
    pergunta: "Como é o financeiro do sistema?",
    variacoes: [
      "tem financeiro", "controle de honorarios", "controle financeiro do escritorio", "contas a receber",
      "lancar despesas", "fluxo de caixa", "gestao financeira", "controle de recebimentos", "tem modulo financeiro",
    ],
    palavras: ["financeiro", "honorarios", "receber", "despesas", "caixa"],
    resposta: () =>
      "O financeiro é o controle interno do escritório, junto dos processos:\n" +
      "• Contratos de honorários (fixo, parcelado, mensal ou de êxito) e suas parcelas.\n" +
      "• Contas a receber, despesas e relatórios.\n" +
      "• Multa e juros por atraso, reajuste anual e divisão de honorários entre sócios.\n" +
      "• Pix \"copia e cola\", recibos e mensagens de cobrança para o cliente.\n" +
      `O ${N} não recebe nem repassa dinheiro dos seus clientes: tudo é gerado com os dados que o escritório informa.`,
    relacionadas: ["cobranca-pix-cliente", "juros-multa-reajuste", "divisao-honorarios"],
  },
  {
    id: "cobranca-pix-cliente",
    categoria: "financeiro",
    pergunta: "Consigo cobrar meus clientes por Pix?",
    variacoes: [
      "cobrar cliente pelo pix", "gerar pix para o cliente", "pix copia e cola dos honorarios", "mandar cobranca ao cliente no whatsapp",
      "emitir recibo de honorarios", "recibo de honorarios", "lembrete de pagamento ao cliente", "boleto para cliente",
      "cobrar honorarios por pix",
    ],
    palavras: ["cliente", "honorarios", "recibo", "whatsapp"],
    resposta: () =>
      "Sim. Com a sua chave Pix, o app gera o Pix \"copia e cola\" da parcela, o recibo e uma mensagem de cobrança pronta para enviar ao cliente pelo WhatsApp. " +
      `O dinheiro vai direto para a sua conta: o ${N} não recebe, não guarda e não repassa valores. ` +
      "Antes do primeiro envio, o app sugere testar a chave com um título de R$ 1,00.",
    relacionadas: ["financeiro-o-que-tem", "juros-multa-reajuste", "formas-pagamento"],
  },
  {
    id: "juros-multa-reajuste",
    categoria: "financeiro",
    pergunta: "O financeiro calcula multa, juros e reajuste?",
    variacoes: [
      "juros por atraso", "multa de atraso do cliente", "reajuste anual do contrato", "reajuste por indice", "correcao do honorario",
      "encargos de atraso", "reajustar mensalidade do cliente", "ipca no contrato",
    ],
    palavras: ["juros", "multa", "reajuste", "atraso", "encargos", "indice"],
    resposta: () =>
      "Sim. Nos contratos você define multa e juros de mora por atraso, calculados pro rata die sobre a parcela vencida. " +
      "Também dá para prever o reajuste anual, por percentual fixo ou por índice, e o app avisa quando um reajuste está para ser aplicado. " +
      "Você confere e aplica (ou descarta); nada muda nas parcelas sem a sua confirmação.",
    relacionadas: ["financeiro-o-que-tem", "divisao-honorarios", "cobranca-pix-cliente"],
  },
  {
    id: "divisao-honorarios",
    categoria: "financeiro",
    pergunta: "Dá para dividir os honorários entre os sócios?",
    variacoes: [
      "divisao de honorarios", "rateio entre socios", "repasse para advogado parceiro", "percentual de cada socio",
      "dividir honorario", "taxa do escritorio", "quanto cada um recebe",
    ],
    palavras: ["divisao", "rateio", "socios", "repasse", "percentual"],
    resposta: () =>
      "Sim. Você define uma regra padrão do escritório ou por contrato: uma taxa do escritório, separada antes, e o percentual de cada pessoa sobre o restante. " +
      "O relatório de divisão mostra o recebido e o a receber por pessoa e período, com exportação em CSV. " +
      "Quem não tem acesso ao financeiro vê só a própria parte.",
    relacionadas: ["financeiro-o-que-tem", "funcoes-permissoes", "juros-multa-reajuste"],
  },

  /* ======================= EQUIPE ======================= */
  {
    id: "usuarios-ilimitados",
    categoria: "equipe",
    pergunta: "Quantas pessoas podem usar?",
    variacoes: [
      "quantos usuarios", "tem limite de usuarios", "usuarios ilimitados", "cobra por usuario", "posso colocar a secretaria",
      "preco por pessoa", "quantos logins", "minha equipe toda pode usar",
    ],
    palavras: ["usuarios", "ilimitados", "pessoas", "logins", "equipe"],
    resposta: () =>
      "Quantas o escritório precisar, em qualquer plano: os usuários são ilimitados, inclusive estagiários e equipe sem OAB. " +
      "O preço muda só pelo número de OABs monitoradas no DJEN.",
    relacionadas: ["convidar-equipe", "o-que-conta-como-oab", "funcoes-permissoes"],
  },
  {
    id: "convidar-equipe",
    categoria: "equipe",
    pergunta: "Como convido minha equipe?",
    variacoes: [
      "convidar equipe", "adicionar usuario", "colocar meu estagiario", "como chamo meu socio", "convite por email",
      "adicionar secretaria", "incluir advogado no escritorio", "remover alguem da equipe",
    ],
    palavras: ["convidar", "convite", "adicionar", "equipe", "remover"],
    resposta: () =>
      "Em Escritório › Equipe e acessos, convide por e-mail quantas pessoas quiser, cada uma com a sua função. " +
      "Cada convidado usa login próprio, e as ações relevantes ficam na trilha de auditoria. " +
      "Quando alguém sai, o escritório remove o acesso no mesmo lugar.",
    relacionadas: ["funcoes-permissoes", "usuarios-ilimitados", "auditoria"],
  },
  {
    id: "funcoes-permissoes",
    categoria: "equipe",
    pergunta: "Posso controlar o que cada pessoa vê e faz?",
    variacoes: [
      "permissoes", "niveis de acesso", "estagiario ve o financeiro", "restringir acesso", "perfil de acesso",
      "limitar o acesso do estagiario", "restringir o que o estagiario ve", "bloquear acesso de funcionario",
      "funcoes da equipe", "esconder financeiro da equipe", "quem pode confirmar prazo", "papeis de usuario",
    ],
    palavras: ["permissoes", "acesso", "funcoes", "perfil", "restringir"],
    resposta: () =>
      "Sim. Cada pessoa tem uma função, com permissões prontas que o escritório ajusta em Escritório › Funções:\n" +
      "• Sócio(a): comanda o escritório e tem todos os acessos.\n" +
      "• Advogado(a): confirma prazos, decide as publicações, confere e protocola as peças.\n" +
      "• Estagiário(a): faz a triagem, lança prazos para alguém confirmar e registra os cumpridos.\n" +
      "• Secretaria: cadastra processos e clientes, cuida da agenda e envia documentos.\n" +
      "• Financeiro: cuida de honorários, recebimentos e repasses, sem mexer em prazos.\n" +
      "Dá também para criar funções e abrir exceções por pessoa.",
    relacionadas: ["convidar-equipe", "auditoria", "confirmar-prazo"],
  },

  /* ======================= IA ======================= */
  {
    id: "o-que-ia-faz",
    categoria: "ia",
    pergunta: "O que a IA faz no sistema?",
    variacoes: [
      "usa inteligencia artificial", "onde entra a ia", "o que a ia faz", "tem chatgpt", "ia le as publicacoes",
      "pra que serve a ia", "inteligencia artificial juridica",
    ],
    palavras: ["ia", "inteligencia artificial", "resumo", "chatgpt"],
    resposta: () =>
      "A IA lê e resume cada publicação, sugere quantos dias o ato concede e a providência, e lê as intimações que você cola ou envia em PDF. " +
      "Ela também sugere etapas no Board, completa dados de processos, resume processos e sugere explicações em linguagem simples para clientes. " +
      "Tudo o que ela faz é sugestão: a data do prazo sai de regras fixas, e o que vai para o cliente passa por uma pessoa do escritório. " +
      `O ${N} não protocola petições nem presta serviço jurídico.`,
    relacionadas: ["ia-decide-prazo", "desligar-ia", "ia-dados-treino"],
  },
  {
    id: "desligar-ia",
    categoria: "ia",
    pergunta: "Posso desligar a IA?",
    variacoes: [
      "desligar ia", "nao quero usar ia", "funciona sem ia", "desativar inteligencia artificial", "tirar a ia",
      "posso usar sem a ia", "ia e obrigatoria",
    ],
    palavras: ["desligar", "desativar", "sem ia", "obrigatoria"],
    resposta: () =>
      "Sim. O sócio (ou quem tiver a permissão) desliga os resumos em Escritório › IA. " +
      "A captura das publicações e a contagem de prazo continuam funcionando, e as publicações seguem disponíveis para leitura.",
    relacionadas: ["o-que-ia-faz", "ia-dados-treino", "e-seguro"],
  },
  {
    id: "ia-dados-treino",
    categoria: "ia",
    pergunta: "Meus dados são usados para treinar a IA?",
    variacoes: [
      "usam meus dados pra treinar ia", "a ia ve meus processos", "o que vai para a ia", "ia e segura", "sigilo e ia",
      "dados do cliente vao pra ia", "ia guarda meus dados", "qual ia voces usam",
    ],
    palavras: ["treinar", "treino", "sigilo", "dados", "ia"],
    resposta: () =>
      "Enviamos à IA só o necessário para cada tarefa, como o texto da publicação, por meio do OpenRouter, que pode usar diferentes provedores de modelo. " +
      "Quando o provedor oferece a opção, configuramos para que os dados não sejam usados no treinamento de modelos. " +
      "Se preferir, o(a) sócio(a) desliga a IA em Escritório › IA. Os detalhes estão na Política de privacidade.",
    relacionadas: ["desligar-ia", "e-seguro", "lgpd"],
  },

  /* ======================= TESTE GRÁTIS ======================= */
  {
    id: "teste-gratis-como-funciona",
    categoria: "teste-gratis",
    pergunta: "Como funciona o teste grátis?",
    variacoes: [
      "teste gratis", "tem teste gratis", "como funciona o teste", "periodo de teste", "posso testar", "trial",
      "teste de 7 dias", "da pra testar antes de pagar", "experimentar gratis", "testar de graca", "tem periodo gratuito",
    ],
    palavras: ["teste", "gratis", "trial", "testar", "gratuito", "7 dias"],
    resposta: () =>
      `São ${TRIAL_DAYS} dias grátis com tudo liberado. Você cadastra o cartão, nada é cobrado durante o teste e a primeira cobrança é só no ${oitavoDia()}. ` +
      "Se não gostar, cancela em 1 clique em Escritório › Plano antes disso e não paga nada. " +
      "Não há fidelidade nem multa, e no último dia do teste avisamos a data e o valor da primeira cobrança.",
    destaque: 9,
    relacionadas: ["precisa-cartao-teste", "cancelar-no-teste", "quanto-custa"],
  },
  {
    id: "precisa-cartao-teste",
    categoria: "teste-gratis",
    pergunta: "Preciso de cartão para testar?",
    variacoes: [
      "precisa de cartao pra testar", "teste sem cartao", "por que pede cartao", "tenho que colocar cartao",
      "da pra testar sem cartao de credito", "vai cobrar no cartao", "cadastrar cartao no teste",
    ],
    palavras: ["cartao", "teste", "credito", "cadastrar"],
    resposta: () =>
      `Sim. O cartão é validado pela Stripe ao ser cadastrado, sem cobrança, e a primeira cobrança só acontece no ${oitavoDia()}, se você não cancelar antes. ` +
      "Para validar, pode haver uma pré-autorização de R$ 1,00, cancelada na hora, que às vezes aparece por alguns dias como pendente no app do banco. " +
      "O número do cartão não passa pelos nossos servidores.",
    relacionadas: ["teste-gratis-como-funciona", "pre-autorizacao", "cancelar-no-teste"],
    fechamento: "sem-promessa",
  },
  {
    id: "pre-autorizacao",
    categoria: "teste-gratis",
    pergunta: "Apareceu R$ 1,00 no meu cartão. Fui cobrado?",
    variacoes: [
      "cobrou 1 real", "apareceu 1 real no cartao", "cobranca de r$ 1", "pre autorizacao", "valor pendente no cartao",
      "fui cobrado no teste", "descontou do meu cartao",
    ],
    palavras: ["1 real", "pre-autorizacao", "pendente", "cobrado"],
    resposta: () =>
      "Provavelmente não. Para validar o cartão, a Stripe pode fazer uma pré-autorização de R$ 1,00, cancelada na hora. " +
      "Ela pode aparecer por alguns dias como pendente no aplicativo do banco e some sozinha. " +
      `A primeira cobrança da assinatura é só no ${oitavoDia()}. Se aparecer um valor diferente ou que não some, fale com o suporte em ${SITE.email}.`,
    relacionadas: ["precisa-cartao-teste", "teste-gratis-como-funciona", "stripe-seguro"],
    fechamento: "sem-promessa",
  },
  {
    id: "cobranca-oitavo-dia",
    categoria: "teste-gratis",
    pergunta: "O que acontece quando o teste acaba?",
    variacoes: [
      "quando acaba o teste", "depois dos 7 dias", "vai cobrar automatico", "cobra sozinho depois do teste",
      "quando e a primeira cobranca", "oitavo dia", "esqueci de cancelar o teste", "e se eu esquecer de cancelar", "esquecer de cancelar o teste",
    ],
    palavras: ["acaba", "oitavo", "primeira cobranca", "automatico"],
    resposta: () =>
      `No ${oitavoDia()} vem a primeira cobrança no cartão (a mensalidade ou, no anual, o valor do ano) e tudo continua funcionando. ` +
      "No último dia do teste você recebe um aviso com a data e o valor. " +
      "Se cancelou antes, nada é cobrado: o escritório fica em modo leitura, a captura pausa e seus dados continuam lá para exportar. " +
      "Se esqueceu de cancelar, ainda pode pedir o reembolso integral em até 7 dias depois da primeira cobrança.",
    relacionadas: ["cancelar-no-teste", "reembolso-arrependimento", "teste-gratis-como-funciona"],
  },
  {
    id: "cancelar-no-teste",
    categoria: "teste-gratis",
    pergunta: "Como cancelo durante o teste?",
    variacoes: [
      "cancelar no teste", "cancelar antes de cobrar", "como nao ser cobrado", "desistir do teste", "cancelar trial",
      "cancelo e continuo usando ate o fim do teste", "cancelar no periodo gratis",
    ],
    palavras: ["cancelar", "teste", "nao cobrar", "desistir"],
    resposta: () =>
      "Em Escritório › Plano, em 1 clique e sem multa. Cancelando no teste, você não é cobrado e o acesso continua até o fim do teste. " +
      "Depois o escritório fica em modo leitura e a captura pausa, mas seus dados continuam disponíveis para exportar. " +
      "Se mudar de ideia, dá para reativar no mesmo lugar.",
    relacionadas: ["teste-gratis-como-funciona", "como-cancelar", "reativar-assinatura"],
  },
  {
    id: "teste-uma-vez",
    categoria: "teste-gratis",
    pergunta: "Posso fazer o teste mais de uma vez?",
    variacoes: [
      "testar de novo", "fazer outro teste", "ja testei posso testar de novo", "novo teste gratis", "criar outra conta para testar",
      "minha oab ja teve teste", "teste com outro email", "oab em dois escritorios",
    ],
    palavras: ["de novo", "outra vez", "novo teste", "outra conta"],
    resposta: () =>
      "O teste vale uma vez por e-mail, CPF/CNPJ, cartão e OAB. " +
      "A mesma OAB pode estar em mais de um escritório, mas o teste dela é um só: se ela já teve o teste em outra conta, avisamos antes e, se você concordar, o escritório começa sem teste e o plano é cobrado na hora no cartão. " +
      "Se o cartão for recusado, nada é cobrado e a OAB não é incluída.",
    relacionadas: ["teste-gratis-como-funciona", "o-que-conta-como-oab", "reativar-assinatura"],
    fechamento: "neutro",
  },
  {
    id: "teste-tudo-liberado",
    categoria: "teste-gratis",
    pergunta: "No teste tenho acesso a tudo?",
    variacoes: [
      "teste e completo", "teste tem todas as funcoes", "versao limitada no teste", "o teste e limitado",
      "posso convidar equipe no teste", "teste pega minhas publicacoes de verdade", "funciona de verdade no teste",
    ],
    palavras: ["completo", "limitado", "tudo", "teste"],
    resposta: () =>
      "Sim. Todos os recursos estão em todos os planos, e no teste também: captura real das suas publicações (com os últimos 30 dias), resumos, prazos, lembretes, agenda, Board, processos, clientes, financeiro e equipe ilimitada. " +
      "O limite é só o número de OABs do plano escolhido.",
    relacionadas: ["teste-gratis-como-funciona", "o-que-tem", "diferenca-planos"],
  },

  /* ======================= PLANOS E PREÇOS ======================= */
  {
    id: "quanto-custa",
    categoria: "planos-precos",
    pergunta: "Quanto custa?",
    variacoes: [
      "quanto custa", "qual o preco", "qual o valor", "preco", "valores", "quanto e a mensalidade", "quanto pago por mes",
      "e caro", "qual o valor do plano", "tabela de precos", "quanto ta", "qto custa",
    ],
    palavras: ["preco", "valor", "custa", "mensalidade", "quanto"],
    resposta: () =>
      `A partir de ${mensal(entrada().priceCents)}, com usuários ilimitados. O preço muda só pelo número de OABs monitoradas:\n${listaPlanos()}\n` +
      `No plano anual você paga ${ANNUAL_MONTHS_CHARGED} mensalidades e usa 12 meses (${ANNUAL_FREE_MONTHS} meses grátis). Sem fidelidade.`,
    destaque: 8,
    relacionadas: ["diferenca-planos", "plano-anual", "teste-gratis-como-funciona"],
  },
  {
    id: "diferenca-planos",
    categoria: "planos-precos",
    pergunta: "Qual a diferença entre os planos?",
    variacoes: [
      "diferenca entre planos", "o que muda de um plano pro outro", "comparar planos", "planos disponiveis",
      "quais os planos", "plano basico tem menos funcao", "qual plano tem mais recursos",
    ],
    palavras: ["diferenca", "planos", "comparar", "recursos"],
    resposta: () =>
      `Só o número de OABs monitoradas no DJEN. Todos os planos têm todos os recursos e usuários ilimitados:\n${listaPlanos()}\n` +
      `O plano ${banca().name} aceita OABs adicionais.`,
    relacionadas: ["quanto-custa", "qual-plano-escolher", "oab-adicional"],
  },
  {
    id: "qual-plano-escolher",
    categoria: "planos-precos",
    pergunta: "Qual plano é melhor para mim?",
    variacoes: [
      "qual plano escolher", "qual plano pra mim", "qual plano indicado", "somos 3 advogados qual plano", "advogo sozinho qual plano",
      "qual plano recomenda", "tenho 2 oabs", "escritorio com 4 advogados", "sou sozinho qual plano",
    ],
    palavras: ["escolher", "melhor", "indicado", "recomenda"],
    resposta: () =>
      "Conte quantas OABs você quer monitorar no DJEN (os usuários não contam):\n" +
      planosPorPreco().map((p) => `• ${oabs(p.oabs).replace(/^a/, "A")}: ${p.name}, ${mensal(p.priceCents)}. ${p.tagline}`).join("\n") +
      "\nDá para trocar de plano depois, em Escritório › Plano.",
    relacionadas: ["diferenca-planos", "o-que-conta-como-oab", "trocar-plano"],
  },
  {
    id: "o-que-conta-como-oab",
    categoria: "planos-precos",
    pergunta: "O que conta como OAB no plano?",
    variacoes: [
      "o que conta como oab", "cada advogado conta", "oab suplementar conta", "estagiario conta no plano", "quantas oabs posso cadastrar",
      "oab de outro estado", "conta por inscricao", "secretaria conta como oab",
    ],
    palavras: ["oab", "inscricao", "suplementar", "conta"],
    resposta: () =>
      "Cada inscrição monitorada na captura do DJEN conta como uma OAB no plano. " +
      "Os usuários do escritório são ilimitados, inclusive estagiários e equipe sem OAB. " +
      "Se precisar de mais OABs, troque de plano ou, no plano " + banca().name + ", inclua OABs adicionais.",
    relacionadas: ["diferenca-planos", "oab-adicional", "usuarios-ilimitados"],
  },
  {
    id: "oab-adicional",
    categoria: "planos-precos",
    pergunta: "Posso pagar por mais OABs?",
    variacoes: [
      "oab adicional", "oab extra", `mais de ${PLANS[EXTRA_OAB_PLAN].oabs} oabs`, "preciso de mais oabs", "quanto custa uma oab a mais",
      "escritorio grande muitas oabs", "acrescentar oab", "adicionar oab extra", "tenho muitos advogados preciso de mais oabs",
    ],
    palavras: ["adicional", "extra", "mais oabs"],
    resposta: () =>
      `Sim, no plano ${banca().name}: ele inclui ${banca().oabs} OABs e aceita OABs adicionais por ${mensal(EXTRA_OAB_CENTS)} cada ` +
      `(no anual, ${preco(extraOabCycleCents("annual"))}/ano cada, a mesma conta de ${ANNUAL_MONTHS_CHARGED} mensalidades). ` +
      "No teste, incluir não gera cobrança e o valor entra na primeira cobrança; com a assinatura ativa, a inclusão cobra na hora o proporcional dos dias que faltam no período.",
    relacionadas: ["diferenca-planos", "o-que-conta-como-oab", "trocar-plano"],
  },
  {
    id: "plano-anual",
    categoria: "planos-precos",
    pergunta: "Como funciona o plano anual?",
    variacoes: [
      "plano anual", "tem desconto no anual", "pagar por ano", "anual compensa", "quanto fica o anual",
      "anual e parcelado", "assinatura anual", "valor anual",
    ],
    palavras: ["anual", "ano", "12 meses", "meses gratis"],
    resposta: () =>
      `Você paga ${ANNUAL_MONTHS_CHARGED} mensalidades e usa 12 meses: ${ANNUAL_FREE_MONTHS} meses grátis. O valor do ano é cobrado de uma vez no cartão e renova a cada ano:\n${listaPlanosAnual()}\n` +
      "As OABs adicionais seguem a mesma conta.",
    relacionadas: ["mensal-para-anual", "quanto-custa", "formas-pagamento"],
  },
  {
    id: "mensal-para-anual",
    categoria: "planos-precos",
    pergunta: "Posso trocar do mensal para o anual?",
    variacoes: [
      "mudar para anual", "trocar mensal por anual", "passar pro anual depois", "migrar para plano anual",
      "comecei mensal posso ir pro anual", "escolher anual no teste",
    ],
    palavras: ["mensal", "anual", "trocar", "mudar"],
    resposta: () =>
      "Sim, quando quiser, em Escritório › Plano. O valor do ano é cobrado na hora no cartão salvo e o ano começa a contar no fim do mês que você já pagou: você não perde nenhum dia. " +
      "Se ainda estiver no teste, o ciclo anual é escolhido ao cadastrar o cartão.",
    relacionadas: ["plano-anual", "trocar-plano", "formas-pagamento"],
  },
  {
    id: "trocar-plano",
    categoria: "planos-precos",
    pergunta: "Posso trocar de plano depois?",
    variacoes: [
      "mudar de plano", "trocar de plano", "fazer upgrade", "fazer downgrade", "aumentar o plano", "diminuir o plano",
      "contratei o plano errado", "subir de plano",
    ],
    palavras: ["trocar", "mudar", "upgrade", "downgrade", "plano"],
    resposta: () =>
      "Sim, em Escritório › Plano (quem troca é um(a) sócio(a)). Com a assinatura ativa, o novo plano começa quando o pagamento dele, cobrado integralmente na hora, é confirmado; os dias restantes do plano anterior não são devolvidos. " +
      "O app mostra o que será cobrado antes de você confirmar.",
    relacionadas: ["qual-plano-escolher", "mensal-para-anual", "oab-adicional"],
  },
  {
    id: "desconto-cupom",
    categoria: "planos-precos",
    pergunta: "Tem desconto ou cupom?",
    variacoes: [
      "tem cupom", "tem desconto", "promocao", "codigo promocional", "desconto para jovem advogado", "desconto oab",
      "black friday", "consegue um desconto", "preco especial",
    ],
    palavras: ["desconto", "cupom", "promocao", "codigo"],
    resposta: () =>
      `Não trabalhamos com cupons nem promoções. A vantagem de preço é o plano anual: ${ANNUAL_FREE_MONTHS} meses grátis (você paga ${ANNUAL_MONTHS_CHARGED} mensalidades e usa 12 meses). ` +
      "E clientes podem ganhar crédito indicando colegas pelo programa \"Indique um colega\".",
    relacionadas: ["plano-anual", "indicacao", "quanto-custa"],
  },
  {
    id: "reajuste-preco",
    categoria: "planos-precos",
    pergunta: "O preço pode mudar?",
    variacoes: [
      "preco vai aumentar", "tem reajuste", "reajuste da mensalidade", "valor fixo", "aumento de preco",
      "o preco e garantido",
    ],
    palavras: ["reajuste", "aumento", "preco", "mudar"],
    resposta: () =>
      "Qualquer reajuste é avisado com 30 dias de antecedência, por e-mail e no app, como está nos termos de uso. " +
      "O novo valor só vale a partir da renovação seguinte ao aviso, e você pode cancelar antes dela.",
    relacionadas: ["quanto-custa", "fidelidade-multa", "renovacao-automatica"],
  },

  /* ======================= PAGAMENTO ======================= */
  {
    id: "formas-pagamento",
    categoria: "pagamento",
    pergunta: "Quais as formas de pagamento?",
    variacoes: [
      "como pago", "forma de pagamento", "aceita pix", "aceita boleto", "paga no boleto", "pagar com debito",
      "parcelar", "aceita cartao de debito", "posso pagar no pix", "voces cobram no pix", "cobram por pix", "aceitam pix",
      "pagar com pix", "pagar a assinatura no pix", "tem boleto", "pagar a mensalidade no boleto",
    ],
    palavras: ["pagamento", "pix", "boleto", "cartao", "debito"],
    resposta: () =>
      "Só no cartão de crédito, por mês ou por ano, com renovação automática. Não aceitamos Pix nem boleto. " +
      "Os pagamentos são processados pela Stripe, e o número do cartão não passa pelos nossos servidores.",
    relacionadas: ["stripe-seguro", "plano-anual", "renovacao-automatica"],
  },
  {
    id: "stripe-seguro",
    categoria: "pagamento",
    pergunta: "É seguro cadastrar o cartão?",
    variacoes: [
      "seguro colocar cartao", "voces guardam meu cartao", "quem processa o pagamento", "stripe", "dados do cartao",
      "medo de colocar cartao", "o cartao fica salvo",
    ],
    palavras: ["cartao", "seguro", "stripe", "dados"],
    resposta: () =>
      "Sim. Os dados do cartão são digitados direto no formulário seguro da Stripe e tratados por ela. " +
      "Guardamos só a bandeira, o final do cartão e os identificadores da Stripe; não armazenamos o número do cartão.",
    relacionadas: ["formas-pagamento", "precisa-cartao-teste", "e-seguro"],
  },
  {
    id: "renovacao-automatica",
    categoria: "pagamento",
    pergunta: "A cobrança é automática?",
    variacoes: [
      "renova sozinho", "cobranca recorrente", "debito automatico", "como e a cobranca", "cobranca antecipada",
      "todo mes cobra no cartao", "quando cobra",
    ],
    palavras: ["automatica", "recorrente", "renovacao", "cobranca"],
    resposta: () =>
      "Sim. A cobrança é antecipada, no cartão de crédito, com renovação automática: todo mês no plano mensal ou uma vez por ano no anual. " +
      "Você pode cancelar quando quiser em Escritório › Plano, e o acesso continua até o fim do período pago.",
    relacionadas: ["formas-pagamento", "como-cancelar", "pagamento-falhou"],
  },
  {
    id: "pagamento-falhou",
    categoria: "pagamento",
    pergunta: "E se o pagamento falhar?",
    variacoes: [
      "cartao recusado", "pagamento nao passou", "cartao venceu", "inadimplencia", "atrasei o pagamento",
      "o que acontece se nao pagar", "bloqueia se nao pagar", "trocar cartao",
    ],
    palavras: ["falhou", "recusado", "atraso", "inadimplencia", "nao pagar"],
    resposta: () =>
      `O escritório continua usando normalmente por até ${BILLING_GRACE_DAYS} dias depois do vencimento para regularizar ` +
      `(na renovação pelo cartão, somam-se mais ${CARD_RENEWAL_TOLERANCE_DAYS} dias de tolerância). ` +
      "Depois disso fica em modo leitura e a captura pausa até o pagamento; publicações desse intervalo podem não ser capturadas depois. " +
      "Para trocar o cartão, use \"Trocar cartão ou plano\" em Escritório › Plano.",
    relacionadas: ["renovacao-automatica", "formas-pagamento", "dados-apos-cancelar"],
  },
  {
    id: "nota-fiscal",
    categoria: "pagamento",
    pergunta: "Vocês emitem nota fiscal ou comprovante?",
    variacoes: [
      "nota fiscal", "emite nf", "comprovante de pagamento", "recibo da assinatura", "nf para o escritorio",
      "preciso de nota", "fatura",
    ],
    palavras: ["nota fiscal", "nf", "comprovante", "fatura"],
    resposta: () =>
      "Os pagamentos são processados pela Stripe e ficam registrados na sua assinatura. " +
      `Para pedir comprovante ou documento fiscal, fale com o suporte pelo app ou pelo e-mail ${SITE.email}.`,
    relacionadas: ["falar-com-suporte", "formas-pagamento", "empresa"],
  },

  /* ======================= CANCELAMENTO ======================= */
  {
    id: "como-cancelar",
    categoria: "cancelamento",
    pergunta: "Como cancelo a assinatura?",
    variacoes: [
      "como cancelar", "cancelar assinatura", "quero cancelar", "como faco pra cancelar", "cancelamento", "e facil cancelar",
      "cancelar plano", "encerrar assinatura", "como cancela",
    ],
    palavras: ["cancelar", "cancelamento", "encerrar", "assinatura"],
    resposta: () =>
      "Em Escritório › Plano, em 1 clique, sem multa e sem precisar falar com ninguém (quem cancela é um(a) sócio(a)). " +
      "Antes de confirmar, o app mostra exatamente o que acontece: no teste, nada é cobrado; depois de uma cobrança, não há novas cobranças e o acesso continua até o fim do período já pago. " +
      "Dá para reativar no mesmo lugar.",
    destaque: 6,
    relacionadas: ["fidelidade-multa", "dados-apos-cancelar", "reembolso-arrependimento"],
  },
  {
    id: "fidelidade-multa",
    categoria: "cancelamento",
    pergunta: "Tem fidelidade ou multa?",
    variacoes: [
      "tem fidelidade", "tem multa", "contrato minimo", "multa de cancelamento", "fico preso", "periodo minimo",
      "tem carencia", "sou obrigado a ficar", "posso cancelar quando quiser", "cancelo a qualquer hora",
    ],
    palavras: ["fidelidade", "multa", "minimo", "contrato"],
    resposta: () =>
      "Não. Nem fidelidade nem multa, no mensal ou no anual. Cancele em Escritório › Plano quando quiser; o acesso continua até o fim do período já pago.",
    relacionadas: ["como-cancelar", "reembolso-proporcional", "plano-anual"],
  },
  {
    id: "acesso-apos-cancelar",
    categoria: "cancelamento",
    pergunta: "Cancelei. Até quando posso usar?",
    variacoes: [
      "ate quando uso depois de cancelar", "perco o acesso na hora", "cancelei e agora", "continua funcionando apos cancelar",
      "modo leitura", "o que acontece apos cancelar", "consigo usar ate o fim do mes depois de cancelar",
      "se cancelar continuo usando ate o fim do periodo", "uso ate o fim do mes pago",
    ],
    palavras: ["acesso", "depois", "modo leitura", "cancelei"],
    resposta: () =>
      "Cancelando no teste, o acesso continua até o fim do teste; cancelando depois, até o fim do período já pago (mês ou ano). " +
      "Depois disso o escritório fica em modo leitura e a captura pausa. Seus dados continuam lá e podem ser exportados.",
    relacionadas: ["dados-apos-cancelar", "reativar-assinatura", "como-cancelar"],
  },
  {
    id: "dados-apos-cancelar",
    categoria: "cancelamento",
    pergunta: "O que acontece com meus dados se eu cancelar?",
    variacoes: [
      "perco meus dados", "dados apos cancelamento", "apagam meus dados", "consigo baixar meus dados depois", "por quanto tempo guardam",
      "exportar antes de cancelar", "meus processos somem",
    ],
    palavras: ["dados", "cancelar", "apagar", "exportar", "guardar"],
    resposta: () =>
      "Seus dados não somem na hora. Eles ficam guardados por pelo menos 90 dias depois do encerramento e podem ser exportados em Escritório › Exportar. " +
      "Depois desse período podem ser excluídos ou anonimizados, salvo o que a lei obrigar a guardar.",
    relacionadas: ["exportar-dados", "acesso-apos-cancelar", "excluir-conta-dados"],
  },
  {
    // Fonte: Política de privacidade (Retenção e exclusão; Seus direitos, art. 18 da LGPD).
    id: "excluir-conta-dados",
    categoria: "seguranca-lgpd",
    pergunta: "Posso pedir a exclusão da minha conta e dos meus dados?",
    variacoes: [
      "excluir minha conta", "apagar minha conta", "excluir meus dados", "apagar meus dados de vez", "deletar conta",
      "eliminacao dos dados", "direito de exclusao lgpd",
    ],
    palavras: ["excluir", "apagar", "deletar", "eliminacao", "exclusao"],
    resposta: () =>
      `Sim. Pela LGPD você pode pedir acesso, correção, portabilidade e eliminação dos dados, escrevendo ao encarregado (DPO) em ${SITE.legal.dpoEmail}. ` +
      "Antes, exporte o que quiser guardar em Escritório › Exportar. " +
      "A exclusão é feita a pedido, ressalvado o que a lei obriga a guardar (art. 16 da LGPD); cópias de segurança são substituídas em ciclos e podem manter dados por um período curto, sem uso ativo.",
    relacionadas: ["exportar-dados", "dados-apos-cancelar", "lgpd"],
    fechamento: "neutro",
  },
  {
    id: "reativar-assinatura",
    categoria: "cancelamento",
    pergunta: "Posso voltar depois de cancelar?",
    variacoes: [
      "reativar", "voltar a assinar", "cancelei quero voltar", "reativar assinatura", "assinar de novo", "desfazer cancelamento",
    ],
    palavras: ["reativar", "voltar", "assinar de novo"],
    resposta: () =>
      "Sim, em Escritório › Plano. Se ainda estiver no teste, a primeira cobrança continua no fim do teste. " +
      "Se ainda estiver dentro do período pago, a cobrança só volta no fim dele, sem cobrança em dobro. " +
      "Sem período vigente, a assinatura recomeça com cobrança na hora.",
    relacionadas: ["como-cancelar", "acesso-apos-cancelar", "teste-uma-vez"],
  },

  /* ======================= REEMBOLSO ======================= */
  {
    id: "reembolso-arrependimento",
    categoria: "reembolso",
    pergunta: "Posso pedir reembolso?",
    variacoes: [
      "reembolso", "quero meu dinheiro de volta", "devolucao", "estorno", "direito de arrependimento", "fui cobrado e nao queria",
      "esqueci de cancelar e cobrou", "codigo de defesa do consumidor 7 dias", "art 49 cdc",
    ],
    palavras: ["reembolso", "estorno", "devolucao", "arrependimento"],
    resposta: () =>
      "Sim. Em até 7 dias contados da primeira cobrança, você pode desistir da assinatura e pedir a devolução integral desse valor (direito de arrependimento, art. 49 do CDC). " +
      `Peça ao suporte, pelo app ou pelo e-mail ${SITE.email}. O valor é estornado no mesmo cartão, e o prazo para aparecer na fatura depende do emissor.`,
    relacionadas: ["reembolso-proporcional", "como-cancelar", "falar-com-suporte"],
    fechamento: "neutro",
  },
  {
    id: "reembolso-proporcional",
    categoria: "reembolso",
    pergunta: "Tem reembolso proporcional se eu cancelar no meio do mês?",
    variacoes: [
      "reembolso proporcional", "devolvem o resto do mes", "cancelei no meio do ano devolve", "estorno proporcional",
      "anual devolve o que sobrou", "reembolso do plano anual",
    ],
    palavras: ["proporcional", "meio do mes", "resto", "anual"],
    resposta: () =>
      "Não há reembolso proporcional do período em curso (mês ou ano), salvo quando a lei exigir. " +
      "Ao cancelar, você mantém o acesso até o fim do período já pago. " +
      "A exceção é o direito de arrependimento: em até 7 dias da primeira cobrança, a devolução é integral.",
    relacionadas: ["reembolso-arrependimento", "fidelidade-multa", "acesso-apos-cancelar"],
    fechamento: "neutro",
  },

  /* ======================= SEGURANÇA E LGPD ======================= */
  {
    id: "e-seguro",
    categoria: "seguranca-lgpd",
    pergunta: "Meus dados estão seguros?",
    variacoes: [
      "e seguro", "meus dados estao seguros", "meus dados ficam seguros", "os dados ficam protegidos", "seguranca dos dados", "sigilo profissional", "outros escritorios veem meus dados",
      "criptografia", "posso confiar meus dados", "e confiavel", "vazamento de dados",
    ],
    palavras: ["seguro", "seguranca", "sigilo", "criptografia", "vazamento"],
    resposta: () =>
      "Sim, levamos o sigilo profissional a sério:\n" +
      "• Isolamento por escritório: regras no próprio banco de dados impedem que um escritório veja dados de outro.\n" +
      "• Conexões e dados criptografados, em trânsito e em repouso.\n" +
      "• Acesso por função e trilha de auditoria de quem fez o quê.\n" +
      "• Pagamentos pela Stripe, sem o número do cartão passar por nós.\n" +
      "Você exporta tudo quando quiser. Mais detalhes na página Segurança e LGPD.",
    destaque: 5,
    relacionadas: ["lgpd", "auditoria", "ia-dados-treino"],
  },
  {
    id: "lgpd",
    categoria: "seguranca-lgpd",
    pergunta: `O ${N} está de acordo com a LGPD?`,
    variacoes: [
      "lgpd", "esta adequado a lgpd", "segue a lgpd", "cumpre a lgpd", "protecao de dados", "dados sensiveis de clientes", "quem e o controlador",
      "tem dpo", "encarregado de dados", "politica de privacidade",
    ],
    palavras: ["lgpd", "privacidade", "dpo", "controlador", "operador"],
    resposta: () =>
      "Sim, tratamos dados conforme a LGPD e o Marco Civil da Internet. " +
      `Para os dados do seu escritório e dos seus clientes, o escritório é o controlador e o ${N} atua como operador, tratando esses dados só para prestar o serviço. ` +
      `Esses dados não são vendidos nem cedidos. O encarregado (DPO) atende pelo e-mail ${SITE.legal.dpoEmail}, e tudo está na Política de privacidade.`,
    relacionadas: ["e-seguro", "exportar-dados", "quem-acessa-dados"],
  },
  {
    id: "quem-acessa-dados",
    categoria: "seguranca-lgpd",
    pergunta: "A equipe do Advogando vê meus processos?",
    variacoes: [
      "voces veem meus dados", "funcionario de voces acessa", "quem tem acesso aos meus dados", "voces leem meus processos",
      "vendem meus dados", "compartilham dados", "onde ficam os dados", "servidor no brasil",
    ],
    palavras: ["acesso", "equipe interna", "vender", "compartilhar", "servidor"],
    resposta: () =>
      "O acesso da nossa equipe ao conteúdo do escritório fica restrito ao necessário para suporte solicitado, segurança, correção de falhas ou obrigação legal. " +
      "Seus dados não são vendidos, alugados nem cedidos. " +
      "Usamos fornecedores para operar o serviço (como hospedagem, banco de dados e pagamentos), listados na Política de privacidade, e alguns podem processar dados fora do Brasil, conforme a LGPD.",
    relacionadas: ["lgpd", "e-seguro", "ia-dados-treino"],
  },
  {
    id: "exportar-dados",
    categoria: "seguranca-lgpd",
    pergunta: "Posso exportar meus dados?",
    variacoes: [
      "exportar dados", "baixar meus dados", "backup dos dados", "levar meus dados para outro lugar", "exportar para excel",
      "dados sao meus", "exportar planilha", "portabilidade",
    ],
    palavras: ["exportar", "backup", "baixar", "excel", "portabilidade"],
    resposta: () =>
      "Sim, quando quiser, em Escritório › Exportar: processos, clientes, prazos, publicações, agenda e financeiro, num pacote .zip com JSON e planilhas. " +
      "Por padrão, quem exporta são os sócios. Várias listas do app também saem direto em Excel ou CSV.",
    relacionadas: ["dados-apos-cancelar", "migrar-dados", "lgpd"],
  },
  {
    id: "auditoria",
    categoria: "seguranca-lgpd",
    pergunta: "Fica registrado quem fez cada coisa?",
    variacoes: [
      "trilha de auditoria", "log de acoes", "historico de alteracoes", "saber quem apagou", "registro de atividades",
      "quem confirmou o prazo", "auditoria",
    ],
    palavras: ["auditoria", "log", "historico", "registro"],
    resposta: () =>
      "Sim. As ações relevantes ficam numa trilha de auditoria, com quem fez e quando: inclusão de OAB, convites, assinatura, exportações e mais. " +
      "Os sócios consultam esse registro, e cada prazo mostra quem confirmou.",
    relacionadas: ["funcoes-permissoes", "e-seguro", "confirmar-prazo"],
  },

  /* ======================= CELULAR E APP ======================= */
  {
    id: "funciona-no-celular",
    categoria: "celular-app",
    pergunta: "Funciona no celular?",
    variacoes: [
      "funciona no celular", "tem app", "tem aplicativo", "da pra usar no celular", "versao mobile", "funciona no iphone",
      "funciona no android", "usar pelo celular", "tem app pra celular",
    ],
    palavras: ["celular", "app", "aplicativo", "mobile", "iphone", "android"],
    resposta: () =>
      "Sim, no computador, no iPhone e no Android. É um web app: basta adicionar à tela inicial e permitir as notificações para usar como aplicativo. " +
      "Cada publicação nova vira aviso no celular, junto com os lembretes de prazo e o resumo da manhã.",
    destaque: 4,
    relacionadas: ["precisa-instalar", "notificacoes-celular", "instalar-iphone-android"],
  },
  {
    id: "precisa-instalar",
    categoria: "celular-app",
    pergunta: "Preciso instalar alguma coisa?",
    variacoes: [
      "precisa instalar", "tem que baixar algo", "roda no navegador", "precisa de servidor", "instala no computador",
      "e online", "funciona no mac", "funciona no windows", "tem na app store", "baixar na play store",
    ],
    palavras: ["instalar", "baixar", "navegador", "online", "loja"],
    resposta: () =>
      "Não. Funciona no navegador, no computador ou no celular, sem instalação e sem servidor próprio. " +
      "No celular, você toca em \"Adicionar à tela inicial\" para usar como app e receber os avisos, sem precisar baixar de loja.",
    destaque: 3,
    relacionadas: ["funciona-no-celular", "instalar-iphone-android", "quanto-tempo-comecar"],
  },
  {
    id: "instalar-iphone-android",
    categoria: "celular-app",
    pergunta: "Como coloco no iPhone ou no Android?",
    variacoes: [
      "como instalar no iphone", "como instalar no android", "adicionar a tela inicial", "instalar app no celular",
      "icone na tela do celular", "pwa", "safari adicionar a tela de inicio",
    ],
    palavras: ["instalar", "iphone", "android", "tela inicial", "pwa"],
    resposta: () =>
      "• iPhone (Safari): toque em Compartilhar e em \"Adicionar à Tela de Início\"; abra pelo ícone antes de ativar os avisos.\n" +
      "• Android (Chrome): toque nos três pontos e em \"Instalar app\".\n" +
      "Depois, em Avisos › Preferências, toque em \"Ativar avisos neste aparelho\" e use \"Enviar aviso de teste\" para conferir.",
    relacionadas: ["notificacoes-celular", "funciona-no-celular", "precisa-instalar"],
  },
  {
    id: "notificacoes-celular",
    categoria: "celular-app",
    pergunta: "Recebo notificação no celular?",
    variacoes: [
      "notificacao no celular", "push", "avisa no celular", "alerta no celular quando sai publicacao", "notificacao de publicacao nova",
      "como ativar notificacoes", "desligar notificacoes", "configurar avisos",
    ],
    palavras: ["notificacao", "push", "aviso", "alerta"],
    resposta: () =>
      "Sim. Cada publicação nova pode virar notificação no celular, com as partes e a frase mais importante do resumo, além dos lembretes de prazo, dos avisos de tarefa e do resumo da manhã. " +
      "Em Avisos › Preferências você liga ou desliga cada tipo (os avisos de dia fatal e de vencido ficam sempre ligados). " +
      "As notificações são uma camada extra: vale acompanhar também a caixa e a agenda no app.",
    relacionadas: ["instalar-iphone-android", "lembretes-prazo", "resumo-da-manha"],
  },

  /* ======================= SUPORTE ======================= */
  {
    id: "falar-com-suporte",
    categoria: "suporte",
    pergunta: "Como falo com o suporte?",
    variacoes: [
      "suporte", "falar com atendente", "falar com humano", "tem suporte", "contato", "email de contato", "preciso de ajuda",
      "abrir chamado", "atendimento", "telefone de voces", "whatsapp de voces",
    ],
    palavras: ["suporte", "contato", "atendimento", "ajuda", "chamado", "email"],
    resposta: () =>
      `Antes de assinar, escreva para ${SITE.email}. ` +
      "Dentro do app, em Ajuda › Falar com o suporte, você abre um chamado com assunto e mensagem, anexa prints ou PDFs e recebe a resposta no sino e no celular. " +
      "Quando o chamado nasce de uma publicação ou de um prazo, o item vai junto, sem precisar explicar de novo.",
    relacionadas: ["ajuda-no-app", "sugestao-funcao", "empresa"],
  },
  {
    id: "ajuda-no-app",
    categoria: "suporte",
    pergunta: "Tem tutorial ou central de ajuda?",
    variacoes: [
      "tem tutorial", "central de ajuda", "manual do sistema", "como aprendo a usar", "tem treinamento", "video aula",
      "documentacao", "e dificil de usar",
    ],
    palavras: ["tutorial", "ajuda", "manual", "treinamento", "aprender"],
    resposta: () =>
      "Dentro do app há a Ajuda, com artigos curtos sobre como tudo funciona (e a lei citada quando importa), uma lista de Primeiros passos e uma busca rápida com Ctrl K. " +
      "No site, o blog tem guias sobre prazos e DJEN. O uso é direto: não precisa de consultoria nem de semanas de configuração.",
    relacionadas: ["primeiros-passos", "falar-com-suporte", "blog-guias"],
  },
  {
    id: "sugestao-funcao",
    categoria: "suporte",
    pergunta: "Posso sugerir uma função nova?",
    variacoes: [
      "sugerir funcionalidade", "pedido de melhoria", "falta uma funcao", "feedback", "voces aceitam sugestao",
      "vao lancar novidades", "roadmap",
    ],
    palavras: ["sugestao", "melhoria", "feedback", "novidade"],
    resposta: () =>
      "Pode e deve. Envie pelo suporte no app ou pelo e-mail " + SITE.email + ". " +
      "Usamos as sugestões para melhorar o serviço, sem compromisso de implementação ou de prazo.",
    relacionadas: ["falar-com-suporte", "o-que-tem", "ajuda-no-app"],
  },

  /* ======================= COMEÇAR ======================= */
  {
    id: "como-criar-conta",
    categoria: "comecar",
    pergunta: "Como crio a minha conta?",
    variacoes: [
      "como me cadastro", "criar conta", "como assinar", "quero assinar", "onde me cadastro", "como contratar",
      "fazer cadastro", "como comeco", "quero comecar",
    ],
    palavras: ["cadastro", "criar conta", "assinar", "contratar", "comecar"],
    resposta: () =>
      `Clique em "Testar ${TRIAL_DAYS} dias grátis" e crie a conta com o Google ou com e-mail e senha. ` +
      "Em seguida você informa o escritório, a cidade, o celular, a OAB a monitorar e o plano, e cadastra o cartão do teste. " +
      "Não é preciso confirmar o e-mail para começar.",
    relacionadas: ["o-que-preciso-para-comecar", "quanto-tempo-comecar", "entrar-google"],
  },
  {
    id: "o-que-preciso-para-comecar",
    categoria: "comecar",
    pergunta: "O que eu preciso para começar?",
    variacoes: [
      "o que preciso", "quais dados pedem no cadastro", "precisa de certificado digital", "preciso da senha do tribunal",
      "precisa de token", "pede certificado", "documentos para cadastro",
    ],
    palavras: ["precisa", "certificado", "dados", "cadastro", "token"],
    resposta: () =>
      "Só a sua OAB, os dados básicos do escritório (nome, cidade, celular) e um cartão de crédito para o teste. " +
      "Não pedimos certificado digital nem senha de tribunal: a busca é feita no DJEN, que é público, pela sua inscrição.",
    relacionadas: ["como-criar-conta", "quanto-tempo-comecar", "precisa-cartao-teste"],
  },
  {
    id: "quanto-tempo-comecar",
    categoria: "comecar",
    pergunta: "Quanto tempo leva para começar a usar?",
    variacoes: [
      "demora pra comecar", "tem implantacao", "quanto tempo para configurar", "e rapido de configurar",
      "precisa de treinamento", "quando aparecem as publicacoes", "comeco hoje",
    ],
    palavras: ["tempo", "implantacao", "configurar", "rapido"],
    resposta: () =>
      "Você começa no mesmo dia, sem implantação nem consultoria. " +
      "Informada a OAB, em poucos minutos o histórico recente aparece na caixa de publicações, já resumido e com os prazos sugeridos. " +
      "A partir daí, o que sai no DJEN chega lido a cada dia útil.",
    relacionadas: ["como-criar-conta", "primeiros-passos", "publicacoes-antigas"],
  },
  {
    id: "primeiros-passos",
    categoria: "comecar",
    pergunta: "Quais são os primeiros passos depois de assinar?",
    variacoes: [
      "primeiros passos", "por onde comeco", "o que faco primeiro", "configuracao inicial", "como configurar o sistema",
      "passo a passo", "onboarding",
    ],
    palavras: ["primeiros passos", "comeco", "configurar", "passo a passo"],
    resposta: () =>
      "O app guia você por uma lista de Primeiros passos:\n" +
      "• Cadastrar sua OAB.\n• Confirmar o primeiro prazo.\n• Cadastrar um processo.\n• Convidar a equipe.\n" +
      "• Instalar no celular e ativar os avisos.\n• Escolher o plano.",
    relacionadas: ["quanto-tempo-comecar", "convidar-equipe", "instalar-iphone-android"],
  },
  {
    id: "migrar-dados",
    categoria: "comecar",
    pergunta: "Consigo trazer meus dados de outro sistema ou planilha?",
    variacoes: [
      "importar planilha", "migrar de outro sistema", "importar clientes", "importar processos do excel", "migracao de dados",
      "tenho tudo numa planilha", "trazer dados do sistema antigo", "importar do sistema atual", "importar csv",
    ],
    palavras: ["importar", "migrar", "planilha", "excel", "csv"],
    resposta: () =>
      "Sim. Em Escritório › Importação, você envia uma planilha (.xlsx ou .csv) de processos ou de clientes, e reconhecemos as colunas pelos títulos. " +
      "Você vê uma prévia antes de importar e pode desfazer a importação depois. " +
      "Se vem de outro sistema, exporte os dados para Excel e envie a planilha; os processos com publicação recente também vêm por \"Trazer a carteira pela OAB\".",
    relacionadas: ["trazer-carteira-oab", "exportar-dados", "processos-automaticos"],
  },

  /* ======================= CONTA ======================= */
  {
    id: "entrar-google",
    categoria: "conta",
    pergunta: "Posso entrar com a conta do Google?",
    variacoes: [
      "login com google", "entrar com google", "como faco login", "como entro no sistema", "login com email",
      "entrar com gmail", "tem login por codigo",
    ],
    palavras: ["login", "entrar", "google", "gmail", "acesso"],
    resposta: () =>
      "Sim. Há dois jeitos de entrar: com a conta do Google ou com e-mail e senha. " +
      "Com o Google, não recebemos a sua senha do Google, só o nome e o e-mail.",
    relacionadas: ["esqueci-senha", "trocar-email", "como-criar-conta"],
  },
  {
    id: "esqueci-senha",
    categoria: "conta",
    pergunta: "Esqueci minha senha. E agora?",
    variacoes: [
      "esqueci a senha", "recuperar senha", "trocar senha", "nao consigo entrar", "redefinir senha", "perdi a senha",
    ],
    palavras: ["senha", "esqueci", "recuperar", "redefinir"],
    resposta: () =>
      "Na tela de entrar, clique em Esqueci a senha e enviamos um link para criar outra. " +
      "Estando dentro do app, troque a senha no menu da sua conta, em Senha e acesso.",
    relacionadas: ["entrar-google", "trocar-email", "falar-com-suporte"],
  },
  {
    id: "trocar-email",
    categoria: "conta",
    pergunta: "Como troco o e-mail de acesso?",
    variacoes: [
      "trocar email", "mudar email", "alterar email de login", "email errado no cadastro", "confirmar email",
      "nao recebi email de confirmacao", "precisa confirmar email",
    ],
    palavras: ["email", "trocar", "alterar", "confirmar"],
    resposta: () =>
      "Em Senha e acesso › E-mail de acesso (no menu da conta), confirmando a senha atual se a conta tiver senha. " +
      "O e-mail muda na hora: enviamos um link para confirmar o novo endereço e um aviso de segurança para o antigo. " +
      "A confirmação do e-mail não bloqueia nada no app.",
    relacionadas: ["esqueci-senha", "entrar-google", "como-criar-conta"],
  },

  /* ======================= OUTROS ======================= */
  {
    id: "consultoria-juridica",
    categoria: "outros",
    pergunta: "Vocês prestam consultoria jurídica?",
    variacoes: [
      "voces sao advogados", "podem me ajudar num caso", "consultoria juridica", "voces fazem peticao", "voces protocolam",
      "qual o prazo do meu processo", "como recorrer", "duvida juridica",
    ],
    palavras: ["consultoria", "advogado", "peticao", "protocolar", "caso"],
    resposta: () =>
      `Não. O ${N} é um software: não aconselha, não patrocina causas, não protocola petições e não pratica atos processuais. ` +
      "Aqui no chat eu tiro dúvidas sobre o sistema: publicações, prazos no app, planos e teste grátis.",
    relacionadas: ["o-que-nao-faz", "como-funciona", "substitui-conferencia"],
  },
  {
    id: "indicacao",
    categoria: "outros",
    pergunta: "Tem programa de indicação?",
    variacoes: [
      "indicar um colega", "indique e ganhe", "ganho algo indicando", "programa de indicacao", "codigo de indicacao",
      "link de indicacao", "cupom de amigo",
    ],
    palavras: ["indicacao", "indicar", "colega", "credito"],
    resposta: () =>
      "Sim, o \"Indique um colega\", em Escritório › Indique. Cada escritório tem um link próprio, e quando o escritório indicado faz o primeiro pagamento, os dois lados ganham 1 mês de crédito. " +
      "O crédito é usado sozinho na próxima renovação. As regras valem como exibidas no app no momento da indicação.",
    relacionadas: ["desconto-cupom", "quanto-custa", "como-criar-conta"],
  },
  {
    id: "integracoes",
    categoria: "outros",
    pergunta: "Com quais serviços o sistema se integra?",
    variacoes: [
      "tem integracao", "integra com whatsapp", "tem api", "integra com outros sistemas", "conecta com o que",
      "integracao com tribunal", "integra com google",
    ],
    palavras: ["integracao", "api", "whatsapp", "conecta"],
    resposta: () =>
      "Hoje o app se conecta a:\n" +
      "• DJEN e DataJud, do CNJ, para publicações e dados de processos.\n" +
      "• Google Agenda, Outlook e iPhone/Mac, por assinatura de calendário.\n" +
      "• WhatsApp, por botões que abrem a conversa com a mensagem pronta.\n" +
      "• Entrar com a conta do Google.\n" +
      "E você exporta e importa planilhas quando quiser.",
    relacionadas: ["google-agenda", "datajud-andamentos", "migrar-dados"],
  },
  {
    id: "empresa",
    categoria: "outros",
    pergunta: `Quem está por trás do ${N}?`,
    variacoes: [
      "qual a empresa", "cnpj de voces", "razao social", "empresa confiavel", "quem sao voces", "voces existem mesmo",
    ],
    palavras: ["empresa", "cnpj", "razao social", "quem"],
    resposta: () =>
      `O ${N} é oferecido por ${legalIdentity()}. ` +
      `Os termos de uso e a Política de privacidade estão no rodapé do site, e o contato é ${SITE.email}.`,
    relacionadas: ["falar-com-suporte", "lgpd", "e-seguro"],
  },
  {
    id: "blog-guias",
    categoria: "outros",
    pergunta: "Vocês têm conteúdo sobre prazos e DJEN?",
    variacoes: [
      "tem blog", "guias sobre prazo", "o que e djen", "artigos", "material sobre prazos", "como consultar o djen",
    ],
    palavras: ["blog", "guias", "artigos", "conteudo"],
    resposta: () =>
      "Sim. O blog do site tem guias sobre prazos e DJEN, como contar prazo em dias úteis, prazos recursais e como consultar publicações. " +
      "Também há a calculadora de prazo processual grátis no site.",
    relacionadas: ["calculadora-prazo-gratis", "de-onde-vem-publicacoes", "ajuda-no-app"],
  },
];
