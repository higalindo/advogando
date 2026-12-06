-- Advogando: todas as migrações em ordem. Cole no SQL Editor do Supabase e clique em Run.
-- Gerado a partir de supabase/migrations (até 20261211000300_1_auditoria_admin.sql).

-- =====================================================================
-- 20261204000001_init.sql
-- =====================================================================
-- =====================================================================
-- Advogando — schema inicial
-- Princípio: RLS ligado em TODAS as tabelas, acesso fechado por padrão.
-- O navegador (anon/authenticated) só enxerga dados do próprio escritório.
-- Escritas sensíveis (plano, status, cobrança, admin) só pela service role
-- em rotas de servidor.
-- =====================================================================

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

-- ---------- Tipos ----------
create type public.plan_code as enum ('mesa','sala','andar','sede');
create type public.office_status as enum ('trialing','active','past_due','canceled','expired');
create type public.member_role as enum ('owner','admin','member');
create type public.pub_status as enum ('nova','lida','arquivada');
create type public.ai_status as enum ('pending','processing','done','error','skipped');
create type public.deadline_status as enum ('sugerido','confirmado','cumprido','descartado');
create type public.contagem as enum ('uteis','corridos');
create type public.task_column as enum ('a_fazer','fazendo','revisao','feito');
create type public.fin_kind as enum ('receita','despesa');

-- ---------- Perfis ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  phone text,
  role_type text check (role_type in ('advogado','escritorio','nao_advogado')),
  avatar_url text,
  marketing_opt_in boolean not null default false,
  is_platform_admin boolean not null default false,
  is_blocked boolean not null default false,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- Cadastro (lead antes do login) ----------
create table public.signup_leads (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  phone text not null,
  role_type text not null,
  plan public.plan_code,
  extra_oabs int not null default 0 check (extra_oabs between 0 and 200),
  oab_uf char(2),
  oab_number text,
  oab_holder_name text,
  oab_verified boolean not null default false,
  office_name text,
  accepted_terms_at timestamptz,
  marketing_opt_in boolean not null default false,
  utm jsonb not null default '{}'::jsonb,
  ip_hash text,
  step smallint not null default 1,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.signup_leads (lower(email));

-- Impede segundo teste grátis (mesmo e-mail ou mesma OAB)
create table public.trial_registry (
  key text primary key,          -- 'email:<sha256>' ou 'oab:SP:123456'
  office_id uuid,
  created_at timestamptz not null default now()
);

-- ---------- Escritórios ----------
create table public.offices (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  city text,
  works_alone boolean not null default true,
  plan public.plan_code not null default 'mesa',
  extra_oabs int not null default 0,
  status public.office_status not null default 'trialing',
  trial_ends_at timestamptz,
  created_by uuid references auth.users(id),
  onboarding jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.office_members (
  office_id uuid not null references public.offices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.member_role not null default 'member',
  created_at timestamptz not null default now(),
  primary key (office_id, user_id)
);
create index on public.office_members (user_id);

create table public.office_invites (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  email text not null,
  role public.member_role not null default 'member',
  token_hash text not null,
  invited_by uuid references auth.users(id),
  accepted_at timestamptz,
  expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now()
);

-- ---------- OABs monitoradas ----------
create table public.oabs (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  uf char(2) not null,
  number text not null,
  holder_name text,
  verified boolean not null default false,
  verified_source text,
  active boolean not null default true,
  last_synced_at timestamptz,
  first_backfill_done boolean not null default false,
  created_at timestamptz not null default now(),
  unique (office_id, uf, number)
);
create index on public.oabs (uf, number) where active;

-- ---------- Clientes e processos ----------
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  name text not null,
  document text,
  email text,
  phone text,
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index on public.clients (office_id);

create table public.processes (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  numero text not null,                 -- só dígitos
  numero_mask text,
  tribunal text,
  classe text,
  orgao text,
  client_id uuid references public.clients(id) on delete set null,
  polo text,
  status text not null default 'ativo',
  notes text,
  responsible_id uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (office_id, numero)
);

-- ---------- Publicações (DJEN) ----------
create table public.publications (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  oab_id uuid references public.oabs(id) on delete set null,
  process_id uuid references public.processes(id) on delete set null,
  djen_id bigint,
  hash text not null,
  tribunal text,
  orgao text,
  tipo_comunicacao text,
  tipo_documento text,
  classe text,
  numero_processo text,
  numero_processo_mask text,
  data_disponibilizacao date not null,
  data_publicacao date,
  texto text,
  link text,
  destinatarios jsonb not null default '[]'::jsonb,
  advogados jsonb not null default '[]'::jsonb,
  status public.pub_status not null default 'nova',
  ai_status public.ai_status not null default 'pending',
  ai_attempts smallint not null default 0,
  ai_title text,
  ai_summary text,
  ai_ato text,
  ai_providencia text,
  ai_urgencia text check (ai_urgencia in ('alta','media','baixa')),
  ai_json jsonb,
  read_at timestamptz,
  read_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (office_id, hash)
);
create index on public.publications (office_id, data_disponibilizacao desc);
create index on public.publications (ai_status) where ai_status in ('pending','error');
create index publications_texto_trgm on public.publications using gin (texto gin_trgm_ops);

-- ---------- Prazos ----------
create table public.deadlines (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  publication_id uuid references public.publications(id) on delete cascade,
  process_id uuid references public.processes(id) on delete set null,
  title text not null,
  prazo_dias int,
  contagem public.contagem not null default 'uteis',
  em_dobro boolean not null default false,
  data_inicio date,
  data_fim date,
  meta_interna date,
  conferido_tribunal boolean not null default false,
  explanation jsonb not null default '[]'::jsonb,
  fundamento text,
  status public.deadline_status not null default 'sugerido',
  assigned_to uuid references auth.users(id),
  confirmed_by uuid references auth.users(id),
  confirmed_at timestamptz,
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.deadlines (office_id, data_fim);

-- ---------- Agenda ----------
create table public.events (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  title text not null,
  description text,
  kind text not null default 'outro' check (kind in ('prazo','audiencia','reuniao','pericia','outro')),
  starts_at timestamptz not null,
  ends_at timestamptz,
  all_day boolean not null default false,
  provisional boolean not null default false,
  deadline_id uuid references public.deadlines(id) on delete cascade,
  process_id uuid references public.processes(id) on delete set null,
  assigned_to uuid references auth.users(id),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index on public.events (office_id, starts_at);

-- ---------- Board (tarefas) ----------
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  title text not null,
  description text,
  col public.task_column not null default 'a_fazer',
  position double precision not null default 0,
  due_date date,
  priority text not null default 'normal' check (priority in ('baixa','normal','alta')),
  assigned_to uuid references auth.users(id),
  process_id uuid references public.processes(id) on delete set null,
  deadline_id uuid references public.deadlines(id) on delete set null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index on public.tasks (office_id, col, position);

-- ---------- Financeiro ----------
create table public.financial_entries (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  kind public.fin_kind not null,
  description text not null,
  category text,
  amount_cents bigint not null check (amount_cents >= 0),
  due_date date,
  paid_at date,
  client_id uuid references public.clients(id) on delete set null,
  process_id uuid references public.processes(id) on delete set null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index on public.financial_entries (office_id, due_date);

-- ---------- Assinaturas e pagamentos (Pagar.me) ----------
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  pagarme_customer_id text,
  pagarme_subscription_id text unique,
  plan public.plan_code not null,
  extra_oabs int not null default 0,
  amount_cents int not null,
  payment_method text check (payment_method in ('credit_card','pix')),
  status text not null default 'pending',
  current_period_end timestamptz,
  canceled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.subscriptions (office_id);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  office_id uuid references public.offices(id) on delete set null,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  pagarme_order_id text,
  pagarme_charge_id text unique,
  amount_cents int not null,
  method text,
  status text not null,
  pix_qr_code text,
  pix_qr_code_url text,
  pix_expires_at timestamptz,
  paid_at timestamptz,
  raw jsonb,
  created_at timestamptz not null default now()
);

create table public.webhook_events (
  id text primary key,            -- id do evento Pagar.me (idempotência)
  type text not null,
  payload jsonb not null,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- Uso de IA ----------
create table public.ai_usage (
  id bigserial primary key,
  office_id uuid references public.offices(id) on delete set null,
  user_id uuid references auth.users(id) on delete set null,
  feature text not null,              -- resumo_publicacao, chat_landing, assistente...
  model text not null,
  prompt_tokens int not null default 0,
  completion_tokens int not null default 0,
  cost_usd numeric(12,6) not null default 0,
  cached boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.ai_usage (created_at);
create index on public.ai_usage (office_id, created_at);

-- ---------- Sincronização DJEN ----------
create table public.djen_sync_runs (
  id bigserial primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  trigger text,
  oabs_checked int not null default 0,
  new_publications int not null default 0,
  errors jsonb not null default '[]'::jsonb
);

-- ---------- Notificações e atividade ----------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  office_id uuid references public.offices(id) on delete cascade,
  title text not null,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.notifications (user_id, created_at desc);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

create table public.activity_log (
  id bigserial primary key,
  office_id uuid references public.offices(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity text,
  entity_id text,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index on public.activity_log (office_id, created_at desc);
create index on public.activity_log (user_id, created_at desc);

-- ---------- Configurações do site (admin) ----------
create table public.site_settings (
  key text primary key,
  value jsonb not null,
  is_public boolean not null default false,   -- só chaves públicas (ex.: ids de pixel) são lidas pelo site
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

-- ---------- Chat da landing ----------
create table public.chat_faq (
  id uuid primary key default gen_random_uuid(),
  question text not null,
  keywords text[] not null default '{}',
  answer text not null,
  cta text,            -- 'trial' | 'pricing' | null
  position int not null default 0,
  active boolean not null default true,
  hits int not null default 0
);

create table public.chat_sessions (
  id uuid primary key default gen_random_uuid(),
  visitor_id text not null,
  messages jsonb not null default '[]'::jsonb,
  ai_calls int not null default 0,
  converted boolean not null default false,
  utm jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- Feriados / suspensões de prazo ----------
create table public.holidays (
  day date not null,
  scope text not null default 'NACIONAL',   -- 'NACIONAL' ou sigla do tribunal (TJSP, TRT2...)
  name text not null,
  kind text not null default 'feriado' check (kind in ('feriado','suspensao','ponto_facultativo')),
  primary key (day, scope)
);

-- ---------- Rate limit simples (para rotas públicas) ----------
create table public.rate_limits (
  bucket text primary key,
  count int not null,
  window_start timestamptz not null
);

-- =====================================================================
-- Funções auxiliares (SECURITY DEFINER com search_path fixo)
-- =====================================================================
create or replace function public.is_member(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.office_members m where m.office_id = o and m.user_id = auth.uid());
$$;

create or replace function public.is_office_admin(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.office_members m
                 where m.office_id = o and m.user_id = auth.uid() and m.role in ('owner','admin'));
$$;

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_platform_admin and not p.is_blocked from public.profiles p where p.id = auth.uid()), false);
$$;

-- Escritório "tem acesso" se em teste válido ou assinatura ativa
create or replace function public.office_has_access(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.offices f where f.id = o and (
    f.status = 'active' or (f.status = 'trialing' and f.trial_ends_at > now())
  ));
$$;

-- Rate limit atômico: retorna true se permitido
create or replace function public.hit_rate_limit(p_bucket text, p_max int, p_window_seconds int)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_count int;
begin
  insert into public.rate_limits as r (bucket, count, window_start)
  values (p_bucket, 1, now())
  on conflict (bucket) do update set
    count = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.count + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning count into v_count;
  return v_count <= p_max;
end $$;

-- Cria perfil ao criar usuário no Auth
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Impede que o usuário se promova a admin / se desbloqueie
create or replace function public.protect_profile_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() <> 'service_role' and not public.is_platform_admin() then
    new.is_platform_admin := old.is_platform_admin;
    new.is_blocked := old.is_blocked;
    new.email := old.email;
  end if;
  return new;
end $$;
create trigger profiles_protect before update on public.profiles
  for each row execute function public.protect_profile_columns();

-- Impede alteração de plano/status pelo cliente
create or replace function public.protect_office_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() <> 'service_role' and not public.is_platform_admin() then
    new.plan := old.plan; new.extra_oabs := old.extra_oabs; new.status := old.status;
    new.trial_ends_at := old.trial_ends_at; new.created_by := old.created_by;
  end if;
  return new;
end $$;
create trigger offices_protect before update on public.offices
  for each row execute function public.protect_office_columns();

-- Limite de OABs pelo plano
create or replace function public.enforce_oab_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_plan public.plan_code; v_extra int; v_limit int; v_count int;
begin
  select plan, extra_oabs into v_plan, v_extra from public.offices where id = new.office_id;
  v_limit := case v_plan when 'mesa' then 1 when 'sala' then 3 when 'andar' then 5 when 'sede' then 10 end
             + case when v_plan = 'sede' then v_extra else 0 end;
  select count(*) into v_count from public.oabs where office_id = new.office_id and active and id <> new.id;
  if new.active and v_count >= v_limit then
    raise exception 'Limite de OABs do plano atingido (%).', v_limit using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger oabs_limit before insert or update on public.oabs
  for each row execute function public.enforce_oab_limit();

-- =====================================================================
-- RLS
-- =====================================================================
alter table public.profiles enable row level security;
alter table public.signup_leads enable row level security;
alter table public.trial_registry enable row level security;
alter table public.offices enable row level security;
alter table public.office_members enable row level security;
alter table public.office_invites enable row level security;
alter table public.oabs enable row level security;
alter table public.clients enable row level security;
alter table public.processes enable row level security;
alter table public.publications enable row level security;
alter table public.deadlines enable row level security;
alter table public.events enable row level security;
alter table public.tasks enable row level security;
alter table public.financial_entries enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payments enable row level security;
alter table public.webhook_events enable row level security;
alter table public.ai_usage enable row level security;
alter table public.djen_sync_runs enable row level security;
alter table public.notifications enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.activity_log enable row level security;
alter table public.site_settings enable row level security;
alter table public.chat_faq enable row level security;
alter table public.chat_sessions enable row level security;
alter table public.holidays enable row level security;
alter table public.rate_limits enable row level security;

-- Nada para "anon" além do estritamente público
revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon;
grant execute on function public.is_member(uuid), public.is_office_admin(uuid),
  public.is_platform_admin(), public.office_has_access(uuid) to authenticated;
revoke execute on function public.hit_rate_limit(text,int,int) from authenticated;

-- Perfis
create policy "perfil: ler o próprio" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_platform_admin()
         or exists (select 1 from public.office_members a join public.office_members b on a.office_id = b.office_id
                    where a.user_id = auth.uid() and b.user_id = profiles.id));
create policy "perfil: editar o próprio" on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_platform_admin()) with check (id = auth.uid() or public.is_platform_admin());

-- Escritórios
create policy "escritório: membros leem" on public.offices for select to authenticated
  using (public.is_member(id) or public.is_platform_admin());
create policy "escritório: admins editam" on public.offices for update to authenticated
  using (public.is_office_admin(id) or public.is_platform_admin())
  with check (public.is_office_admin(id) or public.is_platform_admin());

create policy "membros: ver equipe" on public.office_members for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
create policy "membros: admin remove" on public.office_members for delete to authenticated
  using (public.is_office_admin(office_id) and user_id <> auth.uid());

create policy "convites: admins" on public.office_invites for all to authenticated
  using (public.is_office_admin(office_id)) with check (public.is_office_admin(office_id));

-- Tabelas do escritório: membros fazem CRUD, admin da plataforma lê
do $$
declare t text;
begin
  foreach t in array array['oabs','clients','processes','publications','deadlines','events','tasks','financial_entries'] loop
    execute format('create policy "%1$s: membros leem" on public.%1$I for select to authenticated using (public.is_member(office_id) or public.is_platform_admin());', t);
    execute format('create policy "%1$s: membros inserem" on public.%1$I for insert to authenticated with check (public.is_member(office_id) and public.office_has_access(office_id));', t);
    execute format('create policy "%1$s: membros editam" on public.%1$I for update to authenticated using (public.is_member(office_id)) with check (public.is_member(office_id));', t);
    execute format('create policy "%1$s: membros excluem" on public.%1$I for delete to authenticated using (public.is_member(office_id));', t);
  end loop;
end $$;

-- OABs: inserir só pelo servidor (validação na OAB); cliente pode desativar
drop policy "oabs: membros inserem" on public.oabs;
-- Publicações chegam só pelo robô do DJEN
drop policy "publications: membros inserem" on public.publications;
drop policy "publications: membros excluem" on public.publications;

-- Cobrança: membros só leem
create policy "assinaturas: membros leem" on public.subscriptions for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
create policy "pagamentos: membros leem" on public.payments for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());

-- Uso de IA: admins do escritório e da plataforma
create policy "ia: leitura" on public.ai_usage for select to authenticated
  using (public.is_office_admin(office_id) or public.is_platform_admin());

create policy "sync: admin plataforma" on public.djen_sync_runs for select to authenticated
  using (public.is_platform_admin());

-- Notificações
create policy "notificações: dono" on public.notifications for select to authenticated using (user_id = auth.uid());
create policy "notificações: marcar lida" on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "push: dono" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "atividade: leitura" on public.activity_log for select to authenticated
  using (public.is_office_admin(office_id) or public.is_platform_admin());

-- Configurações: públicas legíveis por todos, escrita só admin da plataforma
grant select on public.site_settings to anon;
create policy "config: públicas" on public.site_settings for select to anon, authenticated
  using (is_public or public.is_platform_admin());
create policy "config: admin escreve" on public.site_settings for all to authenticated
  using (public.is_platform_admin()) with check (public.is_platform_admin());

grant select on public.chat_faq to anon;
create policy "faq: leitura pública" on public.chat_faq for select to anon, authenticated using (active or public.is_platform_admin());
create policy "faq: admin escreve" on public.chat_faq for all to authenticated
  using (public.is_platform_admin()) with check (public.is_platform_admin());

grant select on public.holidays to anon;
create policy "feriados: leitura pública" on public.holidays for select to anon, authenticated using (true);
create policy "feriados: admin escreve" on public.holidays for all to authenticated
  using (public.is_platform_admin()) with check (public.is_platform_admin());

-- Admin da plataforma lê leads, sessões de chat e assinaturas
create policy "leads: admin" on public.signup_leads for select to authenticated using (public.is_platform_admin());
create policy "chat: admin" on public.chat_sessions for select to authenticated using (public.is_platform_admin());
create policy "webhooks: admin" on public.webhook_events for select to authenticated using (public.is_platform_admin());
-- trial_registry e rate_limits: sem policy => ninguém acessa pelo cliente (só service role)

-- =====================================================================
-- Visões para o painel admin (executadas pela service role no servidor)
-- =====================================================================
create or replace view public.admin_office_overview with (security_invoker = true) as
select f.id, f.name, f.city, f.plan, f.extra_oabs, f.status, f.trial_ends_at, f.created_at,
  (select count(*) from public.office_members m where m.office_id = f.id) as members,
  (select count(*) from public.oabs o where o.office_id = f.id and o.active) as oabs,
  (select count(*) from public.publications p where p.office_id = f.id) as publications,
  (select count(*) from public.processes p where p.office_id = f.id) as processes,
  (select count(*) from public.clients c where c.office_id = f.id) as clients,
  (select count(*) from public.deadlines d where d.office_id = f.id) as deadlines,
  (select coalesce(sum(cost_usd),0) from public.ai_usage a where a.office_id = f.id and a.created_at >= date_trunc('month', now())) as ai_cost_month,
  (select count(*) from public.ai_usage a where a.office_id = f.id and a.created_at >= date_trunc('month', now())) as ai_calls_month,
  (select max(created_at) from public.activity_log l where l.office_id = f.id) as last_activity
from public.offices f;
-- A visão só é lida pela service role no painel admin
revoke all on public.admin_office_overview from anon, authenticated;


-- =====================================================================
-- 20261204000002_seed.sql
-- =====================================================================
-- Configurações iniciais (ids de rastreamento ficam vazios até o admin preencher)
insert into public.site_settings (key, value, is_public) values
  ('tracking', '{"meta_pixel_id":"","google_tag_id":"","google_ads_conversion":"","gsc_verification":""}', true),
  ('ai', '{"model_summary":"anthropic/claude-haiku-5.5","model_chat":"anthropic/claude-haiku-5.5","monthly_budget_usd":200,"chat_ai_enabled":true,"chat_max_ai_calls_per_session":6}', false),
  ('djen', '{"enabled":true,"backfill_days":30,"max_pages_per_oab":10}', false)
on conflict (key) do nothing;

-- Feriados 2026–2027.
-- Princípio CONSERVADOR: na dúvida, o dia CONTA (data fatal mais cedo nunca faz perder prazo).
-- NACIONAL = vale para todos os tribunais. JF = só Justiça Federal e tribunais superiores da União
-- (Lei 5.010/66, art. 62). Quarta de Cinzas não entra (há expediente a partir do meio-dia).
-- Feriados estaduais/municipais e portarias de cada tribunal: cadastrar no admin (escopo = sigla, ex.: TJSP).
insert into public.holidays (day, scope, name) values
  ('2026-01-01','NACIONAL','Confraternização Universal (Lei 662/1949)'),
  ('2026-02-16','NACIONAL','Carnaval (sem expediente forense)'),
  ('2026-02-17','NACIONAL','Carnaval (sem expediente forense)'),
  ('2026-04-01','JF','Semana Santa (Lei 5.010/66, art. 62)'),
  ('2026-04-02','JF','Semana Santa (Lei 5.010/66, art. 62)'),
  ('2026-04-03','NACIONAL','Sexta-feira da Paixão'),
  ('2026-04-21','NACIONAL','Tiradentes (Lei 662/1949)'),
  ('2026-05-01','NACIONAL','Dia do Trabalho (Lei 662/1949)'),
  ('2026-06-04','NACIONAL','Corpus Christi (sem expediente forense)'),
  ('2026-08-11','JF','Dia do Advogado / cursos jurídicos (Lei 5.010/66)'),
  ('2026-09-07','NACIONAL','Independência (Lei 662/1949)'),
  ('2026-10-12','NACIONAL','Nossa Senhora Aparecida (Lei 6.802/1980)'),
  ('2026-11-01','JF','Todos os Santos (Lei 5.010/66)'),
  ('2026-11-02','NACIONAL','Finados (Lei 662/1949)'),
  ('2026-11-15','NACIONAL','Proclamação da República (Lei 662/1949)'),
  ('2026-11-20','NACIONAL','Zumbi e Consciência Negra (Lei 14.759/2023)'),
  ('2026-12-08','JF','Dia da Justiça (Lei 5.010/66)'),
  ('2026-12-25','NACIONAL','Natal (Lei 662/1949)'),
  ('2027-01-01','NACIONAL','Confraternização Universal (Lei 662/1949)'),
  ('2027-02-08','NACIONAL','Carnaval (sem expediente forense)'),
  ('2027-02-09','NACIONAL','Carnaval (sem expediente forense)'),
  ('2027-03-24','JF','Semana Santa (Lei 5.010/66, art. 62)'),
  ('2027-03-25','JF','Semana Santa (Lei 5.010/66, art. 62)'),
  ('2027-03-26','NACIONAL','Sexta-feira da Paixão'),
  ('2027-04-21','NACIONAL','Tiradentes (Lei 662/1949)'),
  ('2027-05-01','NACIONAL','Dia do Trabalho (Lei 662/1949)'),
  ('2027-05-27','NACIONAL','Corpus Christi (sem expediente forense)'),
  ('2027-08-11','JF','Dia do Advogado / cursos jurídicos (Lei 5.010/66)'),
  ('2027-09-07','NACIONAL','Independência (Lei 662/1949)'),
  ('2027-10-12','NACIONAL','Nossa Senhora Aparecida (Lei 6.802/1980)'),
  ('2027-11-01','JF','Todos os Santos (Lei 5.010/66)'),
  ('2027-11-02','NACIONAL','Finados (Lei 662/1949)'),
  ('2027-11-15','NACIONAL','Proclamação da República (Lei 662/1949)'),
  ('2027-11-20','NACIONAL','Zumbi e Consciência Negra (Lei 14.759/2023)'),
  ('2027-12-08','JF','Dia da Justiça (Lei 5.010/66)'),
  ('2027-12-25','NACIONAL','Natal (Lei 662/1949)')
on conflict do nothing;

-- Respostas prontas do chat da landing (respondidas sem gastar IA)
insert into public.chat_faq (question, keywords, answer, cta, position) values
 ('Como funciona o teste grátis?', array['teste','gratis','grátis','trial','experimentar','testar'],
  'São 7 dias grátis, sem cartão. Você informa seus dados e sua OAB, e em poucos minutos já vê as publicações dos últimos 30 dias resumidas. No fim do teste você escolhe se quer assinar.', 'trial', 1),
 ('Quanto custa?', array['preço','preco','valor','custa','plano','planos','mensalidade','quanto'],
  'Mesa R$ 79,90/mês (1 OAB), Sala R$ 199,90/mês (até 3 OABs), Andar R$ 299,90/mês (até 5 OABs) e Sede R$ 499,90/mês (até 10 OABs, + R$ 39,90 por OAB extra). Todos com usuários ilimitados no escritório e sem fidelidade.', 'pricing', 2),
 ('De onde vêm as publicações?', array['djen','diario','diário','onde','fonte','tribunal','tribunais','publicação','publicacoes','intimação','intimacao'],
  'Buscamos direto no DJEN (Diário de Justiça Eletrônico Nacional), do CNJ, que reúne as comunicações de todos os tribunais do país. A busca é feita pelo número da sua OAB, de hora em hora nos dias úteis.', 'trial', 3),
 ('O prazo calculado é confiável?', array['prazo','calculo','cálculo','confiavel','confiável','erro','contagem'],
  'O Advogando sugere o prazo e mostra a conta passo a passo: data de disponibilização, data da publicação, início da contagem, dias úteis, feriados e suspensões considerados. Nada vira definitivo sem você conferir e confirmar.', 'trial', 4),
 ('Preciso de cartão?', array['cartao','cartão','credito','crédito','pix','pagamento','pagar','boleto'],
  'Para testar, não. Depois do teste, você assina com cartão de crédito ou Pix. Pode cancelar quando quiser, sem multa.', 'trial', 5),
 ('Posso cancelar quando quiser?', array['cancelar','cancelamento','fidelidade','multa','contrato'],
  'Sim. Não há fidelidade nem multa. Você cancela pelo próprio app em Escritório › Assinatura.', 'pricing', 6),
 ('Funciona no celular?', array['celular','app','aplicativo','android','iphone','ios','mobile'],
  'Funciona. O Advogando é um web app: abra no navegador do celular e toque em "Adicionar à tela inicial". Você recebe aviso quando sai publicação nova.', 'trial', 7),
 ('Meus dados estão seguros?', array['seguro','segurança','seguranca','lgpd','dados','privacidade','sigilo'],
  'Sim. Os dados ficam em banco com isolamento por escritório (cada escritório só enxerga o que é seu), conexões criptografadas e tratamento conforme a LGPD.', null, 8),
 ('Atende escritório com equipe?', array['equipe','escritorio','escritório','sócios','socios','colaboradores','usuarios','usuários'],
  'Sim. Você convida a equipe sem custo por usuário, distribui prazos, acompanha a carga de cada pessoa no Board e vê tudo na Agenda do escritório.', 'pricing', 9)
on conflict do nothing;


-- =====================================================================
-- 20261204000003_functions.sql
-- =====================================================================
-- FK extra para o PostgREST conseguir juntar membros ↔ perfis (o perfil é criado pelo trigger de auth.users antes de qualquer vínculo)
-- Idempotente: só cria se ainda não existir.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'office_members_profile_fk' and conrelid = 'public.office_members'::regclass) then
    alter table public.office_members
      add constraint office_members_profile_fk foreign key (user_id) references public.profiles(id) on delete cascade;
  end if;
end $$;

-- Inadimplente (past_due) mantém o uso por até 15 dias (o cron de cobrança expira depois) — igual ao código (officeHasAccess)
create or replace function public.office_has_access(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.offices f where f.id = o and (
    f.status in ('active','past_due') or (f.status = 'trialing' and f.trial_ends_at > now())
  ));
$$;

-- Ativar/pausar OAB é decisão de sócio (antes qualquer membro conseguia via API pública)
drop policy if exists "oabs: membros editam" on public.oabs;
drop policy if exists "oabs: membros excluem" on public.oabs;
drop policy if exists "oabs: sócios editam" on public.oabs;
drop policy if exists "oabs: sócios excluem" on public.oabs;
create policy "oabs: sócios editam" on public.oabs for update to authenticated
  using (public.is_office_admin(office_id)) with check (public.is_office_admin(office_id));
create policy "oabs: sócios excluem" on public.oabs for delete to authenticated
  using (public.is_office_admin(office_id));

-- Sócio não pode remover o titular
drop policy if exists "membros: admin remove" on public.office_members;
create policy "membros: admin remove" on public.office_members for delete to authenticated
  using (public.is_office_admin(office_id) and user_id <> auth.uid() and role <> 'owner');

-- Convites: aceite é feito no servidor (service role) após conferir token e e-mail
create index if not exists office_invites_token_idx on public.office_invites (token_hash);

-- Soma do custo de IA no mês corrente (o PostgREST limita SELECT a 1000 linhas; a soma precisa ser no banco)
create or replace function public.ai_month_spend()
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(cost_usd), 0) from public.ai_usage where created_at >= date_trunc('month', now() at time zone 'utc');
$$;
revoke all on function public.ai_month_spend() from public, anon, authenticated;
grant execute on function public.ai_month_spend() to service_role;


-- =====================================================================
-- 20261205000001_djen.sql
-- =====================================================================
-- =====================================================================
-- DJEN: cancelamentos, meio (Diário/Editais), metadados extras e estado da captura por OAB.
-- Idempotente. Não cria tabelas novas: as políticas RLS existentes continuam valendo.
-- =====================================================================

-- ---------- Publicações ----------
alter table public.publications add column if not exists ativo boolean not null default true;
alter table public.publications add column if not exists djen_status text;
alter table public.publications add column if not exists motivo_cancelamento text;
alter table public.publications add column if not exists data_cancelamento timestamptz;
alter table public.publications add column if not exists meio text;              -- 'D' Diário | 'E' Plataforma de Editais
alter table public.publications add column if not exists meio_completo text;
alter table public.publications add column if not exists id_orgao bigint;
alter table public.publications add column if not exists codigo_classe text;
alter table public.publications add column if not exists numero_comunicacao text;

create index if not exists publications_office_numero_idx
  on public.publications (office_id, numero_processo);
create index if not exists publications_canceladas_idx
  on public.publications (office_id) where not ativo;
-- Linhas gravadas antes desta versão (texto mal limpo) têm meio nulo: ver limparTextosAntigos() em src/lib/sync.ts
create index if not exists publications_meio_null_idx
  on public.publications (created_at) where meio is null;

-- ---------- OABs: estado da captura ----------
alter table public.oabs add column if not exists synced_until date;            -- último dia do DJEN totalmente conferido
alter table public.oabs add column if not exists last_sync_trigger text;       -- cron | manual | admin | onboarding
alter table public.oabs add column if not exists last_sync_error text;
alter table public.oabs add column if not exists last_sync_ok_at timestamptz;

-- ---------- Prazos: status 'cancelado' (comunicação cancelada no DJEN) ----------
alter type public.deadline_status add value if not exists 'cancelado';


-- =====================================================================
-- 20261205000002_app.sql
-- =====================================================================
-- =====================================================================
-- App: meta interna por escritório, marca de busca manual e busca de clientes
-- Idempotente. RLS das tabelas continua o mesmo (is_member / is_office_admin).
-- =====================================================================

-- ---------- Item 13: meta interna configurável (dias úteis antes do fatal; 0 = sem meta) ----------
alter table public.offices
  add column if not exists meta_dias smallint not null default 2;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'offices_meta_dias_check' and conrelid = 'public.offices'::regclass) then
    alter table public.offices add constraint offices_meta_dias_check check (meta_dias between 0 and 10);
  end if;
end $$;

comment on column public.offices.meta_dias is 'Meta interna: quantos dias úteis antes do vencimento (0 a 10; 0 = meta no próprio dia fatal).';

-- ---------- Item 15: marca da última busca manual ("Buscar agora") ----------
alter table public.oabs
  add column if not exists last_manual_sync_at timestamptz;

-- ---------- Item 24: busca de clientes por nome sem acento, CPF/CNPJ e telefone parciais ----------
-- unaccent() é STABLE e não pode ser usado em coluna gerada; usamos translate(), que é IMMUTABLE.
-- A mesma regra existe no código em normalizeBusca() (src/lib/doc.ts).
-- pg_trgm: no Supabase as extensões ficam no schema "extensions". Se o init já instalou em "public",
-- este comando não faz nada (if not exists) e o índice abaixo usa o schema onde ela estiver.
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

create or replace function public.norm_busca(t text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select lower(translate(coalesce(t, ''),
    'ÁÀÂÃÄÅáàâãäåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñÝýÿ',
    'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNnYyy'));
$$;
revoke all on function public.norm_busca(text) from public, anon;
grant execute on function public.norm_busca(text) to authenticated, service_role;

alter table public.clients
  add column if not exists search_text text generated always as (
    public.norm_busca(name)
    || ' ' || lower(regexp_replace(coalesce(document, ''), '[^0-9A-Za-z]', '', 'g'))
    || ' ' || regexp_replace(coalesce(phone, ''), '\D', '', 'g')
    || ' ' || lower(coalesce(email, ''))
  ) stored;

-- Opclass qualificado com o schema real da extensão (o search_path da migração pode não incluir "extensions").
do $$
declare s text;
begin
  select n.nspname into s from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm';
  if s is null then raise exception 'pg_trgm não está instalada'; end if;
  if not exists (select 1 from pg_class where relname = 'clients_search_trgm' and relnamespace = 'public'::regnamespace) then
    execute format('create index clients_search_trgm on public.clients using gin (search_text %I.gin_trgm_ops)', s);
  end if;
end $$;
create index if not exists clients_office_name_idx on public.clients (office_id, name);

-- Apoio a "excluir cliente" (contagem de vínculos) e filtros por cliente
create index if not exists processes_client_idx on public.processes (client_id) where client_id is not null;
create index if not exists financial_entries_client_idx on public.financial_entries (client_id) where client_id is not null;

-- Apoio a "apagar eventos do prazo descartado" e reabrir prazo pela tarefa
create index if not exists events_deadline_idx on public.events (deadline_id) where deadline_id is not null;
create index if not exists tasks_deadline_idx on public.tasks (deadline_id) where deadline_id is not null;


-- =====================================================================
-- 20261205000003_lembretes.sql
-- =====================================================================
-- =====================================================================
-- Lembretes ativos de prazo (cron /api/cron/lembretes)
--  - deadline_reminders: registro de cada aviso enviado (idempotência por dia)
--  - reminder_digests:   registro do resumo matinal por usuário e escritório
--  - profiles.reminders_enabled: preferência mínima do usuário
-- Tabelas de controle: RLS ligado e SEM políticas => só a service role acessa.
-- =====================================================================

alter table public.profiles
  add column if not exists reminders_enabled boolean not null default true;

comment on column public.profiles.reminders_enabled is
  'Lembretes de prazo e resumo matinal. Desligado: não recebe resumo, meta interna nem véspera; dia fatal e vencido sem baixa continuam chegando.';

create table if not exists public.deadline_reminders (
  deadline_id uuid not null references public.deadlines(id) on delete cascade,
  kind text not null check (kind in ('meta','vespera','fatal','fatal_tarde','vencido')),
  sent_on date not null,
  created_at timestamptz not null default now(),
  primary key (deadline_id, kind, sent_on)
);
create index if not exists deadline_reminders_sent_on_idx on public.deadline_reminders (sent_on);

create table if not exists public.reminder_digests (
  user_id uuid not null references auth.users(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete cascade,
  sent_on date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, office_id, sent_on)
);

alter table public.deadline_reminders enable row level security;
alter table public.reminder_digests enable row level security;

revoke all on public.deadline_reminders from anon, authenticated;
revoke all on public.reminder_digests from anon, authenticated;
grant all on public.deadline_reminders to service_role;
grant all on public.reminder_digests to service_role;

-- Apoio às consultas do cron (prazos confirmados em aberto por data)
create index if not exists deadlines_open_fim_idx on public.deadlines (data_fim)
  where status = 'confirmado' and done_at is null;
create index if not exists deadlines_open_meta_idx on public.deadlines (meta_interna)
  where status = 'confirmado' and done_at is null;


-- =====================================================================
-- 20261206000001_financeiro.sql
-- =====================================================================
-- =====================================================================
-- Financeiro completo
--  54  títulos com situação, pagamentos parciais, forma de pagamento e desfazer
--  55  resumo no banco (fin_resumo / fin_serie) e índices para filtros
--  56  despesas por processo (quem pagou, reembolso, comprovante)
--  57  contratos de honorários (fixo, parcelado, mensal, êxito)
--  58  levantamentos (alvará, RPV, precatório, acordo) e repasse ao cliente
--  85  permissão de acesso ao financeiro (office_members.can_finance)
--  105 configurações: chave Pix, recibo, mensagem de cobrança
--  107 régua de avisos internos e registro de contato de cobrança
--  83  recibo com número sequencial por escritório (fin_payments.receipt_seq, contador fin_receipt_counters: nunca reaproveita)
-- Vínculos entre tabelas do financeiro conferidos por trigger (mesmo escritório), porque o
-- recálculo do título roda como definer e não pode ser usado para alterar título de outro escritório.
-- Idempotente. RLS em todas as tabelas novas; nada para anon.
-- =====================================================================

-- ---------- 85: quem acessa o financeiro ----------
alter table public.office_members
  add column if not exists can_finance boolean not null default true;

comment on column public.office_members.can_finance is
  'Acesso ao financeiro. Titular e sócios (owner/admin) sempre acessam, independentemente deste valor.';

create or replace function public.can_finance(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.office_members m
                 where m.office_id = o and m.user_id = auth.uid()
                   and (m.role in ('owner','admin') or m.can_finance));
$$;
revoke all on function public.can_finance(uuid) from public, anon;
grant execute on function public.can_finance(uuid) to authenticated, service_role;

-- Só sócio muda o acesso de alguém ao financeiro (mesmo se outra migração abrir UPDATE em office_members)
create or replace function public.protect_member_finance()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_office_admin(new.office_id) then
    new.can_finance := old.can_finance;
  end if;
  return new;
end $$;
drop trigger if exists office_members_protect_finance on public.office_members;
create trigger office_members_protect_finance before update on public.office_members
  for each row execute function public.protect_member_finance();

-- ---------- 57: contratos de honorários ----------
create table if not exists public.fin_contracts (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  client_id uuid references public.clients(id) on delete set null,
  process_id uuid references public.processes(id) on delete set null,
  kind text not null check (kind in ('fixo','parcelado','mensal','exito')),
  description text not null check (char_length(description) between 2 and 200),
  total_cents bigint check (total_cents is null or total_cents > 0),
  installments smallint check (installments is null or installments between 1 and 60),
  monthly_cents bigint check (monthly_cents is null or monthly_cents > 0),
  first_due date,
  due_day smallint check (due_day is null or due_day between 1 and 28),
  end_date date,
  success_pct numeric(5,2) check (success_pct is null or (success_pct > 0 and success_pct <= 100)),
  generated_until date,
  status text not null default 'ativo' check (status in ('ativo','encerrado','cancelado')),
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists fin_contracts_office_idx on public.fin_contracts (office_id, status);
create index if not exists fin_contracts_process_idx on public.fin_contracts (process_id) where process_id is not null;

-- ---------- 56: despesas por processo ----------
create table if not exists public.fin_expenses (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid references public.processes(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  description text not null check (char_length(description) between 2 and 200),
  category text not null default 'custas'
    check (category in ('custas','pericia','diligencia','copias','deslocamento','correios','cartorio','outro')),
  amount_cents bigint not null check (amount_cents > 0),
  spent_on date not null,
  paid_by text not null default 'escritorio' check (paid_by in ('escritorio','cliente','advogado')),
  paid_by_user uuid references auth.users(id) on delete set null,
  reimbursable boolean not null default false,
  receipt_path text,
  receipt_name text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists fin_expenses_office_idx on public.fin_expenses (office_id, spent_on desc);
create index if not exists fin_expenses_process_idx on public.fin_expenses (process_id) where process_id is not null;

-- ---------- 58: levantamentos e repasse ----------
create table if not exists public.fin_levantamentos (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid references public.processes(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  kind text not null default 'alvara' check (kind in ('alvara','rpv','precatorio','acordo','outro')),
  received_on date not null,
  gross_cents bigint not null check (gross_cents > 0),
  fee_cents bigint not null default 0 check (fee_cents >= 0),
  expenses_cents bigint not null default 0 check (expenses_cents >= 0),
  client_cents bigint generated always as (gross_cents - fee_cents - expenses_cents) stored,
  transfer_status text not null default 'a_repassar' check (transfer_status in ('a_repassar','repassado')),
  transferred_on date,
  transfer_method text,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint fin_levantamentos_soma check (fee_cents + expenses_cents <= gross_cents)
);
create index if not exists fin_levantamentos_office_idx on public.fin_levantamentos (office_id, received_on desc);
create index if not exists fin_levantamentos_repasse_idx on public.fin_levantamentos (office_id) where transfer_status = 'a_repassar';

-- ---------- 54: títulos (financial_entries) ----------
alter table public.financial_entries
  add column if not exists tipo text,
  add column if not exists paid_cents bigint not null default 0,
  add column if not exists canceled_at timestamptz,
  add column if not exists cancel_reason text,
  add column if not exists contract_id uuid,
  add column if not exists installment_no smallint,
  add column if not exists installments_total smallint,
  add column if not exists expense_id uuid,
  add column if not exists levantamento_id uuid,
  add column if not exists last_contact_at timestamptz,
  add column if not exists notes text,
  add column if not exists updated_at timestamptz not null default now();

-- Situação derivada (nunca editada à mão)
alter table public.financial_entries
  add column if not exists status text generated always as (
    case when canceled_at is not null then 'cancelado'
         when paid_at is not null then 'pago'
         when paid_cents > 0 then 'parcial'
         else 'aberto' end) stored;

-- Saldo em aberto (0 se pago ou cancelado)
alter table public.financial_entries
  add column if not exists open_cents bigint generated always as (
    case when canceled_at is not null or paid_at is not null then 0
         else greatest(amount_cents - paid_cents, 0) end) stored;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'financial_entries_tipo_check' and conrelid = 'public.financial_entries'::regclass) then
    alter table public.financial_entries add constraint financial_entries_tipo_check
      check (tipo is null or tipo in ('honorario','consulta','acordo','exito','reembolso','multa','outro'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'financial_entries_paid_cents_check' and conrelid = 'public.financial_entries'::regclass) then
    alter table public.financial_entries add constraint financial_entries_paid_cents_check check (paid_cents >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'financial_entries_contract_fk' and conrelid = 'public.financial_entries'::regclass) then
    alter table public.financial_entries add constraint financial_entries_contract_fk
      foreign key (contract_id) references public.fin_contracts(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'financial_entries_expense_fk' and conrelid = 'public.financial_entries'::regclass) then
    alter table public.financial_entries add constraint financial_entries_expense_fk
      foreign key (expense_id) references public.fin_expenses(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'financial_entries_levantamento_fk' and conrelid = 'public.financial_entries'::regclass) then
    alter table public.financial_entries add constraint financial_entries_levantamento_fk
      foreign key (levantamento_id) references public.fin_levantamentos(id) on delete cascade;
  end if;
end $$;

create index if not exists financial_entries_office_status_idx on public.financial_entries (office_id, kind, status, due_date);
create index if not exists financial_entries_process_idx on public.financial_entries (process_id) where process_id is not null;
create index if not exists financial_entries_contract_idx on public.financial_entries (contract_id) where contract_id is not null;
create index if not exists financial_entries_expense_idx on public.financial_entries (expense_id) where expense_id is not null;
create index if not exists financial_entries_levantamento_idx on public.financial_entries (levantamento_id) where levantamento_id is not null;
-- Uma parcela por número dentro do contrato (geração idempotente)
create unique index if not exists financial_entries_contract_installment_uq
  on public.financial_entries (contract_id, installment_no) where contract_id is not null and installment_no is not null;

-- ---------- 54: pagamentos (baixas) ----------
create table if not exists public.fin_payments (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  entry_id uuid not null references public.financial_entries(id) on delete cascade,
  amount_cents bigint not null check (amount_cents > 0),
  paid_on date not null,
  method text not null default 'pix'
    check (method in ('pix','dinheiro','transferencia','boleto','cartao','cheque','deposito','retencao','outro')),
  notes text,
  receipt_no bigint generated always as identity,
  levantamento_id uuid references public.fin_levantamentos(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists fin_payments_entry_idx on public.fin_payments (entry_id);
create index if not exists fin_payments_office_paid_idx on public.fin_payments (office_id, paid_on);
create index if not exists fin_payments_levantamento_idx on public.fin_payments (levantamento_id) where levantamento_id is not null;

-- Número do recibo por escritório (1, 2, 3… em cada escritório). receipt_no (global) fica só como fallback.
alter table public.fin_payments add column if not exists receipt_seq integer;

-- Contador por escritório: um número de recibo nunca é reaproveitado, nem depois de desfazer o pagamento.
-- (max()+1 reusaria o número de um recibo já impresso.) Só o trigger (definer) e o service role mexem aqui.
create table if not exists public.fin_receipt_counters (
  office_id uuid primary key references public.offices(id) on delete cascade,
  last_seq integer not null default 0
);
alter table public.fin_receipt_counters enable row level security;
revoke all on public.fin_receipt_counters from anon, authenticated;
grant all on public.fin_receipt_counters to service_role;

-- Bancos onde esta migração já rodou numa versão anterior: o contador parte do maior número existente
insert into public.fin_receipt_counters as c (office_id, last_seq)
select p.office_id, max(p.receipt_seq) from public.fin_payments p where p.receipt_seq is not null group by p.office_id
on conflict (office_id) do update set last_seq = greatest(c.last_seq, excluded.last_seq);

-- Antes de gravar a baixa: título/levantamento do MESMO escritório (o recálculo roda como definer e
-- não pode ser usado para mexer em título alheio) e número do recibo sequencial por escritório.
create or replace function public.fin_payments_before()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.office_id := old.office_id;
    new.receipt_seq := coalesce(old.receipt_seq, new.receipt_seq);
  end if;
  if not exists (select 1 from public.financial_entries e where e.id = new.entry_id and e.office_id = new.office_id) then
    raise exception 'Título não pertence ao escritório.' using errcode = '42501';
  end if;
  if new.levantamento_id is not null and not exists (
    select 1 from public.fin_levantamentos l where l.id = new.levantamento_id and l.office_id = new.office_id) then
    raise exception 'Levantamento não pertence ao escritório.' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    -- A linha do contador fica travada até o fim da transação: dois pagamentos simultâneos não pegam o mesmo número
    insert into public.fin_receipt_counters as c (office_id, last_seq) values (new.office_id, 1)
    on conflict (office_id) do update set last_seq = c.last_seq + 1
    returning c.last_seq into new.receipt_seq;
  end if;
  return new;
end $$;
revoke all on function public.fin_payments_before() from public, anon, authenticated;
drop trigger if exists fin_payments_before on public.fin_payments;
create trigger fin_payments_before before insert or update on public.fin_payments
  for each row execute function public.fin_payments_before();

-- Recalcula pago/saldo do título a partir das baixas (só chamada por trigger)
create or replace function public.fin_recalc_entry(p_entry uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_sum bigint; v_last date;
begin
  if not exists (select 1 from public.financial_entries where id = p_entry) then return; end if;
  select coalesce(sum(amount_cents), 0), max(paid_on) into v_sum, v_last
    from public.fin_payments where entry_id = p_entry;
  update public.financial_entries e
     set paid_cents = v_sum,
         paid_at = case when v_sum > 0 and v_sum >= e.amount_cents then v_last else null end
   where e.id = p_entry;
end $$;
revoke all on function public.fin_recalc_entry(uuid) from public, anon, authenticated;

create or replace function public.fin_payments_after()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.fin_recalc_entry(new.entry_id);
  elsif tg_op = 'DELETE' then
    perform public.fin_recalc_entry(old.entry_id);
  else
    perform public.fin_recalc_entry(new.entry_id);
    if new.entry_id <> old.entry_id then perform public.fin_recalc_entry(old.entry_id); end if;
  end if;
  return null;
end $$;
drop trigger if exists fin_payments_recalc on public.fin_payments;
create trigger fin_payments_recalc after insert or update or delete on public.fin_payments
  for each row execute function public.fin_payments_after();

-- Baixas antigas (paid_at sem pagamento registrado) viram um pagamento, para o recibo e os relatórios
insert into public.fin_payments (office_id, entry_id, amount_cents, paid_on, method, notes, created_by)
select e.office_id, e.id, e.amount_cents, e.paid_at, 'outro', 'Baixa anterior ao registro de pagamentos', e.created_by
  from public.financial_entries e
 where e.paid_at is not null and e.amount_cents > 0
   and not exists (select 1 from public.fin_payments p where p.entry_id = e.id);

-- Bancos onde já havia baixas sem número por escritório: numera na ordem em que foram registradas
with numerados as (
  select p.id,
         row_number() over (partition by p.office_id order by p.created_at, p.receipt_no)
           + coalesce((select max(q.receipt_seq) from public.fin_payments q where q.office_id = p.office_id), 0) as n
    from public.fin_payments p
   where p.receipt_seq is null
)
update public.fin_payments p set receipt_seq = numerados.n from numerados where numerados.id = p.id;

-- Contador alinhado com o maior número já usado (depois da numeração acima)
insert into public.fin_receipt_counters as c (office_id, last_seq)
select p.office_id, max(p.receipt_seq) from public.fin_payments p where p.receipt_seq is not null group by p.office_id
on conflict (office_id) do update set last_seq = greatest(c.last_seq, excluded.last_seq);

create unique index if not exists fin_payments_office_receipt_uq on public.fin_payments (office_id, receipt_seq);

-- paid_cents e paid_at só mudam pelas baixas; valor alterado recalcula a quitação
create or replace function public.fin_entries_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if pg_trigger_depth() <= 1 then
    if tg_op = 'INSERT' then
      new.paid_cents := 0;
      new.paid_at := null;
    else
      new.paid_cents := old.paid_cents;
      if new.amount_cents is distinct from old.amount_cents then
        new.paid_at := case when new.paid_cents > 0 and new.paid_cents >= new.amount_cents
          then coalesce(old.paid_at, (select max(p.paid_on) from public.fin_payments p where p.entry_id = new.id))
          else null end;
      else
        new.paid_at := old.paid_at;
      end if;
    end if;
  end if;
  -- Vínculos só com registros do mesmo escritório
  if new.contract_id is not null and (tg_op = 'INSERT' or new.contract_id is distinct from old.contract_id)
     and not exists (select 1 from public.fin_contracts c where c.id = new.contract_id and c.office_id = new.office_id) then
    raise exception 'Contrato não pertence ao escritório.' using errcode = '42501';
  end if;
  if new.expense_id is not null and (tg_op = 'INSERT' or new.expense_id is distinct from old.expense_id)
     and not exists (select 1 from public.fin_expenses x where x.id = new.expense_id and x.office_id = new.office_id) then
    raise exception 'Despesa não pertence ao escritório.' using errcode = '42501';
  end if;
  if new.levantamento_id is not null and (tg_op = 'INSERT' or new.levantamento_id is distinct from old.levantamento_id)
     and not exists (select 1 from public.fin_levantamentos l where l.id = new.levantamento_id and l.office_id = new.office_id) then
    raise exception 'Levantamento não pertence ao escritório.' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists financial_entries_guard on public.financial_entries;
create trigger financial_entries_guard before insert or update on public.financial_entries
  for each row execute function public.fin_entries_guard();

-- ---------- 105/107: configurações do financeiro ----------
create table if not exists public.fin_settings (
  office_id uuid primary key references public.offices(id) on delete cascade,
  pix_key text,
  pix_key_type text check (pix_key_type is null or pix_key_type in ('cpf','cnpj','email','telefone','aleatoria')),
  pix_name text check (pix_name is null or char_length(pix_name) <= 25),
  pix_city text check (pix_city is null or char_length(pix_city) <= 15),
  receipt_header text,
  receipt_signature text,
  charge_message text,
  reminders_enabled boolean not null default true,
  remind_before_days smallint not null default 3 check (remind_before_days between 0 and 30),
  remind_on_due boolean not null default true,
  remind_after_days smallint[] not null default '{1,7,15}',
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ---------- 107: registro de contato de cobrança ----------
create table if not exists public.fin_contacts (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  entry_id uuid not null references public.financial_entries(id) on delete cascade,
  channel text not null default 'whatsapp' check (channel in ('whatsapp','email','telefone','pessoalmente','outro')),
  note text,
  contacted_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);
create index if not exists fin_contacts_entry_idx on public.fin_contacts (entry_id, contacted_at desc);

create or replace function public.fin_contacts_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.financial_entries e where e.id = new.entry_id and e.office_id = new.office_id) then
    raise exception 'Título não pertence ao escritório.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.fin_contacts_check() from public, anon, authenticated;
drop trigger if exists fin_contacts_check on public.fin_contacts;
create trigger fin_contacts_check before insert or update on public.fin_contacts
  for each row execute function public.fin_contacts_check();

-- Controle do cron de avisos (só service role)
create table if not exists public.fin_reminder_log (
  office_id uuid not null references public.offices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  sent_on date not null,
  created_at timestamptz not null default now(),
  primary key (office_id, user_id, sent_on)
);

-- ---------- RLS ----------
alter table public.fin_contracts enable row level security;
alter table public.fin_expenses enable row level security;
alter table public.fin_levantamentos enable row level security;
alter table public.fin_payments enable row level security;
alter table public.fin_settings enable row level security;
alter table public.fin_contacts enable row level security;
alter table public.fin_reminder_log enable row level security;

revoke all on public.fin_contracts, public.fin_expenses, public.fin_levantamentos, public.fin_payments,
  public.fin_settings, public.fin_contacts, public.fin_reminder_log from anon;
revoke all on public.fin_reminder_log from authenticated;
grant all on public.fin_contracts, public.fin_expenses, public.fin_levantamentos, public.fin_payments,
  public.fin_settings, public.fin_contacts, public.fin_reminder_log to service_role;

-- financial_entries passa a exigir acesso ao financeiro
do $$
declare t text;
begin
  foreach t in array array['financial_entries','fin_contracts','fin_expenses','fin_levantamentos','fin_payments','fin_contacts'] loop
    execute format('drop policy if exists "%1$s: membros leem" on public.%1$I;', t);
    execute format('drop policy if exists "%1$s: membros inserem" on public.%1$I;', t);
    execute format('drop policy if exists "%1$s: membros editam" on public.%1$I;', t);
    execute format('drop policy if exists "%1$s: membros excluem" on public.%1$I;', t);
    execute format('drop policy if exists "%1$s: financeiro lê" on public.%1$I;', t);
    execute format('drop policy if exists "%1$s: financeiro insere" on public.%1$I;', t);
    execute format('drop policy if exists "%1$s: financeiro edita" on public.%1$I;', t);
    execute format('drop policy if exists "%1$s: financeiro exclui" on public.%1$I;', t);
    execute format('create policy "%1$s: financeiro lê" on public.%1$I for select to authenticated using (public.can_finance(office_id) or public.is_platform_admin());', t);
    execute format('create policy "%1$s: financeiro insere" on public.%1$I for insert to authenticated with check (public.can_finance(office_id) and public.office_has_access(office_id));', t);
    execute format('create policy "%1$s: financeiro edita" on public.%1$I for update to authenticated using (public.can_finance(office_id)) with check (public.can_finance(office_id));', t);
    execute format('create policy "%1$s: financeiro exclui" on public.%1$I for delete to authenticated using (public.can_finance(office_id));', t);
  end loop;
end $$;

drop policy if exists "fin_settings: financeiro lê" on public.fin_settings;
drop policy if exists "fin_settings: sócios gravam" on public.fin_settings;
drop policy if exists "fin_settings: sócios editam" on public.fin_settings;
create policy "fin_settings: financeiro lê" on public.fin_settings for select to authenticated
  using (public.can_finance(office_id) or public.is_platform_admin());
create policy "fin_settings: sócios gravam" on public.fin_settings for insert to authenticated
  with check (public.is_office_admin(office_id));
create policy "fin_settings: sócios editam" on public.fin_settings for update to authenticated
  using (public.is_office_admin(office_id)) with check (public.is_office_admin(office_id));
-- fin_reminder_log: sem política => só service role

-- ---------- 55: resumo e série no banco (respeitam RLS: security invoker) ----------
create or replace function public.fin_resumo(p_office uuid, p_hoje date, p_ini date, p_fim date)
returns json language sql stable security invoker set search_path = '' as $$
  select json_build_object(
    'a_receber', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita'),
    'a_receber_qtd', (select count(*) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and open_cents > 0),
    'vencido', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and due_date < p_hoje),
    'vencido_qtd', (select count(*) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and open_cents > 0 and due_date < p_hoje),
    'a_pagar', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'despesa'),
    'a_pagar_vencido', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'despesa' and due_date < p_hoje),
    'previsto_mes', (select coalesce(sum(amount_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and canceled_at is null and due_date between p_ini and p_fim),
    'aberto_mes', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and due_date between p_ini and p_fim),
    'recebido_mes', (select coalesce(sum(p.amount_cents), 0) from public.fin_payments p
                   join public.financial_entries e on e.id = p.entry_id
                   where p.office_id = p_office and e.kind = 'receita' and p.paid_on between p_ini and p_fim),
    'pago_mes', (select coalesce(sum(p.amount_cents), 0) from public.fin_payments p
                   join public.financial_entries e on e.id = p.entry_id
                   where p.office_id = p_office and e.kind = 'despesa' and p.paid_on between p_ini and p_fim),
    'despesas_processo_mes', (select coalesce(sum(amount_cents), 0) from public.fin_expenses
                   where office_id = p_office and paid_by = 'escritorio' and spent_on between p_ini and p_fim),
    'dinheiro_clientes', (select coalesce(sum(client_cents), 0) from public.fin_levantamentos
                   where office_id = p_office and transfer_status = 'a_repassar'),
    'repasses_pendentes', (select count(*) from public.fin_levantamentos
                   where office_id = p_office and transfer_status = 'a_repassar' and client_cents > 0),
    'reembolsos_abertos', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and tipo = 'reembolso')
  );
$$;

create or replace function public.fin_serie(p_office uuid, p_ini date, p_fim date)
returns table (mes text, entradas bigint, saidas bigint)
language sql stable security invoker set search_path = '' as $$
  with mov as (
    select p.paid_on as dia,
           case when e.kind = 'receita' then p.amount_cents else 0 end as ent,
           case when e.kind = 'despesa' then p.amount_cents else 0 end as sai
      from public.fin_payments p
      join public.financial_entries e on e.id = p.entry_id
     where p.office_id = p_office and p.paid_on between p_ini and p_fim
    union all
    select x.spent_on, 0, x.amount_cents
      from public.fin_expenses x
     where x.office_id = p_office and x.paid_by = 'escritorio' and x.spent_on between p_ini and p_fim
  )
  select to_char(dia, 'YYYY-MM') as mes, sum(ent)::bigint as entradas, sum(sai)::bigint as saidas
    from mov group by 1 order by 1;
$$;

revoke all on function public.fin_resumo(uuid, date, date, date) from public, anon;
revoke all on function public.fin_serie(uuid, date, date) from public, anon;
grant execute on function public.fin_resumo(uuid, date, date, date) to authenticated, service_role;
grant execute on function public.fin_serie(uuid, date, date) to authenticated, service_role;

-- ---------- 56: comprovantes (bucket privado; acesso só pelo servidor com URL assinada) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fin-comprovantes', 'fin-comprovantes', false, 10485760,
        array['application/pdf','image/jpeg','image/png','image/webp','image/heic'])
on conflict (id) do nothing;


-- =====================================================================
-- 20261206000002_equipe.sql
-- =====================================================================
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


-- =====================================================================
-- 20261206000003_publicacoes.sql
-- =====================================================================
-- =====================================================================
-- Publicações: categoria, descarte, prazo em dobro por "para quem corre",
-- conferência no tribunal com autor/hora, área do processo e contadores da caixa.
-- Idempotente. Tabelas já têm RLS (is_member); as funções novas são SECURITY INVOKER
-- (respeitam RLS) e ainda conferem is_member. Nada é liberado para anon.
-- =====================================================================

-- ---------- Item 93: publicação descartada ----------
-- ADD VALUE não pode ser USADO na mesma transação: abaixo só comparamos status::text = 'descartada'.
alter type public.pub_status add value if not exists 'descartada';

-- ---------- Item 38: categoria ----------
alter table public.publications add column if not exists categoria text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'publications_categoria_check' and conrelid = 'public.publications'::regclass) then
    alter table public.publications add constraint publications_categoria_check
      check (categoria is null or categoria in ('leia_decida','prazo','so_ciencia','pauta','outros'));
  end if;
end $$;

comment on column public.publications.categoria is
  'leia_decida | prazo | so_ciencia | pauta | outros. Pré-classificador do sync ou leitura da IA; o usuário pode mudar.';

create index if not exists publications_office_categoria_idx on public.publications (office_id, categoria);
create index if not exists publications_office_oab_idx on public.publications (office_id, oab_id);
create index if not exists publications_office_status_idx on public.publications (office_id, status, data_disponibilizacao desc);
create index if not exists deadlines_publication_idx on public.deadlines (publication_id);
create index if not exists deadlines_sugeridos_idx on public.deadlines (office_id, data_fim) where status = 'sugerido';

-- Categoria a partir da leitura da IA (ai_json), só quando ainda não houver uma.
create or replace function public.pub_categoria_from_ai(j jsonb)
returns text language sql immutable parallel safe set search_path = '' as $$
  select case
    when j is null or jsonb_typeof(j) <> 'object' then null
    when j->>'categoria' in ('leia_decida','prazo','so_ciencia','pauta','outros') then j->>'categoria'
    when j->>'exige_providencia' = 'false' then 'so_ciencia'
    when coalesce(j->>'prazo_dias', '') ~ '^[0-9]+$' then 'prazo'
    else 'leia_decida'
  end;
$$;
revoke all on function public.pub_categoria_from_ai(jsonb) from public, anon;
grant execute on function public.pub_categoria_from_ai(jsonb) to authenticated, service_role;

create or replace function public.pub_set_categoria()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.categoria is null and new.ai_json is not null then
    new.categoria := public.pub_categoria_from_ai(new.ai_json);
  end if;
  return new;
end $$;

drop trigger if exists publications_set_categoria on public.publications;
create trigger publications_set_categoria
  before insert or update of ai_json on public.publications
  for each row execute function public.pub_set_categoria();

-- Preenche as já lidas pela IA (prazo existente manda mais que a leitura)
update public.publications p set categoria = case
    when exists (select 1 from public.deadlines d where d.publication_id = p.id and d.status::text in ('sugerido','confirmado','cumprido')) then 'prazo'
    else public.pub_categoria_from_ai(p.ai_json)
  end
where p.categoria is null and p.ai_json is not null;

-- ---------- Item 35: prazo em dobro por "para quem corre" ----------
alter table public.deadlines add column if not exists dobro_motivo text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'deadlines_dobro_motivo_check' and conrelid = 'public.deadlines'::regclass) then
    alter table public.deadlines add constraint deadlines_dobro_motivo_check
      check (dobro_motivo is null or dobro_motivo in ('comum','fazenda','inss','mp','defensoria','litisconsortes'));
  end if;
end $$;

comment on column public.deadlines.dobro_motivo is
  'Para quem o prazo corre: comum (simples) | fazenda | inss | mp | defensoria | litisconsortes. Nulo com em_dobro = motivo não informado.';

-- Prazo criado pelo sync com em_dobro: herda o motivo lido pela IA, se houver
create or replace function public.deadline_set_dobro_motivo()
returns trigger language plpgsql set search_path = '' as $$
declare m text;
begin
  if new.dobro_motivo is null and new.publication_id is not null then
    select p.ai_json->>'dobro_motivo' into m from public.publications p where p.id = new.publication_id;
    if new.em_dobro and m in ('fazenda','inss','mp','defensoria','litisconsortes') then
      new.dobro_motivo := m;
    elsif not new.em_dobro then
      new.dobro_motivo := 'comum';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists deadlines_set_dobro_motivo on public.deadlines;
create trigger deadlines_set_dobro_motivo
  before insert on public.deadlines
  for each row execute function public.deadline_set_dobro_motivo();

-- ---------- "Conferi no sistema do tribunal" com autor e hora ----------
-- Colunas próprias: conferido_por/conferido_em (migração do Board) são a conferência do trabalho por outra pessoa.
alter table public.deadlines add column if not exists conferido_tribunal_por uuid references auth.users(id) on delete set null;
alter table public.deadlines add column if not exists conferido_tribunal_em timestamptz;

-- Quem marcou é sempre o usuário logado (não dá para "assinar" por outro); desmarcar limpa autor e hora.
create or replace function public.deadline_conferido_tribunal()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not new.conferido_tribunal then
    new.conferido_tribunal_por := null;
    new.conferido_tribunal_em := null;
  elsif (tg_op = 'INSERT' or not coalesce(old.conferido_tribunal, false)) and auth.uid() is not null then
    new.conferido_tribunal_por := auth.uid();
    new.conferido_tribunal_em := now();
  elsif tg_op = 'UPDATE' then
    new.conferido_tribunal_por := old.conferido_tribunal_por;
    new.conferido_tribunal_em := old.conferido_tribunal_em;
  end if;
  return new;
end $$;
revoke all on function public.deadline_conferido_tribunal() from public, anon;

drop trigger if exists deadlines_conferido_tribunal on public.deadlines;
create trigger deadlines_conferido_tribunal
  before insert or update of conferido_tribunal, conferido_tribunal_por, conferido_tribunal_em on public.deadlines
  for each row execute function public.deadline_conferido_tribunal();

-- ---------- Item 94: área do direito no processo (mesma coluna do item 72; idempotente) ----------
alter table public.processes add column if not exists area text;

-- ---------- Item 37: contadores da caixa (respeitam os mesmos filtros da lista) ----------
-- p_q: termo já sem % _ \ (o servidor limpa; aqui escapamos de novo por segurança)
-- p_digits: busca por número do processo (só dígitos)
-- p_oab: OAB que capturou (publications.oab_id) ou qualquer OAB do escritório citada na comunicação
--        (publication_oabs, criada na 20261206000008; plpgsql só resolve a tabela ao executar,
--        então a função é criada antes dela sem erro).
create or replace function public.pub_counts(
  p_office uuid,
  p_q text default null,
  p_digits text default null,
  p_trib text default null,
  p_cat text default null,
  p_oab uuid default null
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  r jsonb;
  pat text := case when nullif(trim(p_q), '') is null then null
                   else '%' || replace(replace(replace(trim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  dig text := nullif(regexp_replace(coalesce(p_digits, ''), '\D', '', 'g'), '');
begin
  if p_office is null or not public.is_member(p_office) then
    return null;
  end if;

  with base as (
    select p.status::text as st,
           coalesce(p.ativo, true) as ativo,
           p.categoria,
           exists (select 1 from public.deadlines d
                    where d.publication_id = p.id and d.office_id = p_office and d.status::text = 'sugerido') as sug,
           exists (select 1 from public.deadlines d
                    where d.publication_id = p.id and d.office_id = p_office and d.status::text in ('confirmado','cumprido')) as conf
      from public.publications p
     where p.office_id = p_office
       and (p_trib is null or p.tribunal = p_trib)
       and (p_cat is null or p.categoria = p_cat)
       and (p_oab is null or p.oab_id = p_oab
            or exists (select 1 from public.publication_oabs po
                        where po.publication_id = p.id and po.oab_id = p_oab))
       and (dig is null or p.numero_processo like '%' || dig || '%')
       and (pat is null
            or p.ai_title ilike pat or p.ai_ato ilike pat or p.tipo_comunicacao ilike pat
            or p.orgao ilike pat or p.numero_processo_mask ilike pat or p.texto ilike pat)
  )
  select jsonb_build_object(
    'novas',       count(*) filter (where ativo and st = 'nova'),
    'prazo',       count(*) filter (where ativo and sug),
    'decidir',     count(*) filter (where ativo and st = 'nova' and categoria = 'leia_decida'),
    'lidas',       count(*) filter (where ativo and st = 'lida'),
    'ciencia',     count(*) filter (where ativo and categoria = 'so_ciencia' and st <> 'descartada'),
    'confirmadas', count(*) filter (where ativo and conf),
    'arquivadas',  count(*) filter (where ativo and st = 'arquivada'),
    'descartadas', count(*) filter (where ativo and st = 'descartada'),
    'canceladas',  count(*) filter (where not ativo),
    'todas',       count(*)
  ) into r
  from base;

  return r;
end $$;

revoke all on function public.pub_counts(uuid, text, text, text, text, uuid) from public, anon;
grant execute on function public.pub_counts(uuid, text, text, text, text, uuid) to authenticated;

-- Tribunais presentes na caixa (filtro dinâmico)
create or replace function public.pub_tribunais(p_office uuid)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('tribunal', t.tribunal, 'n', t.n) order by t.n desc, t.tribunal), '[]'::jsonb)
    from (
      select p.tribunal, count(*) as n
        from public.publications p
       where p.office_id = p_office and public.is_member(p_office) and p.tribunal is not null
       group by p.tribunal
    ) t;
$$;

revoke all on function public.pub_tribunais(uuid) from public, anon;
grant execute on function public.pub_tribunais(uuid) to authenticated;


-- =====================================================================
-- 20261206000004_agenda.sql
-- =====================================================================
-- =====================================================================
-- Agenda: campos do compromisso, novos tipos, repetição e assinatura ICS
-- Itens 96 (processo, término, local, link, responsável, repetição),
--       98 (assinatura de calendário com alarmes) e 121 (tipos no "Novo").
-- Idempotente. Nada para anon.
-- =====================================================================

-- ---------- Eventos: campos extras ----------
alter table public.events add column if not exists location text;
alter table public.events add column if not exists link text;
alter table public.events add column if not exists recurrence text;      -- semanal | quinzenal | mensal (null = não repete)
alter table public.events add column if not exists series_id uuid;       -- ocorrências da mesma repetição
alter table public.events add column if not exists updated_at timestamptz;

comment on column public.events.location is 'Local do compromisso (fórum, sala, endereço).';
comment on column public.events.link is 'Link da sala virtual ou do processo (só http/https).';
comment on column public.events.series_id is 'Mesmo valor em todas as ocorrências de um compromisso que se repete.';

-- Tipos: + atendimento e diligência (o CHECK antigo é trocado pelo novo, mesmo nome)
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'events_kind_check' and conrelid = 'public.events'::regclass) then
    alter table public.events drop constraint events_kind_check;
  end if;
  alter table public.events add constraint events_kind_check
    check (kind in ('prazo','audiencia','reuniao','pericia','atendimento','diligencia','outro'));
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'events_recurrence_check' and conrelid = 'public.events'::regclass) then
    alter table public.events add constraint events_recurrence_check
      check (recurrence is null or recurrence in ('semanal','quinzenal','mensal'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'events_link_check' and conrelid = 'public.events'::regclass) then
    alter table public.events add constraint events_link_check
      check (link is null or (link ~* '^https?://' and length(link) <= 500));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'events_location_len_check' and conrelid = 'public.events'::regclass) then
    alter table public.events add constraint events_location_len_check
      check (location is null or length(location) <= 300);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'events_ends_after_start_check' and conrelid = 'public.events'::regclass) then
    -- not valid: vale para o que for gravado daqui em diante, sem travar a migração por dado antigo
    alter table public.events add constraint events_ends_after_start_check
      check (ends_at is null or ends_at >= starts_at) not valid;
  end if;
end $$;

create index if not exists events_office_assigned_idx on public.events (office_id, assigned_to, starts_at);
create index if not exists events_office_process_idx on public.events (office_id, process_id) where process_id is not null;
create index if not exists events_series_idx on public.events (series_id) where series_id is not null;

-- Apoio a "Mostrar tarefas" na Agenda e ao "Seu dia" no Hoje
create index if not exists tasks_office_due_idx on public.tasks (office_id, due_date) where due_date is not null;

-- ---------- Assinatura de calendário (ICS de mão única) ----------
-- Guardamos só o hash do token: o link aparece uma vez, na criação.
create table if not exists public.calendar_feeds (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  scope text not null default 'meus',
  token_hash text not null,
  token_hint text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'calendar_feeds_scope_check' and conrelid = 'public.calendar_feeds'::regclass) then
    alter table public.calendar_feeds add constraint calendar_feeds_scope_check check (scope in ('meus','escritorio'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'calendar_feeds_token_hash_key' and conrelid = 'public.calendar_feeds'::regclass) then
    alter table public.calendar_feeds add constraint calendar_feeds_token_hash_key unique (token_hash);
  end if;
end $$;

create index if not exists calendar_feeds_owner_idx on public.calendar_feeds (office_id, user_id) where revoked_at is null;

alter table public.calendar_feeds enable row level security;
revoke all on public.calendar_feeds from anon;
grant select, insert, update on public.calendar_feeds to authenticated;
grant all on public.calendar_feeds to service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'calendar_feeds' and policyname = 'calendário: dono ou sócio lê') then
    create policy "calendário: dono ou sócio lê" on public.calendar_feeds for select to authenticated
      using ((user_id = auth.uid() and public.is_member(office_id)) or public.is_office_admin(office_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'calendar_feeds' and policyname = 'calendário: membro cria o próprio') then
    create policy "calendário: membro cria o próprio" on public.calendar_feeds for insert to authenticated
      with check (user_id = auth.uid() and public.is_member(office_id)
                  and (scope = 'meus' or public.is_office_admin(office_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'calendar_feeds' and policyname = 'calendário: dono ou sócio revoga') then
    create policy "calendário: dono ou sócio revoga" on public.calendar_feeds for update to authenticated
      using ((user_id = auth.uid() and public.is_member(office_id)) or public.is_office_admin(office_id))
      with check (((user_id = auth.uid() and public.is_member(office_id)) or public.is_office_admin(office_id))
                  and (scope = 'meus' or public.is_office_admin(office_id)));
  end if;
end $$;
-- Sem política de delete: revogar = preencher revoked_at (fica o histórico).
-- A rota /api/ics/[token] usa a service role e confere o hash, a revogação e se a pessoa ainda é do escritório.

-- ---------- Hoje ao vivo (Supabase Realtime) ----------
-- O Hoje se atualiza quando um prazo ou compromisso do escritório muda. O Realtime respeita o RLS
-- (só membros do escritório recebem). Publicações ficam de fora de propósito (texto grande);
-- o Hoje as busca de novo quando a aba volta a ficar visível.
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['deadlines', 'events'] loop
      if not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;


-- =====================================================================
-- 20261206000005_board.sql
-- =====================================================================
-- =====================================================================
-- Board: prazos por etapa com conferência por outra pessoa, tarefas completas
-- (tipo, cliente, apoio, quem pediu, etiquetas, checklist, repetição, arquivar),
-- processos por etapa e área, configuração do quadro, etiquetas e modelos de checklist.
-- Idempotente. RLS ligado em tudo que é novo; nada para anon.
-- Itens do backlog: 40, 41, 71, 99, 100, 101 (histórico na gaveta), 108, 112, 122, 135.
-- Também: histórico do quadro legível por membros e tarefas/prazos/processos no Realtime.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Configuração do quadro (uma linha por escritório)
-- ---------------------------------------------------------------------
create table if not exists public.board_settings (
  office_id uuid primary key references public.offices(id) on delete cascade,
  config jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.board_settings enable row level security;
revoke all on public.board_settings from anon;

drop policy if exists "board_settings: membros leem" on public.board_settings;
create policy "board_settings: membros leem" on public.board_settings for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
drop policy if exists "board_settings: sócios inserem" on public.board_settings;
create policy "board_settings: sócios inserem" on public.board_settings for insert to authenticated
  with check (public.is_office_admin(office_id) and public.office_has_access(office_id));
drop policy if exists "board_settings: sócios editam" on public.board_settings;
create policy "board_settings: sócios editam" on public.board_settings for update to authenticated
  using (public.is_office_admin(office_id)) with check (public.is_office_admin(office_id));

-- ---------------------------------------------------------------------
-- Etiquetas de tarefa (8 cores; aposentar em vez de apagar)
-- ---------------------------------------------------------------------
create table if not exists public.task_labels (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 30),
  color text not null default 'slate' check (color in ('slate','red','amber','green','teal','blue','violet','pink')),
  archived_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists task_labels_office_name_uq on public.task_labels (office_id, lower(name));
alter table public.task_labels enable row level security;
revoke all on public.task_labels from anon;

drop policy if exists "task_labels: membros leem" on public.task_labels;
create policy "task_labels: membros leem" on public.task_labels for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
-- qualquer membro cria etiqueta na hora, ao lançar a tarefa
drop policy if exists "task_labels: membros inserem" on public.task_labels;
create policy "task_labels: membros inserem" on public.task_labels for insert to authenticated
  with check (public.is_member(office_id) and public.office_has_access(office_id));
-- renomear, trocar cor e aposentar: sócios
drop policy if exists "task_labels: sócios editam" on public.task_labels;
create policy "task_labels: sócios editam" on public.task_labels for update to authenticated
  using (public.is_office_admin(office_id)) with check (public.is_office_admin(office_id));
drop policy if exists "task_labels: sócios excluem" on public.task_labels;
create policy "task_labels: sócios excluem" on public.task_labels for delete to authenticated
  using (public.is_office_admin(office_id));

-- ---------------------------------------------------------------------
-- Modelos de checklist (passos + palavras que sugerem o modelo)
-- ---------------------------------------------------------------------
create table if not exists public.checklist_templates (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 60),
  steps text[] not null default '{}' check (cardinality(steps) between 1 and 30),
  keywords text[] not null default '{}' check (cardinality(keywords) <= 10),
  archived_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists checklist_templates_office_idx on public.checklist_templates (office_id);
alter table public.checklist_templates enable row level security;
revoke all on public.checklist_templates from anon;

drop policy if exists "checklist_templates: membros leem" on public.checklist_templates;
create policy "checklist_templates: membros leem" on public.checklist_templates for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
drop policy if exists "checklist_templates: sócios inserem" on public.checklist_templates;
create policy "checklist_templates: sócios inserem" on public.checklist_templates for insert to authenticated
  with check (public.is_office_admin(office_id) and public.office_has_access(office_id));
drop policy if exists "checklist_templates: sócios editam" on public.checklist_templates;
create policy "checklist_templates: sócios editam" on public.checklist_templates for update to authenticated
  using (public.is_office_admin(office_id)) with check (public.is_office_admin(office_id));
drop policy if exists "checklist_templates: sócios excluem" on public.checklist_templates;
create policy "checklist_templates: sócios excluem" on public.checklist_templates for delete to authenticated
  using (public.is_office_admin(office_id));

-- ---------------------------------------------------------------------
-- Tarefas: campos do formulário completo, arquivar, concluída em, parada desde
-- ---------------------------------------------------------------------
alter table public.tasks add column if not exists tipo text;
alter table public.tasks add column if not exists client_id uuid references public.clients(id) on delete set null;
alter table public.tasks add column if not exists apoio_id uuid references auth.users(id) on delete set null;
alter table public.tasks add column if not exists requested_by uuid references auth.users(id) on delete set null;
alter table public.tasks add column if not exists labels uuid[] not null default '{}';
alter table public.tasks add column if not exists checklist jsonb not null default '[]'::jsonb;
alter table public.tasks add column if not exists recorrencia text;
alter table public.tasks add column if not exists recorrencia_de uuid references public.tasks(id) on delete set null;
alter table public.tasks add column if not exists archived_at timestamptz;
alter table public.tasks add column if not exists archived_by uuid references auth.users(id) on delete set null;
alter table public.tasks add column if not exists done_at timestamptz;
alter table public.tasks add column if not exists col_desde timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tasks_tipo_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_tipo_check
      check (tipo is null or tipo in ('peca','audiencia','diligencia','reuniao','ligacao','administrativo','outro'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'tasks_recorrencia_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_recorrencia_check
      check (recorrencia is null or recorrencia in ('semanal','quinzenal','mensal'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'tasks_labels_max_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_labels_max_check check (cardinality(labels) <= 5);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'tasks_checklist_array_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_checklist_array_check check (jsonb_typeof(checklist) = 'array');
  end if;
end $$;

-- "Dias no quadro" passa a contar de quando foi concluída (antes: position = Date.now() do último movimento)
update public.tasks
   set done_at = case when position > 1000000000000 then to_timestamp(position / 1000.0) else created_at end
 where col = 'feito' and done_at is null;
update public.tasks
   set col_desde = case when position > 1000000000000 then to_timestamp(position / 1000.0) else created_at end
 where col_desde is null;
alter table public.tasks alter column col_desde set default now();

create index if not exists tasks_office_ativas_idx on public.tasks (office_id, col) where archived_at is null;
create index if not exists tasks_office_arquivadas_idx on public.tasks (office_id, archived_at) where archived_at is not null;
create index if not exists tasks_recorrencia_de_idx on public.tasks (recorrencia_de) where recorrencia_de is not null;

-- Mantém done_at e col_desde coerentes com a coluna, qualquer que seja o caminho da escrita
create or replace function public.tasks_col_sync()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.col_desde := coalesce(new.col_desde, now());
    if new.col = 'feito' then new.done_at := coalesce(new.done_at, now()); else new.done_at := null; end if;
  elsif new.col is distinct from old.col then
    new.col_desde := now();
    if new.col = 'feito' then new.done_at := coalesce(new.done_at, now()); else new.done_at := null; end if;
  end if;
  return new;
end $$;
drop trigger if exists tasks_col_sync on public.tasks;
create trigger tasks_col_sync before insert or update on public.tasks
  for each row execute function public.tasks_col_sync();

-- Item 40: prazo não vira mais tarefa duplicada. O prazo anda na aba Prazos do Board.
-- Qualquer caminho antigo que ainda tente criar tarefa com deadline_id (confirmar prazo,
-- prazo manual) é ignorado aqui, sem erro: a linha simplesmente não é gravada.
-- As tarefas antigas ligadas a prazo continuam como estão (escondidas do quadro de tarefas).
create or replace function public.tasks_sem_duplicar_prazo()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.deadline_id is not null then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists tasks_sem_duplicar_prazo on public.tasks;
create trigger tasks_sem_duplicar_prazo before insert on public.tasks
  for each row execute function public.tasks_sem_duplicar_prazo();

-- ---------------------------------------------------------------------
-- Prazos: etapa de trabalho e conferência por outra pessoa
-- ---------------------------------------------------------------------
alter table public.deadlines add column if not exists etapa text not null default 'a_fazer';
alter table public.deadlines add column if not exists etapa_desde timestamptz;
alter table public.deadlines add column if not exists enviado_conferencia_por uuid references auth.users(id) on delete set null;
alter table public.deadlines add column if not exists conferido_por uuid references auth.users(id) on delete set null;
alter table public.deadlines add column if not exists conferido_em timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'deadlines_etapa_check' and conrelid = 'public.deadlines'::regclass) then
    alter table public.deadlines add constraint deadlines_etapa_check
      check (etapa in ('a_fazer','fazendo','conferir','esperando','avisar_cliente','concluido'));
  end if;
end $$;

-- Etapa inicial: cumpridos em "concluido"; confirmados seguem a coluna da tarefa antiga (que duplicava o prazo).
-- Só na primeira aplicação (etapa_desde ainda vazia): rodar de novo não desfaz o que a equipe já moveu.
update public.deadlines set etapa = 'concluido' where status = 'cumprido' and etapa <> 'concluido';
update public.deadlines d
   set etapa = case t.col when 'fazendo' then 'fazendo' when 'revisao' then 'conferir' else d.etapa end
  from public.tasks t
 where t.deadline_id = d.id and t.office_id = d.office_id
   and d.status = 'confirmado' and d.etapa = 'a_fazer' and d.etapa_desde is null
   and t.col in ('fazendo','revisao');
update public.deadlines set etapa_desde = coalesce(done_at, confirmed_at, created_at) where etapa_desde is null;
alter table public.deadlines alter column etapa_desde set default now();

create index if not exists deadlines_office_etapa_idx on public.deadlines (office_id, etapa) where status in ('sugerido','confirmado');
create index if not exists deadlines_office_done_idx on public.deadlines (office_id, done_at) where status = 'cumprido';

/*
 * Regras do prazo, valendo para qualquer caminho de escrita do usuário (a service role fica de fora):
 *  - quem conferiu / quem enviou para conferência é sempre o usuário logado (não dá para "assinar" por outro);
 *  - status cumprido ⇄ etapa concluido andam juntos; reabrir limpa a conferência;
 *  - cumprir exige conferência por outra pessoa, salvo exceção de sócio, equipe de uma pessoa
 *    ou regra desligada (aí só sócio cumpre, como antes).
 */
create or replace function public.deadlines_regras()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_cfg jsonb;
  v_exigir boolean;
  v_dispensa boolean;
  v_socio boolean;
  v_membros int;
  v_user uuid := auth.uid();
  v_service boolean := coalesce(auth.role(), '') = 'service_role' or v_user is null;
begin
  -- assinatura da conferência
  if not v_service then
    if new.conferido_por is distinct from old.conferido_por and new.conferido_por is not null then
      -- só se confere um prazo que está (ou estava) na coluna de conferência
      if old.etapa is distinct from 'conferir' and new.etapa is distinct from 'conferir' then
        raise exception 'Só dá para conferir um prazo que está na conferência.' using errcode = 'P0001';
      end if;
      new.conferido_por := v_user;
      new.conferido_em := now();
    end if;
    if new.enviado_conferencia_por is distinct from old.enviado_conferencia_por then
      if new.enviado_conferencia_por is not null then
        new.enviado_conferencia_por := v_user;
      elsif new.etapa not in ('a_fazer','fazendo') then
        -- quem enviou para conferência não some sem o prazo voltar para o começo
        new.enviado_conferencia_por := old.enviado_conferencia_por;
      end if;
    end if;
  end if;
  if new.conferido_por is null then new.conferido_em := null; end if;

  -- status e etapa juntos
  if new.status = 'cumprido' and old.status is distinct from 'cumprido' then
    new.etapa := 'concluido';
    new.done_at := coalesce(new.done_at, now());
  elsif old.status = 'cumprido' and new.status is distinct from 'cumprido' then
    if new.etapa = 'concluido' then new.etapa := 'fazendo'; end if;
    new.done_at := null;
  elsif new.etapa = 'concluido' and new.status = 'confirmado' then
    new.status := 'cumprido';
    new.done_at := coalesce(new.done_at, now());
  end if;

  -- voltar para o começo invalida a conferência
  if new.etapa in ('a_fazer','fazendo') and old.etapa is distinct from new.etapa then
    new.conferido_por := null;
    new.conferido_em := null;
    new.enviado_conferencia_por := null;
  end if;

  if new.etapa is distinct from old.etapa then
    new.etapa_desde := now();
  end if;

  -- regra de conferência ao cumprir
  if new.status = 'cumprido' and old.status is distinct from 'cumprido' and not v_service then
    select config into v_cfg from public.board_settings where office_id = new.office_id;
    v_exigir := coalesce((v_cfg->>'exigirConferencia')::boolean, true);
    v_dispensa := coalesce((v_cfg->>'sociosDispensam')::boolean, true);
    v_socio := exists (select 1 from public.office_members m where m.office_id = new.office_id and m.user_id = v_user and m.role in ('owner','admin'));
    select count(*) into v_membros from public.office_members m where m.office_id = new.office_id;
    if not v_exigir then
      if not v_socio then
        raise exception 'Só sócios marcam prazo como cumprido.' using errcode = 'P0001';
      end if;
    elsif not ((v_socio and v_dispensa) or v_membros <= 1
               or (new.conferido_por is not null
                   and new.conferido_por is distinct from new.enviado_conferencia_por
                   and new.conferido_por is distinct from new.assigned_to)) then
      raise exception 'Prazo sem conferência por outra pessoa.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.deadlines_regras() from public, anon;
drop trigger if exists deadlines_regras on public.deadlines;
create trigger deadlines_regras before update on public.deadlines
  for each row execute function public.deadlines_regras();

-- ---------------------------------------------------------------------
-- Processos: etapa processual, área e sugestão dispensada
-- ---------------------------------------------------------------------
alter table public.processes add column if not exists etapa text not null default 'conhecimento';
alter table public.processes add column if not exists etapa_desde timestamptz;
alter table public.processes add column if not exists area text;
alter table public.processes add column if not exists etapa_ignorada text;
-- Sugestão de etapa lida com IA (item 135): só sugestão, quem move é o advogado
alter table public.processes add column if not exists etapa_sugerida text;
alter table public.processes add column if not exists etapa_sugerida_motivo text;
alter table public.processes add column if not exists etapa_sugerida_trecho text;
alter table public.processes add column if not exists etapa_ia_em timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'processes_etapa_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_etapa_check
      check (etapa in ('conhecimento','recursal','cumprimento','encerrado'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'processes_etapa_ignorada_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_etapa_ignorada_check
      check (etapa_ignorada is null or etapa_ignorada in ('conhecimento','recursal','cumprimento','encerrado'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'processes_etapa_sugerida_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_etapa_sugerida_check
      check ((etapa_sugerida is null or etapa_sugerida in ('conhecimento','recursal','cumprimento','encerrado'))
             and char_length(coalesce(etapa_sugerida_motivo, '')) <= 300
             and char_length(coalesce(etapa_sugerida_trecho, '')) <= 400);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'processes_area_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_area_check
      check (area is null or area in ('civel','trabalhista','previdenciario','familia','consumidor','tributario','criminal','empresarial','administrativo','outra'));
  end if;
end $$;

-- arquivados começam em "encerrado" (só na primeira vez: depois a etapa_desde já existe)
update public.processes set etapa = 'encerrado' where status = 'arquivado' and etapa = 'conhecimento' and etapa_desde is null;
update public.processes set etapa_desde = created_at where etapa_desde is null;
alter table public.processes alter column etapa_desde set default now();
create index if not exists processes_office_etapa_idx on public.processes (office_id, etapa);

create or replace function public.processes_etapa_sync()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.etapa is distinct from old.etapa then
    new.etapa_desde := now();
    new.etapa_ignorada := null;
    -- a sugestão foi aceita ou ficou velha
    new.etapa_sugerida := null;
    new.etapa_sugerida_motivo := null;
    new.etapa_sugerida_trecho := null;
  end if;
  if new.etapa_sugerida is null then
    new.etapa_sugerida_motivo := null;
    new.etapa_sugerida_trecho := null;
  end if;
  return new;
end $$;
drop trigger if exists processes_etapa_sync on public.processes;
create trigger processes_etapa_sync before update on public.processes
  for each row execute function public.processes_etapa_sync();

-- ---------------------------------------------------------------------
-- Histórico de movimentação na gaveta do Board: membros leem só os eventos do quadro
-- (a auditoria completa continua só para sócios, pela política "atividade: leitura").
-- ---------------------------------------------------------------------
drop policy if exists "atividade: membros leem o histórico do board" on public.activity_log;
create policy "atividade: membros leem o histórico do board" on public.activity_log for select to authenticated
  using (
    public.is_member(office_id)
    and entity in ('task','deadline','process')
    and action in (
      'task.created','task.updated','task.moved','task.archived','task.restored',
      'deadline.manual','deadline.confirmed','deadline.etapa','deadline.done','deadline.assigned',
      'deadline.conferencia_ok','deadline.conferencia_devolvida','deadline.conferido','deadline.conferido_desfeito','deadline.recalculated',
      'process.etapa','process.area'
    )
  );

-- ---------------------------------------------------------------------
-- Atualização em tempo real entre membros (o Realtime respeita o RLS de leitura)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['tasks','deadlines','processes'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;


-- =====================================================================
-- 20261206000006_processos.sql
-- =====================================================================
-- =====================================================================
-- Processos: valor da causa, origem dos campos, partes do processo,
-- busca por partes e cliente, visão com prazos e novidades.
-- Itens 43, 46, 72, 73, 74 do backlog. Idempotente.
--
-- Área (processes.area) e fase (processes.etapa) já existem desde 20261206000005_board.sql;
-- aqui só garantimos as colunas (se o Board ainda não rodou) com a MESMA lista de valores.
-- A "fase" da tela de Processos é a própria etapa do Board: uma coluna só para os dois módulos.
-- =====================================================================

-- ---------- Colunas novas em processes (itens 72 e 73) ----------
alter table public.processes add column if not exists area text;
alter table public.processes add column if not exists etapa text not null default 'conhecimento';
alter table public.processes add column if not exists valor_causa_cents bigint;
-- De onde veio cada campo: {"classe":"djen","area":"ia","orgao":"manual","fase":"ia", ...}
alter table public.processes add column if not exists campos_origem jsonb not null default '{}'::jsonb;
-- Texto de busca (número, classe, vara, tribunal, cliente e partes), mantido por gatilho (item 74)
alter table public.processes add column if not exists search_text text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'processes_area_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_area_check
      check (area is null or area in ('civel','trabalhista','previdenciario','familia','consumidor','tributario','criminal','empresarial','administrativo','outra'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'processes_etapa_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_etapa_check
      check (etapa in ('conhecimento','recursal','cumprimento','encerrado'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'processes_valor_causa_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_valor_causa_check check (valor_causa_cents is null or valor_causa_cents >= 0);
  end if;
end $$;

comment on column public.processes.valor_causa_cents is 'Valor da causa em centavos.';
comment on column public.processes.campos_origem is 'Origem por campo (tribunal, classe, orgao, area, fase, valor_causa): manual | djen | ia.';

create index if not exists processes_office_area_idx on public.processes (office_id, area) where area is not null;
create index if not exists processes_office_resp_idx on public.processes (office_id, responsible_id);

-- Apoio à visão process_overview
create index if not exists publications_process_idx on public.publications (process_id, data_disponibilizacao desc) where process_id is not null;
create index if not exists deadlines_process_idx on public.deadlines (process_id, data_fim) where process_id is not null;

-- ---------- Partes do processo (item 46) ----------
create table if not exists public.process_parties (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid not null references public.processes(id) on delete cascade,
  nome text not null check (char_length(btrim(nome)) between 2 and 200),
  nome_norm text generated always as (btrim(regexp_replace(public.norm_busca(nome), '\s+', ' ', 'g'))) stored,
  polo text not null default 'outro' check (polo in ('ativo','passivo','terceiro','outro')),
  documento text check (documento is null or char_length(documento) <= 20),
  client_id uuid references public.clients(id) on delete set null,
  origem text not null default 'manual' check (origem in ('manual','djen','ia')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create unique index if not exists process_parties_uniq on public.process_parties (process_id, polo, nome_norm);
create index if not exists process_parties_office_idx on public.process_parties (office_id, process_id);
create index if not exists process_parties_client_idx on public.process_parties (client_id) where client_id is not null;

-- office_id sempre o do processo (nunca o que veio do cliente)
create or replace function public.process_parties_set_office()
returns trigger language plpgsql set search_path = '' as $$
begin
  select p.office_id into new.office_id from public.processes p where p.id = new.process_id;
  if new.office_id is null then
    raise exception 'processo não encontrado' using errcode = '23503';
  end if;
  return new;
end $$;
drop trigger if exists process_parties_office on public.process_parties;
create trigger process_parties_office before insert or update of process_id, office_id on public.process_parties
  for each row execute function public.process_parties_set_office();

alter table public.process_parties enable row level security;
drop policy if exists "process_parties: membros leem" on public.process_parties;
drop policy if exists "process_parties: membros inserem" on public.process_parties;
drop policy if exists "process_parties: membros editam" on public.process_parties;
drop policy if exists "process_parties: membros excluem" on public.process_parties;
create policy "process_parties: membros leem" on public.process_parties for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
create policy "process_parties: membros inserem" on public.process_parties for insert to authenticated
  with check (public.is_member(office_id) and public.office_has_access(office_id));
create policy "process_parties: membros editam" on public.process_parties for update to authenticated
  using (public.is_member(office_id)) with check (public.is_member(office_id));
create policy "process_parties: membros excluem" on public.process_parties for delete to authenticated
  using (public.is_member(office_id));
revoke all on public.process_parties from anon;
grant select, insert, update, delete on public.process_parties to authenticated;

-- ---------- Busca por partes e cliente (item 74) ----------
-- Sem security definer: quem grava só enxerga (pelo RLS) clientes e partes do próprio escritório.
create or replace function public.processes_search_trg()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.search_text := btrim(regexp_replace(
    coalesce(new.numero, '') || ' ' ||
    public.norm_busca(concat_ws(' ',
      new.numero_mask, new.tribunal, new.classe, new.orgao,
      (select c.name from public.clients c where c.id = new.client_id),
      (select string_agg(pp.nome, ' ') from public.process_parties pp where pp.process_id = new.id))),
    '\s+', ' ', 'g'));
  return new;
end $$;
revoke all on function public.processes_search_trg() from public, anon, authenticated;
drop trigger if exists processes_search on public.processes;
-- Só nas colunas que entram na busca (o sync do DataJud grava processes com frequência).
-- search_text está na lista: os gatilhos abaixo pedem o recálculo gravando search_text = null.
create trigger processes_search before insert or update of numero, numero_mask, tribunal, classe, orgao, client_id, search_text
  on public.processes
  for each row execute function public.processes_search_trg();

-- Parte incluída/alterada/excluída: recalcula a busca do processo (o gatilho acima refaz o texto)
create or replace function public.process_parties_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('INSERT', 'UPDATE') then
    update public.processes set search_text = null where id = new.process_id;
  end if;
  if tg_op = 'DELETE' then
    update public.processes set search_text = null where id = old.process_id;
  elsif tg_op = 'UPDATE' and old.process_id is distinct from new.process_id then
    update public.processes set search_text = null where id = old.process_id;
  end if;
  return null;
end $$;
revoke all on function public.process_parties_touch() from public, anon, authenticated;
drop trigger if exists process_parties_touch on public.process_parties;
create trigger process_parties_touch after insert or update of nome, process_id or delete on public.process_parties
  for each row execute function public.process_parties_touch();

-- Cliente renomeado: atualiza a busca dos processos dele
create or replace function public.clients_name_touch_processes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.name is distinct from old.name then
    update public.processes set search_text = null where client_id = new.id;
  end if;
  return null;
end $$;
revoke all on function public.clients_name_touch_processes() from public, anon, authenticated;
drop trigger if exists clients_name_processes on public.clients;
create trigger clients_name_processes after update of name on public.clients
  for each row execute function public.clients_name_touch_processes();

-- Publicação ligada a processo: as partes do DJEN (destinatários com polo) entram no processo
create or replace function public.publications_to_parties()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.process_id is null then return null; end if;
  if tg_op = 'UPDATE' and old.process_id is not distinct from new.process_id then return null; end if;
  if jsonb_typeof(new.destinatarios) is distinct from 'array' then return null; end if;
  -- roda como definer: só liga partes a processo do MESMO escritório da publicação
  if not exists (select 1 from public.processes pr where pr.id = new.process_id and pr.office_id = new.office_id) then
    return null;
  end if;
  insert into public.process_parties (office_id, process_id, nome, polo, origem)
  select new.office_id, new.process_id, x.nome_t, x.polo_n, 'djen'
  from (
    select left(btrim(regexp_replace(d->>'nome', '\s+', ' ', 'g')), 200) as nome_t,
           case upper(left(coalesce(d->>'polo', ''), 1))
             when 'A' then 'ativo' when 'P' then 'passivo' when 'T' then 'terceiro' else 'outro' end as polo_n
    from jsonb_array_elements(new.destinatarios) d
    where jsonb_typeof(d) = 'object' and char_length(btrim(coalesce(d->>'nome', ''))) >= 2
  ) x
  on conflict (process_id, polo, nome_norm) do nothing;
  return null;
exception when others then
  -- parte é complemento: nunca impede gravar/vincular a publicação
  return null;
end $$;
revoke all on function public.publications_to_parties() from public, anon, authenticated;
drop trigger if exists publications_parties on public.publications;
create trigger publications_parties after insert or update of process_id on public.publications
  for each row execute function public.publications_to_parties();

-- Carga inicial: partes das publicações já ligadas
insert into public.process_parties (office_id, process_id, nome, polo, origem)
select p.office_id, p.process_id,
       left(btrim(regexp_replace(d->>'nome', '\s+', ' ', 'g')), 200),
       case upper(left(coalesce(d->>'polo', ''), 1))
         when 'A' then 'ativo' when 'P' then 'passivo' when 'T' then 'terceiro' else 'outro' end,
       'djen'
from public.publications p
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(p.destinatarios) = 'array' then p.destinatarios else '[]'::jsonb end) d
where p.process_id is not null
  and jsonb_typeof(d) = 'object'
  and char_length(btrim(coalesce(d->>'nome', ''))) >= 2
on conflict (process_id, polo, nome_norm) do nothing;

-- Carga inicial do texto de busca (o gatilho calcula)
update public.processes set search_text = null where search_text is null;

-- Opclass qualificado com o schema real do pg_trgm (public ou extensions; ver 20261205000002_app.sql)
do $$
declare s text;
begin
  select n.nspname into s from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm';
  if s is null then raise exception 'pg_trgm não está instalada'; end if;
  if not exists (select 1 from pg_class where relname = 'processes_search_trgm' and relnamespace = 'public'::regnamespace) then
    execute format('create index processes_search_trgm on public.processes using gin (search_text %I.gin_trgm_ops)', s);
  end if;
end $$;

-- ---------- Visão de processos com prazo, novidades e prioridade (item 43) ----------
-- security_invoker: respeita o RLS de quem consulta. Recriada (drop) para poder mudar colunas.
drop view if exists public.process_overview;
create view public.process_overview with (security_invoker = true) as
select
  p.id, p.office_id, p.numero, p.numero_mask, p.tribunal, p.classe, p.orgao, p.area, p.etapa, p.status, p.polo,
  p.valor_causa_cents, p.client_id, c.name as client_name, p.responsible_id, p.created_at, p.search_text,
  d.data_fim as prox_fim,
  d.meta_interna as prox_meta,
  d.status::text as prox_status,
  coalesce(s.sugeridos, 0)::int as sugeridos,
  coalesce(n.novas, 0)::int as novas,
  u.ultima as ultima_mov,
  coalesce(u.ultima, (p.created_at at time zone 'America/Sao_Paulo')::date) as parado_desde,
  (p.status <> 'arquivado' and (
     coalesce(s.sugeridos, 0) > 0
     or (d.data_fim is not null and d.data_fim <= (now() at time zone 'America/Sao_Paulo')::date + 7)
     or (d.meta_interna is not null and d.meta_interna <= (now() at time zone 'America/Sao_Paulo')::date)
  )) as precisa,
  (coalesce(n.novas, 0) > 0) as novidade
from public.processes p
left join public.clients c on c.id = p.client_id
left join lateral (
  select dl.data_fim, dl.meta_interna, dl.status
  from public.deadlines dl
  where dl.process_id = p.id and dl.office_id = p.office_id
    and dl.status in ('sugerido', 'confirmado') and dl.done_at is null
  order by dl.data_fim asc nulls last
  limit 1
) d on true
left join lateral (
  select count(*) as sugeridos from public.deadlines dl
  where dl.process_id = p.id and dl.office_id = p.office_id and dl.status = 'sugerido' and dl.done_at is null
) s on true
left join lateral (
  select count(*) as novas from public.publications pu
  where pu.process_id = p.id and pu.office_id = p.office_id and pu.status = 'nova' and pu.ativo
) n on true
left join lateral (
  select max(pu.data_disponibilizacao) as ultima from public.publications pu
  where pu.process_id = p.id and pu.office_id = p.office_id
) u on true;

revoke all on public.process_overview from anon;
grant select on public.process_overview to authenticated;

-- Contadores das abas numa consulta só
create or replace function public.process_counts(p_office uuid)
returns table (precisam bigint, novidade bigint, ativos bigint, encerrados bigint, total bigint)
language sql stable security invoker set search_path = '' as $$
  select
    count(*) filter (where o.precisa),
    count(*) filter (where o.novidade),
    count(*) filter (where o.status <> 'arquivado'),
    count(*) filter (where o.status = 'arquivado'),
    count(*)
  from public.process_overview o
  where o.office_id = p_office;
$$;
revoke all on function public.process_counts(uuid) from public, anon;
grant execute on function public.process_counts(uuid) to authenticated, service_role;

-- PostgREST: recarrega o cache do esquema (view e função novas)
notify pgrst, 'reload schema';


-- =====================================================================
-- 20261206000007_shell.sql
-- =====================================================================
-- =====================================================================
-- Shell, notificações, clientes e central de suporte
--  - profiles.prefs (dicas vistas, visita, primeiros passos) e preferências de aviso
--  - push_subscriptions.device_label / last_seen_at (lista de aparelhos)
--  - notifications.kind (categoria) e "excluir a própria notificação"
--  - clients.preferred_channel e CPF/CNPJ único por escritório
--  - support_tickets / support_messages com RLS
-- Idempotente.
-- =====================================================================

-- ---------- Preferências do usuário (itens 29, 81, 62, 109, 117) ----------
alter table public.profiles add column if not exists prefs jsonb not null default '{}'::jsonb;
alter table public.profiles add column if not exists digest_enabled boolean not null default true;
alter table public.profiles add column if not exists digest_hour smallint not null default 7;
alter table public.profiles add column if not exists notify_publications boolean not null default true;
alter table public.profiles add column if not exists notify_tasks boolean not null default true;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_digest_hour_check' and conrelid = 'public.profiles'::regclass) then
    alter table public.profiles add constraint profiles_digest_hour_check check (digest_hour between 5 and 11);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_prefs_object_check' and conrelid = 'public.profiles'::regclass) then
    alter table public.profiles add constraint profiles_prefs_object_check check (jsonb_typeof(prefs) = 'object' and octet_length(prefs::text) < 8192);
  end if;
end $$;

comment on column public.profiles.prefs is 'Preferências de interface: {tips:{<tela>:true}, tour_done, passos_ocultos, densidade}.';
comment on column public.profiles.digest_enabled is 'Resumo da manhã (prazos do dia, a confirmar, publicações novas).';
comment on column public.profiles.digest_hour is 'Hora de Brasília (5 a 11) do resumo da manhã.';
comment on column public.profiles.notify_publications is 'Aviso de publicação nova no sino e no celular.';
comment on column public.profiles.notify_tasks is 'Aviso de tarefa atribuída ou movida.';

-- ---------- Aparelhos com push ----------
alter table public.push_subscriptions add column if not exists device_label text;
alter table public.push_subscriptions add column if not exists last_seen_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'push_device_label_len' and conrelid = 'public.push_subscriptions'::regclass) then
    alter table public.push_subscriptions add constraint push_device_label_len check (device_label is null or char_length(device_label) <= 80);
  end if;
end $$;
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

-- ---------- Notificações: categoria e limpeza pelo dono ----------
alter table public.notifications add column if not exists kind text;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notifications' and policyname = 'notificações: dono exclui') then
    create policy "notificações: dono exclui" on public.notifications for delete to authenticated using (user_id = auth.uid());
  end if;
end $$;
create index if not exists notifications_user_unread_idx on public.notifications (user_id) where read_at is null;

-- ---------- Clientes: canal preferido (75) e documento único (76) ----------
alter table public.clients add column if not exists preferred_channel text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_preferred_channel_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_preferred_channel_check
      check (preferred_channel is null or preferred_channel in ('ligacao','whatsapp','email','nenhum'));
  end if;
end $$;

-- Índice único só se ainda não houver duplicados (senão a migração falharia); o app confere de qualquer forma.
do $$
begin
  if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'clients_office_document_uniq') then
    if not exists (
      select 1 from public.clients where document is not null and document <> ''
      group by office_id, document having count(*) > 1
    ) then
      create unique index clients_office_document_uniq on public.clients (office_id, document)
        where document is not null and document <> '';
    else
      raise notice 'clients: há CPF/CNPJ duplicados; índice único não criado. Resolva os duplicados e rode de novo.';
    end if;
  end if;
end $$;

-- ---------- Central de suporte (114) ----------
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null check (char_length(subject) between 3 and 140),
  category text not null default 'duvida' check (category in ('duvida','prazo','captura','cobranca','sugestao','erro')),
  status text not null default 'aberto' check (status in ('aberto','respondido','resolvido')),
  context jsonb not null default '{}'::jsonb check (jsonb_typeof(context) = 'object' and octet_length(context::text) < 4096),
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists support_tickets_office_idx on public.support_tickets (office_id, last_message_at desc);
create index if not exists support_tickets_user_idx on public.support_tickets (user_id, last_message_at desc);
create index if not exists support_tickets_status_idx on public.support_tickets (status, last_message_at desc);

create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  from_staff boolean not null default false,
  body text not null check (char_length(body) between 1 and 5000),
  created_at timestamptz not null default now()
);
create index if not exists support_messages_ticket_idx on public.support_messages (ticket_id, created_at);

alter table public.support_tickets enable row level security;
alter table public.support_messages enable row level security;
revoke all on public.support_tickets from anon;
revoke all on public.support_messages from anon;
grant select, insert on public.support_tickets to authenticated;
grant select, insert on public.support_messages to authenticated;
grant all on public.support_tickets to service_role;
grant all on public.support_messages to service_role;

-- Quem vê o chamado: quem abriu, sócios do escritório e admin da plataforma.
create or replace function public.can_see_ticket(t uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.support_tickets s
    where s.id = t and (
      (s.user_id = auth.uid() and public.is_member(s.office_id))
      or public.is_office_admin(s.office_id)
      or public.is_platform_admin()
    )
  );
$$;
revoke all on function public.can_see_ticket(uuid) from public, anon;
grant execute on function public.can_see_ticket(uuid) to authenticated, service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'support_tickets' and policyname = 'suporte: ver chamados') then
    create policy "suporte: ver chamados" on public.support_tickets for select to authenticated
      using ((user_id = auth.uid() and public.is_member(office_id)) or public.is_office_admin(office_id) or public.is_platform_admin());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'support_tickets' and policyname = 'suporte: abrir chamado') then
    create policy "suporte: abrir chamado" on public.support_tickets for insert to authenticated
      with check (user_id = auth.uid() and public.is_member(office_id) and status = 'aberto');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'support_messages' and policyname = 'suporte: ver mensagens') then
    create policy "suporte: ver mensagens" on public.support_messages for select to authenticated
      using (public.can_see_ticket(ticket_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'support_messages' and policyname = 'suporte: escrever mensagem') then
    create policy "suporte: escrever mensagem" on public.support_messages for insert to authenticated
      with check (author_id = auth.uid() and not from_staff and public.can_see_ticket(ticket_id));
  end if;
end $$;

-- "Resposta nova não vista" por quem abriu (badge da Ajuda some quando a pessoa abre o chamado).
alter table public.support_tickets add column if not exists user_unread boolean not null default false;
create index if not exists support_tickets_unread_idx on public.support_tickets (user_id) where user_unread;

-- Anexos da mensagem: [{ "path": "<office>/<ticket>/<arquivo>", "name": "print.png", "size": 12345, "mime": "image/png" }]
alter table public.support_messages add column if not exists attachments jsonb not null default '[]'::jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'support_messages_attachments_check' and conrelid = 'public.support_messages'::regclass) then
    alter table public.support_messages add constraint support_messages_attachments_check
      check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 5 and octet_length(attachments::text) < 4096);
  end if;
end $$;

-- Nova mensagem atualiza o chamado: do cliente reabre; da equipe marca "respondido" e "não visto".
create or replace function public.support_message_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.support_tickets
     set last_message_at = new.created_at,
         status = case when new.from_staff then 'respondido' else 'aberto' end,
         user_unread = new.from_staff
   where id = new.ticket_id;
  return new;
end $$;
revoke all on function public.support_message_touch() from public, anon, authenticated;

drop trigger if exists support_messages_touch on public.support_messages;
create trigger support_messages_touch after insert on public.support_messages
  for each row execute function public.support_message_touch();

-- Anexos dos chamados: bucket privado. Sem políticas em storage.objects de propósito:
-- envio e leitura só pelo servidor (/app/ajuda/suporte/anexo), que confere o chamado e devolve URL assinada.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('suporte-anexos', 'suporte-anexos', false, 4194304,
        array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

-- ---------- profiles.prefs: gravação atômica (sem perder chave gravada por outra tela ao mesmo tempo) ----------
-- Sem security definer: vale o RLS "perfil: editar o próprio". p_tip marca uma dica como vista sem reescrever as outras.
create or replace function public.profile_prefs_merge(p_patch jsonb default '{}'::jsonb, p_tip text default null)
returns jsonb language plpgsql set search_path = '' as $$
declare v jsonb;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'prefs inválidas' using errcode = '22023';
  end if;
  update public.profiles p
     set prefs = case
           when p_tip is null then coalesce(p.prefs, '{}'::jsonb) || p_patch
           else coalesce(p.prefs, '{}'::jsonb) || p_patch
                || jsonb_build_object('tips', coalesce(p.prefs->'tips', '{}'::jsonb) || jsonb_build_object(left(p_tip, 30), true))
         end
   where p.id = auth.uid()
  returning p.prefs into v;
  return v;
end $$;
revoke all on function public.profile_prefs_merge(jsonb, text) from public, anon;
grant execute on function public.profile_prefs_merge(jsonb, text) to authenticated;


-- =====================================================================
-- 20261206000008_djen.sql
-- =====================================================================
-- =====================================================================
-- DJEN e andamentos (rodada 2026-12-06)
--  - Item 38:  publications.categoria (leia_decida | prazo | so_ciencia | pauta | outros)
--  - Item 103: publication_oabs (todas as OABs do escritório que aparecem na comunicação) + oab_volume()
--  - Item 116: process_movements (andamentos do DataJud), colunas datajud_* em processes, tribunal_reads
--  - Item 132: bucket privado "certidoes" (cópia do PDF da certidão por hash)
--  - Rechecagem diária de cancelamentos: djen_recheck_numeros()
--  - Escape de OAB presa num dia gigante: oabs.djen_stuck_* e djen_dias_pulados
-- Idempotente. Tabelas novas com RLS; escrita só pela service role; nada para anon.
-- =====================================================================

-- ---------- Item 38: categoria da publicação ----------
alter table public.publications add column if not exists categoria text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'publications_categoria_check' and conrelid = 'public.publications'::regclass) then
    alter table public.publications add constraint publications_categoria_check
      check (categoria is null or categoria in ('leia_decida','prazo','so_ciencia','pauta','outros'));
  end if;
end $$;

comment on column public.publications.categoria is
  'Triagem: leia_decida (exige leitura/decisão, sem prazo), prazo (gerou prazo), so_ciencia, pauta (pauta de julgamento), outros. Nulo = aguardando leitura.';

-- (20261206000003 já criou publications_office_categoria_idx só com (office_id, categoria); este cobre a lista ordenada)
create index if not exists publications_office_cat_data_idx
  on public.publications (office_id, categoria, data_disponibilizacao desc);

-- Preenche as linhas antigas (só onde ainda está nulo)
update public.publications p set categoria = 'prazo'
 where p.categoria is null
   and exists (select 1 from public.deadlines d where d.publication_id = p.id and d.status::text in ('sugerido','confirmado','cumprido'));

update public.publications p set categoria = 'pauta'
 where p.categoria is null
   and (p.tipo_comunicacao ilike '%pauta%' or p.tipo_documento ilike '%pauta%');

update public.publications p set categoria = 'so_ciencia'
 where p.categoria is null
   and (p.tipo_comunicacao ilike 'lista de distribui%'
        or (p.ai_status = 'done' and p.ai_json ? 'exige_providencia' and (p.ai_json->>'exige_providencia') = 'false'));

update public.publications p set categoria = 'leia_decida'
 where p.categoria is null
   and (p.ai_status in ('done','skipped') or (p.ai_status = 'error' and p.ai_attempts >= 3));

-- ---------- Item 103: publicação x OABs do escritório ----------
create table if not exists public.publication_oabs (
  publication_id uuid not null references public.publications(id) on delete cascade,
  oab_id uuid not null references public.oabs(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (publication_id, oab_id)
);
create index if not exists publication_oabs_oab_idx on public.publication_oabs (oab_id);
create index if not exists publication_oabs_office_idx on public.publication_oabs (office_id);

alter table public.publication_oabs enable row level security;
revoke all on public.publication_oabs from anon;
revoke insert, update, delete on public.publication_oabs from authenticated;
grant select on public.publication_oabs to authenticated;
grant all on public.publication_oabs to service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'publication_oabs' and policyname = 'publication_oabs: membros leem') then
    create policy "publication_oabs: membros leem" on public.publication_oabs for select to authenticated
      using (public.is_member(office_id) or public.is_platform_admin());
  end if;
end $$;

-- Preenche a partir do que já existe: a OAB gravada na publicação...
insert into public.publication_oabs (publication_id, oab_id, office_id)
select p.id, p.oab_id, p.office_id
  from public.publications p
  join public.oabs o on o.id = p.oab_id and o.office_id = p.office_id
 where p.oab_id is not null
on conflict do nothing;

-- ...e as demais OABs do escritório que aparecem entre os advogados intimados
insert into public.publication_oabs (publication_id, oab_id, office_id)
select distinct p.id, o.id, p.office_id
  from public.publications p
  cross join lateral jsonb_array_elements(case when jsonb_typeof(p.advogados) = 'array' then p.advogados else '[]'::jsonb end) a
  join public.oabs o
    on o.office_id = p.office_id
   and upper(o.uf) = upper(coalesce(a->>'uf_oab', ''))
   and ltrim(regexp_replace(o.number, '\D', '', 'g'), '0') = ltrim(regexp_replace(coalesce(a->>'numero_oab', ''), '\D', '', 'g'), '0')
   and ltrim(regexp_replace(o.number, '\D', '', 'g'), '0') <> ''
on conflict do nothing;

-- Volume de publicações por OAB do escritório (para a tela de Captura)
create or replace function public.oab_volume(p_office uuid, p_desde date default null)
returns table (oab_id uuid, total bigint, recentes bigint, ultima date)
language sql stable security definer set search_path = '' as $$
  select po.oab_id,
         count(*)::bigint,
         count(*) filter (where p.data_disponibilizacao >= coalesce(p_desde, ((now() at time zone 'America/Sao_Paulo')::date - 30)))::bigint,
         max(p.data_disponibilizacao)
    from public.publication_oabs po
    join public.publications p on p.id = po.publication_id
   where po.office_id = p_office
     and (public.is_member(p_office) or public.is_platform_admin() or auth.role() = 'service_role')
   group by po.oab_id;
$$;
revoke all on function public.oab_volume(uuid, date) from public, anon;
grant execute on function public.oab_volume(uuid, date) to authenticated, service_role;

-- ---------- Escape de OAB presa num dia gigante ----------
alter table public.oabs add column if not exists djen_stuck_day date;              -- dia em que a leitura parou
alter table public.oabs add column if not exists djen_stuck_runs smallint not null default 0;
alter table public.oabs add column if not exists djen_stuck_page int;              -- página para retomar
alter table public.oabs add column if not exists djen_dias_pulados date[] not null default '{}'::date[];

-- ---------- Rechecagem diária de cancelamentos ----------
create index if not exists publications_recheck_idx
  on public.publications (numero_processo, data_disponibilizacao)
  where ativo and numero_processo is not null;

create or replace function public.djen_recheck_numeros(p_desde date, p_depois text, p_limite int)
returns table (numero text)
language sql stable security definer set search_path = '' as $$
  -- só escritórios com acesso (ativos, inadimplentes ou em teste válido)
  select distinct p.numero_processo
    from public.publications p
    join public.offices f on f.id = p.office_id
   where p.ativo
     and p.numero_processo is not null
     and p.data_disponibilizacao >= p_desde
     and p.numero_processo > coalesce(p_depois, '')
     and (f.status in ('active','past_due') or (f.status = 'trialing' and f.trial_ends_at > now()))
   order by 1
   limit least(greatest(coalesce(p_limite, 200), 1), 1000);
$$;
revoke all on function public.djen_recheck_numeros(date, text, int) from public, anon, authenticated;
grant execute on function public.djen_recheck_numeros(date, text, int) to service_role;

-- ---------- Item 116: andamentos (DataJud) ----------
alter table public.processes add column if not exists datajud_checked_at timestamptz;
alter table public.processes add column if not exists datajud_atualizado_em timestamptz;   -- dataHoraUltimaAtualizacao do DataJud
alter table public.processes add column if not exists ultimo_andamento_at timestamptz;     -- data do andamento mais recente
alter table public.processes add column if not exists ultimo_andamento text;               -- nome do andamento mais recente
alter table public.processes add column if not exists datajud_erro text;

create index if not exists processes_datajud_fila_idx
  on public.processes (datajud_checked_at nulls first);

create table if not exists public.process_movements (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid not null references public.processes(id) on delete cascade,
  fonte text not null default 'datajud',
  chave text not null,                 -- identidade do andamento na fonte (grau|código|data|nome)
  codigo int,                          -- código da Tabela Processual Unificada (TPU) do CNJ
  nome text not null,
  descricao text,                      -- nome + complementos, pronto para exibir
  data_hora timestamptz not null,
  grau text,
  orgao text,
  complementos jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (process_id, chave)
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'process_movements_fonte_check' and conrelid = 'public.process_movements'::regclass) then
    alter table public.process_movements add constraint process_movements_fonte_check check (fonte in ('datajud'));
  end if;
end $$;

create index if not exists process_movements_process_idx on public.process_movements (process_id, data_hora desc);
create index if not exists process_movements_office_idx on public.process_movements (office_id, data_hora desc);

alter table public.process_movements enable row level security;
revoke all on public.process_movements from anon;
revoke insert, update, delete on public.process_movements from authenticated;
grant select on public.process_movements to authenticated;
grant all on public.process_movements to service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'process_movements' and policyname = 'process_movements: membros leem') then
    create policy "process_movements: membros leem" on public.process_movements for select to authenticated
      using (public.is_member(office_id) or public.is_platform_admin());
  end if;
end $$;

-- Situação da leitura por tribunal (DataJud e outras fontes). Sem dado de escritório.
create table if not exists public.tribunal_reads (
  fonte text not null,
  tribunal text not null,
  last_ok_at timestamptz,
  last_error_at timestamptz,
  last_error text,
  lidos_ultima_rodada int not null default 0,
  erros_ultima_rodada int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (fonte, tribunal)
);

alter table public.tribunal_reads enable row level security;
revoke all on public.tribunal_reads from anon;
revoke insert, update, delete on public.tribunal_reads from authenticated;
grant select on public.tribunal_reads to authenticated;
grant all on public.tribunal_reads to service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'tribunal_reads' and policyname = 'tribunal_reads: usuários leem') then
    create policy "tribunal_reads: usuários leem" on public.tribunal_reads for select to authenticated
      using (auth.uid() is not null);
  end if;
end $$;

-- ---------- Item 132: cópia das certidões (bucket privado; acesso só pela rota do servidor) ----------
insert into storage.buckets (id, name, public)
values ('certidoes', 'certidoes', false)
on conflict (id) do nothing;


-- =====================================================================
-- 20261206000009_correcoes.sql
-- =====================================================================
-- =====================================================================
-- Correções da revisão: modo leitura também no banco e telefone só com dígitos.
-- Idempotente. Não cria tabela nova; nada para anon.
-- =====================================================================

-- ---------- Acesso do escritório (mesma regra de officeHasAccess em src/lib/auth.ts) ----------
-- Já corrigido em 20261204000003_functions.sql; repetido aqui para garantir a regra
-- mesmo em bancos onde aquela migração foi aplicada numa versão antiga.
create or replace function public.office_has_access(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.offices f where f.id = o and (
    f.status in ('active','past_due') or (f.status = 'trialing' and f.trial_ends_at > now())
  ));
$$;
revoke all on function public.office_has_access(uuid) from public, anon;
grant execute on function public.office_has_access(uuid) to authenticated, service_role;

-- ---------- Modo leitura no banco ----------
-- As server actions já recusam escrita com o escritório bloqueado (ctxWithAccess), mas as políticas
-- de UPDATE/DELETE do init só conferiam is_member: com a chave anon + sessão dava para editar pela API.
-- Políticas RESTRICTIVE somam (AND) com as permissivas existentes e com as que outras migrações criarem,
-- sem substituí-las. O service role (crons, webhooks, robô do DJEN) ignora RLS e não é afetado.
-- Tabelas de dados do trabalho (as antigas e as das migrações 20261206*). Ficam de fora, de propósito:
-- offices/office_members/office_invites/office_roles/member_permissions (gestão da equipe e cobrança),
-- subscriptions/payments (assinatura precisa funcionar justamente no modo leitura), notifications,
-- push_subscriptions, support_tickets/support_messages (o cliente bloqueado precisa falar com o suporte)
-- e calendar_feeds (revogar um link de agenda vazado tem de continuar possível).
-- Tabela que ainda não existe, ou sem coluna office_id, é pulada; rode de novo depois das outras migrações.
do $$
declare
  t text;
begin
  foreach t in array array[
    'oabs','clients','processes','publications','deadlines','events','tasks','financial_entries',
    'fin_contracts','fin_expenses','fin_levantamentos','fin_payments','fin_contacts','fin_settings',
    'task_labels','checklist_templates','board_settings','process_parties','process_movements','import_batches'
  ] loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = t and column_name = 'office_id') then
      continue;
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || ': escrita exige acesso (insert)') then
      execute format(
        'create policy %I on public.%I as restrictive for insert to authenticated with check (public.office_has_access(office_id))',
        t || ': escrita exige acesso (insert)', t);
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || ': escrita exige acesso (update)') then
      execute format(
        'create policy %I on public.%I as restrictive for update to authenticated using (public.office_has_access(office_id)) with check (public.office_has_access(office_id))',
        t || ': escrita exige acesso (update)', t);
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || ': escrita exige acesso (delete)') then
      execute format(
        'create policy %I on public.%I as restrictive for delete to authenticated using (public.office_has_access(office_id))',
        t || ': escrita exige acesso (delete)', t);
    end if;
  end loop;
end $$;

-- ---------- Telefone de cliente só com dígitos ----------
-- createClientAction/updateClientAction passaram a gravar só dígitos; normaliza o legado
-- (clients.search_text é coluna gerada e se recalcula sozinha).
update public.clients
   set phone = nullif(regexp_replace(phone, '\D', '', 'g'), '')
 where phone is not null and phone ~ '\D';

-- ---------- Vínculos só dentro do mesmo escritório (multi-tenant no banco) ----------
-- As FKs (process_id, client_id, deadline_id, publication_id) não olham o escritório, e a API pública
-- (chave anon + sessão) aceita qualquer uuid. Sem isto, um membro poderia ligar a sua tarefa/prazo/
-- lançamento a um processo ou cliente de OUTRO escritório (e gatilhos definer, como as partes vindas
-- da publicação, gravariam no escritório alheio). Confere só quando o vínculo ou o office_id mudam.
create or replace function public.guard_same_office_refs()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  j jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  v_office uuid := (j->>'office_id')::uuid;
  mudou_office boolean := tg_op = 'INSERT' or (o->>'office_id') is distinct from (j->>'office_id');
begin
  if j ? 'process_id' and j->>'process_id' is not null
     and (mudou_office or (o->>'process_id') is distinct from (j->>'process_id'))
     and not exists (select 1 from public.processes x where x.id = (j->>'process_id')::uuid and x.office_id = v_office) then
    raise exception 'Processo não pertence ao escritório.' using errcode = '42501';
  end if;
  if j ? 'client_id' and j->>'client_id' is not null
     and (mudou_office or (o->>'client_id') is distinct from (j->>'client_id'))
     and not exists (select 1 from public.clients x where x.id = (j->>'client_id')::uuid and x.office_id = v_office) then
    raise exception 'Cliente não pertence ao escritório.' using errcode = '42501';
  end if;
  if j ? 'deadline_id' and j->>'deadline_id' is not null
     and (mudou_office or (o->>'deadline_id') is distinct from (j->>'deadline_id'))
     and not exists (select 1 from public.deadlines x where x.id = (j->>'deadline_id')::uuid and x.office_id = v_office) then
    raise exception 'Prazo não pertence ao escritório.' using errcode = '42501';
  end if;
  if j ? 'publication_id' and j->>'publication_id' is not null
     and (mudou_office or (o->>'publication_id') is distinct from (j->>'publication_id'))
     and not exists (select 1 from public.publications x where x.id = (j->>'publication_id')::uuid and x.office_id = v_office) then
    raise exception 'Publicação não pertence ao escritório.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_same_office_refs() from public, anon, authenticated;

-- Nome com "zz_" para rodar depois dos gatilhos que preenchem office_id (ex.: process_parties_office).
do $$
declare
  t text;
begin
  foreach t in array array[
    'processes','publications','deadlines','events','tasks','financial_entries',
    'fin_contracts','fin_expenses','fin_levantamentos','process_parties'
  ] loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = t and column_name = 'office_id') then
      continue;
    end if;
    execute format('drop trigger if exists zz_same_office_refs on public.%I', t);
    execute format('create trigger zz_same_office_refs before insert or update on public.%I
                      for each row execute function public.guard_same_office_refs()', t);
  end loop;
end $$;


-- =====================================================================
-- 20261206000010_grants.sql
-- =====================================================================
-- Permissões de tabela (GRANT) para a Data API do Supabase.
-- Projetos novos do Supabase não concedem mais privilégios automáticos em public:
-- sem isto, o PostgREST responde 403 (42501) até para a service role.
-- O RLS continua sendo a regra de acesso; o GRANT só abre a porta para o RLS decidir.
-- Tabelas que já receberam GRANT explícito numa migração (restrições intencionais) não são alteradas.

do $$
declare r record;
begin
  for r in
    select c.oid, c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    -- service role (servidor, crons): acesso total em todas as tabelas
    execute format('grant all on public.%I to service_role', r.relname);
    -- usuário logado: só nas tabelas que nenhuma migração configurou para ele nem restringiu ao servidor
    if not has_table_privilege('authenticated', r.oid, 'SELECT')
       and r.relname not in ('deadline_reminders', 'reminder_digests', 'fin_receipt_counters', 'rate_limits')
    then
      execute format('grant select, insert, update, delete on public.%I to authenticated', r.relname);
    end if;
  end loop;
end $$;

-- Views: leitura pelo servidor; process_overview já é liberada ao usuário (security_invoker).
grant select on public.admin_office_overview to service_role;
grant select on public.process_overview to service_role;

-- Sequências (bigserial etc.)
grant usage, select on all sequences in schema public to authenticated, service_role;

-- Funções: o servidor executa tudo; o usuário só o que já foi liberado nas migrações.
grant execute on all functions in schema public to service_role;

-- Objetos criados no futuro por migrações
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;
alter default privileges in schema public grant execute on functions to service_role;


-- =====================================================================
-- 20261206000011_grants_authenticated.sql
-- =====================================================================
-- Complemento de 20261206000010_grants: o usuário logado (authenticated) precisa de
-- SELECT/INSERT/UPDATE/DELETE nas tabelas do app para o RLS decidir o acesso.
-- Critério: tabelas em que ele ainda NÃO tem SELECT. As que já receberam GRANT
-- explícito e restrito numa migração (todas incluem SELECT) ficam como estão.
-- Tabelas só do servidor continuam fechadas ao usuário.

do $$
declare r record;
begin
  for r in
    select c.oid, c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
      and c.relname not in ('deadline_reminders', 'reminder_digests', 'fin_receipt_counters', 'rate_limits')
  loop
    if not has_table_privilege('authenticated', r.oid, 'SELECT') then
      execute format('grant select, insert, update, delete on public.%I to authenticated', r.relname);
    end if;
  end loop;
end $$;


-- =====================================================================
-- 20261207000001_seguranca.sql
-- =====================================================================
-- =====================================================================
-- Segurança (auditoria 2026-12 e testes E2E)
--  P0-2  hit_rate_limit e demais SECURITY DEFINER sem EXECUTE para PUBLIC/anon
--  P0-3  fin_expenses.receipt_path só aponta para arquivo da própria despesa; usuário não grava a coluna
--  P1-1  has_perm(): permissões por função no banco (espelho de src/lib/permissions.ts) nas escritas sensíveis
--  P1-13 buckets privados, com limite de tamanho e tipos de arquivo
--  P2-1  admin da plataforma sem bypass no banco pelo JWT (só a service role muda colunas protegidas)
--  P2-8  oabs: o usuário só muda "active" (o resto é pelo servidor)
--  P2-9  payments.raw não é legível pelo usuário
--  P2-10 calendar_feeds: revogação definitiva; só revoked_at é gravável
--  P2-11 grants estreitos: tabelas só do servidor fechadas para authenticated e anon
--  E2E-03 clients.document normalizado (só dígitos/letras, sem máscara) + índice único
--  E2E-06 usuário bloqueado (profiles.is_blocked) não passa nas funções de pertencimento do RLS
-- Idempotente: pode rodar de novo. A service role (servidor, crons, webhooks) ignora RLS e não é afetada.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Auxiliares
-- ---------------------------------------------------------------------

-- E2E-06: usuário logado e não bloqueado. Sem sessão (auth.uid() nulo) devolve true: as outras
-- condições (is_member etc.) já negam; assim o SQL Editor e a service role não são afetados.
create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_blocked);
$$;

-- Quem está gravando é um usuário final (JWT de usuário ou chave anon), e não a service role nem o SQL Editor.
-- Papel anon/authenticated conta como usuário final mesmo sem "sub" no JWT (não abre as travas de coluna).
create or replace function public.is_end_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.role(), '') <> 'service_role'
     and (auth.uid() is not null or coalesce(auth.role(), '') in ('anon', 'authenticated'));
$$;

-- ---------------------------------------------------------------------
-- 1. E2E-06: funções de pertencimento negam usuário bloqueado
-- ---------------------------------------------------------------------
create or replace function public.is_member(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.office_members m where m.office_id = o and m.user_id = auth.uid())
     and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_blocked);
$$;

create or replace function public.is_office_admin(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.office_members m
                 where m.office_id = o and m.user_id = auth.uid() and m.role in ('owner','admin'))
     and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_blocked);
$$;

create or replace function public.can_finance(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.office_members m
                 where m.office_id = o and m.user_id = auth.uid()
                   and (m.role in ('owner','admin') or m.can_finance))
     and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_blocked);
$$;
-- is_platform_admin() já confere is_blocked (init).

-- Perfil: colegas do escritório só para quem não está bloqueado (o próprio perfil continua legível:
-- requireUser() lê is_blocked com a sessão do usuário para mandar a pessoa para a tela de bloqueio).
drop policy if exists "perfil: ler o próprio" on public.profiles;
create policy "perfil: ler o próprio" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_platform_admin()
         or (public.is_active_user()
             and exists (select 1 from public.office_members a join public.office_members b on a.office_id = b.office_id
                         where a.user_id = auth.uid() and b.user_id = profiles.id)));

-- Tabelas do próprio usuário (sem office_id no filtro): bloqueado não lê nem grava.
do $$
declare t text;
begin
  foreach t in array array['notifications','push_subscriptions','calendar_feeds','support_tickets','support_messages'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists %I on public.%I', t || ': usuário ativo', t);
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (public.is_active_user()) with check (public.is_active_user())',
                   t || ': usuário ativo', t);
  end loop;
end $$;

-- Começar do zero: mesma função, agora também nega titular bloqueado.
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
  ) or not public.is_active_user() then
    raise exception 'Só o titular pode apagar dados do escritório.' using errcode = '42501';
  end if;

  if 'financeiro' = any(p_areas) then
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

-- ---------------------------------------------------------------------
-- 2. P1-1: permissões por função no banco
--    Espelho de src/lib/permissions.ts (FUNCOES_PADRAO, ADMIN_ONLY_PERMS, OWNER_ONLY_PERMS, resolvePerms).
--    Mudou a lista no TypeScript? Atualize perm_preset() aqui também.
-- ---------------------------------------------------------------------
create or replace function public.perm_preset(p_key text)
returns text[] language sql immutable parallel safe set search_path = '' as $$
  select case p_key
    when 'socio' then array[
      'pub.ver','pub.triar','prazo.lancar','prazo.confirmar','prazo.ajustar','prazo.baixar','prazo.descartar',
      'processo.criar','processo.editar','processo.excluir','cliente.ver','cliente.editar','cliente.excluir',
      'agenda.editar','tarefa.editar','tarefa.excluir','fin.ver','fin.lancar','fin.baixar','fin.excluir',
      'equipe.ver','equipe.convidar','equipe.gerenciar','funcoes.editar','oab.gerenciar','captura.buscar',
      'ia.configurar','preferencias.editar','plano.ver','plano.gerenciar','auditoria.ver','dados.exportar','dados.importar']
    when 'advogado' then array[
      'pub.ver','pub.triar','prazo.lancar','prazo.confirmar','prazo.ajustar','prazo.baixar',
      'processo.criar','processo.editar','cliente.ver','cliente.editar',
      'agenda.editar','tarefa.editar','tarefa.excluir','fin.ver','equipe.ver','captura.buscar','plano.ver']
    when 'estagiario' then array[
      'pub.ver','pub.triar','prazo.lancar','processo.criar','processo.editar','cliente.ver',
      'agenda.editar','tarefa.editar','equipe.ver','captura.buscar']
    when 'secretaria' then array[
      'pub.ver','processo.criar','processo.editar','cliente.ver','cliente.editar',
      'agenda.editar','tarefa.editar','fin.ver','fin.lancar','equipe.ver','captura.buscar']
    when 'financeiro' then array[
      'pub.ver','cliente.ver','cliente.editar','fin.ver','fin.lancar','fin.baixar','fin.excluir',
      'equipe.ver','captura.buscar','plano.ver']
    else null
  end;
$$;

-- A pessoa logada tem a permissão p_perm no escritório p_office?
--  titular: tudo; sócio (admin): tudo menos dados.zerar; membro: função (office_roles ou padrão) + exceções,
--  nunca as permissões só de sócio/titular. Bloqueado ou fora do escritório: false.
create or replace function public.has_perm(p_office uuid, p_perm text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_role public.member_role;
  v_key text;
  v_perms text[];
  v_allowed boolean;
begin
  if v_uid is null or p_office is null or p_perm is null then return false; end if;
  if exists (select 1 from public.profiles p where p.id = v_uid and p.is_blocked) then return false; end if;

  select m.role, m.function_key into v_role, v_key
    from public.office_members m where m.office_id = p_office and m.user_id = v_uid;
  if not found then return false; end if;

  if v_role = 'owner' then return true; end if;
  if p_perm = 'dados.zerar' then return false; end if;               -- OWNER_ONLY_PERMS
  if v_role = 'admin' then return true; end if;
  if p_perm in ('equipe.gerenciar', 'funcoes.editar', 'plano.gerenciar') then return false; end if;  -- ADMIN_ONLY_PERMS

  v_key := coalesce(nullif(v_key, ''), 'advogado');
  select r.perms into v_perms from public.office_roles r where r.office_id = p_office and r.key = v_key;
  if not found then
    v_perms := coalesce(public.perm_preset(v_key), public.perm_preset('advogado'));
  end if;

  select mp.allowed into v_allowed from public.member_permissions mp
   where mp.office_id = p_office and mp.user_id = v_uid and mp.perm = p_perm;
  if found then return coalesce(v_allowed, false); end if;

  return p_perm = any(coalesce(v_perms, '{}'::text[]));
end $$;

revoke all on function public.perm_preset(text) from public, anon;
grant execute on function public.perm_preset(text) to authenticated, service_role;

-- ---------- 2a. Financeiro ----------
-- As políticas permissivas (can_finance) continuam; estas são RESTRICTIVE (somam com AND).
--  ler: fin.ver | inserir/editar: fin.lancar ou fin.baixar (o app grava título+baixa nas duas ações)
--  excluir: fin.excluir; fin.baixar também desfaz baixa; quem lançou pode apagar o que gravou há
--  menos de 15 minutos (desfazer de ação que falhou no meio, ex.: contrato sem parcelas).
do $$
declare
  t text;
  v_del text;
begin
  foreach t in array array['financial_entries','fin_contracts','fin_expenses','fin_levantamentos','fin_payments','fin_contacts'] loop
    if to_regclass('public.' || t) is null then continue; end if;

    execute format('drop policy if exists %I on public.%I', t || ': função permite ler', t);
    execute format('create policy %I on public.%I as restrictive for select to authenticated using (public.has_perm(office_id, ''fin.ver'') or public.is_platform_admin())',
                   t || ': função permite ler', t);

    execute format('drop policy if exists %I on public.%I', t || ': função permite lançar', t);
    execute format('create policy %I on public.%I as restrictive for insert to authenticated with check (public.has_perm(office_id, ''fin.lancar'') or public.has_perm(office_id, ''fin.baixar''))',
                   t || ': função permite lançar', t);

    execute format('drop policy if exists %I on public.%I', t || ': função permite editar', t);
    execute format('create policy %I on public.%I as restrictive for update to authenticated using (public.has_perm(office_id, ''fin.lancar'') or public.has_perm(office_id, ''fin.baixar'')) with check (public.has_perm(office_id, ''fin.lancar'') or public.has_perm(office_id, ''fin.baixar''))',
                   t || ': função permite editar', t);

    v_del := case t
      when 'fin_contacts' then 'public.has_perm(office_id, ''fin.excluir'')'
      when 'fin_payments' then 'public.has_perm(office_id, ''fin.excluir'') or public.has_perm(office_id, ''fin.baixar'')'
                            || ' or (public.has_perm(office_id, ''fin.lancar'') and created_by = auth.uid() and created_at > now() - interval ''15 minutes'')'
      else 'public.has_perm(office_id, ''fin.excluir'')'
           || ' or ((public.has_perm(office_id, ''fin.lancar'') or public.has_perm(office_id, ''fin.baixar''))'
           || ' and created_by = auth.uid() and created_at > now() - interval ''15 minutes'')'
    end;
    execute format('drop policy if exists %I on public.%I', t || ': função permite excluir', t);
    execute format('create policy %I on public.%I as restrictive for delete to authenticated using (%s)',
                   t || ': função permite excluir', t, v_del);
  end loop;
end $$;

-- ---------- 2b. Exclusões do trabalho ----------
drop policy if exists "clients: função permite excluir" on public.clients;
create policy "clients: função permite excluir" on public.clients as restrictive for delete to authenticated
  using (public.has_perm(office_id, 'cliente.excluir')
         -- desfazer do cadastro de processo com cliente novo (cliente criado agora pela mesma pessoa)
         or (created_by = auth.uid() and created_at > now() - interval '15 minutes'));

drop policy if exists "processes: função permite excluir" on public.processes;
create policy "processes: função permite excluir" on public.processes as restrictive for delete to authenticated
  using (public.has_perm(office_id, 'processo.excluir'));

drop policy if exists "process_parties: função permite excluir" on public.process_parties;
create policy "process_parties: função permite excluir" on public.process_parties as restrictive for delete to authenticated
  using (public.has_perm(office_id, 'processo.editar'));

drop policy if exists "tasks: função permite excluir" on public.tasks;
create policy "tasks: função permite excluir" on public.tasks as restrictive for delete to authenticated
  using (public.has_perm(office_id, 'tarefa.excluir')
         -- tarefas abertas de um prazo descartado são removidas junto com o descarte (discardDeadline)
         or (deadline_id is not null
             and exists (select 1 from public.deadlines d
                          where d.id = tasks.deadline_id and d.office_id = tasks.office_id
                            and d.status::text = 'descartado')));

-- Tarefa nova já não nasce ligada a prazo (tasks_sem_duplicar_prazo) e o app nunca grava deadline_id:
-- o usuário final também não liga uma tarefa existente a um prazo (senão contornaria tarefa.excluir).
create or replace function public.tasks_keep_deadline()
returns trigger language plpgsql set search_path = '' as $$
begin
  if public.is_end_user() and new.deadline_id is not null and new.deadline_id is distinct from old.deadline_id then
    new.deadline_id := old.deadline_id;
  end if;
  return new;
end $$;
revoke all on function public.tasks_keep_deadline() from public, anon;
drop trigger if exists tasks_keep_deadline on public.tasks;
create trigger tasks_keep_deadline before update on public.tasks
  for each row execute function public.tasks_keep_deadline();

drop policy if exists "deadlines: função permite excluir" on public.deadlines;
create policy "deadlines: função permite excluir" on public.deadlines as restrictive for delete to authenticated
  using (public.has_perm(office_id, 'prazo.descartar')
         -- desfazer do prazo manual que a mesma pessoa acabou de lançar (o evento da Agenda falhou)
         or (public.has_perm(office_id, 'prazo.lancar')
             and explanation ->> 'lancado_por' = auth.uid()::text
             and created_at > now() - interval '15 minutes'));

-- As exceções de "15 minutos" acima dependem de created_at/created_by verdadeiros: o usuário final não
-- escolhe created_at (no INSERT vale now()) nem muda created_at/created_by depois (senão bastaria
-- "renovar" um registro antigo para apagá-lo sem a permissão de excluir).
create or replace function public.keep_creation_columns()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not public.is_end_user() then return new; end if;
  if tg_op = 'INSERT' then
    new.created_at := now();
  else
    new.created_at := old.created_at;
    if tg_argv[0] = 'by' then new.created_by := old.created_by; end if;
  end if;
  return new;
end $$;
revoke all on function public.keep_creation_columns() from public, anon;

do $$
declare
  t text;
  v_by boolean;
begin
  foreach t in array array['clients','deadlines','financial_entries','fin_contracts','fin_expenses','fin_levantamentos','fin_payments'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = t and column_name = 'created_at') then continue; end if;
    v_by := exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = t and column_name = 'created_by');
    execute format('drop trigger if exists keep_creation_columns on public.%I', t);
    execute format('create trigger keep_creation_columns before insert or update on public.%I for each row execute function public.keep_creation_columns(%L)',
                   t, case when v_by then 'by' else 'at' end);
  end loop;
end $$;

-- ---------- 2c. Equipe, convites e configurações do escritório ----------
-- O app grava tudo isso pelo servidor (service role); pela API do usuário só com a permissão.
drop policy if exists "escritório: função permite editar" on public.offices;
create policy "escritório: função permite editar" on public.offices as restrictive for update to authenticated
  using (public.has_perm(id, 'preferencias.editar')) with check (public.has_perm(id, 'preferencias.editar'));

do $$
declare
  c text;
begin
  foreach c in array array['insert','update','delete'] loop
    execute format('drop policy if exists %I on public.office_invites', 'convites: função permite (' || c || ')');
    execute format('drop policy if exists %I on public.office_roles', 'funções: função permite (' || c || ')');
    execute format('drop policy if exists %I on public.member_permissions', 'acessos: função permite (' || c || ')');
    if c = 'insert' then
      execute format('create policy %I on public.office_invites as restrictive for insert to authenticated with check (public.has_perm(office_id, ''equipe.convidar''))', 'convites: função permite (insert)');
      execute format('create policy %I on public.office_roles as restrictive for insert to authenticated with check (public.has_perm(office_id, ''funcoes.editar''))', 'funções: função permite (insert)');
      execute format('create policy %I on public.member_permissions as restrictive for insert to authenticated with check (public.has_perm(office_id, ''equipe.gerenciar''))', 'acessos: função permite (insert)');
    elsif c = 'update' then
      execute format('create policy %I on public.office_invites as restrictive for update to authenticated using (public.has_perm(office_id, ''equipe.convidar'')) with check (public.has_perm(office_id, ''equipe.convidar''))', 'convites: função permite (update)');
      execute format('create policy %I on public.office_roles as restrictive for update to authenticated using (public.has_perm(office_id, ''funcoes.editar'')) with check (public.has_perm(office_id, ''funcoes.editar''))', 'funções: função permite (update)');
      execute format('create policy %I on public.member_permissions as restrictive for update to authenticated using (public.has_perm(office_id, ''equipe.gerenciar'')) with check (public.has_perm(office_id, ''equipe.gerenciar''))', 'acessos: função permite (update)');
    else
      execute format('create policy %I on public.office_invites as restrictive for delete to authenticated using (public.has_perm(office_id, ''equipe.convidar''))', 'convites: função permite (delete)');
      execute format('create policy %I on public.office_roles as restrictive for delete to authenticated using (public.has_perm(office_id, ''funcoes.editar''))', 'funções: função permite (delete)');
      execute format('create policy %I on public.member_permissions as restrictive for delete to authenticated using (public.has_perm(office_id, ''equipe.gerenciar''))', 'acessos: função permite (delete)');
    end if;
  end loop;
end $$;

-- Vínculo (papel, função, OAB da pessoa): só quem gerencia a equipe. Antes a própria pessoa também
-- editava o vínculo pela API; o app sempre gravou pelo servidor.
drop policy if exists "membros: admin altera" on public.office_members;
create policy "membros: admin altera" on public.office_members for update to authenticated
  using (public.is_office_admin(office_id) and public.has_perm(office_id, 'equipe.gerenciar'))
  with check (public.is_office_admin(office_id) and public.has_perm(office_id, 'equipe.gerenciar'));
drop policy if exists "membros: admin remove" on public.office_members;
create policy "membros: admin remove" on public.office_members for delete to authenticated
  using (public.is_office_admin(office_id) and public.has_perm(office_id, 'equipe.gerenciar')
         and user_id <> auth.uid() and role <> 'owner');

-- ---------------------------------------------------------------------
-- 3. P2-1: admin da plataforma não tem bypass no banco pelo JWT
--    As travas de coluna só se abrem para a service role (o painel /admin já grava com ela).
-- ---------------------------------------------------------------------
create or replace function public.protect_profile_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_end_user() then
    new.is_platform_admin := old.is_platform_admin;
    new.is_blocked := old.is_blocked;
    new.email := old.email;
  end if;
  return new;
end $$;

create or replace function public.protect_office_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_end_user() then
    new.plan := old.plan; new.extra_oabs := old.extra_oabs; new.status := old.status;
    new.trial_ends_at := old.trial_ends_at; new.created_by := old.created_by;
  end if;
  return new;
end $$;

create or replace function public.protect_office_referral()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_end_user() then
    new.referral_code := old.referral_code;
    new.referral_credit_months := old.referral_credit_months;
  end if;
  return new;
end $$;

create or replace function public.protect_member_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_end_user() then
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

drop policy if exists "perfil: editar o próprio" on public.profiles;
create policy "perfil: editar o próprio" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "escritório: admins editam" on public.offices;
create policy "escritório: admins editam" on public.offices for update to authenticated
  using (public.is_office_admin(id)) with check (public.is_office_admin(id));

-- Configurações do site, FAQ do chat e feriados: o painel /admin grava com a service role
-- (src/app/admin/actions.ts via adminGuard). Pelo JWT, a flag is_platform_admin não grava mais nada
-- (ex.: trocar o "tracking" que entra no <head> do site ou o orçamento de IA) nem lê configuração privada.
drop policy if exists "config: admin escreve" on public.site_settings;
drop policy if exists "faq: admin escreve" on public.chat_faq;
drop policy if exists "feriados: admin escreve" on public.holidays;
drop policy if exists "config: públicas" on public.site_settings;
create policy "config: públicas" on public.site_settings for select to anon, authenticated using (is_public);
revoke insert, update, delete on public.site_settings, public.chat_faq, public.holidays from authenticated;

-- ---------------------------------------------------------------------
-- 4. P0-3: comprovante da despesa
--    O caminho tem de ser "<office_id>/<id da despesa>/<timestamp>.<ext>" (igual a
--    src/components/app/financeiro/comprovante-path.ts). O usuário não grava receipt_path/receipt_name:
--    só o servidor (service role), depois de conferir o arquivo.
-- ---------------------------------------------------------------------
create or replace function public.fin_expenses_receipt_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_end_user() then return new; end if;
  if new.receipt_path is not null
     and (tg_op = 'INSERT' or new.receipt_path is distinct from old.receipt_path
          or new.office_id is distinct from old.office_id or new.id is distinct from old.id)
     and new.receipt_path !~ ('^' || new.office_id::text || '/' || new.id::text || '/[0-9]{10,16}\.(pdf|jpg|png|webp|heic)$') then
    raise exception 'Comprovante inválido para esta despesa.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists fin_expenses_receipt_guard on public.fin_expenses;
create trigger fin_expenses_receipt_guard before insert or update on public.fin_expenses
  for each row execute function public.fin_expenses_receipt_guard();

-- Grant por coluna: INSERT/UPDATE em todas as colunas menos receipt_path/receipt_name.
-- (Coluna nova em fin_expenses precisa entrar aqui de novo: rode este bloco depois da migração que a criar.)
do $$
declare v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'fin_expenses'
     and column_name not in ('receipt_path', 'receipt_name') and is_generated = 'NEVER';
  execute 'revoke insert, update on public.fin_expenses from authenticated';
  execute format('grant insert (%s), update (%s) on public.fin_expenses to authenticated', v_cols, v_cols);
end $$;

-- ---------------------------------------------------------------------
-- 5. P2-8: oabs — incluir, trocar número/UF/titular, verificar e atribuir são do servidor
--    (validação na OAB). Pela API o usuário só pausa/reativa, com a permissão oab.gerenciar.
-- ---------------------------------------------------------------------
revoke insert, update on public.oabs from authenticated;
grant update (active) on public.oabs to authenticated;
drop policy if exists "oabs: função permite editar" on public.oabs;
create policy "oabs: função permite editar" on public.oabs as restrictive for update to authenticated
  using (public.has_perm(office_id, 'oab.gerenciar')) with check (public.has_perm(office_id, 'oab.gerenciar'));
drop policy if exists "oabs: função permite excluir" on public.oabs;
create policy "oabs: função permite excluir" on public.oabs as restrictive for delete to authenticated
  using (public.has_perm(office_id, 'oab.gerenciar'));

-- ---------------------------------------------------------------------
-- 6. P2-9: payments.raw (payload do Pagar.me) só pelo servidor
-- ---------------------------------------------------------------------
do $$
declare v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'payments' and column_name <> 'raw';
  execute 'revoke all on public.payments from authenticated';
  execute format('grant select (%s) on public.payments to authenticated', v_cols);
end $$;
revoke insert, update, delete on public.subscriptions from authenticated;
grant select on public.subscriptions to authenticated;

-- ---------------------------------------------------------------------
-- 7. P2-10: calendar_feeds — revogar é definitivo; dono/escritório/token não mudam
-- ---------------------------------------------------------------------
revoke update on public.calendar_feeds from authenticated;
grant update (revoked_at) on public.calendar_feeds to authenticated;

create or replace function public.calendar_feeds_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_end_user() then return new; end if;
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception 'Link revogado não pode ser reativado. Gere um link novo.' using errcode = '42501';
  end if;
  new.office_id := old.office_id;
  new.user_id := old.user_id;
  new.scope := old.scope;
  new.token_hash := old.token_hash;
  new.token_hint := old.token_hint;
  new.created_at := old.created_at;
  return new;
end $$;
drop trigger if exists calendar_feeds_guard on public.calendar_feeds;
create trigger calendar_feeds_guard before update on public.calendar_feeds
  for each row execute function public.calendar_feeds_guard();

-- ---------------------------------------------------------------------
-- 8. E2E-03: CPF/CNPJ do cliente sempre sem máscara + índice único por escritório
--    Mesma regra de normalizeDoc() em src/lib/doc.ts: só dígitos e letras maiúsculas
--    (CNPJ alfanumérico). Para CPF/CNPJ numéricos fica só dígitos.
-- ---------------------------------------------------------------------
create or replace function public.clients_normalize_document()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.document := nullif(upper(regexp_replace(coalesce(new.document, ''), '[^0-9A-Za-z]', '', 'g')), '');
  return new;
end $$;
revoke all on function public.clients_normalize_document() from public, anon;
drop trigger if exists clients_normalize_document on public.clients;
create trigger clients_normalize_document before insert or update of document on public.clients
  for each row execute function public.clients_normalize_document();

-- O índice antigo comparava o texto com máscara; sai antes de normalizar (senão a normalização colide).
drop index if exists public.clients_office_document_uniq;

-- Duplicados que só apareceram depois de tirar a máscara: o cliente mais antigo fica com o documento;
-- nos outros o documento vai para as observações (nada se perde) e fica registrado na auditoria.
do $$
declare n int;
begin
  create temporary table if not exists _clients_doc_dup (id uuid primary key, office_id uuid, document text) on commit drop;
  truncate _clients_doc_dup;
  insert into _clients_doc_dup (id, office_id, document)
  select x.id, x.office_id, x.document
    from (
      select c.id, c.office_id, c.document,
             row_number() over (partition by c.office_id, upper(regexp_replace(c.document, '[^0-9A-Za-z]', '', 'g'))
                                order by c.created_at, c.id) as rn
        from public.clients c
       where nullif(upper(regexp_replace(coalesce(c.document, ''), '[^0-9A-Za-z]', '', 'g')), '') is not null
    ) x
   where x.rn > 1;
  get diagnostics n = row_count;

  if n > 0 then
    insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
    select d.office_id, null, 'client.document_duplicado', 'client', d.id::text,
           jsonb_build_object('document', d.document, 'motivo', 'CPF/CNPJ igual ao de um cliente mais antigo; movido para as observações')
      from _clients_doc_dup d;

    update public.clients c
       set document = null,
           notes = concat_ws(E'\n', nullif(c.notes, ''),
                             'CPF/CNPJ ' || d.document || ' retirado do cadastro em '
                             || to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM/YYYY')
                             || ': já pertence a outro cliente deste escritório.')
      from _clients_doc_dup d
     where c.id = d.id;
    raise notice 'clients: % cliente(s) com CPF/CNPJ repetido tiveram o documento movido para as observações.', n;
  end if;
end $$;

update public.clients
   set document = nullif(upper(regexp_replace(coalesce(document, ''), '[^0-9A-Za-z]', '', 'g')), '')
 where document is not null
   and document is distinct from nullif(upper(regexp_replace(coalesce(document, ''), '[^0-9A-Za-z]', '', 'g')), '');

create unique index if not exists clients_office_document_uniq on public.clients (office_id, document)
  where document is not null and document <> '';

-- ---------------------------------------------------------------------
-- 9. P1-13: buckets privados, com limite e tipos (corrige bucket criado antes à mão)
--    Sem políticas em storage.objects de propósito: envio e leitura só pelo servidor (URL assinada).
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('fin-comprovantes', 'fin-comprovantes', false, 10485760,
   array['application/pdf','image/jpeg','image/png','image/webp','image/heic']),
  ('suporte-anexos', 'suporte-anexos', false, 4194304,
   array['application/pdf','image/jpeg','image/png','image/webp']),
  ('certidoes', 'certidoes', false, 10485760,
   array['application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------
-- 10. P0-2: hit_rate_limit só pela service role, com parâmetros validados
-- ---------------------------------------------------------------------
create or replace function public.hit_rate_limit(p_bucket text, p_max int, p_window_seconds int)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_count int;
begin
  if p_bucket is null or length(p_bucket) = 0 or length(p_bucket) > 200
     or p_max is null or p_max < 1 or p_window_seconds is null or p_window_seconds < 1 then
    raise exception 'Parâmetros de limite inválidos.' using errcode = '22023';
  end if;
  insert into public.rate_limits as r (bucket, count, window_start)
  values (p_bucket, 1, now())
  on conflict (bucket) do update set
    count = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.count + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning count into v_count;
  return v_count <= p_max;
end $$;

-- Todas as SECURITY DEFINER do schema public: nada para PUBLIC/anon/authenticated (no Supabase o
-- authenticated recebe EXECUTE explícito por default privileges); a service role executa tudo.
-- Funções de trigger não precisam de EXECUTE de quem grava (o Postgres não confere ao disparar).
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.sig);
    execute format('grant execute on function %s to service_role', r.sig);
  end loop;
end $$;

-- O usuário logado executa só as usadas nas políticas RLS e as RPCs que o app chama com a sessão.
grant execute on function
  public.is_member(uuid), public.is_office_admin(uuid), public.is_platform_admin(), public.office_has_access(uuid),
  public.can_finance(uuid), public.has_perm(uuid, text), public.is_active_user(), public.is_end_user(),
  public.can_see_ticket(uuid), public.oab_volume(uuid, date), public.reset_office_areas(uuid, text[], boolean)
  to authenticated;

-- Só servidor
revoke execute on function public.hit_rate_limit(text, int, int) from public, anon, authenticated;
revoke execute on function public.ai_month_spend() from public, anon, authenticated;
revoke execute on function public.djen_recheck_numeros(date, text, int) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, int, int), public.ai_month_spend(),
  public.djen_recheck_numeros(date, text, int) to service_role;

-- Funções criadas daqui em diante não nascem executáveis por PUBLIC/anon
alter default privileges in schema public revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon;

-- ---------------------------------------------------------------------
-- 11. P2-11: grants estreitos (as migrações 10/11 abriram DML para authenticated em tudo)
-- ---------------------------------------------------------------------
-- anon: só o que o site público lê
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
grant select on public.site_settings, public.chat_faq, public.holidays to anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;

-- Só do servidor (service role): o usuário logado não lê nem grava
do $$
declare t text;
begin
  foreach t in array array[
    'trial_registry','rate_limits','fin_reminder_log','deadline_reminders','reminder_digests','fin_receipt_counters',
    'webhook_events','signup_leads','chat_sessions','djen_sync_runs','ai_usage'
  ] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('revoke all on public.%I from authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;

  -- Escrita só do servidor; o usuário lê o que a RLS liberar
  foreach t in array array[
    'activity_log','import_batches','referrals','publication_oabs','process_movements','tribunal_reads'
  ] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- Ninguém além do servidor trunca ou cria FK/trigger nas tabelas
do $$
declare r record;
begin
  for r in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    execute format('revoke truncate, references, trigger on public.%I from authenticated', r.relname);
  end loop;
end $$;

-- PostgREST: recarrega o cache do esquema (funções e grants novos)
notify pgrst, 'reload schema';


-- =====================================================================
-- 20261207000002_seguranca2.sql
-- =====================================================================
-- =====================================================================
-- Segurança, 2ª rodada (pendências da auditoria que cruzavam áreas)
--  P1-11 subscriptions: no máximo UMA tentativa de assinatura no cartão em aberto (pending/future) por escritório
--  P1-4  trial_registry: chaves antigas de OAB com zeros à esquerda normalizadas ('oab:UF:0123' -> 'oab:UF:123')
--  P1-2  clients: leitura pela sessão exige cliente.ver (política RESTRICTIVE); busca de processos
--        continua com o nome do cliente mesmo quando quem grava não tem cliente.ver
--  P0-1  office_has_access(): nega escrita quando o período pago + carência acabou, mesmo antes do cron
--  extra purge_chat_sessions(dias): limpeza do chat do site, só pela service role
-- Depende de 20261207000001_seguranca.sql (has_perm, is_end_user etc.).
-- Idempotente: pode rodar de novo. A service role (servidor, crons, webhooks) ignora RLS e não é afetada.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. P1-11: uma tentativa de assinatura no CARTÃO em aberto por escritório
--
--    Por que só pending/future (e não também active/paid/past_due):
--    na troca de plano o fluxo é, de propósito, "a assinatura paga continua até a nova ser confirmada"
--    (src/app/api/checkout/route.ts) e o webhook (src/app/api/webhooks/pagarme/route.ts) primeiro marca
--    a nova como "active" e só depois cancela as antigas (cancelOtherSubs, que também cancela no
--    Pagar.me). Um índice único sobre todas as situações vivas barraria o próprio checkout da troca de
--    plano (paga + nova pendente) e a ativação pelo webhook (23505, e o webhook ficaria repetindo).
--
--    Por que só cartão: é a assinatura recorrente, que cobra sozinha. No Pix, o clique duplo gera o MESMO
--    pedido no Pagar.me (chave de idempotência por minuto); com o índice, a segunda requisição falharia no
--    INSERT da assinatura e o checkout cancelaria (cancelCharge) a cobrança que a primeira requisição já
--    entregou ao cliente. Pix pendente não cobra sozinho, expira, o cron cancela, e o webhook cancela as
--    outras tentativas quando um Pix é pago.
--    O checkout já cancela as pendentes antes de criar outra; o índice garante isso também com duas abas.
-- ---------------------------------------------------------------------

-- Duplicadas já existentes (cartão): fica a tentativa mais recente (a mesma regra do checkout); as mais
-- antigas viram "canceled" sem período (nunca foram pagas) e ficam na auditoria para conferência no Pagar.me.
do $$
declare n int;
begin
  with ranked as (
    select s.id,
           row_number() over (partition by s.office_id order by s.created_at desc, s.id desc) as rn
      from public.subscriptions s
     where s.status in ('pending', 'future') and s.payment_method = 'credit_card'
  ), canceladas as (
    update public.subscriptions s
       set status = 'canceled', canceled_at = now(), updated_at = now(), current_period_end = null
      from ranked r
     where s.id = r.id and r.rn > 1
    returning s.id, s.office_id, s.pagarme_subscription_id, s.payment_method, s.plan
  )
  insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
  select c.office_id, null, 'subscription.duplicada_cancelada', 'subscription', c.id::text,
         jsonb_build_object('pagarme_subscription_id', c.pagarme_subscription_id, 'payment_method', c.payment_method,
                            'plan', c.plan,
                            'motivo', 'Outra tentativa de assinatura no cartão mais recente estava em aberto. Confira no Pagar.me se esta ainda cobra.')
    from canceladas c;
  get diagnostics n = row_count;
  if n > 0 then
    raise notice 'subscriptions: % tentativa(s) de cartão duplicada(s) cancelada(s) (ver activity_log subscription.duplicada_cancelada).', n;
  end if;
end $$;

drop index if exists public.subscriptions_uma_tentativa_aberta_uniq;  -- versão anterior deste arquivo (cartão e Pix)
create unique index if not exists subscriptions_uma_tentativa_cartao_uniq
  on public.subscriptions (office_id) where status in ('pending', 'future') and payment_method = 'credit_card';

-- Usado por office_has_access() (item 4): pagamentos por escritório.
create index if not exists payments_office_status_idx on public.payments (office_id, status);

-- ---------------------------------------------------------------------
-- 2. P1-4: trial_registry com a chave canônica da OAB (oabKey() em src/lib/oab.ts):
--    'oab:' || UF maiúscula || ':' || só dígitos, sem zeros à esquerda.
--    Só chaves 'oab:UF:NUM' (as travas 'lock:onboarding:%', 'email:%' e 'doc:%' não são tocadas).
--    Se a chave normalizada já existe (ou duas antigas viram a mesma), fica a mais antiga e as mais
--    novas são apagadas: o bloqueio de segundo teste continua igual.
-- ---------------------------------------------------------------------
with c as (
  select t.key, t.created_at,
         'oab:' || upper(btrim(split_part(t.key, ':', 2))) || ':'
           || regexp_replace(regexp_replace(split_part(t.key, ':', 3), '\D', '', 'g'), '^0+', '') as canon
    from public.trial_registry t
   where t.key ~ '^oab:[^:]+:[^:]+$'
), r as (
  select c.key,
         row_number() over (partition by c.canon order by c.created_at, (c.key = c.canon) desc, c.key) as rn
    from c
   where c.canon !~ ':$'          -- número só com zeros: deixa como está
)
delete from public.trial_registry t
 using r
 where t.key = r.key and r.rn > 1;

update public.trial_registry t
   set key = x.canon
  from (
    select t2.key,
           'oab:' || upper(btrim(split_part(t2.key, ':', 2))) || ':'
             || regexp_replace(regexp_replace(split_part(t2.key, ':', 3), '\D', '', 'g'), '^0+', '') as canon
      from public.trial_registry t2
     where t2.key ~ '^oab:[^:]+:[^:]+$'
  ) x
 where t.key = x.key
   and x.canon !~ ':$'
   and x.canon <> x.key;

-- ---------------------------------------------------------------------
-- 3. P1-2: leitura de clientes exige cliente.ver (defesa em profundidade; as telas já conferem)
--    RESTRICTIVE: soma (AND) com "clients: membros leem". Titular e sócio sempre passam (has_perm).
--    Exceção: o cliente que a própria pessoa acabou de cadastrar (15 min). Sem ela, quem tem
--    cliente.editar/processo.criar/dados.importar mas não cliente.ver não conseguiria:
--      - cadastrar cliente novo no formulário de processo ou na importação (INSERT ... RETURNING id
--        precisa passar na política de leitura);
--      - desfazer o cliente recém-criado quando o processo falha (DELETE com WHERE também precisa).
--    created_at não é escolhido pelo usuário (keep_creation_columns, migração anterior).
--
--    publications NÃO recebe a mesma trava, de propósito: pub.ver está em todas as funções padrão e
--    fluxos legítimos de quem não tem pub.ver gravam em publications pela sessão com UPDATE ... WHERE
--    (que também passa pelas políticas de leitura): ligar as publicações ao processo recém-cadastrado
--    (linkProcess em src/app/app/_actions/processos.ts), ligar na importação (src/app/api/import) e
--    marcar a publicação como lida ao confirmar o prazo (src/app/app/actions.ts). Com a trava, essas
--    gravações deixariam de acontecer sem erro. As telas e ações já exigem pub.ver para ler.
-- ---------------------------------------------------------------------
drop policy if exists "clients: função permite ler" on public.clients;
create policy "clients: função permite ler" on public.clients as restrictive for select to authenticated
  using (public.has_perm(office_id, 'cliente.ver')
         or public.is_platform_admin()
         or (created_by = auth.uid() and created_at > now() - interval '15 minutes'));

-- A busca de processos (processes.search_text) inclui o nome do cliente. O gatilho rodava com o RLS de
-- quem grava: com a trava acima, quem não tem cliente.ver apagaria o nome do cliente da busca ao editar
-- o processo (e a sócia deixaria de achá-lo pelo nome). Agora roda como dono da tabela, mas só lê
-- cliente e partes do MESMO escritório do processo.
create or replace function public.processes_search_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.search_text := btrim(regexp_replace(
    coalesce(new.numero, '') || ' ' ||
    public.norm_busca(concat_ws(' ',
      new.numero_mask, new.tribunal, new.classe, new.orgao,
      (select c.name from public.clients c where c.id = new.client_id and c.office_id = new.office_id),
      (select string_agg(pp.nome, ' ') from public.process_parties pp
        where pp.process_id = new.id and pp.office_id = new.office_id))),
    '\s+', ' ', 'g'));
  return new;
end $$;
revoke all on function public.processes_search_trg() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. P0-1: office_has_access() também confere o período pago
--    Mesma regra de enforceBillingAccess() (src/lib/pagarme.ts) + subscriptionGrantsAccess()
--    (src/lib/plans.ts), usada pelo cron de cobrança (src/app/api/cron/billing/route.ts):
--     - teste: trialing com trial_ends_at no futuro (igual a antes);
--     - active/past_due: libera se
--         a) o escritório nunca cobrou nada (nenhuma assinatura que já cobrou e nenhum pagamento
--            confirmado): cortesia ou ajuste manual; checkout pendente/abandonado não conta;
--         b) o último ajuste manual do admin (activity_log 'admin.office.plan_changed') é posterior à
--            última movimentação de assinatura que já cobrou;
--         c) alguma assinatura que já cobrou ainda cobre hoje:
--            ativa/paga: fim do período (ou criação + 1 mês) + folga do cartão + carência;
--            past_due: fim do período (ou início do atraso) + folga do cartão + carência;
--            cancelada: só até o fim do período pago.
--    Constantes de src/lib/plans.ts: BILLING_GRACE_DAYS = 5, CARD_RENEWAL_TOLERANCE_DAYS = 2.
--    Mudou lá? Mude aqui também.
--    Efeito: entre o fim da carência e a próxima rodada do cron (diária), as escritas pela sessão já
--    são recusadas pelo banco; o cron continua sendo quem muda offices.status.
-- ---------------------------------------------------------------------
create or replace function public.office_billing_ok(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  with billed as (
    select s.status, s.payment_method, s.current_period_end, s.created_at, s.updated_at, s.canceled_at
      from public.subscriptions s
     where s.office_id = o
       and (s.status in ('active', 'paid', 'past_due') or (s.status = 'canceled' and s.current_period_end is not null))
  )
  select
    -- a) nunca cobrou
    (not exists (select 1 from billed)
       and not exists (select 1 from public.payments p
                        where p.office_id = o and p.status in ('paid', 'refunded', 'chargedback')))
    -- b) ajuste manual do admin depois da última movimentação de assinatura
    or coalesce(
         (select max(a.created_at) from public.activity_log a
           where a.office_id = o and a.action = 'admin.office.plan_changed')
         > coalesce((select max(greatest(b.created_at, b.updated_at, b.canceled_at)) from billed b), '-infinity'::timestamptz),
         false)
    -- c) período pago (+ carência) ainda vale
    or exists (
         select 1 from billed b
          where case
                  when b.status = 'canceled' then b.current_period_end > now()
                  when b.status in ('active', 'paid') then
                    coalesce(b.current_period_end, b.created_at + interval '1 month')
                      + case when b.payment_method = 'credit_card' then interval '2 days' else interval '0 days' end
                      + interval '5 days' > now()
                  when b.status = 'past_due' then
                    coalesce(b.current_period_end, b.updated_at)
                      + case when b.payment_method = 'credit_card' then interval '2 days' else interval '0 days' end
                      + interval '5 days' > now()
                  else false
                end);
$$;
revoke all on function public.office_billing_ok(uuid) from public, anon, authenticated;
grant execute on function public.office_billing_ok(uuid) to service_role;

create or replace function public.office_has_access(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.offices f
     where f.id = o
       and ((f.status = 'trialing' and f.trial_ends_at > now())
            or (f.status in ('active', 'past_due') and public.office_billing_ok(f.id))));
$$;
revoke all on function public.office_has_access(uuid) from public, anon;
grant execute on function public.office_has_access(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 5. Limpeza do chat do site (LGPD): só a service role (cron/servidor) executa
-- ---------------------------------------------------------------------
create or replace function public.purge_chat_sessions(p_dias int)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if p_dias is null or p_dias < 1 or p_dias > 3650 then
    raise exception 'Informe de 1 a 3650 dias.' using errcode = '22023';
  end if;
  delete from public.chat_sessions where updated_at < now() - make_interval(days => p_dias);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.purge_chat_sessions(int) from public, anon, authenticated;
grant execute on function public.purge_chat_sessions(int) to service_role;

-- PostgREST: recarrega o cache do esquema
notify pgrst, 'reload schema';


-- =====================================================================
-- 20261208000200_1_lembretes_agenda.sql
-- =====================================================================
-- =====================================================================
-- Lembretes de compromissos da agenda (cron /api/cron/lembretes)
--  - event_reminders: registro de cada aviso de compromisso enviado (idempotência).
--    A chave inclui starts_at: se o compromisso mudar de horário, avisa de novo para o novo horário.
--  - Preferências ficam em profiles.prefs (sem coluna nova):
--      lembrete_agenda        boolean  (padrão true)   liga/desliga os avisos de compromissos
--      lembrete_agenda_min    int      (padrão 60)     antecedência em minutos (15, 30, 60, 120, 1440)
--      lembrete_dia_inteiro   boolean  (padrão true)   avisa de manhã os compromissos de dia inteiro
--      resumo_hora_propria    boolean  (sem valor = regra antiga) true: usa profiles.digest_hour;
--                                      false: segue offices.settings.avisos.resumo_hora
-- Tabela de controle: RLS ligado e SEM políticas => só a service role acessa (mesmo padrão de deadline_reminders).
-- Idempotente: pode rodar de novo.
-- =====================================================================

create table if not exists public.event_reminders (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('antes', 'dia_inteiro')),
  starts_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id, kind, starts_at)
);
create index if not exists event_reminders_created_idx on public.event_reminders (created_at);

alter table public.event_reminders enable row level security;
revoke all on public.event_reminders from anon, authenticated;
grant all on public.event_reminders to service_role;

comment on table public.event_reminders is
  'Avisos de compromisso já enviados pelo cron de lembretes (um por compromisso, pessoa, tipo e horário). Só a service role acessa.';

-- Apoio à consulta do cron (compromissos das próximas horas, fora os de prazo)
create index if not exists events_upcoming_idx on public.events (starts_at)
  where deadline_id is null and kind <> 'prazo';

-- Limpeza: registros com mais de 60 dias não servem mais para a idempotência
create or replace function public.event_reminders_cleanup()
returns void language sql security definer set search_path = '' as $$
  delete from public.event_reminders where created_at < now() - interval '60 days';
$$;
revoke all on function public.event_reminders_cleanup() from public, anon, authenticated;
grant execute on function public.event_reminders_cleanup() to service_role;

-- Tribunais distintos dos processos de cada escritório (frase do próximo feriado no resumo da manhã).
-- Evita o cron ler todos os processos só para achar os tribunais. Só a service role chama.
create or replace function public.office_tribunais(p_offices uuid[])
returns table (office_id uuid, tribunal text) language sql stable security invoker set search_path = '' as $$
  select distinct p.office_id, upper(p.tribunal)
  from public.processes p
  where p.office_id = any(p_offices) and p.tribunal is not null and p.tribunal <> '';
$$;
revoke all on function public.office_tribunais(uuid[]) from public, anon, authenticated;
grant execute on function public.office_tribunais(uuid[]) to service_role;


-- =====================================================================
-- 20261208000300_1_publicacoes.sql
-- =====================================================================
-- =====================================================================
-- Publicações (2026-12-08)
--  1. Categorias finas: sentença, decisão, despacho, acórdão, citação e edital, além das 5 de antes
--     (prazo, leia_decida, pauta, so_ciencia, outros). O sync continua gravando só as 5; o gatilho
--     refina a categoria a partir de ai_json.categoria_fina (leitura da IA) ou do tipo de documento do DJEN.
--  2. Contadores da caixa com filtro de vara/órgão (pub_contagens) e lista de órgãos (pub_orgaos).
--  3. Segunda conferência do prazo no tribunal, por outra pessoa (deadlines.segunda_conferencia_por/_em).
-- Idempotente. As tabelas já têm RLS por escritório (is_member / has_perm); nenhuma tabela nova.
-- As funções de leitura são SECURITY INVOKER (respeitam o RLS) e ainda conferem is_member.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Categorias finas
-- ---------------------------------------------------------------------
alter table public.publications add column if not exists categoria text;

alter table public.publications drop constraint if exists publications_categoria_check;
alter table public.publications add constraint publications_categoria_check
  check (categoria is null or categoria in (
    'prazo','sentenca','decisao','despacho','acordao','citacao','pauta','leia_decida','so_ciencia','edital','outros'
  ));

comment on column public.publications.categoria is
  'prazo (intimação com prazo) | sentenca | decisao | despacho | acordao | citacao | pauta | leia_decida | so_ciencia | edital | outros. '
  'Pré-classificador do sync ou leitura da IA (refinada por ai_json.categoria_fina); o usuário pode mudar.';

-- Tipo do ato pelo tipo de comunicação/documento do DJEN (espelho de categoriaPeloTipo em src/lib/prazos.ts).
create or replace function public.pub_categoria_pelo_tipo(tc text, td text)
returns text language sql immutable parallel safe set search_path = '' as $$
  with n as (
    select lower(translate(coalesce(tc, ''), 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc')) as c,
           lower(translate(coalesce(td, ''), 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc')) as d
  )
  select case
    when n.c ~ '\mcitac' or n.d ~ '\mcitac' then 'citacao'
    when n.c ~ '\medita' or n.d ~ '\medita' then 'edital'
    when n.d ~ '\macordao\M' then 'acordao'
    when n.d ~ '\msentenca\M' then 'sentenca'
    when n.d ~ '\mdecisao\M' then 'decisao'
    when n.d ~ '\mdespacho\M' then 'despacho'
    else null
  end
  from n;
$$;
revoke all on function public.pub_categoria_pelo_tipo(text, text) from public, anon;
grant execute on function public.pub_categoria_pelo_tipo(text, text) to authenticated, service_role;

-- Refina a categoria básica com o tipo do ato (espelho de refinarCategoria em src/lib/prazos.ts).
-- "prazo" vira sentença, decisão, acórdão, citação ou edital; "leia_decida" vira qualquer ato; o resto fica.
create or replace function public.pub_categoria_refinar(atual text, fina text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select case
    when atual = 'prazo' and fina in ('sentenca','decisao','acordao','citacao','edital') then fina
    when atual = 'leia_decida' and fina in ('sentenca','decisao','despacho','acordao','citacao','edital') then fina
    else atual
  end;
$$;
revoke all on function public.pub_categoria_refinar(text, text) from public, anon;
grant execute on function public.pub_categoria_refinar(text, text) to authenticated, service_role;

-- Categoria a partir da leitura da IA (ai_json), agora com a categoria fina.
create or replace function public.pub_categoria_from_ai(j jsonb)
returns text language sql immutable parallel safe set search_path = '' as $$
  select case
    when j is null or jsonb_typeof(j) <> 'object' then null
    else public.pub_categoria_refinar(
      case
        when j->>'categoria' in ('leia_decida','prazo','so_ciencia','pauta','outros') then j->>'categoria'
        when j->>'exige_providencia' = 'false' then 'so_ciencia'
        when coalesce(j->>'prazo_dias', '') ~ '^[0-9]+$' then 'prazo'
        else 'leia_decida'
      end,
      coalesce(j->>'categoria_fina', case when j->>'categoria' in ('sentenca','decisao','despacho','acordao','citacao','edital') then j->>'categoria' end))
  end;
$$;
revoke all on function public.pub_categoria_from_ai(jsonb) from public, anon;
grant execute on function public.pub_categoria_from_ai(jsonb) to authenticated, service_role;

-- Ao gravar a leitura (ai_json): sem categoria, deduz; com categoria básica, refina pelo tipo do ato.
-- Só quando ai_json muda: a escolha manual do usuário (update só de categoria) nunca é trocada.
create or replace function public.pub_set_categoria()
returns trigger language plpgsql set search_path = '' as $$
declare
  fina text;
begin
  if new.categoria is null and new.ai_json is not null then
    new.categoria := public.pub_categoria_from_ai(new.ai_json);
  end if;
  if new.categoria in ('prazo','leia_decida')
     and (tg_op = 'INSERT' or new.ai_json is distinct from old.ai_json) then
    fina := case when jsonb_typeof(new.ai_json) = 'object' then new.ai_json->>'categoria_fina' end;
    if fina is null or fina not in ('sentenca','decisao','despacho','acordao','citacao','edital') then
      fina := coalesce(public.pub_categoria_pelo_tipo(new.tipo_comunicacao, new.tipo_documento),
                       case when new.meio = 'E' then 'edital' end);
    end if;
    new.categoria := public.pub_categoria_refinar(new.categoria, fina);
  end if;
  return new;
end $$;
revoke all on function public.pub_set_categoria() from public, anon;

drop trigger if exists publications_set_categoria on public.publications;
create trigger publications_set_categoria
  before insert or update of ai_json on public.publications
  for each row execute function public.pub_set_categoria();

-- Refina as já classificadas (uma vez; rodar de novo não muda nada)
update public.publications p
   set categoria = public.pub_categoria_refinar(p.categoria, coalesce(
         case when jsonb_typeof(p.ai_json) = 'object' then p.ai_json->>'categoria_fina' end,
         public.pub_categoria_pelo_tipo(p.tipo_comunicacao, p.tipo_documento),
         case when p.meio = 'E' then 'edital' end))
 where p.categoria in ('prazo','leia_decida')
   and public.pub_categoria_refinar(p.categoria, coalesce(
         case when jsonb_typeof(p.ai_json) = 'object' then p.ai_json->>'categoria_fina' end,
         public.pub_categoria_pelo_tipo(p.tipo_comunicacao, p.tipo_documento),
         case when p.meio = 'E' then 'edital' end)) <> p.categoria;

-- ---------------------------------------------------------------------
-- 2. Contadores com filtro de vara/órgão e lista de órgãos da caixa
-- ---------------------------------------------------------------------
create index if not exists publications_office_orgao_idx on public.publications (office_id, orgao);

-- Mesmas abas de pub_counts (20261206000003) + filtro por órgão (id_orgao do DJEN ou nome).
-- "decidir" inclui os atos refinados (sentença, decisão, despacho, acórdão, citação, edital), além de "leia_decida".
create or replace function public.pub_contagens(
  p_office uuid,
  p_q text default null,
  p_digits text default null,
  p_trib text default null,
  p_cat text default null,
  p_oab uuid default null,
  p_orgao text default null,
  p_id_orgao bigint default null
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  r jsonb;
  pat text := case when nullif(trim(p_q), '') is null then null
                   else '%' || replace(replace(replace(trim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  dig text := nullif(regexp_replace(coalesce(p_digits, ''), '\D', '', 'g'), '');
begin
  if p_office is null or not public.is_member(p_office) then
    return null;
  end if;

  with base as (
    select p.status::text as st,
           coalesce(p.ativo, true) as ativo,
           p.categoria,
           exists (select 1 from public.deadlines d
                    where d.publication_id = p.id and d.office_id = p_office and d.status::text = 'sugerido') as sug,
           exists (select 1 from public.deadlines d
                    where d.publication_id = p.id and d.office_id = p_office and d.status::text in ('confirmado','cumprido')) as conf
      from public.publications p
     where p.office_id = p_office
       and (p_trib is null or p.tribunal = p_trib)
       and (p_cat is null or p.categoria = p_cat)
       and (p_id_orgao is null or p.id_orgao = p_id_orgao)
       and (p_orgao is null or p.orgao = p_orgao)
       and (p_oab is null or p.oab_id = p_oab
            or exists (select 1 from public.publication_oabs po
                        where po.publication_id = p.id and po.oab_id = p_oab))
       and (dig is null or p.numero_processo like '%' || dig || '%')
       and (pat is null
            or p.ai_title ilike pat or p.ai_ato ilike pat or p.tipo_comunicacao ilike pat
            or p.orgao ilike pat or p.numero_processo_mask ilike pat or p.texto ilike pat)
  )
  select jsonb_build_object(
    'novas',       count(*) filter (where ativo and st = 'nova'),
    'prazo',       count(*) filter (where ativo and sug),
    'decidir',     count(*) filter (where ativo and st = 'nova' and categoria in ('leia_decida','sentenca','decisao','despacho','acordao','citacao','edital')),
    'lidas',       count(*) filter (where ativo and st = 'lida'),
    'ciencia',     count(*) filter (where ativo and categoria = 'so_ciencia' and st <> 'descartada'),
    'confirmadas', count(*) filter (where ativo and conf),
    'arquivadas',  count(*) filter (where ativo and st = 'arquivada'),
    'descartadas', count(*) filter (where ativo and st = 'descartada'),
    'canceladas',  count(*) filter (where not ativo),
    'todas',       count(*)
  ) into r
  from base;

  return r;
end $$;

revoke all on function public.pub_contagens(uuid, text, text, text, text, uuid, text, bigint) from public, anon;
grant execute on function public.pub_contagens(uuid, text, text, text, text, uuid, text, bigint) to authenticated;

-- Varas/órgãos presentes na caixa (filtro dinâmico), com o id do DJEN quando houver.
create or replace function public.pub_orgaos(p_office uuid)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('orgao', t.orgao, 'id_orgao', t.id_orgao, 'n', t.n) order by t.n desc, t.orgao), '[]'::jsonb)
    from (
      -- id do DJEN só quando todas as publicações daquele órgão o têm (as antigas podem não ter)
      select p.orgao, case when count(*) = count(p.id_orgao) and min(p.id_orgao) = max(p.id_orgao) then max(p.id_orgao) end as id_orgao, count(*) as n
        from public.publications p
       where p.office_id = p_office and public.is_member(p_office) and nullif(trim(p.orgao), '') is not null
       group by p.orgao
       order by count(*) desc
       limit 300
    ) t;
$$;

revoke all on function public.pub_orgaos(uuid) from public, anon;
grant execute on function public.pub_orgaos(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Segunda conferência do prazo no tribunal
-- ---------------------------------------------------------------------
alter table public.deadlines add column if not exists segunda_conferencia_por uuid references auth.users(id) on delete set null;
alter table public.deadlines add column if not exists segunda_conferencia_em timestamptz;

comment on column public.deadlines.segunda_conferencia_por is
  'Segunda conferência no tribunal: outra pessoa (não quem confirmou o prazo nem quem fez a 1ª conferência), com prazo.confirmar.';

-- Autor e hora vêm da sessão (não do cliente). Cai sozinha quando a 1ª conferência é desfeita ou a data fatal muda.
create or replace function public.deadline_segunda_conferencia()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.segunda_conferencia_por is null then
    -- Desfazer pelo usuário: só quem conferiu ou um sócio/admin. A queda automática
    -- (1ª conferência desfeita ou data fatal mudada) continua liberada, mais abaixo.
    if public.is_end_user()
       and old.segunda_conferencia_por is not null
       and coalesce(new.conferido_tribunal, false)
       and new.data_fim is not distinct from old.data_fim
       and auth.uid() is distinct from old.segunda_conferencia_por
       and not public.is_office_admin(new.office_id) then
      raise exception 'Só quem fez a segunda conferência (ou um sócio) pode desfazê-la.' using errcode = '42501';
    end if;
    new.segunda_conferencia_em := null;
  elsif old.segunda_conferencia_por is null then
    -- marcando agora
    if public.is_end_user() then
      if auth.uid() is null then
        raise exception 'Sessão inválida.' using errcode = '42501';
      end if;
      new.segunda_conferencia_por := auth.uid();
      new.segunda_conferencia_em := now();
      if not coalesce(new.conferido_tribunal, false) then
        raise exception 'A primeira conferência no tribunal ainda não foi feita.' using errcode = '23514';
      end if;
      if new.segunda_conferencia_por = new.confirmed_by or new.segunda_conferencia_por = new.conferido_tribunal_por then
        raise exception 'A segunda conferência precisa ser de outra pessoa.' using errcode = '23514';
      end if;
      if not public.has_perm(new.office_id, 'prazo.confirmar') then
        raise exception 'Sem permissão para conferir prazos.' using errcode = '42501';
      end if;
    else
      new.segunda_conferencia_em := coalesce(new.segunda_conferencia_em, now());
    end if;
  elsif public.is_end_user() then
    -- já conferida: autor e hora não mudam pelo usuário
    new.segunda_conferencia_por := old.segunda_conferencia_por;
    new.segunda_conferencia_em := old.segunda_conferencia_em;
  end if;

  if not coalesce(new.conferido_tribunal, false) or new.data_fim is distinct from old.data_fim then
    new.segunda_conferencia_por := null;
    new.segunda_conferencia_em := null;
  end if;
  return new;
end $$;
revoke all on function public.deadline_segunda_conferencia() from public, anon;

drop trigger if exists deadlines_segunda_conferencia on public.deadlines;
create trigger deadlines_segunda_conferencia
  before update on public.deadlines
  for each row execute function public.deadline_segunda_conferencia();


-- =====================================================================
-- 20261208000500_1_processos_clientes.sql
-- =====================================================================
-- =====================================================================
-- Processos e clientes (grupo processos-clientes)
--  1. Área "imobiliario" (11ª área) no check de processes.area
--  2. Clientes: pessoa física/jurídica e qualificação (RG, estado civil, profissão,
--     nacionalidade, endereço, razão social, nome fantasia, representante)
--  3. Eventos ligados a um cliente (events.client_id), para atendimentos
-- Idempotente: pode rodar mais de uma vez. As tabelas já têm RLS por escritório
-- (clients, events, processes); as colunas novas herdam essas políticas.
-- =====================================================================

-- ---------- 1. Área imobiliário ----------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'processes_area_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_area_check;
  end if;
  alter table public.processes add constraint processes_area_check
    check (area is null or area in ('civel','trabalhista','previdenciario','familia','consumidor','tributario','criminal','empresarial','administrativo','imobiliario','outra'));
end $$;

-- ---------- 2. Clientes: PF/PJ e qualificação ----------
alter table public.clients add column if not exists tipo_pessoa text;
alter table public.clients add column if not exists rg text;
alter table public.clients add column if not exists estado_civil text;
alter table public.clients add column if not exists profissao text;
alter table public.clients add column if not exists nacionalidade text;
alter table public.clients add column if not exists cep text;
alter table public.clients add column if not exists logradouro text;
alter table public.clients add column if not exists endereco_numero text;
alter table public.clients add column if not exists complemento text;
alter table public.clients add column if not exists bairro text;
alter table public.clients add column if not exists cidade text;
alter table public.clients add column if not exists uf text;
alter table public.clients add column if not exists razao_social text;
alter table public.clients add column if not exists nome_fantasia text;
alter table public.clients add column if not exists representante_nome text;
alter table public.clients add column if not exists representante_cpf text;
alter table public.clients add column if not exists representante_cargo text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_tipo_pessoa_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_tipo_pessoa_check check (tipo_pessoa is null or tipo_pessoa in ('pf','pj'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_uf_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_uf_check check (uf is null or uf ~ '^[A-Z]{2}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_cep_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_cep_check check (cep is null or cep ~ '^[0-9]{8}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_qualificacao_len_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_qualificacao_len_check check (
      coalesce(length(rg), 0) <= 30 and coalesce(length(estado_civil), 0) <= 40 and coalesce(length(profissao), 0) <= 120
      and coalesce(length(nacionalidade), 0) <= 60 and coalesce(length(logradouro), 0) <= 200 and coalesce(length(endereco_numero), 0) <= 20
      and coalesce(length(complemento), 0) <= 120 and coalesce(length(bairro), 0) <= 120 and coalesce(length(cidade), 0) <= 120
      and coalesce(length(razao_social), 0) <= 200 and coalesce(length(nome_fantasia), 0) <= 200 and coalesce(length(representante_nome), 0) <= 160
      and coalesce(length(representante_cpf), 0) <= 14 and coalesce(length(representante_cargo), 0) <= 80
    );
  end if;
end $$;

-- Clientes antigos: tipo pelo documento (11 dígitos = PF, 14 caracteres = PJ)
update public.clients set tipo_pessoa = case when length(regexp_replace(document, '[^0-9A-Za-z]', '', 'g')) = 14 then 'pj' else 'pf' end
where tipo_pessoa is null and document is not null and length(regexp_replace(document, '[^0-9A-Za-z]', '', 'g')) in (11, 14);

-- ---------- 3. Eventos ligados a um cliente ----------
alter table public.events add column if not exists client_id uuid references public.clients(id) on delete set null;
create index if not exists events_client_idx on public.events (client_id, starts_at desc) where client_id is not null;

-- O cliente do evento precisa ser do mesmo escritório do evento.
create or replace function public.events_client_same_office()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.client_id is not null and not exists (
    select 1 from public.clients c where c.id = new.client_id and c.office_id = new.office_id
  ) then
    raise exception 'cliente de outro escritório' using errcode = '23503';
  end if;
  return new;
end $$;
revoke all on function public.events_client_same_office() from public, anon, authenticated;

drop trigger if exists events_client_same_office on public.events;
create trigger events_client_same_office before insert or update of client_id, office_id on public.events
  for each row execute function public.events_client_same_office();

-- PostgREST: recarrega o cache do esquema (colunas novas)
notify pgrst, 'reload schema';


-- =====================================================================
-- 20261208000600_1_indicacao_e_repasse.sql
-- =====================================================================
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


-- =====================================================================
-- 20261208000700_1_djen_monitoramento.sql
-- =====================================================================
-- =====================================================================
-- DJEN: monitoramento além da OAB (rodada 2026-12-08, grupo djen)
--  1. publications.id_orgao / orgao (garantia) + índice para filtrar por vara
--  2. processes.polo_origem: de onde veio o polo representado (djen | manual)
--  3. processes.djen_monitor_checked_at: rodízio do cron que consulta por número
--     os processos cadastrados à mão (sem publicação vinda de OAB do escritório)
--  4. possible_publications: "possíveis publicações" achadas por nome do advogado
--     ou do cliente (pendente / aceita / descartada), por escritório, com RLS
--  5. clients.vigiar_nome: vigiar o nome do cliente no DJEN mesmo com processo
--  6. djen_name_watch: rodízio semanal das buscas por nome (só servidor)
--  7. djen_tribunais: cache diário de /comunicacao/tribunal (último envio por tribunal)
--  8. djen_cadernos: versão do caderno por tribunal/dia (detecção de reprocessamento)
-- Idempotente. Escrita das tabelas de apoio só pela service role; nada para anon.
-- =====================================================================

-- ---------- 1. Órgão (vara) na publicação ----------
alter table public.publications add column if not exists id_orgao bigint;
alter table public.publications add column if not exists orgao text;
create index if not exists publications_office_id_orgao_idx
  on public.publications (office_id, id_orgao) where id_orgao is not null;

-- ---------- 2 e 3. Processo: origem do polo e rodízio do monitor por número ----------
alter table public.processes add column if not exists polo_origem text;
alter table public.processes add column if not exists djen_monitor_checked_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'processes_polo_origem_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_polo_origem_check
      check (polo_origem is null or polo_origem in ('djen', 'manual', 'ia'));
  end if;
end $$;
create index if not exists processes_djen_monitor_idx
  on public.processes (djen_monitor_checked_at nulls first);

-- ---------- 5. Vigiar nome do cliente ----------
alter table public.clients add column if not exists vigiar_nome boolean not null default false;
comment on column public.clients.vigiar_nome is
  'Busca semanal do nome exato do cliente no DJEN (nomeParte), mesmo que ele já tenha processo.';

-- ---------- 4. Possíveis publicações ----------
create table if not exists public.possible_publications (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  origem text not null check (origem in ('advogado', 'cliente')),
  status text not null default 'pendente' check (status in ('pendente', 'aceita', 'descartada')),
  nome_buscado text not null check (char_length(nome_buscado) between 2 and 200),
  client_id uuid references public.clients(id) on delete set null,
  oab_id uuid references public.oabs(id) on delete set null,
  hash text not null,
  djen_id bigint,
  tribunal text,
  orgao text,
  id_orgao bigint,
  tipo_comunicacao text,
  numero_processo text,
  numero_processo_mask text,
  data_disponibilizacao date,
  trecho text,
  item jsonb not null default '{}'::jsonb,       -- comunicação do DJEN como veio (para importar ao aceitar)
  publication_id uuid references public.publications(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (office_id, hash)
);
create index if not exists possible_publications_office_idx
  on public.possible_publications (office_id, status, data_disponibilizacao desc);

alter table public.possible_publications enable row level security;
revoke all on public.possible_publications from anon;
revoke insert, update, delete on public.possible_publications from authenticated;
grant select on public.possible_publications to authenticated;
-- Usuário só muda a decisão: o conteúdo (item, hash, oab_id, publication_id...) é só do servidor.
grant update (status, decided_by, decided_at) on public.possible_publications to authenticated;
grant all on public.possible_publications to service_role;

-- Usuário final: só pendente <-> descartada, e a decisão fica em nome de quem decidiu.
-- "aceita" só pela service role (que importa a publicação ao mesmo tempo).
create or replace function public.possible_publications_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_end_user() then
    return new;
  end if;
  if new.office_id is distinct from old.office_id or new.hash is distinct from old.hash
     or new.item is distinct from old.item or new.oab_id is distinct from old.oab_id
     or new.client_id is distinct from old.client_id or new.publication_id is distinct from old.publication_id then
    raise exception 'Somente a decisão pode ser alterada.' using errcode = '42501';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'pendente' and new.status = 'descartada') or
       (old.status = 'descartada' and new.status = 'pendente')) then
    raise exception 'Mudança de situação não permitida.' using errcode = '42501';
  end if;
  -- Quem e quando decidiu vêm do servidor: o usuário não escolhe a data nem o autor da decisão.
  if new.status is distinct from old.status then
    new.decided_at := case when new.status = 'descartada' then now() else null end;
    new.decided_by := case when new.status = 'descartada' then auth.uid() else null end;
  else
    new.decided_at := old.decided_at;
    new.decided_by := old.decided_by;
  end if;
  return new;
end $$;
drop trigger if exists possible_publications_guard on public.possible_publications;
create trigger possible_publications_guard before update on public.possible_publications
  for each row execute function public.possible_publications_guard();

drop policy if exists "possible_publications: membros leem" on public.possible_publications;
create policy "possible_publications: membros leem" on public.possible_publications for select to authenticated
  using ((public.is_member(office_id) and public.has_perm(office_id, 'pub.ver')) or public.is_platform_admin());
drop policy if exists "possible_publications: triagem" on public.possible_publications;
create policy "possible_publications: triagem" on public.possible_publications for update to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'pub.triar'))
  with check (public.is_member(office_id) and public.has_perm(office_id, 'pub.triar') and public.office_has_access(office_id));

-- ---------- 6. Rodízio das buscas por nome (só servidor) ----------
create table if not exists public.djen_name_watch (
  tipo text not null check (tipo in ('advogado', 'cliente')),
  nome_norm text not null,
  last_checked_at timestamptz,
  last_found int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (tipo, nome_norm)
);
alter table public.djen_name_watch enable row level security;
revoke all on public.djen_name_watch from anon, authenticated;
grant all on public.djen_name_watch to service_role;

-- ---------- 7. Último envio por tribunal (cache diário de /comunicacao/tribunal) ----------
create table if not exists public.djen_tribunais (
  sigla text primary key,
  nome text,
  uf text,
  data_ultimo_envio date,
  ativo boolean,
  updated_at timestamptz not null default now()
);
alter table public.djen_tribunais enable row level security;
revoke all on public.djen_tribunais from anon;
revoke insert, update, delete on public.djen_tribunais from authenticated;
grant select on public.djen_tribunais to authenticated;
grant all on public.djen_tribunais to service_role;
drop policy if exists "djen_tribunais: usuários leem" on public.djen_tribunais;
create policy "djen_tribunais: usuários leem" on public.djen_tribunais for select to authenticated
  using (auth.uid() is not null);

-- ---------- 8. Versão do caderno por tribunal/dia ----------
create table if not exists public.djen_cadernos (
  sigla text not null,
  dia date not null,
  meio text not null default 'D',
  versao text,
  status text,
  total int,
  hash text,
  reprocessado_em timestamptz,
  checked_at timestamptz not null default now(),
  primary key (sigla, dia, meio)
);
alter table public.djen_cadernos enable row level security;
revoke all on public.djen_cadernos from anon, authenticated;
grant all on public.djen_cadernos to service_role;
-- Reprocessamento detectado e reconsulta do dia ainda não concluída (fica marcado até terminar).
alter table public.djen_cadernos add column if not exists pendente_reconsulta boolean not null default false;
create index if not exists djen_cadernos_pendente_idx on public.djen_cadernos (dia) where pendente_reconsulta;




-- =====================================================================
-- 20261209000100_1_planos.sql
-- =====================================================================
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

-- =====================================================================
-- 20261210000200_1_paridade_publicacoes.sql
-- =====================================================================
-- =====================================================================
-- Publicações: paridade (2026-12-10)
--  1. Descarte com motivo: publications.discard_reason, discarded_by, discarded_at
--     (autor e hora vêm da sessão, por gatilho; saem quando a publicação volta à caixa).
--  2. Tarefa ligada à publicação: tasks.publication_id.
--  3. Categorias novas: audiencia (separada de pauta de julgamento), pagamento (pagamento e valores),
--     nao_publicado (ato não publicado) e audiencia_cancelada. O gatilho de categoria passa a separar
--     audiência de pauta e a reconhecer pagamentos e audiências canceladas pelo texto.
--  4. Busca por parte: publications.partes_busca (destinatários + partes lidas pela IA).
--  5. pub_contagens: "todas" = caixa aberta (sem arquivadas e descartadas), "tudo" = tudo,
--     filtro "Nenhuma OAB do escritório" (p_sem_oab) e busca também nas partes.
-- Idempotente. Nenhuma tabela nova: publications e tasks já têm RLS por escritório (is_member / has_perm).
-- As funções de leitura são SECURITY INVOKER (respeitam o RLS) e ainda conferem is_member.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Descarte com motivo
-- ---------------------------------------------------------------------
alter table public.publications add column if not exists discard_reason text;
alter table public.publications add column if not exists discarded_by uuid references auth.users(id) on delete set null;
alter table public.publications add column if not exists discarded_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'publications_discard_reason_len') then
    alter table public.publications add constraint publications_discard_reason_len
      check (discard_reason is null or char_length(discard_reason) <= 500);
  end if;
end $$;

comment on column public.publications.discard_reason is 'Motivo informado ao descartar (até 500 caracteres). Some quando a publicação volta à caixa.';
comment on column public.publications.discarded_by is 'Quem descartou (gatilho, pela sessão).';
comment on column public.publications.discarded_at is 'Quando foi descartada (gatilho).';

-- Autor e hora pela sessão. Saindo de "descartada", limpa os três campos.
create or replace function public.pub_descarte()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status::text = 'descartada' then
    if tg_op = 'INSERT' or old.status::text is distinct from 'descartada' then
      new.discarded_at := now();
      new.discarded_by := coalesce(auth.uid(), new.discarded_by);
    else
      -- já descartada: autor e hora não mudam (o motivo pode ser corrigido)
      new.discarded_at := old.discarded_at;
      new.discarded_by := old.discarded_by;
    end if;
    new.discard_reason := nullif(trim(coalesce(new.discard_reason, '')), '');
  else
    new.discard_reason := null;
    new.discarded_by := null;
    new.discarded_at := null;
  end if;
  return new;
end $$;
revoke all on function public.pub_descarte() from public, anon;

drop trigger if exists publications_descarte on public.publications;
create trigger publications_descarte
  before insert or update of status, discard_reason on public.publications
  for each row execute function public.pub_descarte();

-- ---------------------------------------------------------------------
-- 2. Tarefa ligada à publicação
-- ---------------------------------------------------------------------
alter table public.tasks add column if not exists publication_id uuid references public.publications(id) on delete set null;
create index if not exists tasks_office_publication_idx on public.tasks (office_id, publication_id) where publication_id is not null;
comment on column public.tasks.publication_id is 'Publicação de origem (tarefa criada pela caixa de publicações).';

-- ---------------------------------------------------------------------
-- 3. Categorias novas
-- ---------------------------------------------------------------------
alter table public.publications drop constraint if exists publications_categoria_check;
alter table public.publications add constraint publications_categoria_check
  check (categoria is null or categoria in (
    'prazo','sentenca','decisao','despacho','acordao','citacao','pauta','audiencia','audiencia_cancelada',
    'pagamento','nao_publicado','leia_decida','so_ciencia','edital','outros'
  ));

comment on column public.publications.categoria is
  'prazo | sentenca | decisao | despacho | acordao | citacao | pauta (pauta de julgamento) | audiencia | audiencia_cancelada | '
  'pagamento (pagamento e valores) | nao_publicado (ato não publicado) | leia_decida | so_ciencia | edital | outros. '
  'Pré-classificador do sync ou leitura da IA, refinada pelo gatilho; o usuário pode mudar.';

-- Refino pelo texto (espelho de refinarPeloTexto em publicacoes/_lib/paridade.ts):
--  audiência cancelada > audiência (fora de sessão/pauta de julgamento) > pagamento e valores.
--  Só mexe em pauta, leia_decida, so_ciencia e outros: "prazo" e os atos (sentença, decisão…) ficam.
create or replace function public.pub_categoria_pelo_texto(atual text, tc text, td text, txt text)
returns text language sql immutable parallel safe set search_path = '' as $$
  with n as (
    select lower(translate(coalesce(tc, '') || ' ' || coalesce(td, '') || ' ' || left(coalesce(txt, ''), 6000),
      'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc')) as t
  )
  select case
    when atual is null or atual not in ('pauta','leia_decida','so_ciencia','outros') then atual
    when n.t ~ '\maudiencia' and n.t ~ '(cancelad|desmarcad|retirad[ao] de pauta|tornad[ao] sem efeito)' then 'audiencia_cancelada'
    when n.t ~ '\maudiencia' and n.t !~ '(sessao (virtual |presencial )?de julgamento|pauta de julgamento|julgamento virtual|sessao virtual)' then 'audiencia'
    when atual <> 'pauta' and n.t ~ '(\malvara|\mrpv\M|requisicao de pequeno valor|precatorio|levantamento d[eo]|deposito judicial|guia de deposito|liberacao de valores|transferencia de valores)' then 'pagamento'
    else atual
  end
  from n;
$$;
revoke all on function public.pub_categoria_pelo_texto(text, text, text, text) from public, anon;
grant execute on function public.pub_categoria_pelo_texto(text, text, text, text) to authenticated, service_role;

-- Gatilho de categoria (substitui o da 20261208000300_1, mantendo o que ele fazia):
-- sem categoria, deduz da leitura; básica, refina pelo tipo do ato; depois refina pelo texto.
-- A categoria fina da IA também pode trazer os valores novos. Só no insert ou quando ai_json muda:
-- a escolha manual do usuário (update só de categoria) nunca é trocada.
create or replace function public.pub_set_categoria()
returns trigger language plpgsql set search_path = '' as $$
declare
  fina text;
begin
  if not (tg_op = 'INSERT' or new.ai_json is distinct from old.ai_json) then
    return new;
  end if;
  if new.categoria is null and new.ai_json is not null then
    new.categoria := public.pub_categoria_from_ai(new.ai_json);
  end if;
  fina := case when jsonb_typeof(new.ai_json) = 'object' then new.ai_json->>'categoria_fina' end;
  if fina in ('audiencia','audiencia_cancelada','pagamento','nao_publicado')
     and new.categoria in ('prazo','leia_decida','pauta','so_ciencia','outros') then
    new.categoria := fina;
    return new;
  end if;
  if new.categoria in ('prazo','leia_decida') then
    if fina is null or fina not in ('sentenca','decisao','despacho','acordao','citacao','edital') then
      fina := coalesce(public.pub_categoria_pelo_tipo(new.tipo_comunicacao, new.tipo_documento),
                       case when new.meio = 'E' then 'edital' end);
    end if;
    new.categoria := public.pub_categoria_refinar(new.categoria, fina);
  end if;
  new.categoria := public.pub_categoria_pelo_texto(new.categoria, new.tipo_comunicacao, new.tipo_documento, new.texto);
  return new;
end $$;
revoke all on function public.pub_set_categoria() from public, anon;

drop trigger if exists publications_set_categoria on public.publications;
create trigger publications_set_categoria
  before insert or update of ai_json on public.publications
  for each row execute function public.pub_set_categoria();

-- Separa as audiências que estavam em "pauta" (uma vez; rodar de novo não muda nada)
update public.publications p
   set categoria = public.pub_categoria_pelo_texto(p.categoria, p.tipo_comunicacao, p.tipo_documento, p.texto)
 where p.categoria = 'pauta'
   and public.pub_categoria_pelo_texto(p.categoria, p.tipo_comunicacao, p.tipo_documento, p.texto) <> p.categoria;

-- ---------------------------------------------------------------------
-- 4. Busca por parte
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'publications' and column_name = 'partes_busca') then
    alter table public.publications add column partes_busca text
      generated always as (coalesce(destinatarios::text, '') || ' ' || coalesce(ai_json->>'partes', '')) stored;
  end if;
end $$;
-- Opclass qualificado com o schema real do pg_trgm (public ou extensions; ver 20261205000002_app.sql)
do $$
declare s text;
begin
  select n.nspname into s from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm';
  if s is null then raise exception 'pg_trgm não está instalada'; end if;
  if not exists (select 1 from pg_class where relname = 'publications_partes_busca_trgm' and relnamespace = 'public'::regnamespace) then
    execute format('create index publications_partes_busca_trgm on public.publications using gin (partes_busca %I.gin_trgm_ops)', s);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5. Contadores da caixa
-- ---------------------------------------------------------------------
-- Troca a assinatura (novo parâmetro p_sem_oab): remove a antiga para não haver duas versões ambíguas.
drop function if exists public.pub_contagens(uuid, text, text, text, text, uuid, text, bigint);

create or replace function public.pub_contagens(
  p_office uuid,
  p_q text default null,
  p_digits text default null,
  p_trib text default null,
  p_cat text default null,
  p_oab uuid default null,
  p_orgao text default null,
  p_id_orgao bigint default null,
  p_sem_oab boolean default false
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  r jsonb;
  pat text := case when nullif(trim(p_q), '') is null then null
                   else '%' || replace(replace(replace(trim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  dig text := nullif(regexp_replace(coalesce(p_digits, ''), '\D', '', 'g'), '');
begin
  if p_office is null or not public.is_member(p_office) then
    return null;
  end if;

  with base as (
    select p.status::text as st,
           coalesce(p.ativo, true) as ativo,
           p.categoria,
           exists (select 1 from public.deadlines d
                    where d.publication_id = p.id and d.office_id = p_office and d.status::text = 'sugerido') as sug,
           exists (select 1 from public.deadlines d
                    where d.publication_id = p.id and d.office_id = p_office and d.status::text in ('confirmado','cumprido')) as conf
      from public.publications p
     where p.office_id = p_office
       and (p_trib is null or p.tribunal = p_trib)
       and (p_cat is null or p.categoria = p_cat)
       and (p_id_orgao is null or p.id_orgao = p_id_orgao)
       and (p_orgao is null or p.orgao = p_orgao)
       and (p_oab is null or p.oab_id = p_oab
            or exists (select 1 from public.publication_oabs po
                        where po.publication_id = p.id and po.oab_id = p_oab))
       and (not coalesce(p_sem_oab, false) or p.oab_id is null)
       and (dig is null or p.numero_processo like '%' || dig || '%')
       and (pat is null
            or p.ai_title ilike pat or p.ai_ato ilike pat or p.tipo_comunicacao ilike pat
            or p.orgao ilike pat or p.numero_processo_mask ilike pat or p.texto ilike pat
            or p.partes_busca ilike pat)
  )
  select jsonb_build_object(
    'novas',       count(*) filter (where ativo and st = 'nova'),
    'prazo',       count(*) filter (where ativo and sug),
    'decidir',     count(*) filter (where ativo and st = 'nova' and categoria in ('leia_decida','sentenca','decisao','despacho','acordao','citacao','edital','pagamento')),
    'lidas',       count(*) filter (where ativo and st = 'lida'),
    'ciencia',     count(*) filter (where ativo and categoria = 'so_ciencia' and st <> 'descartada'),
    'confirmadas', count(*) filter (where ativo and conf),
    'arquivadas',  count(*) filter (where ativo and st = 'arquivada'),
    'descartadas', count(*) filter (where ativo and st = 'descartada'),
    'canceladas',  count(*) filter (where not ativo),
    'todas',       count(*) filter (where ativo and st in ('nova','lida')),
    'tudo',        count(*)
  ) into r
  from base;

  return r;
end $$;

revoke all on function public.pub_contagens(uuid, text, text, text, text, uuid, text, bigint, boolean) from public, anon;
grant execute on function public.pub_contagens(uuid, text, text, text, text, uuid, text, bigint, boolean) to authenticated;

-- =====================================================================
-- 20261210000300_1_paridade_agenda.sql
-- =====================================================================
-- =====================================================================
-- Agenda: compromisso que se repete todo ano (aniversário de contrato, renovação, perícia anual).
-- Idempotente: recria a constraint de events.recurrence aceitando 'anual'.
-- Nenhuma tabela nova (RLS e grants de events continuam os das migrações anteriores).
-- =====================================================================

do $$
begin
  if exists (select 1 from pg_constraint where conname = 'events_recurrence_check' and conrelid = 'public.events'::regclass) then
    alter table public.events drop constraint events_recurrence_check;
  end if;
  alter table public.events add constraint events_recurrence_check
    check (recurrence is null or recurrence in ('semanal','quinzenal','mensal','anual'));
end $$;

comment on column public.events.recurrence is 'semanal | quinzenal | mensal | anual (null = não repete). As ocorrências são criadas de uma vez, ligadas por series_id.';

notify pgrst, 'reload schema';

-- =====================================================================
-- 20261210000400_1_paridade_board.sql
-- =====================================================================
-- =====================================================================
-- Board: paridade de funções
--  1. Etapas do processo: + "instrucao" e "sentenca" (6 etapas no quadro de Processos).
--     Vale para processes.etapa, etapa_ignorada e etapa_sugerida.
--  2. Área "bancario" no check de processes.area (lista atual + bancario).
--  3. Tipos de tarefa: + "cliente" e "documento" (os antigos continuam valendo).
--  4. Apoio com até 5 pessoas: tasks.apoio_ids uuid[] (apoio_id continua = primeiro apoio,
--     mantido por gatilho para o código antigo e para revokeMember).
-- Idempotente: pode rodar de novo sem efeito colateral.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Etapas do processo
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'processes_etapa_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_etapa_check;
  end if;
  alter table public.processes add constraint processes_etapa_check
    check (etapa in ('conhecimento','instrucao','sentenca','recursal','cumprimento','encerrado'));

  if exists (select 1 from pg_constraint where conname = 'processes_etapa_ignorada_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_etapa_ignorada_check;
  end if;
  alter table public.processes add constraint processes_etapa_ignorada_check
    check (etapa_ignorada is null or etapa_ignorada in ('conhecimento','instrucao','sentenca','recursal','cumprimento','encerrado'));

  if exists (select 1 from pg_constraint where conname = 'processes_etapa_sugerida_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_etapa_sugerida_check;
  end if;
  alter table public.processes add constraint processes_etapa_sugerida_check
    check ((etapa_sugerida is null or etapa_sugerida in ('conhecimento','instrucao','sentenca','recursal','cumprimento','encerrado'))
           and char_length(coalesce(etapa_sugerida_motivo, '')) <= 300
           and char_length(coalesce(etapa_sugerida_trecho, '')) <= 400);
end $$;

-- ---------------------------------------------------------------------
-- 2. Área "bancario"
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'processes_area_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_area_check;
  end if;
  alter table public.processes add constraint processes_area_check
    check (area is null or area in ('bancario','civel','trabalhista','previdenciario','familia','consumidor','tributario','criminal','empresarial','administrativo','imobiliario','outra'));
end $$;

-- ---------------------------------------------------------------------
-- 3. Tipos de tarefa
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'tasks_tipo_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks drop constraint tasks_tipo_check;
  end if;
  alter table public.tasks add constraint tasks_tipo_check
    check (tipo is null or tipo in ('peca','diligencia','cliente','documento','administrativo','audiencia','reuniao','ligacao','outro'));
end $$;

-- ---------------------------------------------------------------------
-- 4. Apoio (até 5 pessoas)
-- ---------------------------------------------------------------------
alter table public.tasks add column if not exists apoio_ids uuid[] not null default '{}';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tasks_apoio_ids_max_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_apoio_ids_max_check check (cardinality(apoio_ids) <= 5);
  end if;
end $$;

-- quem já tinha um apoio passa a tê-lo na lista (só onde a lista ainda está vazia)
update public.tasks set apoio_ids = array[apoio_id]
 where apoio_id is not null and cardinality(apoio_ids) = 0;

create index if not exists tasks_apoio_ids_idx on public.tasks using gin (apoio_ids);

-- Mantém apoio_id (primeiro da lista) e apoio_ids em sintonia, venha a escrita de onde vier:
--  - quem grava apoio_ids (código novo): apoio_id = primeiro da lista;
--  - quem grava só apoio_id (código antigo, transferência ao remover membro): troca na lista.
create or replace function public.tasks_sync_apoios()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.apoio_ids := coalesce(new.apoio_ids, '{}');
  if tg_op = 'INSERT' then
    if cardinality(new.apoio_ids) = 0 and new.apoio_id is not null then
      new.apoio_ids := array[new.apoio_id];
    end if;
  elsif new.apoio_ids is distinct from old.apoio_ids then
    null; -- a lista manda
  elsif new.apoio_id is distinct from old.apoio_id then
    if new.apoio_id is null then
      new.apoio_ids := array_remove(new.apoio_ids, old.apoio_id);
    elsif old.apoio_id is not null and old.apoio_id = any(new.apoio_ids) then
      new.apoio_ids := array_replace(new.apoio_ids, old.apoio_id, new.apoio_id);
    elsif not (new.apoio_id = any(new.apoio_ids)) then
      new.apoio_ids := array_prepend(new.apoio_id, new.apoio_ids);
    end if;
  end if;
  -- sem repetidos, mantendo a ordem
  select coalesce(array_agg(u order by o), '{}') into new.apoio_ids
    from (select u, min(o) as o from unnest(new.apoio_ids) with ordinality as t(u, o) where u is not null group by u) s;
  new.apoio_ids := new.apoio_ids[1:5];
  new.apoio_id := new.apoio_ids[1];
  return new;
end $$;

drop trigger if exists tasks_sync_apoios on public.tasks;
create trigger tasks_sync_apoios before insert or update of apoio_id, apoio_ids on public.tasks
  for each row execute function public.tasks_sync_apoios();

revoke all on function public.tasks_sync_apoios() from public, anon, authenticated;

-- Quem sai da equipe sai também do apoio das tarefas do escritório (revokeMember só troca o apoio_id,
-- que é o primeiro da lista; sem isto, o 2º ao 5º apoio ficariam na lista e a tarefa não salvaria mais).
create or replace function public.tasks_tirar_apoio_de_ex_membro()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.tasks
     set apoio_ids = array_remove(apoio_ids, old.user_id)
   where office_id = old.office_id and old.user_id = any(apoio_ids);
  return old;
end $$;

drop trigger if exists office_members_tirar_apoio on public.office_members;
create trigger office_members_tirar_apoio after delete on public.office_members
  for each row execute function public.tasks_tirar_apoio_de_ex_membro();

revoke all on function public.tasks_tirar_apoio_de_ex_membro() from public, anon, authenticated;

-- =====================================================================
-- 20261210000500_1_paridade_processos.sql
-- =====================================================================
-- =====================================================================
-- Processos: paridade de funções
--  1. processes: nome curto, autor do cadastro, resumo da IA (cache), sugestões da IA (cache),
--     IA desligada por processo.
--  2. process_parties.papel: papel processual (Autor, Réu, Requerente... 22 papéis).
--  3. process_notes: anotações da equipe na linha do tempo (autor e data).
--  4. process_documents + bucket privado "processos-documentos" (até 30 MB por arquivo).
--  5. process_visits: última visita de cada pessoa à ficha ("Com novidade desde a sua última visita").
--  6. Busca: CPF/CNPJ (só dígitos) das partes e o nome curto (o do cliente fica fora: exige cliente.ver).
--  7. process_overview: título "Autor x Réu e outros", resumo da IA de uma linha, novidade com
--     andamento e anotação de outra pessoa; "encerrados" = arquivado ou fase Encerrado.
--
-- As fases "instrucao"/"sentenca" e a área "bancario" entram nos checks em 20261210000400_1_paridade_board.sql.
-- Idempotente: pode rodar de novo sem efeito colateral. Tabelas novas com RLS por escritório
-- (is_member + has_perm), no mesmo padrão de process_parties e client_notes.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Colunas novas em processes
-- ---------------------------------------------------------------------
alter table public.processes add column if not exists nome_curto text;
alter table public.processes add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.processes alter column created_by set default auth.uid();
alter table public.processes add column if not exists ia_desligada boolean not null default false;
-- {"titulo": "...", "linha": "...", "bullets": [{"texto": "...", "pub": "<uuid>", "data": "AAAA-MM-DD"}],
--  "mudou": [...], "atencao": [...], "proximo": {"texto": "...", "pub": ..., "data": ...}, "base": 3, "ate": "AAAA-MM-DD"}
alter table public.processes add column if not exists resumo_ia jsonb;
alter table public.processes add column if not exists resumo_ia_em timestamptz;
alter table public.processes add column if not exists resumo_conferido_em timestamptz;
alter table public.processes add column if not exists resumo_conferido_por uuid references auth.users(id) on delete set null;
-- Sugestões de campos lidas pela IA (card "Sugestões"), guardadas para não reler a cada visita
alter table public.processes add column if not exists ia_sugestoes jsonb;
alter table public.processes add column if not exists ia_sugestoes_em timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'processes_nome_curto_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_nome_curto_check
      check (nome_curto is null or char_length(nome_curto) between 1 and 120);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'processes_resumo_ia_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_resumo_ia_check
      check ((resumo_ia is null or (jsonb_typeof(resumo_ia) = 'object' and pg_column_size(resumo_ia) <= 20000))
             and (ia_sugestoes is null or (jsonb_typeof(ia_sugestoes) = 'array' and pg_column_size(ia_sugestoes) <= 30000)));
  end if;
end $$;

comment on column public.processes.nome_curto is 'Nome curto do processo (título na lista e na ficha). Vazio: "Autor x Réu e outros".';
comment on column public.processes.resumo_ia is 'Resumo do processo gerado pela IA a partir das publicações (cache).';
comment on column public.processes.ia_desligada is 'IA desligada só neste processo (resumo e sugestões).';

-- ---------------------------------------------------------------------
-- 2. Papel processual da parte
-- ---------------------------------------------------------------------
alter table public.process_parties add column if not exists papel text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'process_parties_papel_check' and conrelid = 'public.process_parties'::regclass) then
    alter table public.process_parties add constraint process_parties_papel_check check (papel is null or papel in (
      'autor','reu','requerente','requerido','reclamante','reclamado','exequente','executado','embargante','embargado',
      'agravante','agravado','apelante','apelado','impetrante','impetrado','litisconsorte','interessado',
      'terceiro_interessado','assistente','denunciado','outro'));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. Anotações da equipe
-- ---------------------------------------------------------------------
create table if not exists public.process_notes (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid not null references public.processes(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists process_notes_process_idx on public.process_notes (process_id, created_at desc);
create index if not exists process_notes_office_idx on public.process_notes (office_id);

-- ---------------------------------------------------------------------
-- 4. Documentos do processo
-- ---------------------------------------------------------------------
create table if not exists public.process_documents (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid not null references public.processes(id) on delete cascade,
  path text not null,
  name text not null check (char_length(name) between 1 and 200),
  mime text not null check (char_length(mime) <= 120),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 31457280),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists process_documents_path_uniq on public.process_documents (path);
create index if not exists process_documents_process_idx on public.process_documents (process_id, created_at desc);
create index if not exists process_documents_office_idx on public.process_documents (office_id);

-- ---------------------------------------------------------------------
-- 5. Última visita à ficha (por pessoa)
-- ---------------------------------------------------------------------
create table if not exists public.process_visits (
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid not null references public.processes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  seen_at timestamptz not null default now(),
  primary key (process_id, user_id)
);
create index if not exists process_visits_user_idx on public.process_visits (user_id, office_id);

-- O processo da linha precisa ser do mesmo escritório (as três tabelas)
create or replace function public.process_child_same_office()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.processes p where p.id = new.process_id and p.office_id = new.office_id) then
    raise exception 'processo de outro escritório' using errcode = '23503';
  end if;
  return new;
end $$;
revoke all on function public.process_child_same_office() from public, anon, authenticated;

drop trigger if exists process_notes_same_office on public.process_notes;
create trigger process_notes_same_office before insert or update of process_id, office_id on public.process_notes
  for each row execute function public.process_child_same_office();
drop trigger if exists process_documents_same_office on public.process_documents;
create trigger process_documents_same_office before insert or update of process_id, office_id on public.process_documents
  for each row execute function public.process_child_same_office();
drop trigger if exists process_visits_same_office on public.process_visits;
create trigger process_visits_same_office before insert or update of process_id, office_id on public.process_visits
  for each row execute function public.process_child_same_office();

-- created_at/created_by verdadeiros (mesma trava das outras tabelas, 20261207000001_seguranca)
do $$
begin
  if to_regprocedure('public.keep_creation_columns()') is not null then
    drop trigger if exists keep_creation_columns on public.process_notes;
    create trigger keep_creation_columns before insert or update on public.process_notes
      for each row execute function public.keep_creation_columns('by');
    drop trigger if exists keep_creation_columns on public.process_documents;
    create trigger keep_creation_columns before insert or update on public.process_documents
      for each row execute function public.keep_creation_columns('by');
  end if;
end $$;

alter table public.process_notes enable row level security;
alter table public.process_documents enable row level security;
alter table public.process_visits enable row level security;

drop policy if exists "process_notes: membros leem" on public.process_notes;
drop policy if exists "process_notes: função permite anotar" on public.process_notes;
drop policy if exists "process_notes: autor ou sócio apaga" on public.process_notes;
create policy "process_notes: membros leem" on public.process_notes for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
create policy "process_notes: função permite anotar" on public.process_notes for insert to authenticated
  with check (public.is_member(office_id) and public.has_perm(office_id, 'processo.editar')
              and public.office_has_access(office_id) and created_by = auth.uid());
create policy "process_notes: autor ou sócio apaga" on public.process_notes for delete to authenticated
  using (public.is_member(office_id) and (created_by = auth.uid() or public.is_office_admin(office_id)));

-- Documentos: a sessão só lê e apaga a linha; quem grava é o servidor (service role), depois de conferir o arquivo.
drop policy if exists "process_documents: membros leem" on public.process_documents;
drop policy if exists "process_documents: função permite apagar" on public.process_documents;
create policy "process_documents: membros leem" on public.process_documents for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
-- Apaga o próprio documento (documento.enviar) ou o de outra pessoa (documento.gerir_outros), como em client_documents.
create policy "process_documents: função permite apagar" on public.process_documents for delete to authenticated
  using (public.is_member(office_id)
         and ((created_by = auth.uid() and public.has_perm(office_id, 'documento.enviar'))
              or public.has_perm(office_id, 'documento.gerir_outros')));

drop policy if exists "process_visits: dono lê" on public.process_visits;
drop policy if exists "process_visits: dono grava" on public.process_visits;
drop policy if exists "process_visits: dono atualiza" on public.process_visits;
create policy "process_visits: dono lê" on public.process_visits for select to authenticated
  using (user_id = auth.uid() and public.is_member(office_id));
create policy "process_visits: dono grava" on public.process_visits for insert to authenticated
  with check (user_id = auth.uid() and public.is_member(office_id));
create policy "process_visits: dono atualiza" on public.process_visits for update to authenticated
  using (user_id = auth.uid() and public.is_member(office_id)) with check (user_id = auth.uid() and public.is_member(office_id));

revoke all on public.process_notes, public.process_documents, public.process_visits from anon;
revoke all on public.process_notes, public.process_documents, public.process_visits from authenticated;
grant select, insert, delete on public.process_notes to authenticated;
grant select, delete on public.process_documents to authenticated;
grant select, insert, update on public.process_visits to authenticated;
grant all on public.process_notes, public.process_documents, public.process_visits to service_role;

-- Bucket privado (sem políticas em storage.objects: só o servidor lê e grava, com URL assinada)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('processos-documentos', 'processos-documentos', false, 31457280,
        array['application/pdf','image/jpeg','image/png','image/heic','image/webp',
              'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'text/plain','text/csv'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Bytes guardados nos documentos de processos do escritório (a cota de 5 GB soma com os do cliente).
create or replace function public.process_storage_bytes(p_office uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select case when public.is_member(p_office) or public.is_platform_admin() or coalesce(auth.role(), '') = 'service_role'
              then coalesce((select sum(d.size_bytes) from public.process_documents d where d.office_id = p_office), 0)::bigint
              else 0::bigint end;
$$;
revoke all on function public.process_storage_bytes(uuid) from public, anon;
grant execute on function public.process_storage_bytes(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6. Busca com CPF/CNPJ das partes (só dígitos) e nome curto
--    O CPF/CNPJ do cliente NÃO entra: processes é legível por qualquer membro, e clients exige cliente.ver.
--    A lista de processos casa o documento do cliente lendo clients (RLS) e filtrando por client_id.
-- ---------------------------------------------------------------------
create or replace function public.processes_search_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.search_text := btrim(regexp_replace(
    coalesce(new.numero, '') || ' ' ||
    coalesce((select string_agg(regexp_replace(pp.documento, '\D', '', 'g'), ' ') from public.process_parties pp
               where pp.process_id = new.id and pp.office_id = new.office_id and pp.documento is not null), '') || ' ' ||
    public.norm_busca(concat_ws(' ',
      new.nome_curto, new.numero_mask, new.tribunal, new.classe, new.orgao,
      (select c.name from public.clients c where c.id = new.client_id and c.office_id = new.office_id),
      (select string_agg(pp.nome, ' ') from public.process_parties pp
        where pp.process_id = new.id and pp.office_id = new.office_id))),
    '\s+', ' ', 'g'));
  return new;
end $$;
revoke all on function public.processes_search_trg() from public, anon, authenticated;
drop trigger if exists processes_search on public.processes;
create trigger processes_search before insert or update of numero, numero_mask, tribunal, classe, orgao, client_id, nome_curto, search_text
  on public.processes
  for each row execute function public.processes_search_trg();

-- Parte com documento alterado também recalcula a busca
drop trigger if exists process_parties_touch on public.process_parties;
create trigger process_parties_touch after insert or update of nome, documento, process_id or delete on public.process_parties
  for each row execute function public.process_parties_touch();

-- Cliente renomeado: atualiza a busca dos processos dele (o CPF/CNPJ do cliente não entra na busca)
create or replace function public.clients_name_touch_processes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.name is distinct from old.name then
    update public.processes set search_text = null where client_id = new.id and office_id = new.office_id;
  end if;
  return null;
end $$;
revoke all on function public.clients_name_touch_processes() from public, anon, authenticated;
drop trigger if exists clients_name_processes on public.clients;
create trigger clients_name_processes after update of name on public.clients
  for each row execute function public.clients_name_touch_processes();

-- Recalcula a busca dos processos com parte que tem CPF/CNPJ, e dos que têm cliente com documento
-- (assim sai de search_text o CPF/CNPJ do cliente, caso uma versão anterior desta migração o tenha gravado)
update public.processes p set search_text = null
 where exists (select 1 from public.clients c where c.id = p.client_id and c.document is not null and c.document <> '')
    or exists (select 1 from public.process_parties pp where pp.process_id = p.id and pp.documento is not null);

-- ---------------------------------------------------------------------
-- 7. Visão da lista
-- ---------------------------------------------------------------------
drop view if exists public.process_overview;
create view public.process_overview with (security_invoker = true) as
select
  p.id, p.office_id, p.numero, p.numero_mask, p.tribunal, p.classe, p.orgao, p.area, p.etapa, p.status, p.polo,
  p.valor_causa_cents, p.client_id, c.name as client_name, p.responsible_id, p.created_at, p.search_text,
  p.nome_curto,
  -- Título: nome curto ou "Autor x Réu e outros" (sem partes: null, a tela mostra o número)
  coalesce(nullif(btrim(p.nome_curto), ''),
    case when pa.autor is null and pa.reu is null then null
         else concat_ws(' x ', coalesce(pa.autor, 'Parte autora'), pa.reu)
              || case when pa.n_ativo > 1 or pa.n_passivo > 1 then ' e outros' else '' end end) as titulo,
  case when p.ia_desligada then null else p.resumo_ia->>'linha' end as resumo_linha,
  case when p.ia_desligada then null else p.resumo_ia_em end as resumo_em,
  d.data_fim as prox_fim,
  d.meta_interna as prox_meta,
  d.status::text as prox_status,
  coalesce(s.sugeridos, 0)::int as sugeridos,
  coalesce(n.novas, 0)::int as novas,
  u.ultima as ultima_mov,
  coalesce(u.ultima, (p.created_at at time zone 'America/Sao_Paulo')::date) as parado_desde,
  (p.status <> 'arquivado' and p.etapa <> 'encerrado' and (
     coalesce(s.sugeridos, 0) > 0
     or (d.data_fim is not null and d.data_fim <= (now() at time zone 'America/Sao_Paulo')::date + 7)
     or (d.meta_interna is not null and d.meta_interna <= (now() at time zone 'America/Sao_Paulo')::date)
  )) as precisa,
  -- Novidade: publicação nova sem leitura, ou andamento / anotação de outra pessoa depois da última visita
  -- (sem visita registrada, conta o que chegou nos últimos 7 dias)
  (coalesce(n.novas, 0) > 0
   or exists (select 1 from public.process_movements m
               where m.process_id = p.id and m.office_id = p.office_id
                 and m.created_at > coalesce(v.seen_at, now() - interval '7 days'))
   or exists (select 1 from public.process_notes pn
               where pn.process_id = p.id and pn.office_id = p.office_id
                 and pn.created_by is distinct from auth.uid()
                 and pn.created_at > coalesce(v.seen_at, now() - interval '7 days'))) as novidade,
  (p.status = 'arquivado' or p.etapa = 'encerrado') as encerrado
from public.processes p
left join public.clients c on c.id = p.client_id
left join public.process_visits v on v.process_id = p.id and v.user_id = auth.uid()
left join lateral (
  select
    (select pp.nome from public.process_parties pp where pp.process_id = p.id and pp.office_id = p.office_id and pp.polo = 'ativo'
      order by (pp.client_id is not null) desc, pp.created_at, pp.nome limit 1) as autor,
    (select pp.nome from public.process_parties pp where pp.process_id = p.id and pp.office_id = p.office_id and pp.polo = 'passivo'
      order by (pp.client_id is not null) desc, pp.created_at, pp.nome limit 1) as reu,
    (select count(*) from public.process_parties pp where pp.process_id = p.id and pp.office_id = p.office_id and pp.polo = 'ativo') as n_ativo,
    (select count(*) from public.process_parties pp where pp.process_id = p.id and pp.office_id = p.office_id and pp.polo = 'passivo') as n_passivo
) pa on true
left join lateral (
  select dl.data_fim, dl.meta_interna, dl.status
  from public.deadlines dl
  where dl.process_id = p.id and dl.office_id = p.office_id
    and dl.status in ('sugerido', 'confirmado') and dl.done_at is null
  order by dl.data_fim asc nulls last
  limit 1
) d on true
left join lateral (
  select count(*) as sugeridos from public.deadlines dl
  where dl.process_id = p.id and dl.office_id = p.office_id and dl.status = 'sugerido' and dl.done_at is null
) s on true
left join lateral (
  select count(*) as novas from public.publications pu
  where pu.process_id = p.id and pu.office_id = p.office_id and pu.status = 'nova' and pu.ativo
) n on true
left join lateral (
  select max(pu.data_disponibilizacao) as ultima from public.publications pu
  where pu.process_id = p.id and pu.office_id = p.office_id
) u on true;

revoke all on public.process_overview from anon;
grant select on public.process_overview to authenticated, service_role;

create index if not exists process_movements_created_idx on public.process_movements (process_id, created_at desc);

-- Contadores das visões numa consulta só. "Ativos" = não encerrados (nem arquivado, nem fase Encerrado).
create or replace function public.process_counts(p_office uuid)
returns table (precisam bigint, novidade bigint, ativos bigint, encerrados bigint, total bigint)
language sql stable security invoker set search_path = '' as $$
  select
    count(*) filter (where o.precisa),
    count(*) filter (where o.novidade),
    count(*) filter (where not o.encerrado),
    count(*) filter (where o.encerrado),
    count(*)
  from public.process_overview o
  where o.office_id = p_office;
$$;
revoke all on function public.process_counts(uuid) from public, anon;
grant execute on function public.process_counts(uuid) to authenticated, service_role;

-- PostgREST: recarrega o cache do esquema (colunas, tabelas, visão e funções novas)
notify pgrst, 'reload schema';

-- =====================================================================
-- 20261210000600_1_paridade_clientes.sql
-- =====================================================================
-- =====================================================================
-- Paridade de Clientes (ficha em abas)
--  1. Anotações internas do cliente (client_notes): uma linha por anotação, com autor e data.
--  2. Documentos do cliente (client_documents) + bucket privado "clientes-documentos" (até 30 MB por arquivo)
--     e o total usado pelo escritório (office_storage_bytes) para o medidor de 5 GB.
--  3. LGPD: canais bloqueados a pedido do titular (clients.canais_bloqueados) e anonimização
--     (clients.anonymized_at + função anonymize_client, recusada enquanto houver processo ligado).
--  4. Juntar cadastros duplicados (merge_clients): move tudo o que aponta para o cadastro absorvido.
-- Idempotente: pode rodar mais de uma vez. Acesso pela sessão segue o padrão do escritório
-- (is_member + has_perm); arquivos só pelo servidor (URL assinada), como os comprovantes do financeiro.
-- Permissões finas usadas (src/lib/permissions.ts, grupo de paridade): documento.enviar, documento.gerir_outros,
-- anotacao.remover_outros, cliente.juntar, cliente.anonimizar. Titular e sócios sempre passam (has_perm).
-- =====================================================================

-- ---------- 1. Anotações internas ----------
create table if not exists public.client_notes (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  author_name text check (author_name is null or char_length(author_name) <= 200),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists client_notes_client_idx on public.client_notes (client_id, created_at desc);
create index if not exists client_notes_office_idx on public.client_notes (office_id);

-- ---------- 2. Documentos do cliente ----------
create table if not exists public.client_documents (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  path text not null,
  name text not null check (char_length(name) between 1 and 200),
  mime text not null check (char_length(mime) <= 120),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 31457280),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists client_documents_path_uniq on public.client_documents (path);
create index if not exists client_documents_client_idx on public.client_documents (client_id, created_at desc);
create index if not exists client_documents_office_idx on public.client_documents (office_id);

-- O cliente da anotação/documento precisa ser do mesmo escritório da linha.
create or replace function public.client_child_same_office()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.clients c where c.id = new.client_id and c.office_id = new.office_id) then
    raise exception 'cliente de outro escritório' using errcode = '23503';
  end if;
  return new;
end $$;
revoke all on function public.client_child_same_office() from public, anon, authenticated;

drop trigger if exists client_notes_same_office on public.client_notes;
create trigger client_notes_same_office before insert or update of client_id, office_id on public.client_notes
  for each row execute function public.client_child_same_office();
drop trigger if exists client_documents_same_office on public.client_documents;
create trigger client_documents_same_office before insert or update of client_id, office_id on public.client_documents
  for each row execute function public.client_child_same_office();

-- created_at/created_by verdadeiros (mesma trava das outras tabelas, 20261207000001_seguranca)
drop trigger if exists keep_creation_columns on public.client_notes;
create trigger keep_creation_columns before insert or update on public.client_notes
  for each row execute function public.keep_creation_columns('by');
drop trigger if exists keep_creation_columns on public.client_documents;
create trigger keep_creation_columns before insert or update on public.client_documents
  for each row execute function public.keep_creation_columns('by');

alter table public.client_notes enable row level security;
alter table public.client_documents enable row level security;

drop policy if exists "client_notes: função permite ler" on public.client_notes;
drop policy if exists "client_notes: função permite anotar" on public.client_notes;
drop policy if exists "client_notes: autor ou sócio apaga" on public.client_notes;
create policy "client_notes: função permite ler" on public.client_notes for select to authenticated
  using ((public.is_member(office_id) and public.has_perm(office_id, 'cliente.ver')) or public.is_platform_admin());
create policy "client_notes: função permite anotar" on public.client_notes for insert to authenticated
  with check (public.is_member(office_id) and public.has_perm(office_id, 'cliente.editar')
              and public.office_has_access(office_id) and created_by = auth.uid());
create policy "client_notes: autor ou sócio apaga" on public.client_notes for delete to authenticated
  using (public.is_member(office_id)
         and ((created_by = auth.uid() and public.has_perm(office_id, 'cliente.editar'))
              or public.has_perm(office_id, 'anotacao.remover_outros')));

-- Documentos: a sessão só lê e apaga a linha; quem grava é o servidor (service role), depois de conferir o arquivo.
drop policy if exists "client_documents: função permite ler" on public.client_documents;
drop policy if exists "client_documents: função permite apagar" on public.client_documents;
create policy "client_documents: função permite ler" on public.client_documents for select to authenticated
  using ((public.is_member(office_id) and public.has_perm(office_id, 'cliente.ver')) or public.is_platform_admin());
create policy "client_documents: função permite apagar" on public.client_documents for delete to authenticated
  using (public.is_member(office_id)
         and ((created_by = auth.uid() and public.has_perm(office_id, 'documento.enviar'))
              or public.has_perm(office_id, 'documento.gerir_outros')));

revoke all on public.client_notes, public.client_documents from anon;
revoke all on public.client_notes, public.client_documents from authenticated;
grant select, insert, delete on public.client_notes to authenticated;
grant select, delete on public.client_documents to authenticated;
grant all on public.client_notes, public.client_documents to service_role;

-- Bucket privado (sem políticas em storage.objects: só o servidor lê e grava, com URL assinada)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clientes-documentos', 'clientes-documentos', false, 31457280,
        array['application/pdf','image/jpeg','image/png','image/heic',
              'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'text/plain','text/csv'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Total de bytes guardados pelo escritório (medidor "X de 5 GB"): documentos de clientes + documentos de processos
-- (process_documents, 20261210000500_1_paridade_processos, quando existir). Só membros do escritório.
create or replace function public.office_storage_bytes(p_office uuid)
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare
  v_total bigint := 0;
  v_proc bigint := 0;
begin
  if not (public.is_member(p_office) or public.is_platform_admin() or coalesce(auth.role(), '') = 'service_role') then
    return 0;
  end if;
  select coalesce(sum(d.size_bytes), 0) into v_total from public.client_documents d where d.office_id = p_office;
  if to_regclass('public.process_documents') is not null then
    execute 'select coalesce(sum(size_bytes), 0) from public.process_documents where office_id = $1' into v_proc using p_office;
  end if;
  return v_total + coalesce(v_proc, 0);
end $$;
revoke all on function public.office_storage_bytes(uuid) from public, anon;
grant execute on function public.office_storage_bytes(uuid) to authenticated, service_role;

-- ---------- 3. LGPD ----------
-- canais_bloqueados: {"whatsapp": {"em": "<iso>", "motivo": "...", "por": "<uid>"}, "email": {...}, "ligacao": {...}}
alter table public.clients add column if not exists canais_bloqueados jsonb not null default '{}'::jsonb;
alter table public.clients add column if not exists anonymized_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_canais_bloqueados_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_canais_bloqueados_check check (
      jsonb_typeof(canais_bloqueados) = 'object'
      and (canais_bloqueados - array['whatsapp','email','ligacao']) = '{}'::jsonb
      and pg_column_size(canais_bloqueados) <= 4000
    );
  end if;
end $$;

-- Anonimiza o titular: apaga os dados pessoais do cadastro, as anotações e os documentos.
-- Recusa enquanto houver processo ligado (os dados servem à defesa). Devolve os caminhos dos arquivos
-- para o servidor apagar do Storage.
create or replace function public.anonymize_client(p_office uuid, p_client uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_paths text[];
  v_procs int;
begin
  if not (public.is_member(p_office) and public.has_perm(p_office, 'cliente.anonimizar') and public.office_has_access(p_office)) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  perform 1 from public.clients c where c.id = p_client and c.office_id = p_office for update;
  if not found then
    raise exception 'cliente não encontrado' using errcode = 'P0002';
  end if;
  select count(*) into v_procs from public.processes p where p.office_id = p_office and p.client_id = p_client;
  if v_procs = 0 then
    select count(distinct pp.process_id) into v_procs from public.process_parties pp where pp.office_id = p_office and pp.client_id = p_client;
  end if;
  if v_procs > 0 then
    raise exception 'cliente com processo ligado' using errcode = 'P0001', hint = 'processo';
  end if;

  select coalesce(array_agg(d.path), '{}') into v_paths from public.client_documents d where d.client_id = p_client and d.office_id = p_office;
  delete from public.client_documents d where d.client_id = p_client and d.office_id = p_office;
  delete from public.client_notes n where n.client_id = p_client and n.office_id = p_office;
  delete from public.possible_publications pp where pp.client_id = p_client and pp.office_id = p_office and pp.status = 'pendente';

  update public.clients set
    name = 'Titular anonimizado', document = null, email = null, phone = null, notes = null, preferred_channel = null,
    tipo_pessoa = null, rg = null, estado_civil = null, profissao = null, nacionalidade = null, cep = null, logradouro = null,
    endereco_numero = null, complemento = null, bairro = null, cidade = null, uf = null, razao_social = null, nome_fantasia = null,
    representante_nome = null, representante_cpf = null, representante_cargo = null, vigiar_nome = false,
    canais_bloqueados = '{}'::jsonb, anonymized_at = now()
  where id = p_client and office_id = p_office;

  return jsonb_build_object('paths', to_jsonb(v_paths));
end $$;
revoke all on function public.anonymize_client(uuid, uuid) from public, anon;
grant execute on function public.anonymize_client(uuid, uuid) to authenticated, service_role;

-- ---------- 4. Juntar cadastros ----------
-- p_absorb é absorvido por p_keep: tudo o que aponta para p_absorb (processos, partes, lançamentos, contratos,
-- despesas, levantamentos, compromissos, tarefas, anotações, documentos, possíveis publicações e qualquer outra
-- chave estrangeira para clients) passa a apontar para p_keep; campos vazios de p_keep são completados
-- com os de p_absorb; por fim p_absorb é apagado. Linha que bateria numa restrição de unicidade é descartada
-- (é a mesma informação já presente em p_keep).
create or replace function public.merge_clients(p_office uuid, p_keep uuid, p_absorb uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  k public.clients%rowtype;
  a public.clients%rowtype;
  fk record;
  r record;
  v_moved int := 0;
  v_dropped int := 0;
begin
  if not (public.is_member(p_office) and public.has_perm(p_office, 'cliente.juntar') and public.office_has_access(p_office)) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if p_keep is null or p_absorb is null or p_keep = p_absorb then
    raise exception 'escolha outro cadastro' using errcode = '22023';
  end if;
  -- trava os dois na mesma ordem (evita impasse com uma junção ao contrário ao mesmo tempo)
  perform 1 from public.clients c where c.id in (p_keep, p_absorb) and c.office_id = p_office order by c.id for update;
  select * into k from public.clients c where c.id = p_keep and c.office_id = p_office;
  if not found then raise exception 'cliente não encontrado' using errcode = 'P0002'; end if;
  select * into a from public.clients c where c.id = p_absorb and c.office_id = p_office;
  if not found then raise exception 'cliente não encontrado' using errcode = 'P0002'; end if;

  for fk in
    select con.conrelid::regclass as tbl, att.attname as col
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
     where con.contype = 'f' and con.confrelid = 'public.clients'::regclass
       and array_length(con.conkey, 1) = 1 and con.conrelid <> 'public.clients'::regclass
  loop
    for r in execute format('select ctid as t from %s where %I = $1', fk.tbl, fk.col) using p_absorb loop
      begin
        execute format('update %s set %I = $1 where ctid = $2', fk.tbl, fk.col) using p_keep, r.t;
        v_moved := v_moved + 1;
      exception when unique_violation then
        execute format('delete from %s where ctid = $1', fk.tbl) using r.t;
        v_dropped := v_dropped + 1;
      end;
    end loop;
  end loop;

  -- O documento é único no escritório: tira do absorvido antes de passar para o que fica.
  if k.document is null and a.document is not null then
    update public.clients set document = null where id = p_absorb;
  end if;

  update public.clients set
    document = coalesce(k.document, a.document),
    email = coalesce(k.email, a.email),
    phone = coalesce(k.phone, a.phone),
    preferred_channel = coalesce(k.preferred_channel, a.preferred_channel),
    notes = case when nullif(btrim(coalesce(a.notes, '')), '') is null then k.notes
                 when nullif(btrim(coalesce(k.notes, '')), '') is null then a.notes
                 else left(k.notes || E'\n\n' || a.notes, 2000) end,
    tipo_pessoa = coalesce(k.tipo_pessoa, a.tipo_pessoa),
    rg = coalesce(k.rg, a.rg),
    estado_civil = coalesce(k.estado_civil, a.estado_civil),
    profissao = coalesce(k.profissao, a.profissao),
    nacionalidade = coalesce(k.nacionalidade, a.nacionalidade),
    cep = coalesce(k.cep, a.cep),
    logradouro = coalesce(k.logradouro, a.logradouro),
    endereco_numero = coalesce(k.endereco_numero, a.endereco_numero),
    complemento = coalesce(k.complemento, a.complemento),
    bairro = coalesce(k.bairro, a.bairro),
    cidade = coalesce(k.cidade, a.cidade),
    uf = coalesce(k.uf, a.uf),
    razao_social = coalesce(k.razao_social, a.razao_social),
    nome_fantasia = coalesce(k.nome_fantasia, a.nome_fantasia),
    representante_nome = coalesce(k.representante_nome, a.representante_nome),
    representante_cpf = coalesce(k.representante_cpf, a.representante_cpf),
    representante_cargo = coalesce(k.representante_cargo, a.representante_cargo),
    vigiar_nome = coalesce(k.vigiar_nome, false) or coalesce(a.vigiar_nome, false),
    canais_bloqueados = coalesce(a.canais_bloqueados, '{}'::jsonb) || coalesce(k.canais_bloqueados, '{}'::jsonb)
  where id = p_keep and office_id = p_office;

  delete from public.clients where id = p_absorb and office_id = p_office;

  return jsonb_build_object('movidos', v_moved, 'descartados', v_dropped, 'nome_absorvido', a.name);
end $$;
revoke all on function public.merge_clients(uuid, uuid, uuid) from public, anon;
grant execute on function public.merge_clients(uuid, uuid, uuid) to authenticated, service_role;

-- PostgREST: recarrega o cache do esquema (tabelas, colunas e funções novas)
notify pgrst, 'reload schema';

-- =====================================================================
-- 20261210000700_1_paridade_financeiro.sql
-- =====================================================================
-- =====================================================================
-- Financeiro (rodada de paridade):
--  1. Contrato de êxito: "Sobre o quê" (base do percentual, ex.: valor da condenação).
--  2. Despesas: categoria "Correspondente"; vencimento e data de pagamento (em branco = ainda não paga).
--  3. Levantamentos: comprovante anexado e estado "desfeito" (estorno com histórico, sem apagar).
--  4. Configurações: assinatura da mensagem de cobrança e régua de avisos (sem contato, repasse atrasado,
--     aviso só com contagens).
--  5. fin_resumo / fin_serie: saídas de despesas contam pela data de pagamento (despesa não paga não é saída).
-- Idempotente. O app funciona sem esta migração (cai no comportamento anterior onde dá).
-- =====================================================================

-- ---------- 1. Contrato de êxito: base do percentual ----------
alter table public.fin_contracts add column if not exists success_base text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'fin_contracts_success_base_len' and conrelid = 'public.fin_contracts'::regclass) then
    alter table public.fin_contracts add constraint fin_contracts_success_base_len
      check (success_base is null or char_length(success_base) <= 120);
  end if;
end $$;
comment on column public.fin_contracts.success_base is 'Êxito: sobre o que incide o percentual (ex.: valor da condenação). Opcional.';

-- ---------- 2a. Despesas: categoria "correspondente" ----------
-- Mantém as chaves antigas (deslocamento, cartorio) válidas para os registros que já existem.
alter table public.fin_expenses drop constraint if exists fin_expenses_category_check;
alter table public.fin_expenses add constraint fin_expenses_category_check
  check (category in ('custas','pericia','diligencia','copias','correspondente','deslocamento','correios','cartorio','outro'));

-- ---------- 2b. Despesas: vencimento e pagamento ----------
-- paid_on em branco = ainda não paga. As despesas que já existiam foram lançadas como gastas: paid_on = spent_on
-- (só na primeira vez, quando a coluna é criada).
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'fin_expenses' and column_name = 'paid_on') then
    alter table public.fin_expenses add column paid_on date;
    update public.fin_expenses set paid_on = spent_on where paid_on is null;
  end if;
end $$;
alter table public.fin_expenses add column if not exists due_date date;
create index if not exists fin_expenses_nao_pagas_idx on public.fin_expenses (office_id) where paid_on is null;
create index if not exists fin_expenses_client_idx on public.fin_expenses (client_id) where client_id is not null;

-- Grant por coluna (ver 20261207000001_seguranca.sql): as colunas novas entram; receipt_* continuam só do servidor.
do $$
declare v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'fin_expenses'
     and column_name not in ('receipt_path', 'receipt_name') and is_generated = 'NEVER';
  execute 'revoke insert, update on public.fin_expenses from authenticated';
  execute format('grant insert (%s), update (%s) on public.fin_expenses to authenticated', v_cols, v_cols);
end $$;

-- ---------- 3a. Levantamentos: comprovante e "desfeito" ----------
alter table public.fin_levantamentos
  add column if not exists receipt_path text,
  add column if not exists receipt_name text,
  add column if not exists undone_at timestamptz,
  add column if not exists undone_by uuid references auth.users(id) on delete set null,
  add column if not exists undo_reason text;
comment on column public.fin_levantamentos.undone_at is
  'Levantamento desfeito (estornado): o honorário retido e as retenções de reembolso saem, o registro fica no histórico com transfer_status = desfeito.';

alter table public.fin_levantamentos drop constraint if exists fin_levantamentos_transfer_status_check;
alter table public.fin_levantamentos add constraint fin_levantamentos_transfer_status_check
  check (transfer_status in ('a_repassar','repassado','desfeito'));
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'fin_levantamentos_undo_reason_len' and conrelid = 'public.fin_levantamentos'::regclass) then
    alter table public.fin_levantamentos add constraint fin_levantamentos_undo_reason_len
      check (undo_reason is null or char_length(undo_reason) <= 300);
  end if;
end $$;
create index if not exists fin_levantamentos_desfeito_lev_idx on public.fin_levantamentos (office_id) where transfer_status = 'desfeito';

-- Comprovante: caminho `${office_id}/levantamentos/${id}/${timestamp}.${ext}` gerado e gravado só pelo servidor.
create or replace function public.fin_levantamentos_receipt_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_end_user() then return new; end if;
  if new.receipt_path is not null
     and (tg_op = 'INSERT' or new.receipt_path is distinct from old.receipt_path
          or new.office_id is distinct from old.office_id or new.id is distinct from old.id)
     and new.receipt_path !~ ('^' || new.office_id::text || '/levantamentos/' || new.id::text || '/[0-9]{10,16}\.(pdf|jpg|png|webp|heic)$') then
    raise exception 'Comprovante inválido para este levantamento.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.fin_levantamentos_receipt_guard() from public, anon, authenticated;
drop trigger if exists fin_levantamentos_receipt_guard on public.fin_levantamentos;
create trigger fin_levantamentos_receipt_guard before insert or update on public.fin_levantamentos
  for each row execute function public.fin_levantamentos_receipt_guard();

do $$
declare v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'fin_levantamentos'
     and column_name not in ('receipt_path', 'receipt_name') and is_generated = 'NEVER';
  execute 'revoke insert, update on public.fin_levantamentos from authenticated';
  execute format('grant insert (%s), update (%s) on public.fin_levantamentos to authenticated', v_cols, v_cols);
end $$;

-- ---------- 4. Configurações: assinatura da mensagem e régua de avisos ----------
alter table public.fin_settings
  add column if not exists charge_signature text,
  add column if not exists remind_after_no_contact boolean not null default true,
  add column if not exists remind_transfer_days smallint not null default 5,
  add column if not exists remind_counts_only boolean not null default true;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'fin_settings_charge_signature_len' and conrelid = 'public.fin_settings'::regclass) then
    alter table public.fin_settings add constraint fin_settings_charge_signature_len
      check (charge_signature is null or char_length(charge_signature) <= 120);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fin_settings_remind_transfer_days_range' and conrelid = 'public.fin_settings'::regclass) then
    alter table public.fin_settings add constraint fin_settings_remind_transfer_days_range
      check (remind_transfer_days between 0 and 60);
  end if;
end $$;
comment on column public.fin_settings.remind_after_no_contact is 'Atrasos de 2 dias ou mais só entram no aviso se não houver contato registrado depois do vencimento.';
comment on column public.fin_settings.remind_transfer_days is 'Avisar repasse ao cliente pendente há mais de N dias (0 = não avisar).';
comment on column public.fin_settings.remind_counts_only is 'Aviso diário só com contagens (sem nomes de clientes nem valores).';

-- ---------- 5. Resumo e série: despesa conta como saída quando é paga ----------
create or replace function public.fin_resumo(p_office uuid, p_hoje date, p_ini date, p_fim date)
returns json language sql stable security invoker set search_path = '' as $$
  select json_build_object(
    'a_receber', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita'),
    'a_receber_qtd', (select count(*) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and open_cents > 0),
    'vencido', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and due_date < p_hoje),
    'vencido_qtd', (select count(*) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and open_cents > 0 and due_date < p_hoje),
    'a_pagar', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'despesa'),
    'a_pagar_vencido', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'despesa' and due_date < p_hoje),
    'previsto_mes', (select coalesce(sum(amount_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and canceled_at is null and due_date between p_ini and p_fim),
    'aberto_mes', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and due_date between p_ini and p_fim),
    'recebido_mes', (select coalesce(sum(p.amount_cents), 0) from public.fin_payments p
                   join public.financial_entries e on e.id = p.entry_id
                   where p.office_id = p_office and e.kind = 'receita' and p.paid_on between p_ini and p_fim),
    'pago_mes', (select coalesce(sum(p.amount_cents), 0) from public.fin_payments p
                   join public.financial_entries e on e.id = p.entry_id
                   where p.office_id = p_office and e.kind = 'despesa' and p.paid_on between p_ini and p_fim),
    'despesas_processo_mes', (select coalesce(sum(amount_cents), 0) from public.fin_expenses
                   where office_id = p_office and paid_by = 'escritorio' and paid_on between p_ini and p_fim),
    'despesas_nao_pagas', (select coalesce(sum(amount_cents), 0) from public.fin_expenses
                   where office_id = p_office and paid_by <> 'cliente' and paid_on is null),
    'despesas_nao_pagas_qtd', (select count(*) from public.fin_expenses
                   where office_id = p_office and paid_by <> 'cliente' and paid_on is null),
    'dinheiro_clientes', (select coalesce(sum(client_cents), 0) from public.fin_levantamentos
                   where office_id = p_office and transfer_status = 'a_repassar'),
    'repasses_pendentes', (select count(*) from public.fin_levantamentos
                   where office_id = p_office and transfer_status = 'a_repassar' and client_cents > 0),
    'reembolsos_abertos', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and tipo = 'reembolso')
  );
$$;

create or replace function public.fin_serie(p_office uuid, p_ini date, p_fim date)
returns table (mes text, entradas bigint, saidas bigint)
language sql stable security invoker set search_path = '' as $$
  with mov as (
    select p.paid_on as dia,
           case when e.kind = 'receita' then p.amount_cents else 0 end as ent,
           case when e.kind = 'despesa' then p.amount_cents else 0 end as sai
      from public.fin_payments p
      join public.financial_entries e on e.id = p.entry_id
     where p.office_id = p_office and p.paid_on between p_ini and p_fim
    union all
    select x.paid_on, 0, x.amount_cents
      from public.fin_expenses x
     where x.office_id = p_office and x.paid_by = 'escritorio' and x.paid_on between p_ini and p_fim
  )
  select to_char(dia, 'YYYY-MM') as mes, sum(ent)::bigint as entradas, sum(sai)::bigint as saidas
    from mov group by 1 order by 1;
$$;

revoke all on function public.fin_resumo(uuid, date, date, date) from public, anon;
revoke all on function public.fin_serie(uuid, date, date) from public, anon;
grant execute on function public.fin_resumo(uuid, date, date, date) to authenticated, service_role;
grant execute on function public.fin_serie(uuid, date, date) to authenticated, service_role;

-- =====================================================================
-- 20261210000800_1_paridade_escritorio.sql
-- =====================================================================
-- =====================================================================
-- Paridade do Escritório (equipe, funções, acessos, começar do zero)
--  1. perm_preset(): espelho da nova matriz de src/lib/permissions.ts (FUNCOES_PADRAO), com as
--     permissões finas por ação (processo.cliente, documento.enviar, pub.decidir, board.conferir,
--     fin.despesas, importacao.desfazer, equipe.email...).
--  2. Funções gravadas pelo escritório (office_roles.perms): ganham as permissões novas derivadas das
--     que já tinham, para ninguém perder o que já fazia.
--  3. office_members.can_finance recalculado pela nova matriz (exceção > função gravada > padrão).
--  4. fin_expenses: quem tem só "fin.despesas" lança e vê as próprias despesas.
--  5. reset_office_areas(): novas áreas "documentos" e "importacoes"; apagar publicações sem apagar
--     prazos só desfaz o vínculo.
-- Idempotente: pode rodar mais de uma vez. Nenhuma tabela nova.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Matriz padrão das funções (mudou a lista no TypeScript? atualize aqui também)
-- ---------------------------------------------------------------------
create or replace function public.perm_preset(p_key text)
returns text[] language sql immutable parallel safe set search_path = '' as $$
  select case p_key
    when 'socio' then array[
      'pub.ver','pub.triar','pub.decidir',
      'prazo.lancar','prazo.confirmar','prazo.ajustar','prazo.baixar','prazo.descartar','prazo.responsavel','prazo.reabrir','prazo.passar',
      'processo.criar','processo.editar','processo.excluir','processo.cliente','processo.responsavel_cadastro','processo.responsavel',
      'documento.enviar','documento.gerir_outros','peca.selar',
      'cliente.ver','cliente.editar','cliente.excluir','cliente.consentimento','cliente.juntar','cliente.exportar','cliente.anonimizar',
      'anotacao.remover_outros','cliente.whatsapp',
      'agenda.editar','tarefa.editar','tarefa.excluir','tarefa.outros',
      'board.conferir','board.protocolar_direto','board.configurar','board.modelos',
      'fin.ver','fin.lancar','fin.baixar','fin.excluir','fin.despesas','fin.contratos','fin.exportar','fin.configurar',
      'equipe.ver','equipe.convidar','equipe.gerenciar','funcoes.editar','equipe.acompanhar','equipe.email',
      'oab.gerenciar','captura.buscar','captura.todas','ia.configurar','preferencias.editar',
      'plano.ver','plano.gerenciar','auditoria.ver','dados.exportar','dados.importar','importacao.desfazer']
    when 'advogado' then array[
      'pub.ver','pub.triar','pub.decidir',
      'prazo.lancar','prazo.confirmar','prazo.ajustar','prazo.baixar','prazo.descartar','prazo.responsavel','prazo.reabrir',
      'processo.criar','processo.editar','processo.cliente','processo.responsavel_cadastro',
      'cliente.ver','cliente.editar','cliente.consentimento','cliente.whatsapp',
      'documento.enviar','peca.selar',
      'agenda.editar','tarefa.editar','tarefa.excluir','tarefa.outros',
      'board.conferir','board.protocolar_direto','board.modelos',
      'fin.despesas','equipe.ver','captura.buscar','dados.importar']
    when 'estagiario' then array[
      'pub.ver','pub.triar','prazo.lancar','prazo.baixar','processo.criar','processo.editar',
      'cliente.ver','cliente.editar','documento.enviar','agenda.editar','tarefa.editar',
      'fin.despesas','equipe.ver','captura.buscar']
    when 'secretaria' then array[
      'pub.ver','prazo.lancar','processo.criar','processo.editar','processo.cliente','processo.responsavel_cadastro',
      'cliente.ver','cliente.editar','documento.enviar','agenda.editar','tarefa.editar',
      'fin.despesas','equipe.ver','captura.buscar']
    when 'financeiro' then array[
      'pub.ver','cliente.ver','cliente.editar','documento.enviar',
      'fin.ver','fin.lancar','fin.baixar','fin.despesas','fin.contratos','fin.exportar','fin.configurar',
      'equipe.ver','captura.buscar']
    else null
  end;
$$;

revoke all on function public.perm_preset(text) from public, anon;
grant execute on function public.perm_preset(text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. Funções gravadas: acrescenta as permissões finas derivadas das antigas (só soma, nunca tira)
-- ---------------------------------------------------------------------
create or replace function public._paridade_perms_derivadas(p text[])
returns text[] language sql immutable set search_path = '' as $$
  select array(select distinct x from unnest(
    p
    || case when p @> array['processo.editar','cliente.editar'] then array['processo.cliente'] else '{}'::text[] end
    || case when p @> array['processo.criar','cliente.editar'] then array['processo.responsavel_cadastro'] else '{}'::text[] end
    || case when p && array['processo.editar','cliente.editar'] then array['documento.enviar'] else '{}'::text[] end
    || case when 'prazo.confirmar' = any(p) then array['pub.decidir','prazo.responsavel','prazo.reabrir','peca.selar',
                                                     'board.conferir','board.protocolar_direto','cliente.whatsapp','cliente.consentimento']
            else '{}'::text[] end
    || case when 'cliente.excluir' = any(p) then array['cliente.juntar','cliente.anonimizar','anotacao.remover_outros'] else '{}'::text[] end
    || case when p @> array['cliente.excluir','dados.exportar'] then array['cliente.exportar'] else '{}'::text[] end
    || case when 'processo.excluir' = any(p) then array['documento.gerir_outros'] else '{}'::text[] end
    || case when 'tarefa.excluir' = any(p) then array['tarefa.outros','board.modelos'] else '{}'::text[] end
    || case when 'preferencias.editar' = any(p) then array['board.configurar'] else '{}'::text[] end
    || case when 'oab.gerenciar' = any(p) then array['captura.todas'] else '{}'::text[] end
    || case when 'dados.importar' = any(p) then array['importacao.desfazer'] else '{}'::text[] end
    || case when 'equipe.convidar' = any(p) then array['equipe.email'] else '{}'::text[] end
    || case when p && array['fin.ver','fin.lancar'] then array['fin.despesas'] else '{}'::text[] end
    || case when 'fin.lancar' = any(p) then array['fin.contratos'] else '{}'::text[] end
    || case when 'fin.ver' = any(p) then array['fin.exportar'] else '{}'::text[] end
    || case when 'fin.excluir' = any(p) then array['fin.configurar'] else '{}'::text[] end
  ) as x order by x);
$$;

do $$
begin
  if to_regclass('public.office_roles') is not null then
    update public.office_roles r
       set perms = public._paridade_perms_derivadas(r.perms), updated_at = now()
     where not (r.perms @> public._paridade_perms_derivadas(r.perms));
  end if;
end $$;

drop function if exists public._paridade_perms_derivadas(text[]);

-- ---------------------------------------------------------------------
-- 3. can_finance pela nova matriz (titular e sócios continuam liberados pela própria can_finance())
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'office_members' and column_name = 'can_finance')
     and to_regclass('public.office_roles') is not null
     and to_regclass('public.member_permissions') is not null then
    -- protect_member_finance() desfaz a mudança de can_finance fora de service_role/sócio (a migração roda sem JWT):
    -- desliga o gatilho só durante este UPDATE (na mesma transação; se algo falhar, volta tudo).
    if exists (select 1 from pg_trigger where tgname = 'office_members_protect_finance' and tgrelid = 'public.office_members'::regclass) then
      alter table public.office_members disable trigger office_members_protect_finance;
    end if;
    update public.office_members m
       set can_finance = coalesce(
             (select mp.allowed from public.member_permissions mp
               where mp.office_id = m.office_id and mp.user_id = m.user_id and mp.perm = 'fin.ver'),
             'fin.ver' = any(coalesce(
               (select r.perms from public.office_roles r
                 where r.office_id = m.office_id and r.key = coalesce(nullif(m.function_key, ''), 'advogado')),
               public.perm_preset(coalesce(nullif(m.function_key, ''), 'advogado')),
               public.perm_preset('advogado'))))
     where m.role = 'member';
    if exists (select 1 from pg_trigger where tgname = 'office_members_protect_finance' and tgrelid = 'public.office_members'::regclass) then
      alter table public.office_members enable trigger office_members_protect_finance;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 4. Despesas: "fin.despesas" lança e vê as próprias despesas, sem abrir o resto do financeiro
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('public.fin_expenses') is null then return; end if;

  -- restritivas (somam com AND): passam a aceitar quem só lança despesas, limitado ao que a pessoa gravou
  drop policy if exists "fin_expenses: função permite ler" on public.fin_expenses;
  create policy "fin_expenses: função permite ler" on public.fin_expenses as restrictive for select to authenticated
    using (public.has_perm(office_id, 'fin.ver') or public.is_platform_admin()
           or (public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid()));

  drop policy if exists "fin_expenses: função permite lançar" on public.fin_expenses;
  create policy "fin_expenses: função permite lançar" on public.fin_expenses as restrictive for insert to authenticated
    with check (public.has_perm(office_id, 'fin.lancar') or public.has_perm(office_id, 'fin.baixar')
                or (public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid()));

  drop policy if exists "fin_expenses: função permite editar" on public.fin_expenses;
  create policy "fin_expenses: função permite editar" on public.fin_expenses as restrictive for update to authenticated
    using (public.has_perm(office_id, 'fin.lancar') or public.has_perm(office_id, 'fin.baixar')
           or (public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid()))
    with check (public.has_perm(office_id, 'fin.lancar') or public.has_perm(office_id, 'fin.baixar')
                or (public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid()));

  -- permissivas: membros sem acesso ao financeiro (can_finance) mas com "fin.despesas"
  drop policy if exists "fin_expenses: quem lança despesas lê as suas" on public.fin_expenses;
  create policy "fin_expenses: quem lança despesas lê as suas" on public.fin_expenses for select to authenticated
    using (public.is_member(office_id) and public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid());

  drop policy if exists "fin_expenses: quem lança despesas insere" on public.fin_expenses;
  create policy "fin_expenses: quem lança despesas insere" on public.fin_expenses for insert to authenticated
    with check (public.is_member(office_id) and public.has_perm(office_id, 'fin.despesas')
                and public.office_has_access(office_id) and created_by = auth.uid());

  drop policy if exists "fin_expenses: quem lança despesas edita as suas" on public.fin_expenses;
  create policy "fin_expenses: quem lança despesas edita as suas" on public.fin_expenses for update to authenticated
    using (public.is_member(office_id) and public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid())
    with check (public.is_member(office_id) and public.has_perm(office_id, 'fin.despesas')
                and public.office_has_access(office_id) and created_by = auth.uid());
end $$;

-- ---------------------------------------------------------------------
-- 5. Começar do zero: documentos, histórico de importações e publicações sem levar os prazos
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
  ) or not public.is_active_user() then
    raise exception 'Só o titular pode apagar dados do escritório.' using errcode = '42501';
  end if;

  if 'financeiro' = any(p_areas) then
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
    -- prazos que ficam perdem só o vínculo com a publicação apagada
    if not ('prazos' = any(p_areas)) and exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'deadlines' and column_name = 'publication_id') then
      execute 'update public.deadlines set publication_id = null where office_id = $1 and publication_id is not null' using p_office;
    end if;
    delete from public.publications where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('publicacoes', n);
    if p_refetch then
      update public.oabs set first_backfill_done = false, synced_until = null where office_id = p_office;
      if exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'oabs' and column_name = 'djen_stuck_day') then
        execute 'update public.oabs set djen_stuck_day = null, djen_stuck_runs = 0, djen_stuck_page = null,
                        djen_dias_pulados = ''{}''::date[] where office_id = $1' using p_office;
      end if;
    end if;
  end if;
  if 'documentos' = any(p_areas) then
    -- só as linhas: os arquivos no Storage são removidos pelo servidor (resetOfficeAreas) antes desta chamada
    n := 0;
    foreach t in array array['process_documents', 'client_documents'] loop
      if to_regclass('public.' || t) is not null then
        execute format('delete from public.%I where office_id = $1', t) using p_office;
        get diagnostics m = row_count; n := n + m;
      end if;
    end loop;
    v := v || jsonb_build_object('documentos', n);
  end if;
  if 'processos' = any(p_areas) then
    delete from public.processes where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('processos', n);
  end if;
  if 'clientes' = any(p_areas) then
    delete from public.clients where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('clientes', n);
  end if;
  if 'importacoes' = any(p_areas) and to_regclass('public.import_batches') is not null then
    -- processos e clientes importados ficam (import_batch_id vira null)
    delete from public.import_batches where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('importacoes', n);
  end if;

  insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
  values (p_office, auth.uid(), 'office.reset', 'office', p_office::text, jsonb_build_object('areas', p_areas, 'apagados', v));
  return v;
end $$;

revoke all on function public.reset_office_areas(uuid, text[], boolean) from public, anon;
grant execute on function public.reset_office_areas(uuid, text[], boolean) to authenticated, service_role;

-- =====================================================================
-- 20261210000900_1_paridade_ajuda.sql
-- =====================================================================
-- =====================================================================
-- Paridade: Ajuda e Avisos
--  1) support_tickets.category: as 5 opções novas do "Sobre o quê"
--     (publicacoes, processos, agenda, cobranca, outro; padrão 'outro').
--     As antigas (duvida, prazo, captura, sugestao, erro) continuam aceitas: há chamados gravados com elas.
--  2) event_reminders.kind ganha 'vespera' (compromisso de dia inteiro avisado na véspera, às 18h).
--  3) task_reminders: idempotência do aviso da manhã de tarefas que vencem hoje, amanhã ou já venceram.
--     Tabela de controle: RLS ligado e SEM políticas => só a service role acessa
--     (mesmo padrão de deadline_reminders e event_reminders).
--  Preferências novas ficam em profiles.prefs (sem coluna nova):
--     notify_support               boolean (padrão true)  push quando o suporte responde
--     lembrete_dia_inteiro_modo    text    (padrão 'dia_8h') dia_8h | dia_resumo | vespera_18h | vespera_e_dia | nao
--     lembrete_agenda_min          agora aceita 10 (10, 15, 30, 60, 120, 1440; padrão 30)
-- Idempotente: pode rodar de novo.
-- =====================================================================

-- 1) Categorias do suporte
do $$
declare
  c record;
begin
  -- Remove o CHECK antigo da coluna category (nome gerado pelo Postgres), qualquer que seja o nome.
  for c in
    select con.conname
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
     where con.conrelid = 'public.support_tickets'::regclass
       and con.contype = 'c'
       and att.attname = 'category'
       and con.conname <> 'support_tickets_category_check_v2'
  loop
    execute format('alter table public.support_tickets drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conname = 'support_tickets_category_check_v2' and conrelid = 'public.support_tickets'::regclass) then
    alter table public.support_tickets add constraint support_tickets_category_check_v2
      check (category in ('publicacoes','processos','agenda','cobranca','outro','duvida','prazo','captura','sugestao','erro'));
  end if;
end $$;
alter table public.support_tickets alter column category set default 'outro';

-- 2) Aviso de compromisso de dia inteiro na véspera
do $$
declare
  c record;
begin
  if to_regclass('public.event_reminders') is null then
    return; -- migração 20261208000200_1 ainda não rodou: o cron segue sem avisos de compromisso
  end if;
  for c in
    select con.conname
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
     where con.conrelid = 'public.event_reminders'::regclass
       and con.contype = 'c'
       and att.attname = 'kind'
       and con.conname <> 'event_reminders_kind_check_v2'
  loop
    execute format('alter table public.event_reminders drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conname = 'event_reminders_kind_check_v2' and conrelid = 'public.event_reminders'::regclass) then
    alter table public.event_reminders add constraint event_reminders_kind_check_v2
      check (kind in ('antes', 'dia_inteiro', 'vespera'));
  end if;
end $$;

-- 3) Aviso da manhã das tarefas que vencem
create table if not exists public.task_reminders (
  task_id uuid not null references public.tasks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('hoje', 'amanha', 'vencida')),
  sent_on date not null,
  created_at timestamptz not null default now(),
  primary key (task_id, user_id, kind, sent_on)
);
create index if not exists task_reminders_sent_on_idx on public.task_reminders (sent_on);

alter table public.task_reminders enable row level security;
revoke all on public.task_reminders from anon, authenticated;
grant all on public.task_reminders to service_role;

comment on table public.task_reminders is
  'Avisos da manhã de tarefas que vencem (hoje, amanhã, vencida) já enviados pelo cron de lembretes. Só a service role acessa.';

-- Apoio à consulta do cron (tarefas abertas com vencimento)
create index if not exists tasks_due_open_idx on public.tasks (due_date)
  where due_date is not null and col <> 'feito';

-- Limpeza junto com a dos compromissos (registros antigos não servem mais para a idempotência)
create or replace function public.task_reminders_cleanup()
returns void language sql security definer set search_path = '' as $$
  delete from public.task_reminders where created_at < now() - interval '60 days';
$$;
revoke all on function public.task_reminders_cleanup() from public, anon, authenticated;
grant execute on function public.task_reminders_cleanup() to service_role;

-- =====================================================================
-- 20261210001000_1_paridade_integracao.sql
-- =====================================================================
-- =====================================================================
-- Paridade: integração das permissões finas (20261210000800_1_paridade_escritorio)
-- As telas e ações passam a aceitar, além de sócios, quem tem a permissão na função:
--  1. board.configurar  -> board_settings (configurar o quadro)
--  2. board.modelos     -> task_labels (editar/aposentar etiquetas) e checklist_templates (modelos)
--  3. fin.configurar    -> fin_settings (Pix, recibo, mensagem e avisos de cobrança)
-- Só soma políticas permissivas (as de sócio continuam). As restritivas existentes
-- (acesso do escritório, usuário ativo) seguem valendo. Idempotente. Nenhuma tabela nova.
-- =====================================================================

-- ---------- 1. Configuração do quadro ----------
do $$
begin
  if to_regclass('public.board_settings') is null then return; end if;
  drop policy if exists "board_settings: função permite configurar (insert)" on public.board_settings;
  create policy "board_settings: função permite configurar (insert)" on public.board_settings for insert to authenticated
    with check (public.is_member(office_id) and public.has_perm(office_id, 'board.configurar') and public.office_has_access(office_id));
  drop policy if exists "board_settings: função permite configurar (update)" on public.board_settings;
  create policy "board_settings: função permite configurar (update)" on public.board_settings for update to authenticated
    using (public.is_member(office_id) and public.has_perm(office_id, 'board.configurar'))
    with check (public.is_member(office_id) and public.has_perm(office_id, 'board.configurar'));
end $$;

-- ---------- 2. Etiquetas e modelos de checklist ----------
do $$
begin
  if to_regclass('public.task_labels') is not null then
    drop policy if exists "task_labels: função permite editar" on public.task_labels;
    create policy "task_labels: função permite editar" on public.task_labels for update to authenticated
      using (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos'))
      with check (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos'));
  end if;

  if to_regclass('public.checklist_templates') is not null then
    drop policy if exists "checklist_templates: função permite criar" on public.checklist_templates;
    create policy "checklist_templates: função permite criar" on public.checklist_templates for insert to authenticated
      with check (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos') and public.office_has_access(office_id));
    drop policy if exists "checklist_templates: função permite editar" on public.checklist_templates;
    create policy "checklist_templates: função permite editar" on public.checklist_templates for update to authenticated
      using (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos'))
      with check (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos'));
  end if;
end $$;

-- ---------- 3. Configurações do financeiro ----------
-- Precisa também do acesso ao financeiro (can_finance), como na leitura.
do $$
begin
  if to_regclass('public.fin_settings') is null then return; end if;
  drop policy if exists "fin_settings: função permite configurar (insert)" on public.fin_settings;
  create policy "fin_settings: função permite configurar (insert)" on public.fin_settings for insert to authenticated
    with check (public.is_member(office_id) and public.can_finance(office_id) and public.has_perm(office_id, 'fin.configurar')
                and public.office_has_access(office_id));
  drop policy if exists "fin_settings: função permite configurar (update)" on public.fin_settings;
  create policy "fin_settings: função permite configurar (update)" on public.fin_settings for update to authenticated
    using (public.is_member(office_id) and public.can_finance(office_id) and public.has_perm(office_id, 'fin.configurar'))
    with check (public.is_member(office_id) and public.can_finance(office_id) and public.has_perm(office_id, 'fin.configurar'));
end $$;

notify pgrst, 'reload schema';

-- =====================================================================
-- 20261210001100_1_revisao_board.sql
-- =====================================================================
-- =====================================================================
-- Revisão do Board: permissões finas de conferência valendo também no banco.
--  - assinar a conferência (conferido_por) exige "board.conferir" (sócio/titular sempre podem);
--  - "board.protocolar_direto" estende a exceção dos sócios: com "Sócios dispensam conferência"
--    ligado, quem tem a permissão cumpre o prazo sem conferência de outra pessoa.
-- Corpo completo de public.deadlines_regras (última definição: 20261206000005_board.sql) com as duas
-- mudanças acima. Idempotente: create or replace + drop/create do gatilho.
-- Depende de public.has_perm (20261207000001_seguranca.sql).
-- =====================================================================

create or replace function public.deadlines_regras()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_cfg jsonb;
  v_exigir boolean;
  v_dispensa boolean;
  v_socio boolean;
  v_membros int;
  v_user uuid := auth.uid();
  v_service boolean := coalesce(auth.role(), '') = 'service_role' or v_user is null;
begin
  -- assinatura da conferência
  if not v_service then
    if new.conferido_por is distinct from old.conferido_por and new.conferido_por is not null then
      -- só se confere um prazo que está (ou estava) na coluna de conferência
      if old.etapa is distinct from 'conferir' and new.etapa is distinct from 'conferir' then
        raise exception 'Só dá para conferir um prazo que está na conferência.' using errcode = 'P0001';
      end if;
      -- função da pessoa (Escritório › Funções): sócio e titular passam pelo has_perm
      if not public.has_perm(new.office_id, 'board.conferir') then
        raise exception 'Sua função não permite conferir prazos.' using errcode = 'P0001';
      end if;
      new.conferido_por := v_user;
      new.conferido_em := now();
    end if;
    if new.enviado_conferencia_por is distinct from old.enviado_conferencia_por then
      if new.enviado_conferencia_por is not null then
        new.enviado_conferencia_por := v_user;
      elsif new.etapa not in ('a_fazer','fazendo') then
        -- quem enviou para conferência não some sem o prazo voltar para o começo
        new.enviado_conferencia_por := old.enviado_conferencia_por;
      end if;
    end if;
  end if;
  if new.conferido_por is null then new.conferido_em := null; end if;

  -- status e etapa juntos
  if new.status = 'cumprido' and old.status is distinct from 'cumprido' then
    new.etapa := 'concluido';
    new.done_at := coalesce(new.done_at, now());
  elsif old.status = 'cumprido' and new.status is distinct from 'cumprido' then
    if new.etapa = 'concluido' then new.etapa := 'fazendo'; end if;
    new.done_at := null;
  elsif new.etapa = 'concluido' and new.status = 'confirmado' then
    new.status := 'cumprido';
    new.done_at := coalesce(new.done_at, now());
  end if;

  -- voltar para o começo invalida a conferência
  if new.etapa in ('a_fazer','fazendo') and old.etapa is distinct from new.etapa then
    new.conferido_por := null;
    new.conferido_em := null;
    new.enviado_conferencia_por := null;
  end if;

  if new.etapa is distinct from old.etapa then
    new.etapa_desde := now();
  end if;

  -- regra de conferência ao cumprir
  if new.status = 'cumprido' and old.status is distinct from 'cumprido' and not v_service then
    select config into v_cfg from public.board_settings where office_id = new.office_id;
    v_exigir := coalesce((v_cfg->>'exigirConferencia')::boolean, true);
    v_dispensa := coalesce((v_cfg->>'sociosDispensam')::boolean, true);
    v_socio := exists (select 1 from public.office_members m where m.office_id = new.office_id and m.user_id = v_user and m.role in ('owner','admin'));
    select count(*) into v_membros from public.office_members m where m.office_id = new.office_id;
    if not v_exigir then
      if not v_socio then
        raise exception 'Só sócios marcam prazo como cumprido.' using errcode = 'P0001';
      end if;
    elsif not ((v_dispensa and (v_socio or public.has_perm(new.office_id, 'board.protocolar_direto')))
               or v_membros <= 1
               or (new.conferido_por is not null
                   and new.conferido_por is distinct from new.enviado_conferencia_por
                   and new.conferido_por is distinct from new.assigned_to)) then
      raise exception 'Prazo sem conferência por outra pessoa.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.deadlines_regras() from public, anon;
drop trigger if exists deadlines_regras on public.deadlines;
create trigger deadlines_regras before update on public.deadlines
  for each row execute function public.deadlines_regras();


-- =====================================================================
-- 20261211000200_1_auditoria_financeiro.sql
-- =====================================================================
-- =====================================================================
-- Auditoria do financeiro e da cobrança
--  1. (A21) Baixa de título não passa do valor: trava a linha do título (FOR UPDATE) e soma as baixas
--     dentro do mesmo gatilho. Duas baixas simultâneas (duas abas, duas pessoas, PostgREST direto)
--     ficam em fila e a segunda é recusada com 23514 ("Maior que o saldo em aberto.").
--  2. (M32) Pendências de cobrança (billing_issues): pagamento confirmado que não ativou nada
--     (valor divergente, pago depois do cancelamento). O webhook grava aqui para o admin da plataforma ver.
-- Idempotente: pode rodar de novo. O app funciona sem esta migração (checagem no app + rede de segurança).
-- =====================================================================

-- ---------- 1. Saldo do título nas baixas ----------
create or replace function public.fin_payments_saldo_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_amount bigint; v_canceled timestamptz; v_outros bigint;
begin
  -- UPDATE que não mexe em valor nem título: nada a conferir.
  if tg_op = 'UPDATE' and new.amount_cents = old.amount_cents and new.entry_id = old.entry_id then
    return new;
  end if;
  -- Trava o título até o fim da transação: a próxima baixa do mesmo título espera e vê esta.
  select e.amount_cents, e.canceled_at into v_amount, v_canceled
    from public.financial_entries e where e.id = new.entry_id for update;
  if not found then return new; end if; -- fin_payments_before já recusa título inexistente ou de outro escritório
  if v_canceled is not null then
    raise exception 'Título cancelado. Reabra antes de registrar pagamento.' using errcode = '23514';
  end if;
  select coalesce(sum(p.amount_cents), 0) into v_outros
    from public.fin_payments p
   where p.entry_id = new.entry_id and (tg_op = 'INSERT' or p.id <> new.id);
  if v_outros + new.amount_cents > v_amount then
    raise exception 'Maior que o saldo em aberto.' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.fin_payments_saldo_guard() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.fin_payments') is null then return; end if;
  drop trigger if exists fin_payments_saldo_guard on public.fin_payments;
  create trigger fin_payments_saldo_guard before insert or update on public.fin_payments
    for each row execute function public.fin_payments_saldo_guard();
end $$;

-- ---------- 2. Pendências de cobrança ----------
create table if not exists public.billing_issues (
  id bigserial primary key,
  office_id uuid references public.offices(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  payment_id uuid references public.payments(id) on delete set null,
  kind text not null check (kind ~ '^[a-z0-9_]{1,40}$'),   -- valor_divergente, pago_apos_cancelamento
  ref text not null default '',                            -- id da fatura/cobrança (idempotência)
  amount_cents bigint,                                     -- valor pago
  expected_cents bigint,                                   -- valor esperado
  detail text,
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists billing_issues_kind_ref_uniq on public.billing_issues (kind, ref);
create index if not exists billing_issues_aberto_idx on public.billing_issues (created_at desc) where resolved_at is null;
comment on table public.billing_issues is
  'Pagamentos confirmados no Pagar.me que não ativaram nada (valor divergente, pago após cancelamento). Revisar no /admin e ativar ou estornar.';

alter table public.billing_issues enable row level security;
revoke all on public.billing_issues from anon, authenticated;
grant all on public.billing_issues to service_role;
grant usage, select on sequence public.billing_issues_id_seq to service_role;

do $$
begin
  if to_regprocedure('public.is_platform_admin()') is null then return; end if;
  grant select, update on public.billing_issues to authenticated;
  drop policy if exists "billing_issues: admin da plataforma lê" on public.billing_issues;
  create policy "billing_issues: admin da plataforma lê" on public.billing_issues for select to authenticated
    using (public.is_platform_admin());
  drop policy if exists "billing_issues: admin da plataforma resolve" on public.billing_issues;
  create policy "billing_issues: admin da plataforma resolve" on public.billing_issues for update to authenticated
    using (public.is_platform_admin()) with check (public.is_platform_admin());
end $$;

-- =====================================================================
-- 20261211000300_1_auditoria_admin.sql
-- =====================================================================
-- =====================================================================
-- Auditoria (admin) A23: a lista de e-mails de admin também vale no banco.
--
-- Antes, public.is_platform_admin() (init) olhava só profiles.is_platform_admin. As políticas de
-- leitura que usam a função (perfis, clientes, financeiro, board, processos, DJEN...) davam leitura
-- entre escritórios a quem ainda tivesse a flag, mesmo depois de o e-mail sair de PLATFORM_ADMIN_EMAILS.
--
-- Agora:
--  1. public.platform_admin_emails: espelho no banco de PLATFORM_ADMIN_EMAILS (só a service role
--     lê/grava; sem política RLS para usuários). Os e-mails NÃO vêm nesta migração: cadastre-os no
--     SQL Editor, os mesmos da variável de ambiente, em minúsculas:
--        insert into public.platform_admin_emails (email) values ('admin@exemplo.com') on conflict do nothing;
--  2. public.is_platform_admin() exige flag + não bloqueado + e-mail do perfil na tabela acima.
--     Com a tabela vazia, a função devolve false para todos: o painel /admin não é afetado, porque
--     lê e grava com a service role (src/app/admin/guard.ts e createAdminClient nas páginas).
--  3. A flag is_platform_admin continua impossível de gravar pelo JWT: UPDATE já era travado por
--     protect_profile_columns (20261207000001_seguranca.sql); aqui o INSERT também é travado.
--
-- Tirar um admin = 3 passos: desmarcar profiles.is_platform_admin E remover o e-mail de
-- PLATFORM_ADMIN_EMAILS e de public.platform_admin_emails.
-- Idempotente: create table if not exists / create or replace / drop trigger if exists.
-- =====================================================================

create table if not exists public.platform_admin_emails (
  email text primary key,
  created_at timestamptz not null default now(),
  constraint platform_admin_emails_lower check (email = lower(btrim(email)) and email <> '')
);

alter table public.platform_admin_emails enable row level security;
revoke all on public.platform_admin_emails from public, anon, authenticated;
grant select, insert, update, delete on public.platform_admin_emails to service_role;

comment on table public.platform_admin_emails is
  'Espelho de PLATFORM_ADMIN_EMAILS no banco. public.is_platform_admin() só vale para e-mails desta lista. Só service role.';

-- Flag + não bloqueado + e-mail na lista (o e-mail do perfil não é gravável pelo usuário: protect_profile_columns).
create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select p.is_platform_admin
       and not p.is_blocked
       and exists (select 1 from public.platform_admin_emails e
                    where e.email = lower(btrim(coalesce(p.email, ''))))
      from public.profiles p
     where p.id = auth.uid()), false);
$$;

-- create or replace mantém os grants, mas reforça (as políticas RLS chamam a função pelo JWT).
revoke execute on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated, service_role;

-- INSERT em profiles pelo JWT (ou pelo gatilho de cadastro, que roda no contexto da requisição)
-- nunca nasce admin da plataforma. A service role e o SQL Editor continuam livres.
create or replace function public.protect_profile_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_end_user() then
    new.is_platform_admin := false;
  end if;
  return new;
end $$;

revoke execute on function public.protect_profile_insert() from public, anon, authenticated;

drop trigger if exists profiles_protect_insert on public.profiles;
create trigger profiles_protect_insert before insert on public.profiles
  for each row execute function public.protect_profile_insert();
