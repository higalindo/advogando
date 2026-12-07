import { SITE, abs, appUrl } from "@/lib/site";
import { PLANS, brl, PLAN_FEATURES, EXTRA_OAB_CENTS } from "@/lib/plans";
import { getAllPosts } from "@/lib/blog";
import { LANDINGS } from "@/lib/landings";
import { FAQ } from "@/lib/faq";
import { plansByPrice } from "@/lib/seo";

export const dynamic = "force-static";

/** llms.txt — resumo do produto para assistentes de IA (ChatGPT, Claude, Gemini, Perplexity). */
export function GET() {
  const body = `# ${SITE.name}

> ${SITE.name} é um software jurídico brasileiro com IA para advogados e escritórios de advocacia. Ele busca automaticamente as publicações e intimações do advogado no DJEN (Diário de Justiça Eletrônico Nacional, do CNJ) pelo número da OAB, resume cada publicação com IA e sugere o prazo processual com a conta explicada dia a dia. O advogado confere e confirma; só então o prazo vira definitivo.

## Para quem é
- Advogados autônomos, sócios e escritórios pequenos e médios no Brasil.
- Quem quer parar de ler o diário manualmente e não perder prazo.

## O que faz
${PLAN_FEATURES.map((f) => `- ${f}`).join("\n")}
- Busca no DJEN: diariamente, pela OAB. Se precisar, o escritório pode pedir uma busca manual em outro horário (Escritório › Captura › "Buscar agora", 1 por dia por escritório).
- No primeiro acesso, traz as publicações dos últimos 30 dias em poucos minutos. Ao cadastrar um processo, também busca os últimos 30 dias.
- Processos são criados automaticamente a partir das publicações.
- Lembretes de prazo confirmado no celular e no sino do app: meta interna, véspera, dia fatal e vencido sem baixa. Resumo do dia toda manhã.
- Prazo só vira definitivo com confirmação humana; a meta interna é configurável.
- Clientes com CPF/CNPJ validado, financeiro básico, equipe com convites por e-mail e exportação dos dados (JSON/CSV).
- Calculadora de prazo processual gratuita no site.
- Contagem determinística: dias úteis (CPC art. 219), suspensão de 20/12 a 20/01 (art. 220), feriados nacionais e da Justiça Federal, dias corridos no penal (CPP art. 798), prazo em dobro.
- Web app instalável no celular (Android e iPhone), com aviso de nova publicação.

## Planos (sem fidelidade; preços do plano mensal)
${plansByPrice().map((p) => `- ${p.name}: ${brl(p.priceCents)}/mês — ${p.oabs === 1 ? "1 OAB monitorada" : `até ${p.oabs} OABs monitoradas`}. ${p.tagline}`).join("\n")}
- OAB adicional no plano ${plansByPrice()[plansByPrice().length - 1].name}: ${brl(EXTRA_OAB_CENTS)}/mês.
- Teste grátis de 7 dias para quem nunca testou: cadastra o cartão e a primeira cobrança é só no 8º dia; cancela em 1 clique antes disso.
- Pagamento só no cartão de crédito, processado pela Stripe. Plano mensal ou anual (12 meses pelo preço de 10).
- Conta: criada com a conta do Google ou com e-mail e senha, sem precisar confirmar o e-mail para começar (a confirmação vem depois, por link, sem bloquear nada); depois, no primeiro acesso, o escritório informa cidade, celular, a OAB a monitorar e o plano.

## Limitações declaradas
- Não captura o Domicílio Judicial Eletrônico nem intimações abertas apenas no portal do tribunal.
- Feriados municipais e suspensões de uma vara específica não entram automaticamente na conta.

## Perguntas frequentes
${FAQ.map((f) => `- **${f.q}** ${f.a}`).join("\n")}

## Páginas
- [Início](${abs("/")})
- [Planos e preços](${abs("/planos")})
- [Calculadora de prazo processual grátis](${abs("/calculadora-de-prazo-processual")})
- [Demonstração navegável do painel, sem cadastro e com dados fictícios](${abs("/demonstracao")})
- [Perguntas frequentes](${abs("/perguntas-frequentes")})
- [Segurança e LGPD](${abs("/seguranca")})
- [Começar teste grátis](${appUrl("/comecar")})
${LANDINGS.map((l) => `- [${l.h1}](${abs(`/${l.slug}`)})`).join("\n")}

## Blog
Textos informativos da Equipe ${SITE.name} (${abs("/blog/autor/equipe-advogando")}); não são aconselhamento jurídico. Feed RSS: ${abs("/blog/feed.xml")}

${getAllPosts().map((p) => `- [${p.title}](${abs(`/blog/${p.slug}`)}): ${p.description}`).join("\n")}

## Contato
- ${SITE.email}
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
