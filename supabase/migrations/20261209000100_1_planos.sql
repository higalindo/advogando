-- =====================================================================
-- Cobrança (rodada de planos e teste com cartão):
--  1. Planos com nomes próprios: mesa→autonomo, sala→escritorio, andar→equipe, sede→banca.
--     O tipo public.plan_code é um enum: RENAME VALUE troca o rótulo em TODAS as colunas que o usam
--     (offices.plan, subscriptions.plan, signup_leads.plan) e nos valores padrão, sem reescrever linhas.
--     Funções com o código em texto (enforce_oab_limit) são recriadas.
--  2. Teste grátis com cartão: assinatura "trialing" com a 1ª cobrança agendada para o fim do teste,
--     dados do cartão para exibir (bandeira e final) e o id do cartão no Pagar.me (para reativar sem digitar de novo).
--  3. Avisos de fim de teste (cron de cobrança): registro para não repetir.
--  4. Textos do chat do site (chat_faq) com os nomes novos e a regra nova do teste.
-- Idempotente: pode rodar de novo. Rode ANTES de publicar o código novo (o app grava os códigos novos).
-- =====================================================================

-- ---------- 1. Códigos dos planos ----------
do $$
declare r record;
begin
  for r in select * from (values ('mesa','autonomo'), ('sala','escritorio'), ('andar','equipe'), ('sede','banca')) v(velho, novo) loop
    if exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace
                where n.nspname = 'public' and t.typname = 'plan_code' and e.enumlabel = r.velho)
       and not exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace
                where n.nspname = 'public' and t.typname = 'plan_code' and e.enumlabel = r.novo) then
      execute format('alter type public.plan_code rename value %L to %L', r.velho, r.novo);
    end if;
  end loop;
end $$;

alter table public.offices alter column plan set default 'autonomo';

-- Limite de OABs pelo plano (mesma regra de planOabLimit em src/lib/plans.ts)
create or replace function public.enforce_oab_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_plan text; v_extra int; v_limit int; v_count int;
begin
  select plan::text, extra_oabs into v_plan, v_extra from public.offices where id = new.office_id;
  v_limit := case v_plan
               when 'autonomo' then 1 when 'escritorio' then 3 when 'equipe' then 5 when 'banca' then 10
               when 'mesa' then 1 when 'sala' then 3 when 'andar' then 5 when 'sede' then 10
               else 1 end
             + case when v_plan in ('banca', 'sede') then coalesce(v_extra, 0) else 0 end;
  select count(*) into v_count from public.oabs where office_id = new.office_id and active and id <> new.id;
  if new.active and v_count >= v_limit then
    raise exception 'Limite de OABs do plano atingido (%).', v_limit using errcode = 'P0001';
  end if;
  return new;
end $$;

-- activity_log NÃO é reescrito (é auditoria): metadados antigos com 'mesa'/'sala'/'andar'/'sede'
-- são lidos pelo app com normalizePlan() (src/lib/plans.ts).

-- ---------- 2. Teste grátis com cartão ----------
alter table public.subscriptions add column if not exists trial_ends_at timestamptz;
alter table public.subscriptions add column if not exists pagarme_card_id text;
alter table public.subscriptions add column if not exists card_brand text;
alter table public.subscriptions add column if not exists card_last4 text;
comment on column public.subscriptions.trial_ends_at is
  'Fim do teste grátis desta assinatura (= start_at no Pagar.me: dia da 1ª cobrança). Nulo fora do teste.';
comment on column public.subscriptions.pagarme_card_id is
  'Cartão salvo no cliente do Pagar.me (card_...). Usado só para reativar sem digitar o cartão de novo.';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'subscriptions_card_last4_chk') then
    alter table public.subscriptions add constraint subscriptions_card_last4_chk check (card_last4 is null or card_last4 ~ '^\d{4}$');
  end if;
end $$;

-- No máximo UMA assinatura em teste por escritório (clique duplo ou duas abas não criam duas).
create unique index if not exists subscriptions_um_teste_uniq
  on public.subscriptions (office_id) where status = 'trialing';
create index if not exists subscriptions_trialing_idx on public.subscriptions (trial_ends_at) where status = 'trialing';

-- ---------- 3. Avisos de cobrança enviados (idempotência do cron) ----------
create table if not exists public.billing_notices (
  id bigserial primary key,
  office_id uuid not null references public.offices(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete cascade,
  kind text not null check (kind ~ '^[a-z0-9_]{1,40}$'),  -- trial_d2, trial_d0
  ref text not null default '',                           -- ex.: data do fim do teste
  created_at timestamptz not null default now(),
  unique (office_id, kind, ref)
);
alter table public.billing_notices enable row level security;
revoke all on public.billing_notices from anon, authenticated;
grant all on public.billing_notices to service_role;
grant usage, select on sequence public.billing_notices_id_seq to service_role;
-- Sem policy: só a service role (cron) lê e grava.

-- ---------- 4. Chat do site: nomes novos e regra do teste ----------
update public.chat_faq set answer =
  '7 dias grátis. Cadastre o cartão; a primeira cobrança é só no 8º dia e você cancela em 1 clique antes disso. Você informa seus dados e sua OAB, e em poucos minutos já vê as publicações dos últimos 30 dias resumidas.'
 where question = 'Como funciona o teste grátis?';
update public.chat_faq set answer =
  'Autônomo R$ 79,90/mês (1 OAB), Escritório R$ 199,90/mês (até 3 OABs), Equipe R$ 299,90/mês (até 5 OABs) e Banca R$ 499,90/mês (até 10 OABs, + R$ 39,90 por OAB extra). Todos com usuários ilimitados no escritório e sem fidelidade.'
 where question = 'Quanto custa?';
update public.chat_faq set answer =
  'Sim, para o teste grátis: você cadastra o cartão e a primeira cobrança é só no 8º dia. Cancele em 1 clique antes disso e nada é cobrado. Quem prefere Pix assina direto, sem teste.'
 where question = 'Preciso de cartão?';
update public.chat_faq set answer =
  'Sim. Não há fidelidade nem multa. Você cancela pelo próprio app em Escritório › Plano e mantém o acesso até o fim do período já pago.'
 where question = 'Posso cancelar quando quiser?';
-- Qualquer outra resposta ainda com os nomes antigos
update public.chat_faq set answer = replace(replace(replace(replace(answer, 'Mesa R$', 'Autônomo R$'), 'Sala R$', 'Escritório R$'), 'Andar R$', 'Equipe R$'), 'Sede R$', 'Banca R$')
 where answer ~ '(Mesa|Sala|Andar|Sede) R\$';
update public.chat_faq set answer = replace(answer, 'no Sede', 'no plano Banca') where answer like '%no Sede%';

notify pgrst, 'reload schema';
