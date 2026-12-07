import type { Metadata } from "next";
import Link from "next/link";
import { SITE, legalIdentity } from "@/lib/site";
import { pageMeta, breadcrumbLd } from "@/lib/seo";
import { JsonLd } from "@/components/json-ld";
import { BILLING_GRACE_DAYS, CARD_RENEWAL_TOLERANCE_DAYS } from "@/lib/plans";

export const metadata: Metadata = pageMeta({
  title: "Termos de uso",
  description: `Termos de uso do ${SITE.name}: natureza do serviço, dever de conferência, limites de responsabilidade, teste grátis, planos, pagamento, cancelamento, inadimplência, dados e foro.`,
  path: "/termos",
});

/** Seções na ordem em que aparecem: o número e o sumário saem daqui. */
const SECOES = [
  { id: "definicoes", titulo: "Definições" },
  { id: "aceite", titulo: "Aceite, capacidade e uso profissional" },
  { id: "servico", titulo: "O que o serviço faz" },
  { id: "o-que-nao-faz", titulo: "O que o serviço não faz" },
  { id: "ferramenta-de-apoio", titulo: "Ferramenta de apoio e dever de conferência" },
  { id: "fontes-publicas", titulo: "Fontes públicas e serviços de terceiros" },
  { id: "inteligencia-artificial", titulo: "Inteligência artificial" },
  { id: "prazos", titulo: "Prazos: inteligência artificial, conferência e comunicação de erros" },
  { id: "notificacoes", titulo: "Notificações e lembretes" },
  { id: "calculadoras", titulo: "Calculadoras e índices" },
  { id: "disponibilidade", titulo: "Disponibilidade, manutenção e força maior" },
  { id: "responsabilidade", titulo: "Limitação de responsabilidade" },
  { id: "obrigacoes", titulo: "Obrigações do usuário" },
  { id: "uso-proibido", titulo: "Uso proibido" },
  { id: "conta-e-equipe", titulo: "Conta, equipe e permissões" },
  { id: "teste", titulo: "Teste grátis" },
  { id: "assinatura", titulo: "Planos, pagamento e renovação" },
  { id: "cancelamento", titulo: "Cancelamento e direito de arrependimento" },
  { id: "inadimplencia", titulo: "Inadimplência e suspensão" },
  { id: "encerramento", titulo: "Encerramento, exportação e retenção" },
  { id: "dados", titulo: "Dados pessoais e sigilo" },
  { id: "backups", titulo: "Cópias de segurança e cópias próprias" },
  { id: "seguranca", titulo: "Segurança" },
  { id: "propriedade-intelectual", titulo: "Propriedade intelectual e licença de uso" },
  { id: "feedback", titulo: "Sugestões e feedback" },
  { id: "indicacao", titulo: "Programa de indicação" },
  { id: "comunicacoes", titulo: "Comunicações eletrônicas" },
  { id: "alteracoes", titulo: "Alterações destes termos e dos preços" },
  { id: "disposicoes-gerais", titulo: "Cessão, independência das cláusulas e tolerância" },
  { id: "foro", titulo: "Lei aplicável e foro" },
  { id: "contato", titulo: "Contato" },
] as const;

type IdSecao = (typeof SECOES)[number]["id"];

function Titulo({ id }: { id: IdSecao }) {
  const i = SECOES.findIndex((s) => s.id === id);
  return <h2 id={id}>{i + 1}. {SECOES[i].titulo}</h2>;
}

// ATENÇÃO: revisar com advogado antes de publicar. Razão social, CNPJ e foro vêm de
// NEXT_PUBLIC_LEGAL_NAME, NEXT_PUBLIC_LEGAL_CNPJ e NEXT_PUBLIC_LEGAL_FORO.
// A versão abaixo deve bater com ACEITE_VERSAO (src/lib/cadastro.ts), gravada no aceite do cadastro.
// Foro: NEXT_PUBLIC_LEGAL_FORO deve ser a comarca da SEDE do fornecedor (ex.: "Comarca de São Paulo/SP"). Desde a
// Lei 14.879/2024, o art. 63, § 1º, do CPC exige pertinência com o domicílio de uma das partes ou com o local da
// obrigação; foro sem essa ligação é tido como abusivo e pode ser declinado de ofício. Sem a variável, vale o
// domicílio do contratante.
export default function Termos() {
  const n = SITE.name;
  const suporte = <a href={`mailto:${SITE.email}`}>{SITE.email}</a>;
  return (
    <article className="mx-auto max-w-[calc(720px+2rem)] px-4 pt-12 sm:pt-16">
      <JsonLd data={breadcrumbLd([{ name: "Termos de uso", path: "/termos" }])} />
      <p className="overline-rule text-overline text-muted">Institucional</p>
      <h1 className="mt-5 font-display text-[2.25rem] leading-[1.04] font-semibold tracking-[-0.03em] text-ink sm:text-[3rem]">Termos de uso</h1>
      <p className="mt-4 font-serif text-[1.1875rem] leading-[1.75rem] italic text-brand-700">As regras do serviço, os limites dele e o que cabe a cada parte.</p>
      <dl className="mt-8 grid gap-x-6 gap-y-2 rounded-[14px] border border-line bg-sheet p-5 text-small shadow-sheet sm:grid-cols-[auto_1fr] sm:p-6">
        <dt className="text-muted">Versão</dt><dd className="mono text-ink">07/12/2026</dd>
        <dt className="text-muted">Vigência</dt><dd className="text-ink">Para novos cadastros, desde a publicação. Para escritórios que aceitaram uma versão anterior, 30 dias depois do aviso por e-mail e no app (seção <a href="#alteracoes" className="text-brand-700 underline underline-offset-4">28</a>); até lá, vale a versão aceita.</dd>
        <dt className="text-muted">Fornecedor</dt><dd className="text-ink">{legalIdentity()}</dd>
      </dl>

      <nav aria-label="Sumário dos termos" className="mt-6 rounded-[14px] border border-line bg-sheet p-5 text-small shadow-sheet sm:p-6">
        <p className="font-semibold text-ink">Sumário</p>
        <ol className="mt-3 grid list-decimal gap-x-8 gap-y-1.5 pl-5 text-ink-2 sm:grid-cols-2">
          {SECOES.map((s) => (
            <li key={s.id}><a href={`#${s.id}`} className="text-brand-700 underline-offset-4 hover:underline">{s.titulo}</a></li>
          ))}
        </ol>
      </nav>

      <div className="prose-adv text-document mt-6 max-w-[720px]! [&_h2]:scroll-mt-24">
      <p>Estes Termos de uso regulam a contratação e o uso do {n}. Leia com atenção, principalmente as seções <a href="#ferramenta-de-apoio">5</a> a <a href="#responsabilidade">12</a>, que tratam dos limites do serviço e da responsabilidade de cada parte. O tratamento de dados pessoais é detalhado na <Link href="/privacidade">Política de privacidade</Link>, que integra estes termos.</p>

      <Titulo id="definicoes" />
      <ul>
        <li><strong>{n}, “nós”:</strong> o software e o fornecedor identificado no topo desta página.</li>
        <li><strong>Escritório:</strong> a conta contratante, de advogado autônomo, sociedade de advogados ou departamento jurídico, com uma ou mais inscrições na OAB monitoradas.</li>
        <li><strong>Titular da conta:</strong> a pessoa que criou o escritório ou a quem a titularidade foi transferida; responde pelo escritório perante o {n}.</li>
        <li><strong>Usuário, “você”:</strong> qualquer pessoa que acessa o {n} em nome de um escritório, seja o titular, um sócio ou um membro convidado.</li>
        <li><strong>Publicação ou comunicação:</strong> ato processual divulgado em fonte oficial, como o Diário de Justiça Eletrônico Nacional (DJEN), mantido pelo Conselho Nacional de Justiça (CNJ).</li>
        <li><strong>Prazo sugerido:</strong> data-limite calculada automaticamente a partir de uma publicação, com a memória de cálculo, apresentada para conferência e confirmação humana.</li>
        <li><strong>Resumo de IA:</strong> texto gerado por modelo de inteligência artificial a partir do conteúdo de uma publicação ou de um documento enviado pelo usuário.</li>
        <li><strong>Conteúdo do escritório:</strong> tudo o que o escritório cadastra, importa, envia ou confirma no {n} (processos, clientes, prazos, tarefas, agenda, lançamentos, anexos, anotações e textos).</li>
      </ul>

      <Titulo id="aceite" />
      <p>Ao criar a conta, aceitar um convite, contratar a assinatura, efetuar qualquer pagamento ou usar o {n}, você declara ter lido, entendido e aceitado integralmente estes termos e a Política de privacidade, na versão indicada no topo, inclusive as regras sobre a contagem de prazos (seção <a href="#prazos">8</a>) e a limitação de responsabilidade (seção <a href="#responsabilidade">12</a>). A data e a versão do aceite ficam registradas.</p>
      <p>O {n} é destinado ao uso profissional, por advogados regularmente inscritos na OAB, sociedades de advogados, departamentos jurídicos e as equipes que trabalham com eles. Quem usa o serviço declara ser maior de 18 anos e plenamente capaz, e, quando age em nome de uma sociedade ou empresa, ter poderes para vinculá-la a estes termos.</p>
      <p>A relação é, em regra, entre profissionais e empresas, para insumo da atividade profissional do contratante, e não uma relação de consumo. Quando, no caso concreto, a lei reconhecer a condição de consumidor, prevalecem os direitos que ela torna irrenunciáveis.</p>

      <Titulo id="servico" />
      <p>O {n} é um software oferecido pela internet (SaaS) que:</p>
      <ul>
        <li>consulta periodicamente o DJEN pelas inscrições na OAB informadas pelo escritório e, quando configurado, pelos números de processo e nomes cadastrados, e organiza as comunicações encontradas numa caixa de entrada;</li>
        <li>gera resumos e classificações das publicações com inteligência artificial;</li>
        <li>sugere prazos processuais com a memória de cálculo, para conferência e confirmação;</li>
        <li>permite colar ou enviar intimações recebidas por outros meios, que passam pela mesma leitura e pelo mesmo cálculo;</li>
        <li>complementa dados de processos com fontes públicas, como a API Pública do DataJud (CNJ);</li>
        <li>envia lembretes e avisos de publicações, prazos e compromissos por notificação no navegador ou no aparelho e por e-mail;</li>
        <li>oferece agenda, quadro de tarefas, cadastro de processos e clientes, financeiro básico, calculadoras, sugestões de texto e exportação de dados.</li>
      </ul>
      <p>O financeiro é um controle interno do escritório. O {n} não recebe, não guarda e não repassa valores pagos pelos clientes do escritório: o Pix “copia e cola”, os recibos e as mensagens de cobrança são gerados com os dados que o próprio escritório informa. Cabe ao escritório conferir a chave Pix (o app sugere um teste com um título de R$ 1,00 antes do primeiro envio), os valores, os vencimentos, os recibos e o conteúdo, a forma e a oportunidade das cobranças, pelos quais responde, inclusive perante o Código de Defesa do Consumidor e as normas da OAB.</p>
      <p>As funcionalidades podem ser aprimoradas, substituídas ou descontinuadas ao longo do tempo. Mudanças que reduzam de forma relevante o que foi contratado serão avisadas com antecedência, nos termos da seção <a href="#alteracoes">28</a>.</p>

      <Titulo id="o-que-nao-faz" />
      <ul>
        <li><strong>É um software, e não um advogado ou escritório.</strong> O {n} não aconselha, não patrocina causas, não decide pelo profissional, não protocola petições e não pratica atos processuais em nome de ninguém.</li>
        <li><strong>Não substitui a consulta aos sistemas oficiais.</strong> O DJEN, os portais dos tribunais e o Domicílio Judicial Eletrônico continuam sendo as fontes que valem para fins processuais.</li>
        <li><strong>Não captura o Domicílio Judicial Eletrônico</strong>, nem intimações feitas apenas nos portais dos tribunais (como as abertas por consulta no sistema do processo), por oficial de justiça, por correio, por e-mail ou por qualquer meio diferente do DJEN. Esses atos só entram no {n} se o próprio usuário os colar ou enviar.</li>
        <li><strong>Não garante que todas as publicações sejam encontradas</strong>: publicações com OAB, nome ou número de processo digitados de forma diferente na origem, publicadas fora do DJEN ou indisponíveis na fonte podem não ser capturadas.</li>
      </ul>

      <Titulo id="ferramenta-de-apoio" />
      <p>Tudo o que o {n} mostra, calcula, resume ou sugere é apoio à organização do trabalho e à decisão do advogado. O usuário reconhece e aceita que:</p>
      <ul>
        <li>a leitura integral das intimações, a conferência nos sistemas oficiais, a contagem final dos prazos e o cumprimento deles são de responsabilidade exclusiva do advogado e do escritório;</li>
        <li>o prazo só deve ser tratado como definitivo depois de conferido e confirmado por uma pessoa habilitada do escritório;</li>
        <li>o escritório deve manter rotinas próprias de controle, inclusive a consulta direta às fontes oficiais, em especial para atos urgentes ou de prazo curto;</li>
        <li>a ausência de uma publicação, de um prazo ou de um aviso no {n} não significa que o ato não exista.</li>
      </ul>

      <Titulo id="fontes-publicas" />
      <p>O DJEN, o DataJud, os sites dos tribunais, a base de índices econômicos do Banco Central e o cadastro da OAB são mantidos por terceiros, fora do nosso controle. Essas fontes podem conter erros, omissões, duplicidades, republicações, retificações, atrasos de divulgação, mudanças de formato, limites de consulta ou períodos de indisponibilidade. O {n} reproduz o que recebe dessas fontes e não responde pela exatidão, completude ou tempestividade do conteúdo na origem, nem pelos efeitos de falhas, atrasos ou alterações feitas por esses órgãos.</p>
      <p>Integrações opcionais com serviços que o próprio usuário escolhe e contrata (como entrar com a conta do Google, botões que abrem o WhatsApp ou o envio de mensagens pelo e-mail ou por aplicativos do próprio usuário) seguem as regras desses serviços, aceitas diretamente pelo usuário. Assim como as fontes oficiais, esses serviços são terceiros alheios ao {n}, que não responde por falhas ou atos deles.</p>
      <p>Situação diferente é a dos fornecedores que nós contratamos para operar o serviço (hospedagem, banco de dados, autenticação, pagamentos, e-mail transacional, notificações e inteligência artificial), listados na Política de privacidade. Nós os escolhemos com diligência, acompanhamos o funcionamento deles e agimos para restabelecer o serviço quando falham. Perante o escritório, falhas desses fornecedores são tratadas como falhas do próprio {n}, sujeitas às mesmas regras e limites da seção <a href="#responsabilidade">12</a>.</p>

      <Titulo id="inteligencia-artificial" />
      <p>Os resumos, classificações, sugestões de texto e leituras de documentos feitos por inteligência artificial são gerados automaticamente e <strong>podem conter erros</strong>: omitir informações, interpretar mal o ato, indicar a parte, o tipo de prazo ou a data de forma incorreta, ou apresentar como certo algo que não está no texto. Eles nunca substituem a leitura do inteiro teor da publicação.</p>
      <p>Textos sugeridos para enviar a clientes ou a terceiros devem ser revisados e aprovados por uma pessoa do escritório antes do envio, que passa a ser de responsabilidade de quem envia. A IA pode ficar indisponível, atingir limites de uso ou ser desligada pelo escritório; nesses casos, a publicação continua disponível para leitura humana.</p>

      <Titulo id="prazos" />
      <p><strong>O {n} usa inteligência artificial para ler as publicações, identificar o tipo de ato e de prazo, contar os prazos e, quando o escritório escolhe o modo automático, agendá-los sozinho na agenda.</strong> A contagem combina a leitura da IA com regras gerais da legislação processual e um calendário de feriados e de dias sem expediente mantido pelo {n}. A IA pode errar o tipo de ato, o tipo de recurso, o número de dias, a forma de contagem (dias úteis ou corridos), o termo inicial e a data final, e as próprias regras podem não abranger o caso concreto. O prazo calculado ou agendado pode não refletir, entre outros:</p>
      <ul>
        <li>feriados municipais e estaduais, pontos facultativos e dias sem expediente forense específicos de uma comarca, vara ou tribunal;</li>
        <li>suspensões de prazo, indisponibilidades de sistema, portarias, resoluções e atos normativos locais, inclusive os editados depois do cálculo;</li>
        <li>regras especiais do caso (prazo em dobro, prazos fixados pelo juiz, ritos especiais, contagem em dias corridos, intimação por outro meio que já tenha aberto o prazo, entre outros);</li>
        <li>mudanças de entendimento jurisprudencial ou de legislação.</li>
      </ul>
      <p>A memória de cálculo é exibida justamente para permitir a conferência. Por isso, o usuário reconhece e aceita que:</p>
      <ul>
        <li><strong>todo prazo, sugerido ou agendado automaticamente, deve ser conferido pelo advogado</strong> no inteiro teor da publicação e nas fontes oficiais, que é quem decide a data a cumprir. Prazo agendado automaticamente não é prazo conferido;</li>
        <li><strong>o {n} não é responsável pela perda de qualquer prazo nem por contagem incorreta feita pela inteligência artificial, pelas regras de cálculo ou pelo tribunal</strong>, inclusive quando a publicação, a data de disponibilização ou o calendário da fonte oficial estiverem errados;</li>
        <li>ao perceber que um prazo foi contado de forma errada (por exemplo, o número de dias de um recurso, de uma apelação ou de contrarrazões, ou a contagem em dias úteis no lugar de corridos), o usuário deve corrigir o prazo no próprio {n} e <strong>avisar imediatamente o suporte ({suporte})</strong>, informando o processo, a publicação e a regra correta. É dever do usuário comunicar qualquer erro de contagem que encontrar, para que a regra seja corrigida para todos os usuários;</li>
        <li>recebido o aviso, o {n} analisa e corrige a regra o quanto antes. A correção vale para os cálculos seguintes e não altera prazos já confirmados ou agendados, que continuam sob a conferência do escritório.</li>
      </ul>

      <Titulo id="notificacoes" />
      <p>Lembretes, resumos diários e avisos por notificação (push) ou por e-mail são uma camada extra de conveniência, não um meio garantido de comunicação. Eles podem atrasar ou não chegar por motivos como: permissão de notificação negada ou revogada, navegador ou aplicativo fechado, modo de economia de energia, aparelho desligado ou sem conexão, troca de aparelho, filtros de spam ou de promoções, caixa de entrada cheia, endereço de e-mail incorreto ou falhas dos serviços de entrega. O usuário deve acompanhar a caixa de entrada e a agenda do {n} diretamente e manter seus próprios controles.</p>

      <Titulo id="calculadoras" />
      <p>As calculadoras (de prazo, de atualização de valores e outras) e os índices exibidos produzem estimativas a partir dos dados informados e de fontes públicas. Não constituem laudo, perícia ou cálculo oficial e devem ser conferidos antes de qualquer uso em processo, proposta ou cobrança.</p>

      <Titulo id="disponibilidade" />
      <p>Trabalhamos para manter o serviço disponível de forma contínua, mas não garantimos funcionamento ininterrupto ou livre de erros, nem oferecemos acordo de nível de serviço (SLA), salvo contratação específica por escrito. O serviço pode ficar indisponível ou lento por manutenção, atualizações, falhas de software ou de hardware, ataques, falhas de terceiros ou de redes de telecomunicação.</p>
      <p>Quando possível, manutenções programadas são feitas em horários de menor uso. Quando a captura estiver atrasada ou indisponível, procuramos avisar no app, sem que esse aviso seja uma obrigação de resultado.</p>
      <p>Nenhuma das partes responde por falhas ou atrasos causados por caso fortuito ou força maior (art. 393 do Código Civil), incluindo falhas de energia ou de internet de grande escala, desastres naturais, epidemias, atos de autoridade, greves e indisponibilidade das fontes oficiais. Ataques cibernéticos só se enquadram aqui quando não puderem ser evitados nem contidos pelas medidas de segurança razoáveis e compatíveis com o estado da técnica adotadas pelo {n} (seção <a href="#seguranca">23</a>); a proteção da plataforma continua sendo dever nosso.</p>

      <Titulo id="responsabilidade" />
      <p>O {n} é uma ferramenta de apoio que pressupõe a conferência humana descrita nas seções <a href="#ferramenta-de-apoio">5</a> e <a href="#prazos">8</a>. Na máxima extensão permitida pela lei, <strong>o {n} não é responsável, em nenhuma hipótese, pela perda de prazos, por contagem incorreta de prazos (seja pela inteligência artificial, pelas regras de cálculo, pelo tribunal ou pela fonte oficial), nem pelas preclusões, revelias, multas, sanções processuais ou disciplinares, condenações, perda de causa, de clientes ou de honorários que daí decorram</strong>, cabendo ao advogado e ao escritório, com exclusividade, a conferência e o cumprimento dos prazos. O usuário declara que contrata e usa o serviço ciente dessa condição, que é essencial ao preço e à natureza do serviço, e se compromete a não imputar ao {n} os resultados de prazos não conferidos. Além disso:</p>
      <ol>
        <li>o {n} não responde quando o dano decorrer exclusivamente da falta da conferência prevista na seção <a href="#ferramenta-de-apoio">5</a>, de informação incorreta fornecida pelo usuário, de ato do próprio usuário ou da sua equipe, de descumprimento destes termos, ou de falha, erro ou omissão exclusiva da fonte oficial ou de serviço de terceiro escolhido pelo usuário (seção <a href="#fontes-publicas">6</a>). Isso inclui perdas de prazo, preclusões, revelias, multas e sanções processuais ou disciplinares que a conferência teria evitado;</li>
        <li>nos demais casos, quando o dano tiver mais de uma causa, inclusive a falta de conferência ao lado de uma falha do serviço, a indenização devida pelo {n} é proporcional à sua participação, levando em conta a culpa concorrente do usuário (art. 945 do Código Civil);</li>
        <li>nas relações que não sejam de consumo, e na máxima extensão permitida pela lei, o {n} não responde por danos indiretos, lucros cessantes, perda de receita ou de clientes e danos à reputação, e a sua responsabilidade total, somadas todas as reclamações, fica limitada ao maior entre: (a) o valor efetivamente pago pelo escritório ao {n} nos 12 meses anteriores ao fato que deu origem à reclamação; e (b) o equivalente a 12 mensalidades do plano contratado na data desse fato, pelo preço de tabela.</li>
      </ol>
      <p>Esses critérios refletem a natureza de ferramenta de apoio, o preço do serviço e o dever de conferência que o profissional mantém (art. 421-A do Código Civil). Eles não se aplicam a danos causados por dolo ou culpa grave do {n} nem afastam a responsabilidade prevista na Lei Geral de Proteção de Dados nos casos em que ela não admitir limitação. <strong>Havendo relação de consumo</strong>, não se aplicam a exclusão de danos indiretos nem o limite de valor do item 3, e o {n} só deixa de responder nas hipóteses previstas no Código de Defesa do Consumidor, como a culpa exclusiva do consumidor ou de terceiro (art. 14, § 3º).</p>

      <Titulo id="obrigacoes" />
      <p>O usuário se compromete a:</p>
      <ul>
        <li>informar dados verdadeiros e mantê-los atualizados, inclusive e-mail e celular de contato;</li>
        <li>guardar com sigilo as suas credenciais, não compartilhar o login e avisar imediatamente o suporte sobre qualquer suspeita de acesso indevido;</li>
        <li>monitorar apenas inscrições na OAB, processos e nomes para os quais tenha legitimidade, como as próprias inscrições, as de advogados do escritório que tenham autorizado o monitoramento e os processos em que o escritório atua;</li>
        <li>ter base legal para os dados pessoais de clientes e de terceiros que cadastrar ou enviar, inclusive os dados sensíveis (como saúde, antecedentes criminais, filiação sindical, origem racial ou étnica e convicção religiosa), para os quais vale o art. 11 da LGPD, respeitar o sigilo profissional e as normas da OAB, e responder pelo conteúdo que insere no {n};</li>
        <li>revisar o que for enviado a clientes e terceiros a partir do {n};</li>
        <li>usar dispositivos, navegadores e redes seguros e atualizados.</li>
      </ul>

      <Titulo id="uso-proibido" />
      <p>É proibido usar o {n} para:</p>
      <ul>
        <li>fins ilícitos, fraudulentos ou contrários à ética profissional;</li>
        <li>monitorar pessoas ou inscrições sem legitimidade, ou para perseguição, assédio ou formação de cadastros de terceiros sem base legal;</li>
        <li>tentar acessar dados de outros escritórios, contornar permissões, limites de uso, travas de cobrança ou regras do teste;</li>
        <li>fazer engenharia reversa, extrair dados em massa por meios automatizados, sobrecarregar a infraestrutura ou testar vulnerabilidades sem autorização prévia por escrito;</li>
        <li>revender, sublicenciar ou disponibilizar o serviço a terceiros fora do escritório contratante;</li>
        <li>enviar código malicioso ou conteúdo que viole direitos de terceiros.</li>
      </ul>
      <p>Em caso de violação ou de risco à segurança do serviço ou de terceiros, podemos suspender o acesso de imediato, avisando o titular e, quando cabível, permitindo a exportação dos dados.</p>

      <Titulo id="conta-e-equipe" />
      <p>O titular e os sócios podem convidar pessoas para o escritório, definir papéis e funções e ajustar permissões. Cada convidado usa login próprio e aceita estes termos. O escritório responde pelos atos praticados pelas pessoas que convidou, pelas permissões que concedeu e por remover o acesso de quem deixar a equipe. As ações relevantes ficam registradas numa trilha de auditoria.</p>
      <p>Algumas decisões são reservadas aos sócios, como cancelar ou trocar o plano; outras, como exportar os dados e desligar a IA, dependem das permissões que o escritório concede (por padrão, só os sócios as têm). Pedidos de transferência de titularidade ou disputas internas entre membros de um escritório são resolvidos com base nos registros da conta e, se necessário, em documentação apresentada pelos interessados; não arbitramos conflitos societários.</p>

      <Titulo id="teste" />
      <p>O teste grátis dura 7 dias e começa quando o cartão de crédito é cadastrado em Escritório › Plano. Nada é cobrado durante o teste. O cartão é validado pela Stripe ao ser cadastrado, sem cobrança; para isso pode ser feita uma pré-autorização de R$ 1,00, cancelada na hora, que pode aparecer por alguns dias como pendente no aplicativo do banco. A primeira cobrança do plano escolhido (a mensalidade, no plano mensal, ou o valor do ano, no plano anual) é feita automaticamente no 8º dia, salvo se a assinatura for cancelada durante o teste.</p>
      <p>O teste é concedido uma única vez por e-mail, CPF/CNPJ do pagador, cartão e inscrição na OAB. A mesma OAB pode ser cadastrada em mais de um escritório, mas o teste dela é um só: se uma OAB que já teve o teste em outra conta for cadastrada ou incluída, avisamos antes e pedimos a sua concordância. Concordando, o escritório começa sem teste (no cadastro) ou o teste em andamento termina na hora (ao incluir a OAB durante o teste, inclusive como OAB adicional de um plano com mais OABs), e o plano é cobrado no ato no cartão de crédito. Ao incluir a OAB durante o teste, o teste termina quando o pagamento é confirmado; se o cartão for recusado, nada é cobrado, a OAB não é incluída e o teste continua. Sem concordância, a OAB não é incluída.</p>
      <p>Cancelado o teste, o acesso continua até o fim dele; depois, o escritório fica em modo leitura e a captura é pausada. Tentativas de obter mais de um teste por meio de novos cadastros, dados de terceiros ou dados falsos autorizam o encerramento do teste e a cobrança do plano, ou o bloqueio da conta.</p>

      <Titulo id="assinatura" />
      <p>Os planos podem ser mensais ou anuais, cobrados antecipadamente e somente no cartão de crédito, com renovação automática ao fim de cada período. Os pagamentos são processados pela Stripe; o número do cartão não passa pelos nossos servidores. Os preços, os limites de OAB e o que cada plano inclui são os exibidos em <Link href="/planos">Planos</Link> e no app no momento da contratação.</p>
      <p>No plano anual, você tem 12 meses pelo preço de 10 mensalidades (inclusive as OABs adicionais), cobrados de uma vez, e a renovação é anual. É possível trocar do plano mensal para o anual a qualquer momento durante uma assinatura ativa, em Escritório › Plano (no teste grátis, o ciclo anual é escolhido ao cadastrar o cartão): o valor do ano é cobrado na hora no cartão cadastrado e o período anual começa a contar a partir do fim do mês já pago.</p>
      <p>Troca entre planos (por exemplo, de Escritório para Equipe, ou o caminho inverso): com a assinatura ativa, o novo plano começa quando o pagamento dele, cobrado integralmente na hora, for confirmado; nesse momento a assinatura anterior é encerrada e os dias restantes dela não são devolvidos. Quando houver cortesia ou período já pago de uma assinatura cancelada, o novo plano é agendado para o fim desse período, sem cobrança antes disso. O app mostra o que será cobrado antes da confirmação.</p>
      <p>OABs adicionais (no plano que as admite): no teste grátis, incluir ou remover não gera cobrança, e o valor entra na primeira cobrança; com a assinatura ativa, incluir gera na hora a cobrança proporcional aos dias que faltam no período e, depois, o valor cheio a cada renovação; remover não gera cobrança nem devolução, e o valor menor vale a partir da renovação seguinte.</p>
      <p>Não há fidelidade nem multa. Ao manter a assinatura ativa, você autoriza a cobrança recorrente no cartão cadastrado a cada renovação, pelo preço vigente informado. Tributos incidentes já estão incluídos no preço exibido, salvo indicação em contrário. Preços podem ser reajustados com aviso prévio de 30 dias (seção <a href="#alteracoes">28</a>); o novo valor vale a partir da renovação seguinte ao aviso, e você pode cancelar antes dela.</p>

      <Titulo id="cancelamento" />
      <p>O cancelamento pode ser feito a qualquer momento por um sócio em Escritório › Plano e interrompe as cobranças futuras. Cancelada durante o teste, nada é cobrado. Cancelada depois de uma cobrança, o acesso continua até o fim do período já pago, sem reembolso proporcional do período em curso (mês ou ano), salvo quando a lei exigir.</p>
      <p>Direito de arrependimento (art. 49 do Código de Defesa do Consumidor): em até 7 dias contados da primeira cobrança, você pode desistir da assinatura e pedir a devolução integral desse valor pelo suporte ({suporte}). O valor é estornado pelo mesmo meio de pagamento, e o prazo para aparecer na fatura depende do emissor do cartão.</p>

      <Titulo id="inadimplencia" />
      <p>Sem pagamento, o escritório mantém o uso por até {BILLING_GRACE_DAYS} dias depois do vencimento; na renovação por cartão de crédito, somam-se mais {CARD_RENEWAL_TOLERANCE_DAYS} dias de tolerância para a confirmação do pagamento. Depois disso fica em modo leitura e a captura é pausada, até a regularização. Publicações divulgadas durante a pausa podem não ser capturadas retroativamente, e o escritório deve acompanhá-las diretamente nas fontes oficiais nesse período.</p>
      <p>Também podemos suspender o acesso em caso de contestação de cobrança (chargeback) indevida, fraude, uso proibido ou ordem de autoridade competente.</p>

      <Titulo id="encerramento" />
      <p>O escritório pode encerrar a relação cancelando a assinatura. Podemos encerrar o contrato por descumprimento destes termos, com aviso, ou deixar de oferecer o serviço, com aviso prévio de pelo menos 30 dias e reembolso proporcional de períodos pagos e não usados nesse último caso.</p>
      <p>Os dados são mantidos por pelo menos 90 dias após o encerramento, podendo ser exportados em Escritório › Exportar por quem tiver a permissão de exportar (por padrão, os sócios). Depois desse período podem ser excluídos ou anonimizados, salvo o que a lei obrigar a guardar ou o que for necessário ao exercício regular de direitos, como detalhado na Política de privacidade.</p>

      <Titulo id="dados" />
      <p>Para os dados de cadastro, cobrança, segurança e uso da plataforma, o {n} é controlador. Para o conteúdo do escritório e para os dados pessoais de clientes, partes e terceiros tratados a pedido do escritório (inclusive os que constam das publicações monitoradas), o escritório é o controlador e o {n} atua como operador, tratando esses dados apenas para prestar o serviço, conforme as instruções do escritório expressas no uso do sistema, nestes termos e na Política de privacidade.</p>
      <p>O escritório mantém a titularidade de tudo o que cadastra no {n}. Esse conteúdo não é usado para finalidades alheias ao serviço nem é objeto de venda, aluguel ou cessão comercial. O acesso da nossa equipe a esse conteúdo fica restrito ao necessário para suporte solicitado, segurança, correção de falhas e cumprimento de obrigação legal ou ordem de autoridade.</p>

      <Titulo id="backups" />
      <p>Mantemos rotinas de cópia de segurança da infraestrutura, mas elas existem para recuperação do serviço e não substituem a guarda própria do escritório. O escritório deve manter, por meios próprios, cópias atualizadas de tudo o que for crítico para a sua atividade (como prazos confirmados, documentos e dados financeiros), usando a exportação disponível no app. Não garantimos a recuperação de dados apagados pelo próprio usuário ou por membros da equipe.</p>

      <Titulo id="seguranca" />
      <p>Adotamos medidas técnicas e administrativas razoáveis para proteger os dados, descritas em <Link href="/seguranca">Segurança e LGPD</Link>. Nenhum sistema conectado à internet é totalmente imune a incidentes; por isso, não garantimos segurança absoluta. Em caso de incidente que possa acarretar risco ou dano relevante, comunicaremos os escritórios afetados e a autoridade competente, como prevê a lei.</p>

      <Titulo id="propriedade-intelectual" />
      <p>O software, a marca, o código, o design, os textos, as regras de cálculo e a organização do {n} são protegidos pela legislação de propriedade intelectual e pertencem ao fornecedor ou a seus licenciantes. A assinatura concede ao escritório uma licença de uso pessoal, limitada, não exclusiva, intransferível e revogável, enquanto vigente o contrato, sem transferência de qualquer direito de propriedade.</p>
      <p>As publicações oficiais são atos públicos e não pertencem a nenhuma das partes. Os resumos e textos gerados no app para o escritório podem ser usados livremente por ele em sua atividade profissional.</p>

      <Titulo id="feedback" />
      <p>Sugestões, ideias e relatos enviados por você podem ser usados por nós para melhorar o serviço, sem obrigação de implementação nem de remuneração. Não usaremos o conteúdo do escritório nem dados de clientes sob esse pretexto.</p>

      <Titulo id="indicacao" />
      <p>Quando disponível, o programa “Indique um colega” concede créditos conforme as regras exibidas no app no momento da indicação. Créditos não têm valor em dinheiro, não são transferíveis e podem ser cancelados em caso de fraude ou abuso. O programa pode ser alterado ou encerrado a qualquer momento, preservados os créditos já concedidos.</p>

      <Titulo id="comunicacoes" />
      <p>Você concorda em receber por meios eletrônicos (e-mail cadastrado, avisos no app e notificações) as comunicações sobre a conta, a cobrança, a segurança e alterações destes termos, que valem como comunicação formal. Cabe a você manter o e-mail atualizado e verificar a caixa de entrada, inclusive as pastas de spam. Comunicações de novidades e ofertas dependem do seu consentimento e podem ser recusadas a qualquer momento.</p>

      <Titulo id="alteracoes" />
      <p>Quando uma mudança destes termos ou dos preços for relevante, o escritório recebe o aviso pelo e-mail cadastrado e dentro do app, e a nova regra só passa a valer para ele depois de um prazo mínimo de 30 dias contado desse aviso. Para quem se cadastra depois da publicação, a versão nova vale desde o cadastro. Ajustes de redação que não alterem direitos ou obrigações, e mudanças exigidas por lei ou por ordem de autoridade, podem valer desde a publicação. Se não concordar com a nova versão, você pode cancelar antes de ela entrar em vigor; o uso continuado depois disso indica a concordância.</p>

      <Titulo id="disposicoes-gerais" />
      <ul>
        <li><strong>Cessão:</strong> o escritório não pode ceder este contrato sem a nossa concordância. Podemos cedê-lo em caso de reorganização societária, fusão, aquisição ou venda do negócio, mantidas as condições aqui previstas.</li>
        <li><strong>Independência das cláusulas:</strong> se alguma disposição for considerada inválida ou inaplicável, as demais continuam válidas, e a disposição afetada será aplicada na máxima extensão permitida.</li>
        <li><strong>Tolerância:</strong> deixar de exigir algum direito em determinado momento não significa renúncia nem altera estes termos.</li>
        <li><strong>Integralidade:</strong> estes termos, a Política de privacidade e as condições comerciais exibidas na contratação formam o acordo entre as partes sobre o serviço.</li>
      </ul>

      <Titulo id="foro" />
      <p>Estes termos são regidos pelas leis da República Federativa do Brasil.{" "}
        {SITE.legal.foro ? <>Fica eleito o foro de {SITE.legal.foro}, ressalvado o direito do consumidor de demandar no foro do seu domicílio.</> : <>Eventuais disputas serão resolvidas no foro do domicílio do contratante.</>}
        {" "}Antes de recorrer ao Judiciário, as partes se comprometem a buscar uma solução amigável pelo suporte.
      </p>

      <Titulo id="contato" />
      <p>Suporte e assuntos contratuais: {suporte}. Assuntos de dados pessoais: <a href={`mailto:${SITE.legal.dpoEmail}`}>{SITE.legal.dpoEmail}</a>.</p>
      </div>
    </article>
  );
}
