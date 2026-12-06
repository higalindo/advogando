-- =====================================================================
-- COLAR NO SUPABASE (SQL Editor) — Cobrança na Stripe e plano anual
--
-- Rode este arquivo inteiro ANTES de publicar o código novo (deploy na Vercel).
-- É idempotente: pode rodar mais de uma vez sem problema.
--
-- Parte A: igual a supabase/migrations/20261212000100_1_stripe.sql
--          (ids da Stripe, ciclo mensal/anual em subscriptions, colunas novas de payments).
-- Parte B: textos do chat do site (chat_faq) sem Pagar.me e sem Pix na assinatura,
--          com o plano anual (12 meses pelo preço de 10).
-- =====================================================================

-- ============================ PARTE A ============================
-- =====================================================================
-- Cobrança na Stripe (troca do Pagar.me), só cartão de crédito.
--  1. Ids da Stripe em subscriptions (cliente, assinatura, cartão salvo) e em payments (fatura, pagamento, cobrança).
--  2. As colunas antigas do Pagar.me ficam (histórico); o app novo não grava mais nelas.
--  3. Leitura das colunas novas de payments pelo app (payments.raw continua só no servidor).
--  4. Ciclo de cobrança (mensal ou anual) em subscriptions.
-- Idempotente: pode rodar de novo. Rode ANTES de publicar o código novo.
-- =====================================================================

alter table public.subscriptions add column if not exists stripe_customer_id text;
alter table public.subscriptions add column if not exists stripe_subscription_id text;
alter table public.subscriptions add column if not exists stripe_payment_method_id text;
create unique index if not exists subscriptions_stripe_subscription_uniq
  on public.subscriptions (stripe_subscription_id) where stripe_subscription_id is not null;
create index if not exists subscriptions_stripe_customer_idx
  on public.subscriptions (stripe_customer_id) where stripe_customer_id is not null;
comment on column public.subscriptions.stripe_customer_id is 'Cliente na Stripe (cus_...).';
comment on column public.subscriptions.stripe_subscription_id is 'Assinatura na Stripe (sub_...).';
comment on column public.subscriptions.stripe_payment_method_id is
  'Cartão salvo na Stripe (pm_...). Usado para reativar ou cobrar na hora sem digitar o cartão de novo.';

-- Ciclo de cobrança: mensal ou anual (anual = 10 mensalidades por 12 meses, cobradas de uma vez).
alter table public.subscriptions add column if not exists billing_cycle text not null default 'monthly';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'subscriptions_billing_cycle_chk') then
    alter table public.subscriptions add constraint subscriptions_billing_cycle_chk check (billing_cycle in ('monthly', 'annual'));
  end if;
end $$;
comment on column public.subscriptions.billing_cycle is
  'monthly: cobrada todo mês; annual: cobrada 1 vez por ano (10 mensalidades, 2 meses grátis). amount_cents é o valor de UMA cobrança do ciclo.';

alter table public.payments add column if not exists stripe_invoice_id text;
alter table public.payments add column if not exists stripe_payment_intent_id text;
alter table public.payments add column if not exists stripe_charge_id text;
-- Índice único SEM where: o upsert do app usa on conflict (stripe_invoice_id). Nulos não conflitam entre si.
create unique index if not exists payments_stripe_invoice_uniq on public.payments (stripe_invoice_id);
create index if not exists payments_stripe_pi_idx on public.payments (stripe_payment_intent_id) where stripe_payment_intent_id is not null;

-- O app (authenticated) lê payments sem a coluna raw: reaplica a lista de colunas com as novas.
do $$
declare v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'payments' and column_name <> 'raw';
  execute 'revoke all on public.payments from authenticated';
  execute format('grant select (%s) on public.payments to authenticated', v_cols);
end $$;

comment on table public.webhook_events is 'Eventos recebidos dos webhooks de cobrança (Stripe: evt_...; antigos: Pagar.me). Idempotência.';

-- ============================ PARTE B ============================
-- Chat do site: cobrança só no cartão (Stripe), plano mensal ou anual.
update public.chat_faq set answer =
  'Autônomo R$ 79,90/mês ou R$ 799,00/ano (1 OAB), Escritório R$ 199,90/mês ou R$ 1.999,00/ano (até 3 OABs), Equipe R$ 299,90/mês ou R$ 2.999,00/ano (até 5 OABs) e Banca R$ 499,90/mês ou R$ 4.999,00/ano (até 10 OABs, + R$ 39,90/mês ou R$ 399,00/ano por OAB extra). No anual são 12 meses pelo preço de 10. Todos com usuários ilimitados no escritório e sem fidelidade.'
 where question = 'Quanto custa?';

update public.chat_faq set answer =
  'Sim. O pagamento é só no cartão de crédito, processado pela Stripe (o número do cartão não passa por nós). No teste grátis você cadastra o cartão e a primeira cobrança é só no 8º dia. Cancele em 1 clique antes disso e nada é cobrado.'
 where question = 'Preciso de cartão?';

update public.chat_faq set answer =
  'Sim. Não há fidelidade nem multa. Você cancela pelo próprio app em Escritório › Plano e mantém o acesso até o fim do período já pago (mês ou ano).'
 where question = 'Posso cancelar quando quiser?';

-- Nova pergunta: plano anual (só insere se ainda não existir).
insert into public.chat_faq (question, keywords, answer, cta, position)
select 'Tem plano anual?',
       array['anual','ano','anuidade','12 meses','economia','economizar','meses grátis','meses gratis'],
       'Tem. No plano anual você paga 10 mensalidades e usa 12 meses: 2 meses grátis, cobrados de uma vez no cartão e renovados a cada ano. Quem já paga por mês pode trocar para o anual em Escritório › Plano: o ano é cobrado na hora e começa a contar no fim do mês já pago.',
       'pricing', 10
 where not exists (select 1 from public.chat_faq where question = 'Tem plano anual?');

-- Qualquer outra resposta que ainda cite o Pagar.me.
update public.chat_faq set answer = replace(replace(answer, 'pelo Pagar.me', 'pela Stripe'), 'Pagar.me', 'Stripe')
 where answer like '%Pagar.me%';

-- Qualquer outra resposta que ainda ofereça Pix para a assinatura.
update public.chat_faq set answer = replace(replace(answer, 'cartão de crédito ou Pix', 'cartão de crédito'), 'cartão ou Pix', 'cartão de crédito')
 where answer like '%cartão de crédito ou Pix%' or answer like '%cartão ou Pix%';
update public.chat_faq set answer = replace(answer, ' Quem prefere Pix assina direto, sem teste.', '')
 where answer like '% Quem prefere Pix assina direto, sem teste.%';

notify pgrst, 'reload schema';
