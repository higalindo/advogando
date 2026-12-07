import type { Metadata } from "next";
import Link from "next/link";
import { SITE, legalIdentity } from "@/lib/site";
import { breadcrumbLd, pageMeta } from "@/lib/seo";
import { JsonLd } from "@/components/json-ld";
import { Breadcrumb } from "@/components/marketing/section";

export const metadata: Metadata = pageMeta({
  title: "Política de privacidade",
  description: `Como o ${SITE.name} trata dados pessoais: cadastro, conteúdo processual, chat do site, IA, pagamentos, cookies, retenção e direitos do titular (LGPD).`,
  path: "/privacidade",
});

// ATENÇÃO: revisar com advogado antes de publicar. Controlador, CNPJ e encarregado vêm de
// NEXT_PUBLIC_LEGAL_NAME, NEXT_PUBLIC_LEGAL_CNPJ, NEXT_PUBLIC_DPO_NAME e NEXT_PUBLIC_DPO_EMAIL.
export default function Privacidade() {
  const dpo = SITE.legal.dpoNome ? `${SITE.legal.dpoNome}, ` : "";
  return (
    <article className="mx-auto max-w-[calc(720px+2rem)] px-4 pt-12 sm:pt-16">
      <JsonLd data={breadcrumbLd([{ name: "Política de privacidade", path: "/privacidade" }])} />
      <Breadcrumb items={[{ href: "/", label: "Início" }, { label: "Política de privacidade" }]} />
      <p className="overline-rule mt-10 text-overline text-muted">Institucional</p>
      <h1 className="mt-5 font-display text-[2.25rem] leading-[1.04] font-semibold tracking-[-0.03em] text-ink sm:text-[3rem]">Política de privacidade</h1>
      <p className="mt-4 font-serif text-[1.1875rem] leading-[1.75rem] italic text-brand-700">Quais dados tratamos, por quê e por quanto tempo.</p>
      <dl className="mt-8 grid gap-x-6 gap-y-2 rounded-[14px] border border-line bg-sheet p-5 text-small shadow-sheet sm:grid-cols-[auto_1fr] sm:p-6">
        <dt className="text-muted">Versão</dt><dd className="mono text-ink">06/12/2026</dd>
        <dt className="text-muted">Controlador</dt><dd className="text-ink">{legalIdentity()} (dados do site e do cadastro)</dd>
        <dt className="text-muted">Encarregado (DPO)</dt><dd className="text-ink">{dpo}<a href={`mailto:${SITE.legal.dpoEmail}`} className="break-all font-medium text-brand-700 underline underline-offset-4">{SITE.legal.dpoEmail}</a></dd>
      </dl>
      <div className="prose-adv text-document mt-6 max-w-[720px]!">

      <h2>Papéis</h2>
      <p>Para os dados de cadastro, cobrança e do site, somos controladores. Para o conteúdo que o escritório guarda no app (processos, clientes, prazos e lançamentos), o escritório é o controlador e o {SITE.name} atua como operador, tratando esses dados só para prestar o serviço.</p>

      <h2>Quais dados tratamos</h2>
      <ul>
        <li><strong>Criação da conta:</strong> e-mail e senha (a senha é guardada só em forma irreversível, pelo provedor de autenticação) ou os dados da conta do Google, se você escolher essa opção; a data e a versão do aceite dos termos; e a origem da visita (parâmetros de campanha, como utm, e código de indicação).</li>
        <li><strong>Primeiro acesso ao app:</strong> seu nome, celular, se você é advogado, nome e cidade do escritório, inscrição na OAB, plano escolhido e, se você marcar, o consentimento para receber novidades, junto com um código irreversível (hash) do endereço IP, para prevenir fraude e abuso do teste.</li>
        <li><strong>Conteúdo processual:</strong> comunicações públicas do DJEN destinadas às OABs monitoradas, processos, clientes, prazos e lançamentos financeiros que o escritório cadastrar.</li>
        <li><strong>Chat do site:</strong> as mensagens que você escreve e um identificador aleatório de visitante guardado no seu navegador (localStorage). As perguntas podem ser enviadas ao provedor de IA para gerar a resposta. Não escreva dados de clientes no chat.</li>
        <li><strong>Notificações:</strong> se você permitir, o endereço técnico de notificação do seu navegador, para enviar avisos de publicação e de prazo.</li>
        <li><strong>Pagamento:</strong> processado pela Stripe, só no cartão de crédito. Para a cobrança, tratamos nome, e-mail e CPF/CNPJ do pagador, o plano e o ciclo (mensal ou anual) e o histórico de pagamentos. Os dados do cartão são digitados direto no formulário seguro da Stripe e tratados por ela; guardamos só a bandeira, o final do cartão e os identificadores da Stripe. Não armazenamos o número do cartão.</li>
        <li><strong>Uso:</strong> registros de acesso e ações no sistema (trilha de auditoria), exigidos pelo Marco Civil da Internet.</li>
        <li><strong>Medição de anúncios:</strong> cookies do Google e da Meta apenas com o seu consentimento, dado no aviso de cookies.</li>
      </ul>

      <h2>Para que usamos e com qual base legal</h2>
      <ul>
        <li>Prestar o serviço contratado e o teste grátis (execução de contrato e procedimentos preliminares).</li>
        <li>Prevenir fraude e uso indevido do teste (legítimo interesse).</li>
        <li>Guardar registros de acesso (obrigação legal).</li>
        <li>Responder no chat e ajudar no começo do uso (legítimo interesse, com opção de não usar o chat).</li>
        <li>Enviar novidades e medir campanhas (consentimento, que você pode retirar quando quiser).</li>
      </ul>

      <h2>Inteligência artificial</h2>
      <p>Para gerar resumos, o texto das publicações é enviado a provedores de IA por meio do OpenRouter, que podem processar os dados fora do Brasil. Não autorizamos o uso dos dados para treinar modelos. O sócio pode desligar a IA em Escritório › IA. As perguntas feitas no chat do site também podem ser processadas por IA.</p>

      <h2>Com quem compartilhamos</h2>
      <p>Operadores necessários ao serviço: hospedagem (Vercel), banco de dados e autenticação (Supabase), pagamentos (Stripe, Inc. e Stripe Brasil, que podem processar os dados fora do Brasil), IA (OpenRouter e os provedores de modelo acessados por ele) e e-mail transacional (Resend, que recebe o seu e-mail e o conteúdo das mensagens da conta, como boas-vindas, confirmação do e-mail, nova senha e avisos de segurança). Não vendemos dados.</p>
      <p>Também usamos:</p>
      <ul>
        <li><strong>Cloudflare Turnstile:</strong> verificação contra robôs nas telas de entrada e cadastro. A Cloudflare recebe dados técnicos do navegador e da conexão (como o endereço IP) só para confirmar que o acesso é de uma pessoa (legítimo interesse: segurança e prevenção de abuso).</li>
        <li><strong>Entrar com o Google:</strong> só se você escolher essa opção. O Google confirma a sua identidade e nos informa nome e e-mail da conta; não recebemos a sua senha do Google.</li>
        <li><strong>WhatsApp:</strong> os botões de WhatsApp do app abrem o aplicativo com uma mensagem pronta (links wa.me); a mensagem só é enviada se você confirmar no próprio WhatsApp, que a trata conforme as regras dele. Se você consentir no cadastro, nossa equipe também pode mandar novidades e ofertas por WhatsApp e e-mail; você pode pedir para parar a qualquer momento.</li>
      </ul>
      <p>Alguns desses fornecedores (como Vercel, Supabase, Cloudflare, Google, OpenRouter, Resend e WhatsApp) podem tratar dados fora do Brasil. Nesses casos, a transferência internacional segue o art. 33 da LGPD, com base em cláusulas contratuais e nas garantias oferecidas por esses fornecedores.</p>

      <h2>Segurança</h2>
      <p>Isolamento por escritório no banco de dados (Row Level Security), criptografia em trânsito (TLS) e em repouso, controle de acesso por função e registro de atividades. Veja mais em <Link href="/seguranca">Segurança e LGPD</Link>.</p>

      <h2>Retenção</h2>
      <p>Dados do app: enquanto a conta estiver ativa e por pelo menos 90 dias após o encerramento, para exportação, salvo obrigação legal de guarda. Cadastros não concluídos: pelo tempo necessário para atendimento e prevenção de fraude, e não mais que 12 meses. Conversas do chat do site: apagadas automaticamente 180 dias após a última mensagem. Registros técnicos de segurança e operação (contadores de limite de tentativas: 30 dias; avisos de pagamento recebidos da Stripe e histórico das buscas no DJEN: 90 dias) são apagados automaticamente por uma rotina diária. Registros de acesso: 6 meses, como exige o Marco Civil da Internet.</p>

      <h2>Seus direitos</h2>
      <p>Confirmação, acesso, correção, portabilidade, eliminação, informação sobre compartilhamento e revogação de consentimento, pelo e-mail <a href={`mailto:${SITE.legal.dpoEmail}`}>{SITE.legal.dpoEmail}</a>. O sócio do escritório também pode exportar os dados em Escritório › Exportar.</p>
      </div>
    </article>
  );
}
