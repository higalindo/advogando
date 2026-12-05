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
