# Advogando

SaaS para advogados: captura as publicações do DJEN pela OAB, resume com IA, sugere o prazo com a conta explicada e organiza agenda, board, processos, clientes e financeiro.

**Stack:** Next.js 15 (App Router) · Supabase (Postgres + Auth + RLS) · Vercel (região `gru1`) · OpenRouter (IA) · Stripe (cartão de crédito; planos mensal e anual).

**Domínios:** site público em `https://advogando.io`, painel em `https://app.advogando.io` (veja [Domínios](#domínios)).

---

## Estrutura

| Caminho | O que é |
|---|---|
| `src/app/(marketing)` | Site público: home, planos, landings de SEO, blog, FAQ, calculadora de prazo, termos, privacidade |
| `src/app/comecar` | Criar conta: Google ou e-mail e senha, com aceite dos termos. Escritório, cidade, celular, OAB e plano vêm no primeiro acesso (`/app/onboarding`) |
| `src/app/entrar` | Entrar: Google ou e-mail e senha, "Esqueci a senha" e a tela de nova senha (`/entrar/nova-senha`) |
| `src/app/app` | App logado: Hoje, Publicações, Agenda, Board, Processos, Clientes, Financeiro, Escritório, Ajuda |
| `src/app/admin` | Painel da plataforma: métricas, escritórios, usuários, assinaturas, IA, captura, atividade, leads/chat, configurações (Pixel/Google Tag, modelos de IA, FAQ do chat, feriados) |
| `src/app/api` | Crons (DJEN, fila de IA, cobrança), cadastro, onboarding, chat, checkout, webhook da Stripe, exportação |
| `src/lib/prazos.ts` | Motor de prazos determinístico (CPC 219/220, Lei 11.419 art. 4º, CPP 798/798-A) |
| `src/lib/djen.ts` / `sync.ts` | Cliente da API do DJEN e sincronização |
| `supabase/migrations` | Schema, RLS, seeds (feriados 2026–2027, FAQ do chat, configurações) |
| `content/blog` | Artigos em Markdown |
| `tests/` | Testes do motor de prazos (`npm test`) |

## Rodar localmente

Requisitos: Node.js 20+ e Git.

```bash
npm install
cp .env.example .env.local   # e preencha
npm run dev                  # http://localhost:3000
npm test                     # testes do cálculo de prazos
npm run typecheck
```

> No Windows, mantenha o projeto num caminho curto (ex.: `C:\dev\advogando`) para evitar o limite de 260 caracteres.

## Supabase

1. Crie o projeto na região **São Paulo (sa-east-1)**.
2. Rode **todas** as migrações de `supabase/migrations` em ordem de nome (`supabase db push` faz isso; no SQL Editor, cole uma por vez, na ordem):
   | Ordem | Arquivo | O que faz |
   |---|---|---|
   | 1 | `20261204000001_init.sql` | Schema, RLS, funções `is_member`/`is_office_admin` |
   | 2 | `20261204000002_seed.sql` | Feriados, FAQ do chat, configurações |
   | 3 | `20261204000003_functions.sql` | `office_has_access` (aceita `past_due`), políticas de OAB e membros |
   | 4 | `20261205000001_djen.sql` | Campos da captura do DJEN |
   | 5 | `20261205000002_app.sql` | Meta interna (`offices.meta_dias`), "Buscar agora", busca de clientes (`clients.search_text`, `pg_trgm`) |
   | 6 | `20261205000003_lembretes.sql` | Lembretes de prazo (`deadline_reminders`) |
   | 7 | `20261206000001_financeiro.sql` | Financeiro: títulos, pagamentos parciais (`fin_payments`), contratos, despesas, levantamentos, acesso ao financeiro por pessoa (`can_finance`), bucket privado `fin-comprovantes` |
   | 8 | `20261206000002_equipe.sql` | Equipe: funções, permissões por pessoa, OAB ligada à pessoa, convites, `offices.settings`/`ai_settings`, lotes de importação |
   | 9 | `20261206000003_publicacoes.sql` | Publicações: categoria, descarte, prazo em dobro, conferência no tribunal com autor e hora |
   | 10 | `20261206000004_agenda.sql` | Agenda: campos do compromisso, repetição, assinatura ICS (`calendar_feeds`) |
   | 11 | `20261206000005_board.sql` | Board: etapas do prazo, etiquetas, checklist, configuração do quadro |
   | 12 | `20261206000006_processos.sql` | Processos: área, fase, valor da causa, partes, busca |
   | 13 | `20261206000007_shell.sql` | Notificações, preferências, aparelhos de push, CPF/CNPJ único por escritório, central de suporte |
   | 14 | `20261206000008_djen.sql` | DJEN e andamentos: OABs por publicação, `process_movements` (DataJud), bucket privado `certidoes` |
   | 15 | `20261206000009_correcoes.sql` | Modo leitura também no banco (políticas restritivas) e telefone de cliente só com dígitos |

   Todas são idempotentes **a partir da 3** (rodar de novo não quebra). As 2 primeiras são a base: rode uma vez só. Se uma tela der erro de coluna inexistente, falta rodar alguma migração.
   Nenhuma migração depende de objeto criado por uma posterior: onde há ligação entre áreas (ex.: dono da publicação pela OAB, que usa `publication_oabs` da `08`), a consulta é dinâmica e só vale quando a tabela existe.
   `ALTER TYPE ... ADD VALUE` (`deadline_status 'cancelado'` na `20261205000001`, `pub_status 'descartada'` na `20261206000003`) não é usado no mesmo arquivo; se o SQL Editor reclamar mesmo assim, rode o arquivo de novo.
   Tabelas de controle sem políticas (`deadline_reminders`, `reminder_digests`, `fin_reminder_log`, `fin_receipt_counters`) têm RLS ligado de propósito: só a service role (crons e gatilhos) acessa.
   Funções novas usadas pelo app (todas com `search_path` fixo): `can_finance`, `fin_resumo`/`fin_serie` (painel do financeiro), `pub_counts`/`pub_tribunais` (abas e filtros de Publicações), `process_counts` e a view `process_overview` (Processos), `profile_prefs_merge` (preferências do usuário), `reset_office_areas` (zerar dados por área), `can_see_ticket` (suporte), `oab_volume`/`djen_recheck_numeros` (captura), `ai_month_spend` (orçamento de IA, só service role).
   A `20261206000009` vale para as tabelas que já existem quando ela roda: se aplicar alguma migração de área depois dela, rode a `09` de novo.
   CPF/CNPJ único: se já houver clientes duplicados, a `07` só avisa (`notice`) e não cria o índice; resolva os duplicados e rode de novo.
3. **Auth › Providers**
   - *Email*: ligado, com **Confirm email DESLIGADO** (decisão do produto: o cadastro não exige confirmar o e-mail; o `signUp` devolve a sessão e a pessoa vai direto para `/app/onboarding`). No lugar, o formulário pede o e-mail duas vezes, e a posse do e-mail é verificada depois, sem bloquear nada (veja [Verificação do e-mail](#verificação-do-e-mail-não-bloqueante)). Não existe login por código nem link mágico (o modelo *Magic Link* não é usado).
     Em **Auth › Email Templates**, troque o link dos modelos abaixo por (funciona em qualquer aparelho, não só no navegador do pedido):
     - *Confirm signup* (só usado se o Confirm email voltar a ser ligado): `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=signup`
     - *Reset password*: `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=recovery`
     - *Invite user*: `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=invite`
     - *Change email address*: `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=email_change`
     O `{{ .RedirectTo }}` já é `https://app.advogando.io/auth/callback?next=...&via=email` (o app manda). Com o modelo padrão (`{{ .ConfirmationURL }}`) o link só funciona no mesmo navegador do pedido, e o convite chega sem código (a pessoa cai em /entrar com a dica de usar o Google ou "Esqueci a senha").
   - **Secure password change** (Auth › Providers › Email): ligado. Sem ele, uma sessão aberta troca a senha sem a atual pelo próprio cliente do Supabase.
   - **Troca de e-mail** (Senha e acesso › E-mail de acesso): com o Confirm email DESLIGADO, o Supabase troca o e-mail **na hora, sem link** para nenhum dos endereços, e o *Secure email change* não tem efeito. Quem protege a troca é o app: pede a senha atual (contas com senha), limita as tentativas, marca o novo e-mail como não verificado, envia o link de verificação ao novo endereço e um aviso de segurança ao antigo. Para que ninguém pule isso chamando a API do Supabase Auth direto com uma sessão roubada, a migração cria o gatilho `on_auth_user_email_gate`: o banco recusa a troca de e-mail feita pelo Supabase Auth sem uma autorização recente gravada pelo servidor (`troca_email_autorizada`). Para trocar um e-mail pelo painel do Supabase, autorize antes no SQL Editor (exemplo no topo da migração).
   - *Google*: crie o OAuth Client no Google Cloud e cole Client ID/Secret. URI de redirecionamento: `https://<projeto>.supabase.co/auth/v1/callback`.
4. **Auth › URL Configuration**: Site URL = `https://app.advogando.io` (o `NEXT_PUBLIC_APP_URL`); Redirect URLs = `https://app.advogando.io/auth/callback**`, `https://*-<time>.vercel.app/auth/callback**` (previews) e `http://localhost:3000/auth/callback**` (dev). Veja [Domínios](#domínios).
   **Captcha ALTCHA (padrão)**: entrar com e-mail e senha, criar conta, "Esqueci a senha" e o reenvio do link agora rodam em *server actions* (`src/app/entrar/auth-actions.ts`, `src/app/comecar/actions.ts`) que conferem o ALTCHA (prova de trabalho, código aberto, sem conta em terceiros e sem cookie; desafio em `/api/altcha/desafio`, válido por 10 min, solução de uso único guardada em `rate_limits`) e os limites por e-mail e IP (`src/lib/auth-limite.ts`) antes de chamar o Supabase pelo cliente de servidor. O Google continua no navegador. Segredo: `ALTCHA_HMAC_KEY` (32+ caracteres aleatórios); **sem ela, o segredo é derivado de `SUPABASE_SERVICE_ROLE_KEY`** (funciona, mas defina a própria para poder girar uma sem a outra). Emergência: `ALTCHA_DESLIGADO=1` aceita pedidos sem a prova (os limites continuam).
   **O ALTCHA não cobre quem chama a API do Supabase Auth direto** com a chave pública. Por isso: ligue o captcha do próprio Supabase em **Auth › Attack Protection** (Turnstile, junto com `NEXT_PUBLIC_TURNSTILE_SITE_KEY`; as server actions já repassam o token), que passa a valer também para chamadas diretas, e em **Auth › Rate Limits** baixe *Rate limit for sending emails* (ex.: 30 por hora). **Pré-requisito antes do deploy:** como os pedidos agora saem do servidor (IP da Vercel), o limite *por IP* do Supabase vale para todos juntos — **suba** os limites por IP de *sign-ups and sign-ins* e de *token verifications* para um valor que comporte o tráfego total da plataforma (os limites por IP de verdade ficam no app, em `src/lib/auth-limite.ts`). Se o Supabase responder 429 mesmo assim, os admins recebem um alerta (tipo `auth:429`).
   **Auth › Attack Protection** (camada extra, opcional): *Enable Captcha protection* com **Turnstile** e a *Secret Key* do widget de `NEXT_PUBLIC_TURNSTILE_SITE_KEY` fecha também a API direta. As telas mandam o token do Turnstile junto e a server action o repassa ao Supabase. Ligue os dois juntos (só um deles quebra o login).
   Convites de equipe: o sócio gera um link (vale 7 dias); a pessoa entra com o e-mail convidado e aceita. Ninguém é incluído num escritório sem aceitar.
5. **SMTP próprio** (Auth › SMTP): o envio padrão do Supabase tem limite baixo. Use o SMTP do Resend (`smtp.resend.com`, porta 465, usuário `resend`, senha = uma chave da API do Resend, remetente do domínio verificado). Nova senha, troca de e-mail e convite saem por ele; o app não reimplementa esses e-mails.
   Os e-mails do próprio app (boas-vindas, "confirme que este e-mail é seu" e avisos de segurança) saem pela API do Resend, com `RESEND_API_KEY` e `EMAIL_FROM` (veja abaixo). Sem a chave, o app não envia esses e-mails (só registra um aviso) e nada quebra.

### Verificação do e-mail (não bloqueante)

Como qualquer pessoa pode criar uma conta com o e-mail de outra (sem confirmação obrigatória), o app protege o dono real:
- **Rode `supabase/colar-cadastro.sql` ANTES de publicar o código e de desligar o Confirm email.** Sem ele o app não quebra, mas a proteção abaixo fica parcial (só no primeiro login pelo Google) e a troca de e-mail pela API não é barrada.
- `profiles.email_verificado_em`: marcado quando a pessoa entra pelo Google com o mesmo e-mail, confirma pelo link de verificação (`/auth/verificar-email?t=...`, assinado no servidor, 7 dias, só para o e-mail atual; abrir o link não marca nada: a página pergunta "Sim, criei esta conta" ou "Não fui eu"), salva a nova senha pelo link de "Esqueci a senha"/convite ou conclui uma troca de e-mail por link. Vazio não bloqueia nada (nem o teste grátis, que continua protegido por `trial_registry` e pelo cartão): só mostra o aviso "Confirme seu e-mail" no app, com o botão para pedir o link (só com `RESEND_API_KEY`).
- Login pelo Google com o e-mail de uma conta ainda não verificada (pré-cadastro): a senha é trocada por uma aleatória (marca `app_metadata.senha_descartada_em`, para o dono criar outra sem a "atual"), as identidades que não provam o e-mail (ex.: o Google de quem criou a conta e trocou o e-mail) e os fatores MFA são removidos (`proteger_conta_dono`), as outras sessões são encerradas, o e-mail fica verificado e o dono recebe um aviso de segurança. Se algum passo falhar, a entrada é recusada, todas as sessões caem e nada fica verificado: o próximo login refaz tudo. "Esqueci a senha" faz a mesma limpeza ao salvar a nova senha; "Não fui eu" no link de verificação descarta a senha e encerra todas as sessões.
- Se a conta tem senha é conferido no banco (`conta_tem_senha`), nunca pelo `user_metadata` (que o próprio usuário grava com a sessão).
- Boas-vindas: enviado uma vez quando o primeiro acesso termina (`profiles.boas_vindas_enviadas_em` e chave de idempotência do Resend); sem e-mail verificado, leva o link de verificação.
- Sem a migração, o app funciona: o aviso de verificação não aparece e as boas-vindas usam só a chave de idempotência.
6. Administrador da plataforma (dupla checagem proposital):
   ```sql
   update public.profiles set is_platform_admin = true where email = 'voce@dominio.com.br';
   ```
   e coloque o mesmo e-mail em `PLATFORM_ADMIN_EMAILS`.

### Segurança do banco

- RLS ligado em **todas** as tabelas; `anon` sem acesso a nada além de `site_settings` públicos, FAQ do chat e feriados.
- Usuário só enxerga dados do(s) escritório(s) de que é membro (`is_member`).
- Publicações e OABs só são inseridas pelo servidor (service role) — o navegador não consegue forjar publicação nem burlar a conferência da OAB.
- Plano, status e teste do escritório e as flags de admin/bloqueio do perfil são protegidos por trigger contra alteração pelo cliente.
- Limite de OABs por plano aplicado por trigger no banco.
- Modo leitura (teste vencido, assinatura cancelada): as ações do app recusam escrita e, desde `20261206000009_correcoes.sql`, políticas RLS restritivas com `office_has_access` também barram insert/update/delete direto pela API nas tabelas de trabalho (cadastros, publicações, prazos, agenda, board, financeiro). Assinatura, equipe, notificações, suporte e links de agenda continuam editáveis, para o escritório conseguir assinar, pedir ajuda e revogar acessos. Inadimplente (`past_due`) continua com acesso até o cron de cobrança expirar.
- A `SUPABASE_SERVICE_ROLE_KEY` só existe no servidor (`server-only`).
- Permissões por pessoa (`src/lib/permissions.ts`, tabelas `office_roles`/`member_permissions`): as ações sensíveis conferem `can(ctx, perm)` no servidor — confirmar/ajustar/descartar/dar baixa em prazo, lançar e baixar no financeiro, excluir cliente, criar/editar processo, convidar, gerenciar OAB, buscar agora, preferências e IA do escritório. Titular e sócios têm sempre todos os acessos (só o titular zera dados). O menu lateral, o "+ Novo", o Ctrl K e os atalhos escondem o Financeiro de quem não tem acesso a ele.
- Escritório ativo: quem participa de mais de um escritório troca pelo menu da conta; a escolha fica no cookie `adv_office` (sempre conferida contra `office_members`).

## Vercel

1. Importe o repositório; framework Next.js.
2. Variáveis de ambiente: todas as de `.env.example` (Production e Preview). Resumo:
   | Variável | Obrigatória | Para quê |
   |---|---|---|
   | `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SITE_NAME` | sim | Site público (`https://advogando.io`): SEO, sitemap, links públicos (URL sem barra no final) |
   | `NEXT_PUBLIC_APP_URL` | sim | Painel (`https://app.advogando.io`): links de convite e de e-mail do painel, redirecionamentos entre domínios. Vazia: tudo num domínio só |
   | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | sim | Banco e login (a service role só no servidor) |
   | `CRON_SECRET` | sim | Autoriza os crons (`Authorization: Bearer ...`) |
   | `RESEND_API_KEY`, `EMAIL_FROM` | para e-mails do app | Boas-vindas, verificação do e-mail e avisos de segurança pela API do Resend (só no servidor). `EMAIL_FROM` padrão: `Advogando <nao-responda@advogando.io>`. Sem a chave, nada é enviado e nada quebra |
   | `EMAIL_RESUMO_ATIVO`, `RESUMO_EMAIL_SEGREDO` | não | `"1"` liga o resumo da manhã por e-mail (precisa também de `RESEND_API_KEY` e da migração `20261214000200_1`). Vai para quem não tem push ativo ou escolheu "Receber o resumo da manhã por e-mail" em Avisos › Preferências; 1 por pessoa por dia, na hora do resumo. `RESUMO_EMAIL_SEGREDO` assina o link "deixar de receber" (padrão: a service role) |
   | `ALTCHA_HMAC_KEY`, `ALTCHA_DESLIGADO` | recomendada | Segredo do captcha ALTCHA de /entrar e /comecar (sem ela, derivado da service role). `ALTCHA_DESLIGADO=1` só em emergência |
   | `OPENROUTER_API_KEY`, `OPENROUTER_DEFAULT_MODEL` | sim | IA |
   | `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | sim | Cobrança (cartão) |
   | `STRIPE_API_VERSION`, `STRIPE_CARD_PREAUTH` | não | Versão fixa da API da Stripe; `"1"` liga a autorização de R$ 1,00 que valida o cartão no teste grátis |
   | `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | para push | Avisos no celular |
   | `DATAJUD_API_KEY` | para andamentos | Chave pública da API do DataJud (CNJ), usada para buscar andamentos e situação do processo por tribunal. Pegue a chave vigente na página da API Pública do DataJud; o CNJ troca a chave de tempos em tempos. Sem ela, a captura do DJEN continua normal e só os andamentos ficam de fora |
   | `INFOSIMPLES_TOKEN` | não | Conferência da OAB no CNA (pago) |
   | `PLATFORM_ADMIN_EMAILS` | sim | E-mails com acesso ao `/admin` |
   | `NEXT_PUBLIC_LEGAL_NAME`, `NEXT_PUBLIC_LEGAL_CNPJ`, `NEXT_PUBLIC_LEGAL_FORO`, `NEXT_PUBLIC_DPO_NAME`, `NEXT_PUBLIC_DPO_EMAIL` | antes de lançar | Razão social, CNPJ, foro e encarregado (DPO) nos Termos, na Privacidade e no rodapé |
   | `NEXT_PUBLIC_SITE_EMAIL` | não | E-mail de contato; usado no `VAPID_SUBJECT` quando ele não é definido |
3. **Região das funções: `gru1` (São Paulo)** — já está no `vercel.json`. A API do DJEN bloqueia IPs fora do Brasil (HTTP 403). Se mesmo assim aparecer 403 em **Admin › Captura DJEN**, rode a captura num servidor no Brasil (VM, ou proxy brasileiro) chamando `/api/cron/djen` com o `CRON_SECRET`.
4. **Crons** (`vercel.json`, horários em UTC):
   - DJEN: `0 9-23 * * 1-5` (6h–20h de Brasília, dias úteis) e `0 12 * * 0,6` (9h, sábado e domingo)
   - Rechecagem de cancelamentos no DJEN (`/api/cron/djen/recheck`): `30 1 * * *` e `30 2 * * *` (22h30 e 23h30, fora da captura; retoma de onde parou)
   - Fila de IA: a cada 15 min das 6h às 20h
   - Andamentos (DataJud, `/api/cron/andamentos`): `0 8 * * *` (5h). Precisa de `DATAJUD_API_KEY`; sem ela responde `{ skipped: true }`.
   - Cobrança: `0 11 * * *` (8h)
   - Financeiro (`/api/cron/financeiro`): `30 10 * * *` (7h30). Gera as mensalidades dos contratos mensais e manda a régua de avisos internos (sino e push) para quem cuida do financeiro; idempotente por dia (`fin_reminder_log`).
   - Lembretes de prazo (`/api/cron/lembretes`): `0 8-14 * * *` (de hora em hora, 5h às 11h) e `0 16 * * *` (13h). Às 7h saem meta interna, véspera, dia fatal e vencido sem baixa; o resumo do dia sai na hora que cada pessoa escolheu em **Avisos › Preferências** (5h a 11h, padrão 7h); às 13h, reforço do dia fatal sem baixa. Cada aviso sai no máximo uma vez por dia (`deadline_reminders`, `reminder_digests`). Para testar: `GET /api/cron/lembretes?slot=manha` ou `?slot=tarde` com o `CRON_SECRET`.
   São 10 entradas em `vercel.json`: o plano **Hobby** da Vercel não aceita tantas nem crons de hora em hora; use o plano **Pro** (ou chame as rotas por um agendador externo com o `CRON_SECRET`). A Vercel envia `Authorization: Bearer $CRON_SECRET`.
   Rotas de cron recusam chamada sem o `CRON_SECRET`.
5. Domínio próprio + HTTPS (veja [Domínios](#domínios)). Os cabeçalhos de segurança (CSP, HSTS, X-Frame-Options etc.) estão em `next.config.ts` e, com nonce, em `src/middleware.ts` (manter as duas listas iguais).

## Domínios

- **Vercel**: no mesmo projeto, adicione `advogando.io`, `www.advogando.io` e `app.advogando.io`. Defina `NEXT_PUBLIC_SITE_URL=https://advogando.io` e `NEXT_PUBLIC_APP_URL=https://app.advogando.io`.
- **Redirecionamentos** (`src/middleware.ts` + `src/lib/dominio.ts`, só com `NEXT_PUBLIC_APP_URL` definida): `www.advogando.io` → `advogando.io`; no site, `/app`, `/admin`, `/entrar`, `/comecar`, `/auth` e `/convite` vão para o mesmo caminho em `app.advogando.io` (o login e os cookies da sessão ficam lá); a raiz de `app.advogando.io` leva a `/app`. Em `localhost` e `*.vercel.app` nada muda.
- **Supabase Auth › URL Configuration**: Site URL `https://app.advogando.io`; Redirect URLs `https://app.advogando.io/**` e `https://advogando.io/**`.
- **E-mails**: contato e remetente em `@advogando.io` (ex.: `contato@advogando.io`).

## Stripe

1. Pegue as chaves em **Desenvolvedores › Chaves de API** (`sk_` e `pk_`; use as de teste no começo): `STRIPE_SECRET_KEY` e `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`.
2. **Webhook**: endpoint `https://advogando.io/api/webhooks/stripe`, eventos `invoice.paid`, `invoice.payment_failed`, `customer.subscription.deleted`, `customer.subscription.updated`, `charge.refunded`, `charge.dispute.created`. Copie o segredo de assinatura (`whsec_...`) para `STRIPE_WEBHOOK_SECRET`.
3. Opcionais: `STRIPE_API_VERSION` (fixa a versão da API) e `STRIPE_CARD_PREAUTH` (`"1"` liga a autorização de R$ 1,00 que valida o cartão no teste grátis).
4. Só cartão de crédito. Planos mensal e anual (o anual cobra 10 mensalidades por 12 meses). O número do cartão nunca passa pelo servidor do Advogando (o formulário é da Stripe).
5. **Catálogo** (produtos e preços): `node scripts/stripe-catalogo.mjs` mostra o que falta (simulação, padrão); `--aplicar` cria/atualiza. É idempotente e segue `src/lib/plans.ts`: um produto por plano (`advogando_plano_<plano>`) e `advogando_oab_extra`, com preços achados por `lookup_key` (`advogando_<plano>_<centavos>`, `advogando_<plano>_<centavos×10>_ano`, `advogando_oab_extra_3990`, `advogando_oab_extra_39900_ano`). Mudou um preço em `plans.ts`: rode de novo (o preço antigo é arquivado; assinaturas existentes continuam nele). Estorno parcial não muda a assinatura: fica registrado em **Admin › Atividade** (`billing.partial_refund`).

### Virar a Stripe para o modo real

1. **Ativar a conta** no painel da Stripe (dados da empresa, CNPJ, conta bancária para os repasses). Até a ativação, só existem as chaves de teste.
2. **Chaves live**: em **Desenvolvedores › Chaves de API**, com o seletor em modo real, copie `sk_live_...` e `pk_live_...`. Guarde só no gerenciador de senhas e na Vercel (nunca no repositório nem em `.env.example`).
3. **Catálogo no modo real** (o catálogo de teste não é copiado):
   ```bash
   STRIPE_SECRET_KEY=sk_live_... node scripts/stripe-catalogo.mjs --live            # confere o que vai criar
   STRIPE_SECRET_KEY=sk_live_... node scripts/stripe-catalogo.mjs --aplicar --live  # cria produtos e preços
   ```
   Sem `--live` o script recusa chave live. Rode de novo até aparecer "Catálogo em dia: nada a fazer".
4. **Webhook live**: em **Desenvolvedores › Webhooks** (modo real), novo endpoint `https://advogando.io/api/webhooks/stripe`, **versão da API `2026-11-18.endive`** (a mesma de `STRIPE_API_VERSION`/do código), com os 6 eventos: `invoice.paid`, `invoice.payment_failed`, `customer.subscription.deleted`, `customer.subscription.updated`, `charge.refunded`, `charge.dispute.created`. Copie o segredo `whsec_...`.
5. **Vercel** (Production): troque as 3 variáveis `STRIPE_SECRET_KEY` (`sk_live_`), `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (`pk_live_`) e `STRIPE_WEBHOOK_SECRET` (o `whsec_` do endpoint live). Preview/Development continuam com as de teste.
6. **Redeploy** da produção (a chave pública entra no build): Deployments › último de produção › Redeploy, sem cache.
7. **Painel da Stripe (modo real)**:
   - **Cobranças › Assinaturas e e-mails › Gerenciar pagamentos com falha**: ligue o **Smart Retries** (novas tentativas automáticas; ao fim, cancelar a assinatura, o que dispara `customer.subscription.deleted`).
   - **E-mails ao cliente**: ligue o recibo de pagamento bem-sucedido e o aviso de cartão recusado / a vencer (o Advogando também avisa no app).
   - **Configurações › Dados públicos da empresa**: descritor na fatura do cartão **`ADVOGANDO`** (o script também o põe nos produtos), nome público, e-mail e site de suporte.
8. **Conferir**: assinatura real de valor baixo (ou o plano mais barato com estorno em seguida) e veja no painel o evento `invoice.paid` entregue com 200; em **Admin**, o pagamento e o plano ativo.

## OpenRouter (IA)

- `OPENROUTER_API_KEY` no ambiente. Modelos e orçamento mensal em **Admin › Configurações › IA**.
- O custo de cada chamada fica em `ai_usage` (relatório em **Admin › Consumo de IA**). Ao atingir o orçamento, a IA pausa até o mês seguinte.
- A IA só sugere *quantos dias* e *que contagem*; a **data** sempre vem do motor determinístico (`src/lib/prazos.ts`). O trecho citado pela IA é descartado se não existir literalmente no texto.
- Chat do site: responde primeiro pelas respostas prontas (custo zero); IA só como reserva, com limite por conversa.

## Push no celular

```bash
npx web-push generate-vapid-keys
```
Coloque as chaves em `NEXT_PUBLIC_VAPID_PUBLIC_KEY` e `VAPID_PRIVATE_KEY`. O usuário ativa em **Avisos › Preferências** (`/app/notificacoes?aba=preferencias`; no iPhone, depois de instalar o app na tela inicial). O service worker só registra em HTTPS ou em `localhost`.

## Conferência da OAB

O CNA (OAB) não tem API pública e usa reCAPTCHA. A conferência é em camadas:
1. formato e UF;
2. **Infosimples** (opcional, pago) se `INFOSIMPLES_TOKEN` estiver definido — confirme o endpoint/produto contratado em `src/lib/oab.ts`;
3. cruzamento gratuito com o DJEN (nome do advogado nas comunicações daquela OAB);
4. sem confirmação → OAB fica “conferência pendente” e o teste segue normalmente.

## Marketing e SEO

- **Admin › Configurações › Pixel e Google Tag**: ID do Pixel do Meta, Google Tag (G-/GT-/AW-), conversão do Google Ads e código do Search Console. Carregam só após consentimento (banner LGPD + Consent Mode v2).
- Eventos: `Lead`, `CompleteRegistration`, `InitiateCheckout`, `Purchase`, `Contact`.
- `sitemap.xml`, `robots.txt` (libera GPTBot, ClaudeBot, PerplexityBot, Google-Extended etc.), `llms.txt`, RSS do blog (`/blog/feed.xml`), JSON-LD (Organization, SoftwareApplication com preços, FAQPage, BlogPosting, BreadcrumbList).
- Novos artigos: crie um `.md` em `content/blog` (veja o frontmatter dos existentes).

## Antes de lançar (checklist)

- [ ] Revisar **Termos** e **Privacidade** com advogado e preencher razão social, CNPJ, encarregado (DPO) e foro.
- [ ] Trocar a chave do OpenRouter que circulou em conversa e usar uma nova só nas variáveis da Vercel.
- [ ] Testar a captura do DJEN em produção (região `gru1`) com uma OAB real.
- [ ] Testar cartão (mensal e anual) no modo de teste da Stripe, incluindo o webhook.
- [ ] Cadastrar feriados locais/suspensões dos tribunais mais usados pelos clientes (Admin › Configurações › Feriados).
- [ ] Configurar SMTP próprio no Supabase.
- [ ] Gerar chaves VAPID para push.
