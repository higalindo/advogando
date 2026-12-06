# Advogando

SaaS para advogados: captura as publicações do DJEN pela OAB, resume com IA, sugere o prazo com a conta explicada e organiza agenda, board, processos, clientes e financeiro.

**Stack:** Next.js 15 (App Router) · Supabase (Postgres + Auth + RLS) · Vercel (região `gru1`) · OpenRouter (IA) · Stripe (cartão de crédito; planos mensal e anual).

**Domínios:** site público em `https://advogando.io`, painel em `https://app.advogando.io` (veja [Domínios](#domínios)).

---

## Estrutura

| Caminho | O que é |
|---|---|
| `src/app/(marketing)` | Site público: home, planos, landings de SEO, blog, FAQ, calculadora de prazo, termos, privacidade |
| `src/app/comecar` | Cadastro em 3 passos (dados → plano + OAB → teste começou) |
| `src/app/entrar` | Login: Google, código por e-mail ou senha |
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
   - *Email*: ligado. Em **Auth › Email Templates › Magic Link**, use `{{ .Token }}` no corpo para enviar o **código de 6 dígitos** (o login usa código, não link).
   - *Google*: crie o OAuth Client no Google Cloud e cole Client ID/Secret. URI de redirecionamento: `https://<projeto>.supabase.co/auth/v1/callback`.
4. **Auth › URL Configuration**: Site URL = `https://app.advogando.io` (o `NEXT_PUBLIC_APP_URL`); Redirect URLs = `https://app.advogando.io/**` e `https://advogando.io/**` (e `http://localhost:3000/**` para dev). Veja [Domínios](#domínios).
   Convites de equipe: o sócio gera um link (vale 7 dias); a pessoa entra com o e-mail convidado e aceita. Ninguém é incluído num escritório sem aceitar.
5. **SMTP próprio** (Auth › SMTP): o envio padrão do Supabase tem limite baixo; use Resend, SES ou similar.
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
