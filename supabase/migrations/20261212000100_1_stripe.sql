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
