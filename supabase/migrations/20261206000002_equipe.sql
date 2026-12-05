-- =====================================================================
-- Equipe e escritório
--  - Itens 53/113: função por pessoa, funções do escritório e exceções por pessoa
--  - Item 52: OAB ligada à pessoa; prazo nasce com responsável
--  - Item 104: convite com nome, função e OAB; convites pendentes
--  - Itens 79/80: offices.ai_settings, offices.settings, profiles.prefs
--  - Item 115: lotes de importação com desfazer
--  - Item 133: começar do zero por área (só titular)
--  - Item 136: indique um colega (código, indicações e meses de crédito)
-- Idempotente. RLS ligado em tudo; nada para anon.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Membros: função e OAB da pessoa
-- ---------------------------------------------------------------------
alter table public.office_members add column if not exists function_key text;
alter table public.office_members add column if not exists oab_uf char(2);
alter table public.office_members add column if not exists oab_number text;

update public.office_members
   set function_key = case when role in ('owner','admin') then 'socio' else 'advogado' end
 where function_key is null;

comment on column public.office_members.function_key is
  'Função da pessoa: socio | advogado | estagiario | secretaria | financeiro | chave de office_roles. Nulo = padrão do papel.';

-- Ninguém muda o próprio papel/função nem move o vínculo de escritório; o titular continua titular.
create or replace function public.protect_member_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() <> 'service_role' and not public.is_platform_admin() then
    new.office_id := old.office_id;
    new.user_id := old.user_id;
    if old.role = 'owner' or new.role = 'owner' then new.role := old.role; end if;
    if old.user_id = auth.uid() then
      new.role := old.role;
      new.function_key := old.function_key;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists office_members_protect on public.office_members;
create trigger office_members_protect before update on public.office_members
  for each row execute function public.protect_member_columns();

drop policy if exists "membros: admin altera" on public.office_members;
create policy "membros: admin altera" on public.office_members for update to authenticated
  using (public.is_office_admin(office_id) or user_id = auth.uid())
  with check (public.is_office_admin(office_id) or user_id = auth.uid());

-- ---------------------------------------------------------------------
-- 2. Funções do escritório (personalizadas ou ajustes das funções padrão)
-- ---------------------------------------------------------------------
create table if not exists public.office_roles (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  key text not null,
  name text not null,
  description text,
  base_role public.member_role not null default 'member',
  perms text[] not null default '{}',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (office_id, key)
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'office_roles_key_check' and conrelid = 'public.office_roles'::regclass) then
    alter table public.office_roles add constraint office_roles_key_check check (key ~ '^[a-z0-9_-]{2,40}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'office_roles_name_check' and conrelid = 'public.office_roles'::regclass) then
    alter table public.office_roles add constraint office_roles_name_check check (char_length(name) between 2 and 60);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'office_roles_base_check' and conrelid = 'public.office_roles'::regclass) then
    alter table public.office_roles add constraint office_roles_base_check check (base_role <> 'owner');
  end if;
end $$;

-- Exceções por pessoa: allowed=true concede, allowed=false retira (sobre a função)
create table if not exists public.member_permissions (
  office_id uuid not null references public.offices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  perm text not null,
  allowed boolean not null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (office_id, user_id, perm)
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'member_permissions_perm_check' and conrelid = 'public.member_permissions'::regclass) then
    alter table public.member_permissions add constraint member_permissions_perm_check check (perm ~ '^[a-z]+\.[a-z_]+$');
  end if;
end $$;

alter table public.office_roles enable row level security;
alter table public.member_permissions enable row level security;
revoke all on public.office_roles from anon;
revoke all on public.member_permissions from anon;

drop policy if exists "funções: membros leem" on public.office_roles;
create policy "funções: membros leem" on public.office_roles for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
drop policy if exists "funções: sócios editam" on public.office_roles;
create policy "funções: sócios editam" on public.office_roles for all to authenticated
  using (public.is_office_admin(office_id)) with check (public.is_office_admin(office_id));

drop policy if exists "acessos: membros leem" on public.member_permissions;
create policy "acessos: membros leem" on public.member_permissions for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
drop policy if exists "acessos: sócios editam" on public.member_permissions;
create policy "acessos: sócios editam" on public.member_permissions for all to authenticated
  using (public.is_office_admin(office_id) and user_id <> auth.uid())
  with check (public.is_office_admin(office_id) and user_id <> auth.uid());

-- ---------------------------------------------------------------------
-- 3. OAB ligada à pessoa e responsável automático
-- ---------------------------------------------------------------------
alter table public.oabs add column if not exists owner_id uuid references auth.users(id) on delete set null;
create index if not exists oabs_owner_idx on public.oabs (owner_id) where owner_id is not null;

-- Prazo sugerido nasce com o dono da OAB que captou a publicação (se ainda for da equipe).
-- Se a OAB gravada na publicação não tem dono, tenta as outras OABs do escritório citadas nela
-- (publication_oabs, criada pela migração 20261206000008; consulta dinâmica para não quebrar sem ela).
create or replace function public.deadline_default_assignee()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_owner uuid;
begin
  if new.assigned_to is null and new.publication_id is not null then
    select o.owner_id into v_owner
      from public.publications p
      join public.oabs o on o.id = p.oab_id
      join public.office_members m on m.office_id = o.office_id and m.user_id = o.owner_id
     where p.id = new.publication_id and o.office_id = new.office_id;
    if v_owner is null and to_regclass('public.publication_oabs') is not null then
      execute 'select o.owner_id
                 from public.publication_oabs po
                 join public.oabs o on o.id = po.oab_id
                 join public.office_members m on m.office_id = o.office_id and m.user_id = o.owner_id
                where po.publication_id = $1 and o.office_id = $2
                order by o.active desc, o.created_at
                limit 1'
        into v_owner using new.publication_id, new.office_id;
    end if;
    if v_owner is not null then
      new.assigned_to := v_owner;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists deadlines_default_assignee on public.deadlines;
create trigger deadlines_default_assignee before insert on public.deadlines
  for each row execute function public.deadline_default_assignee();

-- Evento do prazo herda o responsável do prazo
create or replace function public.event_default_assignee()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_who uuid;
begin
  if new.assigned_to is null and new.deadline_id is not null then
    select d.assigned_to into v_who from public.deadlines d where d.id = new.deadline_id and d.office_id = new.office_id;
    if v_who is not null then new.assigned_to := v_who; end if;
  end if;
  return new;
end $$;

drop trigger if exists events_default_assignee on public.events;
create trigger events_default_assignee before insert on public.events
  for each row execute function public.event_default_assignee();

-- Processo sem responsável recebe o dono da OAB da publicação que chegou
create or replace function public.publication_default_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_owner uuid;
begin
  if new.oab_id is not null and new.process_id is not null then
    select o.owner_id into v_owner from public.oabs o where o.id = new.oab_id and o.office_id = new.office_id;
    if v_owner is not null and exists (
      select 1 from public.office_members m where m.office_id = new.office_id and m.user_id = v_owner
    ) then
      update public.processes set responsible_id = v_owner
       where id = new.process_id and office_id = new.office_id and responsible_id is null;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists publications_default_owner on public.publications;
create trigger publications_default_owner after insert or update of process_id on public.publications
  for each row execute function public.publication_default_owner();

-- ---------------------------------------------------------------------
-- 4. Convites: nome, função, OAB, cancelamento
-- ---------------------------------------------------------------------
alter table public.office_invites add column if not exists full_name text;
alter table public.office_invites add column if not exists function_key text;
alter table public.office_invites add column if not exists oab_uf char(2);
alter table public.office_invites add column if not exists oab_number text;
alter table public.office_invites add column if not exists revoked_at timestamptz;
alter table public.office_invites add column if not exists last_sent_at timestamptz;
create index if not exists office_invites_pending_idx on public.office_invites (office_id, created_at desc)
  where accepted_at is null and revoked_at is null;

-- ---------------------------------------------------------------------
-- 5. Configurações estruturadas
-- ---------------------------------------------------------------------
alter table public.offices add column if not exists settings jsonb not null default '{}'::jsonb;
alter table public.offices add column if not exists ai_settings jsonb not null
  default '{"resumo_publicacao": true, "resumo_processo": true}'::jsonb;
alter table public.profiles add column if not exists prefs jsonb not null default '{}'::jsonb;

comment on column public.offices.settings is
  'Preferências do escritório por bloco. avisos: { resumo_hora int 5..11 }. O Board usa a tabela board_settings.';
comment on column public.offices.ai_settings is
  'IA: { resumo_publicacao bool, resumo_processo bool }. onboarding.ai_disabled é mantido em espelho de resumo_publicacao.';
comment on column public.profiles.prefs is
  'Preferências pessoais: { densidade: conforto|compacta, atalhos: bool, tips, tour_done, passos_ocultos }.';

-- Quem já tinha desligado a IA continua desligado
update public.offices
   set ai_settings = jsonb_set(coalesce(ai_settings, '{}'::jsonb), '{resumo_publicacao}', 'false'::jsonb)
 where coalesce((onboarding->>'ai_disabled')::boolean, false)
   and coalesce((ai_settings->>'resumo_publicacao')::boolean, true);

-- ---------------------------------------------------------------------
-- 6. Importação com desfazer
-- ---------------------------------------------------------------------
create table if not exists public.import_batches (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  kind text not null check (kind in ('clientes','processos')),
  file_name text,
  total int not null default 0,
  created_count int not null default 0,
  clients_created int not null default 0,
  skipped int not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid references auth.users(id) on delete set null
);
create index if not exists import_batches_office_idx on public.import_batches (office_id, created_at desc);

alter table public.import_batches enable row level security;
revoke all on public.import_batches from anon;
drop policy if exists "importações: membros leem" on public.import_batches;
create policy "importações: membros leem" on public.import_batches for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
-- escrita só pela service role (rota /api/import e ação de desfazer)

alter table public.clients add column if not exists import_batch_id uuid references public.import_batches(id) on delete set null;
alter table public.processes add column if not exists import_batch_id uuid references public.import_batches(id) on delete set null;
create index if not exists clients_import_batch_idx on public.clients (import_batch_id) where import_batch_id is not null;
create index if not exists processes_import_batch_idx on public.processes (import_batch_id) where import_batch_id is not null;

-- ---------------------------------------------------------------------
-- 7. Auditoria: filtros por ação e pessoa
-- ---------------------------------------------------------------------
create index if not exists activity_log_office_action_idx on public.activity_log (office_id, action, created_at desc);

-- ---------------------------------------------------------------------
-- 8. Começar do zero por área (só o titular; mantém equipe, OABs, preferências e auditoria)
-- ---------------------------------------------------------------------
create or replace function public.reset_office_areas(p_office uuid, p_areas text[], p_refetch boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v jsonb := '{}'::jsonb;
  n int;
  m int;
  t text;
begin
  if not exists (
    select 1 from public.office_members om
     where om.office_id = p_office and om.user_id = auth.uid() and om.role = 'owner'
  ) then
    raise exception 'Só o titular pode apagar dados do escritório.' using errcode = '42501';
  end if;

  if 'financeiro' = any(p_areas) then
    -- títulos (as baixas vão junto) e, se existirem, contratos, despesas e levantamentos (migração 20261206000001)
    delete from public.financial_entries where office_id = p_office;
    get diagnostics n = row_count;
    foreach t in array array['fin_levantamentos', 'fin_expenses', 'fin_contracts'] loop
      if to_regclass('public.' || t) is not null then
        execute format('delete from public.%I where office_id = $1', t) using p_office;
        get diagnostics m = row_count; n := n + m;
      end if;
    end loop;
    v := v || jsonb_build_object('financeiro', n);
  end if;
  if 'tarefas' = any(p_areas) then
    delete from public.tasks where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('tarefas', n);
  end if;
  if 'agenda' = any(p_areas) then
    delete from public.events where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('agenda', n);
  end if;
  if 'prazos' = any(p_areas) then
    delete from public.deadlines where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('prazos', n);
  end if;
  if 'publicacoes' = any(p_areas) then
    delete from public.publications where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('publicacoes', n);
    if p_refetch then
      update public.oabs set first_backfill_done = false, synced_until = null where office_id = p_office;
      -- controle de "dia gigante" (migração 20261206000008), se existir
      if exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'oabs' and column_name = 'djen_stuck_day') then
        execute 'update public.oabs set djen_stuck_day = null, djen_stuck_runs = 0, djen_stuck_page = null,
                        djen_dias_pulados = ''{}''::date[] where office_id = $1' using p_office;
      end if;
    end if;
  end if;
  if 'processos' = any(p_areas) then
    delete from public.processes where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('processos', n);
  end if;
  if 'clientes' = any(p_areas) then
    delete from public.clients where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('clientes', n);
  end if;

  insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
  values (p_office, auth.uid(), 'office.reset', 'office', p_office::text, jsonb_build_object('areas', p_areas, 'apagados', v));
  return v;
end $$;

revoke all on function public.reset_office_areas(uuid, text[], boolean) from public, anon;
grant execute on function public.reset_office_areas(uuid, text[], boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 9. Indique um colega (item 136)
--   Link /comecar?parceiro=<código>. O código fica em signup_leads.utm.parceiro (já gravado pelo cadastro).
--   No 1º pagamento do escritório indicado, o webhook do Pagar.me registra a indicação e dá
--   1 mês de crédito para cada lado (offices.referral_credit_months). A cobrança consome o crédito.
-- ---------------------------------------------------------------------
alter table public.offices add column if not exists referral_code text;
alter table public.offices add column if not exists referral_credit_months int not null default 0;
create unique index if not exists offices_referral_code_uq on public.offices (referral_code) where referral_code is not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'offices_referral_code_check' and conrelid = 'public.offices'::regclass) then
    alter table public.offices add constraint offices_referral_code_check check (referral_code is null or referral_code ~ '^[A-Z0-9]{6,12}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'offices_referral_credit_check' and conrelid = 'public.offices'::regclass) then
    alter table public.offices add constraint offices_referral_credit_check check (referral_credit_months between 0 and 24);
  end if;
end $$;

comment on column public.offices.referral_credit_months is
  'Meses grátis ganhos por indicação ainda não usados. Só a service role altera; a cobrança desconta 1 por fatura.';

-- Código e créditos só mudam pelo servidor (service role) ou pelo admin da plataforma
create or replace function public.protect_office_referral()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() <> 'service_role' and not public.is_platform_admin() then
    new.referral_code := old.referral_code;
    new.referral_credit_months := old.referral_credit_months;
  end if;
  return new;
end $$;

drop trigger if exists offices_protect_referral on public.offices;
create trigger offices_protect_referral before update on public.offices
  for each row execute function public.protect_office_referral();

create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_office_id uuid not null references public.offices(id) on delete cascade,
  referred_office_id uuid not null references public.offices(id) on delete cascade,
  code text not null,
  status text not null check (status in ('liberada', 'recusada')),
  reason text,
  reward_months int not null default 1 check (reward_months between 0 and 3),
  created_at timestamptz not null default now(),
  unique (referred_office_id)
);
create index if not exists referrals_referrer_idx on public.referrals (referrer_office_id, created_at desc);

alter table public.referrals enable row level security;
revoke all on public.referrals from anon;
revoke insert, update, delete on public.referrals from authenticated;
grant select on public.referrals to authenticated;
drop policy if exists "indicações: membros leem" on public.referrals;
create policy "indicações: membros leem" on public.referrals for select to authenticated
  using (public.is_member(referrer_office_id) or public.is_member(referred_office_id) or public.is_platform_admin());
-- escrita só pela service role (webhook do Pagar.me)
