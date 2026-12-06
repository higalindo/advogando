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
