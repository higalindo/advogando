import { SITE } from "@/lib/site";
import { brl } from "@/lib/plans";
import { cheapestPlan } from "@/lib/seo";

const entrada = cheapestPlan();

/** Páginas de produto focadas em palavra-chave (SEO). */
export type Landing = {
  slug: string; navLabel: string; title: string; description: string; h1: string; lead: string;
  sections: { h2: string; body: string; bullets?: string[] }[];
  faq: { q: string; a: string }[];
  /** Slugs de artigos do blog ligados a esta página (bloco "Guias relacionados"). */
  guides: string[];
};

export const LANDINGS: Landing[] = [
  {
    slug: "software-juridico",
    navLabel: "Software jurídico",
    title: "Software jurídico com IA para DJEN e prazos",
    description: "Software jurídico que lê suas publicações no DJEN, resume com IA e sugere o prazo com a conta explicada. Agenda, board e financeiro. 7 dias grátis.",
    h1: "Software jurídico que lê o diário por você",
    lead: "Cadastre sua OAB e, em poucos minutos, veja as publicações dos últimos 30 dias resumidas, com o prazo contado e a conta à mostra.",
    sections: [
      { h2: "O que um software jurídico precisa resolver primeiro", body: `Antes de relatórios e integrações, o escritório precisa de uma coisa: saber todo dia o que chegou e o que vence. O ${SITE.name} começa por aí.`, bullets: ["Captura automática no DJEN pela OAB", "Resumo de cada publicação", "Prazo sugerido com memória de cálculo", "Confirmação humana antes de virar definitivo"] },
      { h2: "Tudo no mesmo lugar", body: "Publicações, prazos, agenda da equipe, quadro de tarefas, processos, clientes e honorários. Sem planilha paralela." },
      { h2: "Sem implantação", body: "Não precisa de consultoria nem de semanas de configuração. Você informa a OAB e começa a usar no mesmo dia." },
    ],
    guides: ["software-juridico-como-escolher", "rotina-de-controle-de-prazos-no-escritorio", "djen-o-que-e-e-como-consultar-publicacoes"],
    faq: [
      { q: "Software jurídico precisa ser instalado?", a: `Não. O ${SITE.name} roda no navegador e pode ser adicionado à tela inicial do celular.` },
      { q: "Quanto custa?", a: `A partir de ${brl(entrada.priceCents)} por mês, com usuários ilimitados. 7 dias grátis: a primeira cobrança é só no 8º dia e você cancela em 1 clique antes disso.` },
    ],
  },
  {
    slug: "sistema-para-advogados",
    navLabel: "Sistema para advogados",
    title: "Sistema para advogados autônomos e escritórios",
    description: "Sistema para advogados com captura de intimações no DJEN, controle de prazos, agenda e financeiro. Feito para quem advoga sozinho ou em equipe pequena.",
    h1: "Sistema para advogados que cabe na sua rotina",
    lead: "Feito para quem advoga sozinho ou com uma equipe pequena: menos cliques, menos leitura, nenhum prazo perdido.",
    sections: [
      { h2: "Para quem advoga sozinho", body: `O plano ${entrada.name} monitora sua OAB e já entrega o resumo e o prazo de cada publicação, por ${brl(entrada.priceCents)} por mês.` },
      { h2: "Para escritórios com equipe", body: "Convide quantas pessoas quiser, distribua prazos, acompanhe o andamento no Board e veja a agenda de todos.", bullets: ["Usuários ilimitados", "Convite por e-mail", "Responsável por prazo", "Trilha de auditoria"] },
      { h2: "Clientes e financeiro sem planilha", body: "Cadastre clientes com CPF ou CNPJ conferido na digitação, ligue cada um aos processos e registre os lançamentos financeiros do escritório num só lugar." },
    ],
    guides: ["rotina-de-controle-de-prazos-no-escritorio", "oab-suplementar-e-homonimos-no-djen", "software-juridico-como-escolher"],
    faq: [
      { q: "Tem limite de usuários?", a: "Não. O plano é definido pelo número de OABs monitoradas." },
      { q: "Funciona no celular?", a: "Sim, como web app, com aviso quando sai publicação nova." },
    ],
  },
  {
    slug: "publicacoes-djen",
    navLabel: "Publicações do DJEN",
    title: "Publicações do DJEN pela OAB, resumidas com IA",
    description: "Receba suas publicações do DJEN automaticamente pela OAB, de hora em hora nos dias úteis, com resumo por IA e prazo sugerido.",
    h1: "Suas publicações do DJEN, todos os dias, sem abrir o diário",
    lead: "Consultamos o Diário de Justiça Eletrônico Nacional pela sua OAB de hora em hora nos dias úteis, das 6h às 20h, e uma vez às 9h no sábado e no domingo.",
    sections: [
      { h2: "Todos os tribunais que publicam no DJEN", body: "TJs, TRFs, TRTs, TREs e tribunais superiores que publicam no DJEN entram na mesma caixa de entrada." },
      { h2: "Cada publicação já chega lida", body: "Título em linguagem simples, resumo, providência sugerida, destaques no texto (prazos, ordens, datas e valores) e o texto integral logo abaixo." },
      { h2: "Saúde da captura à vista", body: "Você vê a hora da última conferência e é avisado se o DJEN ficar fora do ar." },
      { h2: "O processo se cadastra sozinho", body: "Publicação de processo que ainda não está no sistema cria a ficha automaticamente, com o número do processo e o tribunal. Se a publicação for cancelada no DJEN, o prazo ligado a ela sai da agenda e você vê o motivo informado pelo tribunal." },
    ],
    guides: ["djen-o-que-e-e-como-consultar-publicacoes", "resolucao-cnj-455-djen-e-domicilio-judicial-eletronico", "intimacao-pelo-portal-x-djen-qual-prevalece", "certidao-de-publicacao-do-djen"],
    faq: [
      { q: "Com que frequência vocês consultam o DJEN?", a: "De hora em hora nos dias úteis, das 6h às 20h, e uma vez às 9h no sábado e no domingo." },
      { q: "Pega publicações antigas?", a: "No primeiro acesso, trazemos os últimos 30 dias." },
    ],
  },
  {
    slug: "controle-de-prazos",
    navLabel: "Controle de prazos",
    title: "Controle de prazos com a conta explicada",
    description: "Controle de prazos com contagem em dias úteis, recesso forense, feriados e prazo em dobro. Cada prazo mostra a conta dia a dia.",
    h1: "Controle de prazos em que você vê a conta",
    lead: "Cada prazo sugerido mostra disponibilização, publicação, dia 1, cada dia que ficou de fora e o motivo, e a data fatal. Você confere e confirma.",
    sections: [
      { h2: "Regras aplicadas", body: "Contagem determinística, igual para todo mundo, sem \"achismo\" da IA.", bullets: ["Dias úteis (CPC, art. 219)", "Suspensão de 20/12 a 20/01 (art. 220)", "Feriados nacionais e da Justiça Federal", "Dias corridos no penal (CPP, art. 798)", "Prazo em dobro quando cabível", "Meta interna antes do fatal, ajustável"] },
      { h2: "Do prazo ao protocolo", body: "Prazo confirmado vai para a Agenda e vira cartão no Board com responsável: A fazer, Fazendo, Em revisão e Feito. Antes do fatal, chegam os lembretes: meta interna, véspera e dia do vencimento." },
    ],
    guides: ["como-contar-prazo-processual-em-dias-uteis", "prazos-recursais-no-cpc-tabela", "prazo-em-dobro-fazenda-mp-defensoria-litisconsortes", "feriado-local-como-comprovar-no-recurso"],
    faq: [
      { q: "E se a IA errar o número de dias?", a: "A data nunca é publicada sem você. O prazo fica \"a confirmar\" até alguém conferir, e o trecho do texto que fixou o prazo aparece destacado." },
      { q: "Considera feriado municipal?", a: "Os calendários de tribunal cadastrados entram. Feriado municipal e suspensão de vara específica só podem prorrogar a data; confira no tribunal." },
    ],
  },
];
