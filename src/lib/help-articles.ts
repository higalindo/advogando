/**
 * Base de conhecimento do app (Ajuda e Ctrl K). Um lugar só: cada artigo tem âncora (#id) em /app/ajuda.
 * Sem dependências de servidor — pode ser importado por componentes do cliente.
 */
import { normalizeBusca } from "@/lib/doc";

export type HelpCategory = "Começo" | "Publicações e prazos" | "Agenda e Board" | "Clientes e processos" | "Avisos" | "Conta e dados";

export type HelpArticle = {
  id: string;
  title: string;
  category: HelpCategory;
  /** Uma frase: aparece na busca e no Ctrl K. */
  summary: string;
  /** Parágrafos curtos. */
  body: string[];
  /** Fundamento legal citado, quando houver. */
  refs?: string[];
  keywords: string[];
};

export const HELP_CATEGORIES: HelpCategory[] = ["Começo", "Publicações e prazos", "Agenda e Board", "Clientes e processos", "Avisos", "Conta e dados"];

export const HELP_ARTICLES: HelpArticle[] = [
  {
    id: "de-onde-vem",
    title: "De onde vêm as publicações",
    category: "Começo",
    summary: "Do DJEN do CNJ, pesquisado pelas OABs cadastradas.",
    body: [
      "Consultamos o Diário de Justiça Eletrônico Nacional (DJEN) pelas OABs cadastradas em Escritório › Captura.",
      "A consulta é feita diariamente. Se precisar, peça uma busca manual em outro horário em Escritório › Captura › \"Buscar agora\" (1 por dia por escritório).",
      "Ao cadastrar uma OAB, trazemos também as publicações dos últimos 30 dias. Nessa primeira busca, a publicação cujo prazo já venceu vai direto para Lidas, sem alerta e sem entrar na Agenda; a tela dela mostra a data em que o prazo venceu. Os prazos ainda em aberto seguem o caminho de sempre.",
    ],
    keywords: ["djen", "captura", "oab", "horario", "busca", "cnj"],
  },
  {
    id: "o-que-nao-entra",
    title: "O que não é capturado",
    category: "Começo",
    summary: "Domicílio Judicial Eletrônico, intimações só no portal do tribunal e STF.",
    body: [
      "Intimações feitas apenas pelo Domicílio Judicial Eletrônico ou abertas direto nos sistemas dos tribunais (PJe, eproc, e-SAJ) não passam pelo DJEN.",
      "Publicações do STF também não estão no DJEN.",
      "Continue conferindo esses canais. O Advogando não substitui a leitura do processo.",
    ],
    keywords: ["domicilio", "pje", "eproc", "esaj", "stf", "portal", "limite"],
  },
  {
    id: "como-contamos",
    title: "Como o prazo é contado",
    category: "Publicações e prazos",
    summary: "A IA sugere os dias; a data sai de regras fixas, com a conta dia a dia.",
    body: [
      "A IA só lê o texto e sugere quantos dias o ato concede e se a contagem é em dias úteis ou corridos.",
      "A data é calculada por regras fixas: considera-se publicada no 1º dia útil após a disponibilização, e o prazo começa no dia útil seguinte.",
      "Em dias úteis, pulamos sábados, domingos, feriados nacionais, feriados do tribunal cadastrados e o recesso de 20/12 a 20/01.",
      "Abra “Como contamos” em cada prazo para ver o calendário dia a dia.",
    ],
    refs: ["Lei 11.419/2006, art. 4º, §§ 3º e 4º", "CPC, art. 219", "CPC, art. 220"],
    keywords: ["contagem", "dias uteis", "corridos", "recesso", "disponibilizacao", "calculo", "data"],
  },
  {
    id: "confirmar-prazo",
    title: "Por que confirmar o prazo",
    category: "Publicações e prazos",
    summary: "A contagem final é do advogado. Confirmado, o prazo vira compromisso e cartão.",
    body: [
      "Prazos sugeridos aparecem tracejados na Agenda até alguém confirmar.",
      "Quem confirma e quem dá baixa depende da função: por padrão, Sócio(a) e Advogado(a) confirmam; as demais lançam o prazo para alguém confirmar. Veja e ajuste em Escritório › Equipe e acessos › Funções.",
      "Ao confirmar, o prazo vira compromisso firme na Agenda e cartão no Board, e passa a gerar lembretes.",
      "Cadastre o processo antes: as próximas publicações dele chegam ligadas.",
    ],
    keywords: ["confirmar", "sugerido", "socio", "baixa", "tracejado"],
  },
  {
    id: "meta-interna",
    title: "Meta interna",
    category: "Publicações e prazos",
    summary: "Uma data alguns dias úteis antes do vencimento, para revisar e protocolar com folga.",
    body: [
      "Por padrão, a meta fica 2 dias úteis antes do vencimento.",
      "O sócio muda o número em Escritório › Preferências › Prazos (de 0 a 10 dias úteis). Prazos em aberto são recalculados.",
    ],
    keywords: ["meta", "folga", "antecedencia", "revisao"],
  },
  {
    id: "prazo-em-dobro",
    title: "Prazo em dobro e ajuste manual",
    category: "Publicações e prazos",
    summary: "Use “Ajustar o prazo” para mudar dias, tipo de contagem ou marcar em dobro.",
    body: [
      "Quando o prazo corre em dobro (por exemplo, Fazenda Pública, Ministério Público, Defensoria ou litisconsortes com advogados diferentes em autos físicos), marque “em dobro” em “Ajustar o prazo”.",
      "A data é recalculada na hora e o ajuste aparece também na Agenda e no Board.",
    ],
    refs: ["CPC, arts. 180, 183, 186 e 229"],
    keywords: ["dobro", "fazenda", "defensoria", "ajustar", "recalcular"],
  },
  {
    id: "feriado-local",
    title: "Feriado municipal ou suspensão que não apareceu",
    category: "Publicações e prazos",
    summary: "Abra um chamado com o ato do tribunal; enquanto isso, ajuste o prazo.",
    body: [
      "Feriados municipais e suspensões de uma vara só podem prorrogar a data. Por isso o prazo mostra um aviso para conferir no tribunal.",
      "Abra um chamado em Ajuda › Suporte com o ato do tribunal e incluímos no calendário.",
      "Enquanto isso, use “Ajustar o prazo” ou marque “Conferi no sistema do tribunal”.",
    ],
    keywords: ["feriado", "municipal", "suspensao", "portaria", "comarca"],
  },
  {
    id: "agenda-board",
    title: "Agenda e Board",
    category: "Agenda e Board",
    summary: "Agenda mostra datas; Board mostra quem está fazendo o quê.",
    body: [
      "Na Agenda ficam prazos (sugeridos tracejados, confirmados firmes), audiências e compromissos.",
      "No Board, cada prazo confirmado vira um cartão. Arraste entre as colunas para mostrar o andamento.",
      "Levar o cartão do prazo para “Feito” registra a baixa: precisa do acesso “Dar baixa” da função e, com a conferência obrigatória ligada, de outra pessoa ter conferido. Quem preparou a peça move para “Revisão”.",
    ],
    keywords: ["agenda", "board", "kanban", "tarefa", "compromisso", "audiencia"],
  },
  {
    id: "fluxos-de-trabalho",
    title: "Fluxos de trabalho: tarefas que nascem do prazo",
    category: "Agenda e Board",
    summary: "Ao confirmar um prazo de contestação, recurso ou réplica, as tarefas já entram no Board.",
    body: [
      "Em Escritório › Fluxos de trabalho, o escritório diz o que fazer para cada tipo de prazo: por exemplo, minutar 5 dias úteis antes do vencimento, revisar 2 dias antes e protocolar 1 dia antes.",
      "Quando uma pessoa confirma o prazo, as tarefas são criadas no Board com responsável, data, coluna e checklist, ligadas ao prazo e ao processo. Nada acontece antes da confirmação.",
      "Se o prazo mudar de data ou for dispensado, o Board pergunta o que fazer com as tarefas ainda abertas: ajustar as datas, arquivar ou manter.",
      "Os três modelos sugeridos vêm desligados. Só quem tem a permissão de fluxos (sócios, por padrão) cria e liga.",
    ],
    keywords: ["fluxo", "automacao", "modelo", "tarefa automatica", "contestacao", "recurso", "replica", "workflow"],
  },
  {
    id: "clientes",
    title: "Clientes: cadastro, busca e contato",
    category: "Clientes e processos",
    summary: "Nome basta para cadastrar. CPF e CNPJ (inclusive o alfanumérico) são conferidos.",
    body: [
      "Só o nome é obrigatório. CPF e CNPJ são validados pelos dígitos verificadores, inclusive o CNPJ com letras.",
      "Não é possível cadastrar dois clientes com o mesmo CPF ou CNPJ no escritório.",
      "A busca aceita parte do nome (com ou sem acento), do documento ou do telefone.",
      "Na ficha, os botões de WhatsApp, ligação e e-mail destacam o canal preferido do cliente.",
    ],
    keywords: ["cliente", "cpf", "cnpj", "whatsapp", "telefone", "duplicado", "busca"],
  },
  {
    id: "processos",
    title: "Processos criados sozinhos",
    category: "Clientes e processos",
    summary: "Publicação de processo novo cria o processo; você completa cliente e dados.",
    body: [
      "Quando chega publicação de um processo que ainda não está cadastrado, ele é criado a partir do número.",
      "Abra a ficha para ligar o cliente, escrever observações e ver todas as publicações e prazos dele.",
    ],
    keywords: ["processo", "cnj", "cadastro", "ficha", "numero"],
  },
  {
    id: "calculadora-judicial",
    title: "Calculadora de atualização de débitos",
    category: "Clientes e processos",
    summary: "Correção (IPCA-E, INPC, IGP-M, IPCA, Selic), juros, multa e honorários, com memória mês a mês.",
    body: [
      "Em Calculadora, informe o valor e a data-base (ou várias parcelas), a data final e o índice. Os índices vêm do Banco Central (SGS) e são atualizados diariamente.",
      "A correção aplica os índices do mês da data-base até o mês anterior ao final. Os juros de mora são simples, sobre o valor corrigido, a partir da data que você indicar (citação, evento), pro rata die ou por mês cheio.",
      "Com a Selic, correção e juros já estão juntos (EC 113/2021): os juros de mora não são somados, salvo se você marcar que a decisão manda.",
      "Multa e honorários incidem sobre o saldo atualizado (os honorários sem a multa, como entende o STJ; dá para incluir a multa se a decisão mandar). Pagamentos parciais são atualizados e abatidos. Exporte em CSV, imprima ou copie o resumo.",
      "Confira com a decisão judicial; índices e critérios variam por tribunal e por tema. Mês ainda não publicado repete o último índice e aparece com aviso.",
    ],
    refs: ["EC 113/2021, art. 3º", "CPC, art. 523, § 1º", "CC, art. 406 (Lei 14.905/2024)", "STJ, Tema 678"],
    keywords: ["calculo", "calculadora", "atualizacao", "correcao", "juros", "ipca", "inpc", "igpm", "selic", "multa", "honorarios", "debito", "cumprimento"],
  },
  {
    id: "lembretes",
    title: "Lembretes de prazo e resumo da manhã",
    category: "Avisos",
    summary: "Meta interna, véspera, dia fatal e vencido sem baixa, no sino e no celular.",
    body: [
      "Prazos confirmados geram avisos na meta interna, na véspera, no dia fatal (de manhã e à tarde) e se vencerem sem baixa.",
      "Recebe o responsável. Sem responsável, quem confirmou; sem ninguém, os sócios.",
      "De manhã chega um resumo por escritório com o que vence, o que falta confirmar e as publicações novas.",
      "Em Avisos › Preferências você liga ou desliga os lembretes, o resumo da manhã (e escolhe o horário), os avisos de publicação nova e os de tarefa.",
      "O aviso do dia fatal e o de vencido sem baixa não podem ser desligados.",
    ],
    keywords: ["lembrete", "aviso", "resumo", "manha", "fatal", "vespera", "push", "sino"],
  },
  {
    id: "celular",
    title: "Instalar no celular e ativar avisos",
    category: "Avisos",
    summary: "Adicione à tela inicial e ative os avisos em Avisos › Preferências.",
    body: [
      "iPhone (Safari): toque em Compartilhar e em “Adicionar à Tela de Início”. Abra pelo ícone antes de ativar os avisos.",
      "Android (Chrome): toque nos três pontos e em “Instalar app”.",
      "Depois, em Avisos › Preferências (menu da conta, no canto de cima), toque em “Ativar avisos neste aparelho”. A lista mostra cada aparelho ativo, e “Enviar aviso de teste” confere se está chegando.",
    ],
    keywords: ["celular", "pwa", "instalar", "iphone", "android", "push", "aparelho"],
  },
  {
    id: "entrar-e-senha",
    title: "Entrar, senha e conta do Google",
    category: "Conta e dados",
    summary: "Entre com a conta do Google ou com e-mail e senha. Esqueceu a senha? Peça um link na tela de entrar.",
    body: [
      "Há dois jeitos de entrar: com a conta do Google ou com e-mail e senha.",
      "Esqueceu a senha? Na tela de entrar, clique em Esqueci a senha. Enviamos um link para criar uma nova.",
      "Para trocar a senha estando dentro do app, use o menu da sua conta, em Senha e acesso.",
      "Para criar a conta não é preciso confirmar o e-mail: você digita o e-mail duas vezes e segue direto. Depois, confirme que o e-mail é seu pelo link que enviamos; enquanto isso, um aviso discreto aparece no app, com a opção de pedir o link. Nada fica bloqueado.",
      "Para trocar o e-mail de acesso, vá em Senha e acesso › E-mail de acesso e, se a conta tiver senha, confirme a senha atual. O e-mail muda na hora: enviamos um link para confirmar o novo endereço e um aviso de segurança para o antigo.",
      "Alguém criou uma conta com o seu e-mail? Entre com o Google desse e-mail, use Esqueci a senha ou, no e-mail de confirmação que chegou, escolha Não fui eu: a senha criada por outra pessoa é descartada, as outras formas de entrar dela são removidas e as sessões dela são encerradas.",
    ],
    keywords: ["senha", "login", "entrar", "google", "esqueci", "codigo", "acesso", "conta", "email", "e-mail", "trocar e-mail", "confirmar e-mail", "verificar"],
  },
  {
    id: "equipe-plano",
    title: "Equipe, OABs e plano",
    category: "Conta e dados",
    summary: "Usuários são ilimitados; o plano muda pelo número de OABs monitoradas.",
    body: [
      "Convide quantas pessoas precisar em Escritório › Equipe e acessos, inclusive quem não tem OAB.",
      "Cada OAB monitorada na captura conta no plano.",
      "Pagamento só no cartão de crédito, processado pela Stripe (o número do cartão não passa por nós). Plano mensal ou anual, sem fidelidade. Cancele em Escritório › Plano.",
      "Plano anual: 12 meses pelo preço de 10 (2 meses grátis), cobrados de uma vez no cartão e renovados a cada ano. Vale também para as OABs adicionais.",
      "Já paga por mês? Troque para o anual em Escritório › Plano: o valor do ano é cobrado na hora no cartão salvo e o ano começa a contar no fim do mês já pago.",
      "Teste grátis de 7 dias: cadastre o cartão em Escritório › Plano. O cartão é validado pela Stripe ao ser cadastrado, sem cobrança. A primeira cobrança (a mensalidade ou, no anual, o valor do ano) é feita automaticamente no 8º dia, se você não cancelar antes em 1 clique.",
      "Cada OAB tem um teste grátis só. Se você incluir uma OAB que já teve o teste em outra conta, mostramos um aviso: concordando, o plano é cobrado na hora no cartão de crédito e o teste do seu escritório termina quando o pagamento é confirmado. Se o cartão for recusado, nada é cobrado e a OAB não é incluída. Só um(a) sócio(a) que gerencia o plano pode concordar.",
      "Cancelou no teste? Não há cobrança e o acesso continua até o fim do teste. Cancelou depois? Não há novas cobranças e o acesso continua até o fim do período já pago. Dá para reativar no mesmo lugar.",
    ],
    keywords: ["equipe", "convite", "plano", "pagamento", "cartao", "stripe", "anual", "mensal", "cancelar", "teste", "gratis", "reativar", "cobranca"],
  },
  {
    id: "dados",
    title: "Seus dados e a LGPD",
    category: "Conta e dados",
    summary: "Cada escritório só vê os próprios dados. Exporte tudo quando quiser.",
    body: [
      "O isolamento entre escritórios é feito no banco de dados. As ações ficam numa trilha de auditoria que os sócios consultam.",
      "Exporte os dados em Escritório › Exportar.",
      "Nos chamados de suporte, não envie dados sensíveis de clientes além do necessário.",
    ],
    keywords: ["lgpd", "privacidade", "exportar", "seguranca", "auditoria", "dados"],
  },
  {
    id: "falar-com-suporte",
    title: "Falar com o suporte",
    category: "Conta e dados",
    summary: "Abra um chamado, anexe um print e acompanhe a resposta no app.",
    body: [
      "Em Ajuda › Falar com o suporte, abra um chamado com assunto, categoria e mensagem. Dá para anexar até 3 prints ou PDFs de 4 MB.",
      "Quando o chamado nasce de uma publicação ou de um prazo, o item vai junto; o suporte não precisa pedir o número.",
      "A resposta chega no sino e no celular. Responda no próprio chamado; quando resolver, marque como resolvido.",
      "Sócios veem os chamados de todo o escritório. Antes de anexar, cubra dados de clientes que não forem necessários.",
    ],
    keywords: ["suporte", "chamado", "ticket", "ajuda", "contato", "anexo", "print", "erro"],
  },
];

/** Palavras comuns que não ajudam a achar o artigo (perguntas em linguagem natural). */
const VAZIAS = new Set([
  "como", "que", "qual", "quais", "quando", "onde", "porque", "por", "para", "pra", "com", "sem", "uma", "um", "uns", "umas",
  "the", "dos", "das", "nos", "nas", "num", "numa", "pelo", "pela", "isso", "esse", "essa", "este", "esta", "aqui", "ali",
  "meu", "minha", "meus", "minhas", "seu", "sua", "voce", "voces", "eu", "ele", "ela", "tem", "ter", "faz", "fazer", "fiz",
  "posso", "pode", "consigo", "existe", "ha", "mais", "menos", "muito", "ja", "ainda", "nao", "sim", "advogando", "sistema", "app",
]);

/**
 * Ranking tolerante para perguntas em frase ("como faço para ver o prazo contado?"):
 * conta quantos termos aparecem (título vale mais), sem exigir todos. Usado pelo assistente da Ajuda.
 */
export function rankArticles(q: string, limit = 4): HelpArticle[] {
  const terms = [...new Set(normalizeBusca(q).split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !VAZIAS.has(t)))];
  if (!terms.length) return [];
  // Raiz simples: "prazos" casa "prazo", "contado" casa "contagem" pelos 5 primeiros caracteres
  const raiz = (t: string) => (t.length > 5 ? t.slice(0, 5) : t.replace(/s$/, ""));
  const scored = HELP_ARTICLES.map((a) => {
    const title = normalizeBusca(a.title);
    const meta = normalizeBusca(`${a.summary} ${a.keywords.join(" ")}`);
    const body = normalizeBusca(a.body.join(" "));
    let score = 0, hits = 0;
    for (const t of terms) {
      const r = raiz(t);
      if (title.includes(r)) { score += 4; hits++; }
      else if (meta.includes(r)) { score += 3; hits++; }
      else if (body.includes(r)) { score += 1; hits++; }
    }
    // Precisa casar pelo menos um terço dos termos (ou 1, em pergunta curta)
    return { a, score: hits >= Math.max(1, Math.ceil(terms.length / 3)) ? score : 0 };
  }).filter((x) => x.score > 0);
  return scored.sort((x, y) => y.score - x.score).slice(0, limit).map((x) => x.a);
}

/** Busca simples por título, resumo, palavras-chave e texto (sem acento). */
export function searchArticles(q: string, limit = 8): HelpArticle[] {
  const terms = normalizeBusca(q).split(/\s+/).filter((t) => t.length >= 2);
  if (!terms.length) return [];
  const scored = HELP_ARTICLES.map((a) => {
    const title = normalizeBusca(a.title);
    const meta = normalizeBusca(`${a.summary} ${a.keywords.join(" ")}`);
    const body = normalizeBusca(a.body.join(" "));
    let score = 0;
    for (const t of terms) {
      if (title.includes(t)) score += 5;
      else if (meta.includes(t)) score += 3;
      else if (body.includes(t)) score += 1;
      else return { a, score: 0 };
    }
    return { a, score };
  }).filter((x) => x.score > 0);
  return scored.sort((x, y) => y.score - x.score).slice(0, limit).map((x) => x.a);
}
