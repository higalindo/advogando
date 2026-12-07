import type { Metadata } from "next";
import Link from "next/link";
import { SITE, legalIdentity } from "@/lib/site";
import { breadcrumbLd, pageMeta } from "@/lib/seo";
import { JsonLd } from "@/components/json-ld";
import { Breadcrumb } from "@/components/marketing/section";
import { PreferenciasCookies } from "@/components/tracking";

export const metadata: Metadata = pageMeta({
  title: "Política de privacidade",
  description: `Como o ${SITE.name} trata dados pessoais: papéis, dados de cadastro e do escritório, publicações do DJEN, IA, fornecedores, cookies, retenção, segurança e direitos do titular (LGPD).`,
  path: "/privacidade",
});

/** Seções na ordem em que aparecem: o número e o sumário saem daqui. */
const SECOES = [
  { id: "quem-somos", titulo: "Quem é o controlador e o encarregado" },
  { id: "papeis", titulo: "Papéis: controlador e operador" },
  { id: "dados", titulo: "Quais dados tratamos" },
  { id: "finalidades", titulo: "Finalidades e bases legais" },
  { id: "publicacoes", titulo: "Dados de partes e terceiros nas publicações" },
  { id: "inteligencia-artificial", titulo: "Inteligência artificial" },
  { id: "compartilhamento", titulo: "Fornecedores e compartilhamento" },
  { id: "transferencia-internacional", titulo: "Transferência internacional" },
  { id: "cookies", titulo: "Cookies e armazenamento no navegador" },
  { id: "extensao", titulo: "Extensão para o Chrome" },
  { id: "retencao", titulo: "Retenção e exclusão" },
  { id: "seguranca", titulo: "Segurança" },
  { id: "incidentes", titulo: "Incidentes de segurança" },
  { id: "direitos", titulo: "Direitos do titular" },
  { id: "partes-em-processos", titulo: "Se você é parte em um processo" },
  { id: "criancas", titulo: "Crianças e adolescentes" },
  { id: "alteracoes", titulo: "Alterações desta política" },
  { id: "contato", titulo: "Contato" },
] as const;

type IdSecao = (typeof SECOES)[number]["id"];

function Titulo({ id }: { id: IdSecao }) {
  const i = SECOES.findIndex((s) => s.id === id);
  return <h2 id={id}>{i + 1}. {SECOES[i].titulo}</h2>;
}

// ATENÇÃO: revisar com advogado antes de publicar. Controlador, CNPJ e encarregado vêm de
// NEXT_PUBLIC_LEGAL_NAME, NEXT_PUBLIC_LEGAL_CNPJ, NEXT_PUBLIC_DPO_NAME e NEXT_PUBLIC_DPO_EMAIL.
// A versão abaixo deve bater com ACEITE_VERSAO (src/lib/cadastro.ts), gravada no aceite do cadastro.
export default function Privacidade() {
  const n = SITE.name;
  const dpo = SITE.legal.dpoNome ? `${SITE.legal.dpoNome}, ` : "";
  const emailDpo = <a href={`mailto:${SITE.legal.dpoEmail}`}>{SITE.legal.dpoEmail}</a>;
  return (
    <article className="mx-auto max-w-[calc(720px+2rem)] px-4 pt-12 sm:pt-16">
      <JsonLd data={breadcrumbLd([{ name: "Política de privacidade", path: "/privacidade" }])} />
      <Breadcrumb items={[{ href: "/", label: "Início" }, { label: "Política de privacidade" }]} />
      <p className="overline-rule mt-10 text-overline text-muted">Institucional</p>
      <h1 className="mt-5 font-display text-[2.25rem] leading-[1.04] font-semibold tracking-[-0.03em] text-ink sm:text-[3rem]">Política de privacidade</h1>
      <p className="mt-4 font-serif text-[1.1875rem] leading-[1.75rem] italic text-brand-700">Quais dados tratamos, por quê, com quem e por quanto tempo.</p>
      <dl className="mt-8 grid gap-x-6 gap-y-2 rounded-[14px] border border-line bg-sheet p-5 text-small shadow-sheet sm:grid-cols-[auto_1fr] sm:p-6">
        <dt className="text-muted">Versão</dt><dd className="mono text-ink">07/12/2026</dd>
        <dt className="text-muted">Controlador</dt><dd className="text-ink">{legalIdentity()} (dados do site e do cadastro)</dd>
        <dt className="text-muted">Encarregado (DPO)</dt><dd className="text-ink">{dpo}<a href={`mailto:${SITE.legal.dpoEmail}`} className="break-all font-medium text-brand-700 underline underline-offset-4">{SITE.legal.dpoEmail}</a></dd>
      </dl>

      <nav aria-label="Sumário da política" className="mt-6 rounded-[14px] border border-line bg-sheet p-5 text-small shadow-sheet sm:p-6">
        <p className="font-semibold text-ink">Sumário</p>
        <ol className="mt-3 grid list-decimal gap-x-8 gap-y-1.5 pl-5 text-ink-2 sm:grid-cols-2">
          {SECOES.map((s) => (
            <li key={s.id}><a href={`#${s.id}`} className="text-brand-700 underline-offset-4 hover:underline">{s.titulo}</a></li>
          ))}
        </ol>
      </nav>

      <div className="prose-adv text-document mt-6 max-w-[720px]! [&_h2]:scroll-mt-24">
      <p>Esta política explica como o {n} trata dados pessoais no site, no cadastro e no app, em conformidade com a Lei Geral de Proteção de Dados Pessoais (LGPD, Lei nº 13.709/2018) e o Marco Civil da Internet (Lei nº 12.965/2014). Ela complementa os <Link href="/termos">Termos de uso</Link>.</p>

      <Titulo id="quem-somos" />
      <p>O controlador dos dados do site, do cadastro, da cobrança e do uso da plataforma é {legalIdentity()}. O encarregado pelo tratamento de dados pessoais (DPO) é {dpo}contato: {emailDpo}. O encarregado recebe reclamações e pedidos dos titulares, presta esclarecimentos e se comunica com a Autoridade Nacional de Proteção de Dados (ANPD).</p>

      <Titulo id="papeis" />
      <ul>
        <li><strong>Como controlador</strong>, o {n} decide sobre os dados de quem visita o site, cria conta, contrata e usa a plataforma: dados de cadastro, de cobrança, de comunicação, de segurança e registros de uso.</li>
        <li><strong>Como operador</strong>, o {n} trata, por conta e conforme as instruções do escritório contratante, o conteúdo que o escritório guarda no app (processos, clientes, prazos, tarefas, agenda, lançamentos, anexos e textos) e os dados de partes, advogados e terceiros que constam das publicações capturadas para o escritório. Para esses dados, o controlador é o escritório, que define a finalidade do tratamento e responde pela base legal, inclusive perante os próprios clientes.</li>
      </ul>
      <p>Pedidos de titulares sobre dados em que atuamos como operador são encaminhados ao escritório responsável, e apoiamos o escritório no atendimento.</p>
      <p><strong>Dados sensíveis.</strong> A rotina de um escritório envolve com frequência dados pessoais sensíveis (art. 5º, II, da LGPD), como informações de saúde em causas previdenciárias, antecedentes e situação criminal, filiação sindical, origem racial ou étnica e convicção religiosa, tanto no conteúdo do escritório quanto nas publicações e nos textos enviados à IA. O tratamento desses dados pelo escritório, como controlador, deve se apoiar numa das hipóteses do art. 11 da LGPD, em regra o exercício regular de direitos em processo judicial, administrativo ou arbitral (art. 11, II, “d”). O {n}, como operador, aplica a eles as mesmas medidas de segurança descritas na seção <a href="#seguranca">12</a> e só os envia à inteligência artificial quando o próprio uso da funcionalidade exige.</p>

      <Titulo id="dados" />
      <ul>
        <li><strong>Criação da conta:</strong> e-mail e senha (a senha é guardada só em forma irreversível, pelo provedor de autenticação) ou os dados da conta do Google, se você escolher essa opção; a data e a versão do aceite dos termos; e a origem da visita (parâmetros de campanha, como utm, e código de indicação).</li>
        <li><strong>Primeiro acesso ao app:</strong> seu nome, celular, se você é advogado, nome e cidade do escritório, inscrição na OAB, plano escolhido e, se você marcar, o consentimento para receber novidades, junto com um código pseudonimizado (hash) do endereço IP, que não exibe o endereço original, para prevenir fraude e abuso do teste. A inscrição na OAB pode ser conferida em fontes públicas, como o próprio DJEN e o Cadastro Nacional dos Advogados, diretamente ou por meio de fornecedor de consultas.</li>
        <li><strong>Equipe:</strong> nome, e-mail, papel, função e permissões de cada pessoa convidada pelo escritório.</li>
        <li><strong>Conteúdo do escritório:</strong> processos, clientes (que podem incluir nome, documento, contato e informações do caso), prazos, tarefas, compromissos, lançamentos financeiros, comprovantes e outros arquivos, anotações e textos que o escritório cadastrar, importar, colar ou enviar. Esse conteúdo pode incluir dados pessoais sensíveis (veja a seção <a href="#papeis">2</a>).</li>
        <li><strong>Publicações:</strong> comunicações públicas do DJEN e dados públicos do DataJud relacionados às inscrições na OAB, aos processos e aos nomes monitorados pelo escritório, com os dados pessoais que nelas constarem.</li>
        <li><strong>Chat do site:</strong> as mensagens que você escreve e um identificador aleatório de visitante guardado no seu navegador. Não escreva dados de clientes no chat.</li>
        <li><strong>Notificações:</strong> se você permitir, o endereço técnico de notificação do seu navegador ou aparelho e as suas preferências de aviso.</li>
        <li><strong>Pagamento:</strong> processado pela Stripe, só no cartão de crédito. Para a cobrança, tratamos nome, e-mail e CPF/CNPJ do pagador, o plano e o ciclo (mensal ou anual) e o histórico de pagamentos. Os dados do cartão são digitados direto no formulário seguro da Stripe e tratados por ela; guardamos só a bandeira, o final do cartão e os identificadores da Stripe. Não armazenamos o número do cartão.</li>
        <li><strong>Uso e segurança:</strong> registros de acesso à aplicação (endereço IP, data e hora), mantidos nos registros do provedor de autenticação e da hospedagem, ações relevantes no sistema (trilha de auditoria), dados técnicos do navegador e do aparelho e contadores de tentativas, usados para segurança, prevenção de abuso e cumprimento do Marco Civil da Internet.</li>
        <li><strong>Atendimento:</strong> o que você nos envia por e-mail, chamado de suporte ou WhatsApp.</li>
        <li><strong>Medição de anúncios:</strong> cookies e identificadores do Google e da Meta, apenas com o seu consentimento (seção <a href="#cookies">9</a>).</li>
      </ul>

      <Titulo id="finalidades" />
      <ul>
        <li><strong>Criar e manter a conta, prestar o serviço contratado e o teste grátis</strong>, inclusive a captura de publicações, os resumos, o cálculo de prazos, os lembretes e o suporte: execução de contrato e de procedimentos preliminares (art. 7º, V).</li>
        <li><strong>Cobrar, emitir comprovantes e cumprir obrigações fiscais e contábeis</strong>: execução de contrato e cumprimento de obrigação legal (art. 7º, II e V).</li>
        <li><strong>Guardar registros de acesso à aplicação</strong>: obrigação legal (art. 15 do Marco Civil da Internet; art. 7º, II, da LGPD).</li>
        <li><strong>Prevenir fraude, abuso do teste e acessos indevidos, e proteger a segurança da plataforma</strong>: legítimo interesse (art. 7º, IX).</li>
        <li><strong>Comunicações sobre a conta, a cobrança, a segurança e mudanças nos documentos</strong>: execução de contrato e legítimo interesse.</li>
        <li><strong>Melhorar o produto, medir estabilidade e uso agregado e responder no chat do site</strong>: legítimo interesse, com opção de não usar o chat.</li>
        <li><strong>Defender direitos em processos judiciais, administrativos ou arbitrais</strong>: exercício regular de direitos (art. 7º, VI).</li>
        <li><strong>Enviar notificações push de prazos, publicações, compromissos e avisos da conta</strong>: execução de contrato (art. 7º, V), como parte do serviço contratado. Você controla o recebimento pela permissão do navegador ou do aparelho e pelas preferências de aviso no app.</li>
        <li><strong>Enviar novidades e ofertas e medir campanhas</strong>: consentimento (art. 7º, I), que você pode retirar quando quiser.</li>
        <li><strong>Tratar o conteúdo do escritório e as publicações</strong>: como operador, por instrução do escritório, que é o controlador e define a base legal aplicável, como o exercício regular de direitos e a execução do contrato com o cliente.</li>
      </ul>
      <p>Quando usamos o legítimo interesse, avaliamos se o tratamento é necessário e se não prevalecem os direitos do titular. Você pode pedir mais informações sobre essa avaliação ao encarregado.</p>

      <Titulo id="publicacoes" />
      <p>As publicações capturadas pelo {n} vêm de fontes oficiais e públicas, como o DJEN e o DataJud, mantidos pelo Conselho Nacional de Justiça. Os atos processuais são, em regra, públicos (art. 93, IX, da Constituição e art. 189 do Código de Processo Civil), e podem conter nomes de partes, advogados, testemunhas e outros dados pessoais.</p>
      <p>Esses dados são tratados de acordo com a finalidade, a boa-fé e o interesse público que justificaram sua disponibilização (art. 7º, §§ 3º e 4º, da LGPD), apenas para que o escritório acompanhe os processos em que atua ou tem interesse legítimo. Não usamos esses dados para formar perfis, vender listas ou qualquer finalidade diferente da prestação do serviço ao escritório. Processos sob segredo de justiça não deveriam ser divulgados nessas fontes; se algum dado sigiloso for publicado na origem, ele será tratado com o mesmo cuidado e restrito ao escritório.</p>

      <Titulo id="inteligencia-artificial" />
      <p>Para gerar resumos, classificações, leituras de intimações coladas ou enviadas em PDF e sugestões de texto, o conteúdo necessário é enviado a provedores de modelos de inteligência artificial por meio do OpenRouter, que pode encaminhá-lo a diferentes provedores de modelo, inclusive fora do Brasil. A IA também é usada para sugerir etapas no quadro de tarefas, completar dados de processos, resumir processos e sugerir explicações em linguagem simples para clientes, e responde às perguntas feitas no assistente da Ajuda do app (o chat do site não usa IA: responde só com respostas prontas).</p>
      <p>Enviamos apenas o necessário para cada tarefa. Quando o provedor oferece a opção, configuramos o serviço para que esses dados não sejam usados no treinamento de modelos. Os provedores podem reter o conteúdo por prazo limitado, conforme os termos e as políticas deles (por exemplo, para prevenção de abuso), e procuramos selecioná-los e configurá-los de forma compatível com esta política. Quem tem a permissão de configurar a IA (por padrão, os sócios) pode desligá-la em Escritório › IA; com a IA desligada, as publicações continuam disponíveis para leitura humana.</p>

      <Titulo id="compartilhamento" />
      <p>Dados pessoais não são objeto de venda, aluguel ou cessão comercial. Compartilhamos dados apenas com quem é necessário para prestar o serviço, sempre no limite dessa necessidade:</p>
      <ul>
        <li><strong>Vercel:</strong> hospedagem do site e do app e execução do código no servidor.</li>
        <li><strong>Supabase:</strong> banco de dados, autenticação e armazenamento de arquivos.</li>
        <li><strong>Stripe (Stripe, Inc. e Stripe Brasil):</strong> processamento de pagamentos, validação do cartão e prevenção de fraude.</li>
        <li><strong>OpenRouter e os provedores de modelo acessados por ele:</strong> inteligência artificial (seção <a href="#inteligencia-artificial">6</a>).</li>
        <li><strong>Resend:</strong> envio de e-mails transacionais (boas-vindas, confirmação do e-mail, nova senha, avisos de segurança, resumos e lembretes), recebendo o endereço e o conteúdo das mensagens.</li>
        <li><strong>Serviços de notificação dos navegadores e sistemas</strong> (como os da Google, Apple e Mozilla): entregam os avisos push ao seu aparelho, a partir do endereço técnico de notificação.</li>
        <li><strong>Google:</strong> só se você escolher entrar com a conta do Google; ele confirma a sua identidade e nos informa nome e e-mail. Não recebemos a sua senha do Google.</li>
        <li><strong>Cloudflare Turnstile:</strong> quando ativado, verificação contra robôs nas telas de entrada, cadastro e troca de e-mail ou senha, com dados técnicos do navegador e da conexão (como o endereço IP). A verificação ALTCHA usada nessas telas roda no seu navegador e no nosso servidor, sem enviar dados a terceiros.</li>
        <li><strong>Infosimples:</strong> quando ativada, consulta da inscrição informada no Cadastro Nacional dos Advogados, para conferir a OAB no primeiro acesso.</li>
        <li><strong>Google e Meta (medição de anúncios):</strong> só com o seu consentimento no aviso de cookies.</li>
        <li><strong>WhatsApp:</strong> os botões de WhatsApp abrem o aplicativo com uma mensagem pronta (links wa.me); a mensagem só é enviada se você confirmar no próprio WhatsApp, que a trata conforme as regras dele. Se você consentir no cadastro, nossa equipe também pode mandar novidades e ofertas por WhatsApp e e-mail; você pode pedir para parar a qualquer momento.</li>
      </ul>
      <p>Para buscar as publicações e os dados processuais, o {n} envia às APIs públicas do CNJ (DJEN e DataJud) os parâmetros de consulta, como número de inscrição na OAB, número de processo e nomes monitorados pelo escritório. Também consultamos índices econômicos públicos do Banco Central, sem envio de dados pessoais.</p>
      <p>Podemos ainda compartilhar dados quando exigido por lei, por ordem judicial ou por requisição de autoridade competente, para exercício regular de direitos, ou em operação societária (fusão, aquisição ou venda do negócio), caso em que esta política continuará a ser respeitada.</p>

      <Titulo id="transferencia-internacional" />
      <p>Alguns fornecedores (como Vercel, Supabase, Stripe, Cloudflare, Google, Meta, OpenRouter e os provedores de modelo, Resend, Infosimples e WhatsApp, conforme o caso) podem armazenar ou processar dados fora do Brasil. Nesses casos, a transferência internacional segue o art. 33 da LGPD e a Resolução CD/ANPD nº 19/2024:</p>
      <ul>
        <li>para os dados de quem contrata e usa o {n} (cadastro, cobrança, comunicação e segurança), a transferência é necessária para executar o contrato com você (art. 33, IX, combinado com o art. 7º, V);</li>
        <li>para os demais dados, inclusive o conteúdo do escritório, estamos adequando os contratos com esses fornecedores às cláusulas-padrão aprovadas pela ANPD (art. 33, II, “b”), ou a outro mecanismo previsto no art. 33, dentro do prazo da regulamentação.</li>
      </ul>

      <Titulo id="cookies" />
      <ul>
        <li><strong>Essenciais:</strong> cookies de sessão e de autenticação que mantêm você conectado e protegem a conta, e itens do armazenamento local do navegador que guardam suas escolhas (como a resposta ao aviso de cookies, o aceite dos termos e a origem da visita durante o cadastro, e o identificador do chat) e, no app, rascunhos de compromissos, os últimos valores da calculadora e os itens abertos recentemente, que ficam só neste navegador e podem ser apagados limpando os dados do site. Sem eles, o site e o app não funcionam corretamente.</li>
        <li><strong>Medição e publicidade:</strong> Google Tag (Analytics e Ads) e Meta Pixel, carregados apenas se você aceitar no aviso de cookies. Você pode mudar a escolha a qualquer momento, sem custo, pelo link “Preferências de cookies” no rodapé do site ou aqui: <PreferenciasCookies className="cursor-pointer font-medium text-brand-700 underline underline-offset-4" />.</li>
      </ul>
      <p>Você também pode bloquear cookies nas configurações do navegador, sabendo que os essenciais são necessários para entrar no app.</p>

      <Titulo id="extensao" />
      <p>A extensão “Advogando: intimações do tribunal”, opcional, serve para levar ao {n} uma intimação aberta no site do tribunal (PJe, eproc, e-SAJ, Projudi, Domicílio ou outro). Ela funciona assim:</p>
      <ul>
        <li><strong>Só lê quando você pede:</strong> ao clicar no ícone da extensão ou em “Enviar a intimação selecionada ao Advogando” no menu do botão direito, ela lê, na aba aberta, o texto selecionado, o texto da página ou o PDF, conforme você escolher. Ela não acompanha a navegação, não lê outras abas e não guarda histórico. Se você permitir, ela também lê os quadros (iframes) das páginas dos sites da Justiça (.jus.br), só quando você clica; essa permissão pode ser retirada nas configurações da extensão.</li>
        <li><strong>Cadastrar e procurar processo:</strong> os itens “Cadastrar este processo no Advogando” e “Procurar este processo no Advogando” só funcionam com um número de processo válido, que é aberto no cadastro ou na busca do painel (o número vai no endereço da página do painel).</li>
        <li><strong>Fica no seu navegador até você conferir:</strong> o conteúdo lido é guardado na memória do navegador (armazenamento de sessão da extensão) e entregue uma única vez ao diálogo “Colar intimação” do painel, aberto numa nova aba. É apagado assim que entregue, em até 10 minutos se não for usado, ou ao fechar o navegador.</li>
        <li><strong>Só vai para o {n} quando você inclui:</strong> nada é enviado aos nossos servidores até você clicar em “Incluir na caixa” no painel, com a sua sessão. A partir daí, a intimação é tratada como uma intimação colada, inclusive pela leitura por inteligência artificial descrita na seção <a href="#inteligencia-artificial">6</a>.</li>
        <li><strong>No site do painel:</strong> para entregar a intimação, a extensão fica ativa nas páginas de app.advogando.io. Lá ela marca a página para o {n} saber que está instalada e conversa apenas com o diálogo “Colar intimação”; não lê o conteúdo do painel.</li>
        <li><strong>Sem terceiros:</strong> a extensão não usa cookies próprios, medição nem anúncios, e não envia dados a terceiros.</li>
      </ul>
      <p>Você pode remover a extensão a qualquer momento em chrome://extensions, sem efeito sobre a sua conta.</p>

      <Titulo id="retencao" />
      <p>Guardamos os dados pelo tempo necessário às finalidades desta política e às obrigações legais:</p>
      <ul>
        <li><strong>Dados do app:</strong> enquanto a conta estiver ativa e por pelo menos 90 dias após o encerramento, para exportação, salvo obrigação legal de guarda.</li>
        <li><strong>Cadastros não concluídos:</strong> pelo tempo necessário para atendimento e prevenção de fraude; você pode pedir a exclusão a qualquer momento ao encarregado.</li>
        <li><strong>Conversas do chat do site:</strong> apagadas automaticamente 180 dias após a última mensagem.</li>
        <li><strong>Registros técnicos de segurança e operação:</strong> contadores de limite de tentativas, 30 dias; avisos de pagamento recebidos da Stripe e histórico das buscas no DJEN, 90 dias; apagados automaticamente por uma rotina diária.</li>
        <li><strong>Registros de acesso à aplicação:</strong> pelo menos 6 meses, como exige o Marco Civil da Internet, nos registros do provedor de autenticação e da hospedagem, ou por prazo maior se houver requisição de autoridade.</li>
        <li><strong>Dados de cobrança e fiscais:</strong> pelo prazo exigido pela legislação tributária e contábil.</li>
        <li><strong>Registro de uso do teste:</strong> o mínimo necessário (códigos pseudonimizados do e-mail, do CPF/CNPJ e do cartão, e o número de inscrição na OAB) pode ser mantido para impedir a repetição do teste.</li>
      </ul>
      <p>Os prazos indicados como automáticos são cumpridos por uma rotina diária. Nos demais, encerrado o prazo, a exclusão ou a anonimização é feita a pedido do titular ou do escritório, ressalvadas as hipóteses do art. 16 da LGPD, como o cumprimento de obrigação legal e o exercício regular de direitos. Cópias de segurança são substituídas em ciclos e podem manter dados excluídos por um período curto adicional, sem uso ativo.</p>

      <Titulo id="seguranca" />
      <p>Adotamos medidas técnicas e administrativas para proteger os dados: isolamento por escritório no banco de dados (Row Level Security), criptografia em trânsito (TLS) e em repouso, controle de acesso por função, registro de atividades, verificação contra robôs, limite de tentativas e acesso restrito da equipe interna. Veja mais em <Link href="/seguranca">Segurança e LGPD</Link>. Nenhum sistema é totalmente imune a falhas; por isso, pedimos que você também use senha forte e exclusiva, mantenha seus aparelhos atualizados e remova o acesso de quem deixar a equipe.</p>

      <Titulo id="incidentes" />
      <p>Se ocorrer um incidente de segurança que possa acarretar risco ou dano relevante aos titulares, comunicaremos a ANPD e os titulares afetados em prazo razoável, como prevê o art. 48 da LGPD e a regulamentação da ANPD, informando a natureza dos dados, os riscos e as medidas adotadas. Quando o incidente envolver dados em que atuamos como operador, avisaremos o escritório controlador para que ele também cumpra suas obrigações.</p>

      <Titulo id="direitos" />
      <p>Nos termos do art. 18 da LGPD, você pode pedir: confirmação da existência de tratamento; acesso aos dados; correção de dados incompletos, inexatos ou desatualizados; anonimização, bloqueio ou eliminação de dados desnecessários, excessivos ou tratados em desconformidade; portabilidade; eliminação dos dados tratados com consentimento; informação sobre com quem compartilhamos; informação sobre a possibilidade de não consentir e suas consequências; e revogação do consentimento. Você também pode se opor a tratamento feito com base em outra hipótese legal, se houver descumprimento da lei, e pedir revisão de decisões tomadas unicamente com base em tratamento automatizado que afetem seus interesses.</p>
      <p>Para exercer esses direitos, escreva para {emailDpo}. Podemos pedir informações para confirmar a sua identidade antes de atender. Respondemos no prazo legal; pedidos de confirmação de existência ou de acesso em formato completo são atendidos em até 15 dias. Quem tem a permissão de exportar no escritório (por padrão, os sócios) também pode exportar os dados em Escritório › Exportar. Se não ficar satisfeito, você pode peticionar à ANPD.</p>

      <Titulo id="partes-em-processos" />
      <p>Se o seu nome aparece em uma publicação vista por um escritório usuário do {n}, o dado vem da fonte oficial (DJEN ou DataJud), e não de nós. A correção ou a restrição da publicação original deve ser pedida ao tribunal ou ao CNJ. Quanto à cópia mantida no {n}, você pode escrever para {emailDpo}: como atuamos como operador para esse escritório, encaminharemos o pedido a ele, que é o controlador, e daremos o apoio necessário. A eliminação pode não ser possível quando o dado for necessário ao exercício regular de direitos em processo.</p>

      <Titulo id="criancas" />
      <p>O {n} é uma ferramenta profissional e não se destina a menores de 18 anos. Dados de crianças e adolescentes podem constar de publicações ou do conteúdo do escritório; nesses casos, são tratados pelo escritório no seu melhor interesse (art. 14 da LGPD), dentro da atividade profissional, e protegidos pelas mesmas medidas de segurança.</p>

      <Titulo id="alteracoes" />
      <p>Podemos atualizar esta política para refletir mudanças no serviço, nos fornecedores ou na lei. A versão em vigor fica sempre nesta página, com a data no topo. Mudanças relevantes serão avisadas com antecedência por e-mail e no app.</p>

      <Titulo id="contato" />
      <p>Encarregado de dados (DPO): {dpo}{emailDpo}. Suporte: <a href={`mailto:${SITE.email}`}>{SITE.email}</a>.</p>
      </div>
    </article>
  );
}
