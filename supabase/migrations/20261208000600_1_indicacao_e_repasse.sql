-- =====================================================================
-- Escritório e Financeiro (rodada de paridade):
--  1. Indique um colega: aceite das regras (quem e quando) e uso automático do crédito na cobrança.
--  2. Levantamentos: repasse desfeito com registro de quando e por quem.
-- Idempotente. O app funciona sem esta migração (esconde ou cai no comportamento anterior).
-- =====================================================================

-- ---------- 1a. Aceite das regras do programa de indicação ----------
alter table public.offices add column if not exists referral_terms_accepted_at timestamptz;
alter table public.offices add column if not exists referral_terms_accepted_by uuid references auth.users(id) on delete set null;
comment on column public.offices.referral_terms_accepted_at is
  'Quando o escritório aceitou as regras do programa de indicação (o link só aparece depois). Gravado pelo servidor.';

-- Só o servidor grava o aceite (a tela chama uma server action com a service role).
create or replace function public.protect_office_referral_terms()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_end_user() then
    new.referral_terms_accepted_at := old.referral_terms_accepted_at;
    new.referral_terms_accepted_by := old.referral_terms_accepted_by;
  end if;
  return new;
end $$;
drop trigger if exists offices_protect_referral_terms on public.offices;
create trigger offices_protect_referral_terms before update on public.offices
  for each row execute function public.protect_office_referral_terms();

-- ---------- 1b. Uso do crédito de indicação (1 mês por renovação) ----------
-- Uma linha por ciclo de assinatura em que o crédito foi usado: (subscription_id, cycle_key) é único,
-- então o mesmo ciclo nunca consome dois meses. cycle_key = data (UTC, AAAA-MM-DD) do fim do período coberto.
create table if not exists public.referral_credit_uses (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  cycle_key text not null check (cycle_key ~ '^\d{4}-\d{2}-\d{2}$'),
  method text check (method in ('credit_card', 'pix')),
  old_period_end timestamptz not null,
  new_period_end timestamptz not null,
  -- Cartão: a próxima cobrança no Pagar.me é adiada em 1 mês. 'n/a' para Pix (o Pix do ciclo simplesmente não é gerado).
  pagarme_status text not null default 'n/a' check (pagarme_status in ('n/a', 'pending', 'done', 'failed')),
  pagarme_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (subscription_id, cycle_key)
);
create index if not exists referral_credit_uses_office_idx on public.referral_credit_uses (office_id, created_at desc);
create index if not exists referral_credit_uses_pending_idx on public.referral_credit_uses (pagarme_status) where pagarme_status = 'pending';

alter table public.referral_credit_uses enable row level security;
revoke all on public.referral_credit_uses from anon;
revoke insert, update, delete on public.referral_credit_uses from authenticated;
grant select on public.referral_credit_uses to authenticated;
grant all on public.referral_credit_uses to service_role;
drop policy if exists "uso de crédito: membros leem" on public.referral_credit_uses;
create policy "uso de crédito: membros leem" on public.referral_credit_uses for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
-- escrita só pela service role (cron de cobrança), pelas funções abaixo

/**
 * Consome 1 mês de crédito para o ciclo informado, numa transação só:
 *  - confere que a assinatura está ativa e que o fim do período é o do ciclo (p_cycle);
 *  - confere que o ciclo ainda não usou crédito e que o escritório tem crédito;
 *  - registra o uso, tira 1 mês do crédito, empurra o fim do período em 1 mês e grava na trilha.
 * Sem linha de retorno = nada feito (idempotente: chamar de novo no mesmo ciclo não consome outra vez).
 */
create or replace function public.consume_referral_credit(p_sub uuid, p_cycle text, p_method text)
returns table (use_id uuid, old_end timestamptz, new_end timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  s record;
  v_credit int;
  v_new timestamptz;
  v_id uuid;
begin
  if p_method not in ('credit_card', 'pix') then return; end if;
  select id, office_id, status, payment_method, current_period_end into s
    from public.subscriptions where id = p_sub for update;
  if not found or s.status <> 'active' or s.current_period_end is null or s.payment_method is distinct from p_method then return; end if;
  if to_char(s.current_period_end at time zone 'UTC', 'YYYY-MM-DD') <> p_cycle then return; end if;
  if exists (select 1 from public.referral_credit_uses u where u.subscription_id = p_sub and u.cycle_key = p_cycle) then return; end if;
  select referral_credit_months into v_credit from public.offices where id = s.office_id for update;
  if coalesce(v_credit, 0) < 1 then return; end if;

  v_new := s.current_period_end + interval '1 month';
  insert into public.referral_credit_uses (office_id, subscription_id, cycle_key, method, old_period_end, new_period_end, pagarme_status)
    values (s.office_id, p_sub, p_cycle, p_method, s.current_period_end, v_new, case when p_method = 'credit_card' then 'pending' else 'n/a' end)
    returning id into v_id;
  update public.offices set referral_credit_months = referral_credit_months - 1 where id = s.office_id;
  update public.subscriptions set current_period_end = v_new, updated_at = now() where id = p_sub;
  insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
    values (s.office_id, null, 'referral.credit_used', 'subscription', p_sub::text,
            jsonb_build_object('ciclo', p_cycle, 'novo_fim', to_char(v_new at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'), 'forma', p_method));
  return query select v_id, s.current_period_end, v_new;
end $$;
revoke all on function public.consume_referral_credit(uuid, text, text) from public, anon, authenticated;
grant execute on function public.consume_referral_credit(uuid, text, text) to service_role;

/**
 * Devolve o mês de crédito de um uso no cartão que não conseguiu adiar a cobrança no Pagar.me.
 * p_revert_period: volta o fim do período ao anterior (quando a cobrança do ciclo não foi paga).
 * Idempotente: só age sobre uso 'pending'.
 */
create or replace function public.refund_referral_credit(p_use uuid, p_reason text, p_revert_period boolean default false)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare u record;
begin
  update public.referral_credit_uses
     set pagarme_status = 'failed', pagarme_error = left(coalesce(p_reason, ''), 300), updated_at = now()
   where id = p_use and pagarme_status = 'pending'
   returning office_id, subscription_id, old_period_end, new_period_end into u;
  if not found then return false; end if;
  update public.offices set referral_credit_months = least(24, referral_credit_months + 1) where id = u.office_id;
  if p_revert_period then
    update public.subscriptions set current_period_end = u.old_period_end, updated_at = now()
     where id = u.subscription_id and current_period_end = u.new_period_end;
  end if;
  insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
    values (u.office_id, null, 'referral.credit_refunded', 'subscription', u.subscription_id::text,
            jsonb_build_object('motivo', left(coalesce(p_reason, ''), 120)));
  return true;
end $$;
revoke all on function public.refund_referral_credit(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.refund_referral_credit(uuid, text, boolean) to service_role;

comment on column public.offices.referral_credit_months is
  'Meses de crédito de indicação. A cobrança consome 1 por renovação (cron de cobrança: Pix do ciclo não é gerado; cartão tem a próxima cobrança adiada em 1 mês).';

-- ---------- 2. Repasse desfeito (levantamentos) ----------
alter table public.fin_levantamentos add column if not exists transfer_undone_at timestamptz;
alter table public.fin_levantamentos add column if not exists transfer_undone_by uuid references auth.users(id) on delete set null;
comment on column public.fin_levantamentos.transfer_undone_at is
  'Último "desfazer repasse". Com transfer_status = a_repassar, a tela mostra "Desfeito em dd/mm". O histórico completo fica em activity_log (fin.repasse.*).';
create index if not exists fin_levantamentos_desfeito_idx on public.fin_levantamentos (office_id) where transfer_undone_at is not null;

-- ---------------------------------------------------------------------------
-- "Rever as boas-vindas" (Escritório › Primeiros passos): tira a pessoa de
-- offices.onboarding.boas_vindas_ocultas num único UPDATE, sem sobrescrever o resto
-- do jsonb (outra pessoa pode estar gravando onboarding ao mesmo tempo).
-- Só a service role chama (a server action já conferiu sessão e escritório).
-- ---------------------------------------------------------------------------
create or replace function public.office_onboarding_mostrar_boas_vindas(p_office uuid, p_user uuid)
returns void
language sql security definer set search_path = '' as $$
  update public.offices o
     set onboarding = jsonb_set(
           coalesce(o.onboarding, '{}'::jsonb),
           '{boas_vindas_ocultas}',
           coalesce((select jsonb_agg(x) from jsonb_array_elements(o.onboarding->'boas_vindas_ocultas') x
                      where x <> to_jsonb(p_user::text)), '[]'::jsonb))
   where o.id = p_office
     and jsonb_typeof(o.onboarding->'boas_vindas_ocultas') = 'array';
$$;
revoke all on function public.office_onboarding_mostrar_boas_vindas(uuid, uuid) from public, anon, authenticated;
grant execute on function public.office_onboarding_mostrar_boas_vindas(uuid, uuid) to service_role;
