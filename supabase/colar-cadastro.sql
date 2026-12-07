-- =====================================================================
-- COLAR NO SUPABASE (SQL Editor) — Cadastro sem confirmação obrigatória de e-mail
--
-- Mesmo conteúdo de supabase/migrations/20261213000100_1_cadastro_simples.sql.
-- É idempotente (IF NOT EXISTS / CREATE OR REPLACE): pode rodar mais de uma vez.
-- RODE ANTES de publicar o código e de desligar o Confirm email. O app não quebra sem estas colunas, mas a
-- proteção do dono do e-mail fica parcial e a troca de e-mail pela API do Supabase não é barrada.
--
-- Depois de rodar, no painel do Supabase:
--  - Auth › Providers › Email: DESLIGUE "Confirm email" (o cadastro já devolve a sessão);
--    mantenha "Secure password change" ligado. ("Secure email change" não muda nada com o Confirm email
--    desligado: o Supabase troca o e-mail na hora, sem link; quem protege a troca é o app + o gatilho abaixo.)
--  - Auth › SMTP: use o SMTP do Resend (smtp.resend.com, porta 465, usuário "resend", senha = chave da API).
-- =====================================================================

-- Cadastro simples (e-mail e senha ou Google; o resto no primeiro acesso), sem exigir confirmação de e-mail.
-- Idempotente: pode rodar de novo (mesmo conteúdo de supabase/colar-cadastro.sql).
--
-- 1. Aceite dos termos e da política de privacidade no perfil, com data e versão.
--    Antes ele só existia em signup_leads (cadastro do site em 3 etapas). A tabela signup_leads continua:
--    o /api/onboarding grava nela um registro já consumido (origem da visita e indicação), sem apagar nada.
-- 2. Verificação do e-mail NÃO bloqueante (o "Confirm email" do Supabase fica desligado):
--    email_verificado_em  — quando a pessoa provou que o e-mail é dela (Google, link de verificação, link de nova
--                           senha ou de troca de e-mail). Vazio não bloqueia nada; só mostra um aviso no app.
--    boas_vindas_enviadas_em — e-mail de boas-vindas enviado (uma vez por conta).
-- 3. O usuário não altera essas colunas pelo cliente (gatilho profiles_protect_terms, só a service role grava).
-- 4. profiles.email acompanha o e-mail do Supabase Auth; quando o e-mail muda, a verificação volta a ficar vazia
--    (o app marca de novo quando o link do novo endereço é aberto).
-- 5. Proteção do dono real do e-mail (só o servidor, com a chave de serviço, executa):
--    conta_tem_senha       — se a conta tem senha (o app não confia no user_metadata, que o usuário grava);
--    proteger_conta_dono   — remove identidades que não provam o e-mail da conta (ex.: o Google de quem pré-cadastrou),
--                            os fatores MFA e, se pedido, todas as sessões.
-- 6. Troca de e-mail só pelo app: troca_email_autorizada + gatilho on_auth_user_email_gate. Com o Confirm email
--    desligado o Supabase troca o e-mail na hora; sem o gatilho, quem tem a sessão de outra pessoa trocaria o e-mail
--    chamando a API do Supabase Auth direto, sem a senha atual. Para trocar um e-mail à mão (painel), autorize antes:
--      insert into public.troca_email_autorizada (user_id, email_novo, expira_em)
--      values (<id>, <novo e-mail>, now() + interval '1 hour') on conflict (user_id) do update
--      set email_novo = excluded.email_novo, expira_em = excluded.expira_em;
-- Sem esta migração o app continua funcionando: o aceite fica só em signup_leads.accepted_terms_at e a verificação
-- e as boas-vindas degradam (sem aviso de verificação; boas-vindas com chave de idempotência do Resend). Mas a
-- proteção do dono fica parcial (só no primeiro login pelo Google) e a troca de e-mail pela API não é barrada:
-- RODE ESTE ARQUIVO ANTES de publicar o código e de desligar o Confirm email.

alter table public.profiles add column if not exists accepted_terms_at timestamptz;
alter table public.profiles add column if not exists terms_version text;
alter table public.profiles add column if not exists email_verificado_em timestamptz;
alter table public.profiles add column if not exists boas_vindas_enviadas_em timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_terms_version_len') then
    alter table public.profiles add constraint profiles_terms_version_len check (terms_version is null or length(terms_version) <= 120);
  end if;
end $$;

-- Contas que já existiam: verificadas se entraram pelo Google, ou se confirmaram o e-mail por link no fluxo antigo
-- (confirmação depois da criação; com o Confirm email desligado, o Supabase confirma no mesmo instante da criação,
-- então quem se cadastra depois desta migração não entra aqui ao rodar o arquivo de novo).
update public.profiles p
   set email_verificado_em = coalesce(u.email_confirmed_at, now())
  from auth.users u
 where u.id = p.id
   and p.email_verificado_em is null
   and lower(coalesce(u.email, '')) = lower(coalesce(p.email, ''))
   and (
     (u.email_confirmed_at is not null and u.email_confirmed_at > u.created_at + interval '30 seconds')
     or exists (
       select 1 from auth.identities i
        where i.user_id = u.id and i.provider = 'google'
          and lower(coalesce(i.identity_data->>'email', '')) = lower(coalesce(u.email, ''))
     )
   );

-- O usuário não altera o próprio aceite nem a verificação do e-mail pelo cliente (só o servidor, com a chave de serviço).
create or replace function public.protect_profile_terms()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_end_user() then
    new.accepted_terms_at := old.accepted_terms_at;
    new.terms_version := old.terms_version;
    new.email_verificado_em := old.email_verificado_em;
    new.boas_vindas_enviadas_em := old.boas_vindas_enviadas_em;
  end if;
  return new;
end $$;

revoke execute on function public.protect_profile_terms() from public, anon, authenticated;

drop trigger if exists profiles_protect_terms on public.profiles;
create trigger profiles_protect_terms before update on public.profiles
  for each row execute function public.protect_profile_terms();

-- E-mail do Supabase Auth trocado (link de troca, ou na hora): o perfil acompanha e a verificação volta a ficar vazia.
create or replace function public.sync_profile_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.email is distinct from old.email and new.email is not null then
    update public.profiles
       set email = new.email,
           email_verificado_em = null
     where id = new.id and lower(email) is distinct from lower(new.email);
  end if;
  return new;
end $$;

revoke execute on function public.sync_profile_email() from public, anon, authenticated;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row execute function public.sync_profile_email();

-- 5. Proteção do dono real do e-mail ------------------------------------------------------------------------------
create or replace function public.conta_tem_senha(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select u.encrypted_password is not null and u.encrypted_password <> '' from auth.users u where u.id = p_user), false)
$$;

revoke execute on function public.conta_tem_senha(uuid) from public, anon, authenticated;
grant execute on function public.conta_tem_senha(uuid) to service_role;

create or replace function public.proteger_conta_dono(p_user uuid, p_email text, p_encerrar_sessoes boolean default false)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  n integer := 0;
begin
  if p_user is null or coalesce(p_email, '') = '' then
    return 0;
  end if;
  -- Identidades externas (Google etc.) com outro e-mail não provam o e-mail da conta. A identidade "email" fica.
  delete from auth.identities i
   where i.user_id = p_user
     and i.provider not in ('email', 'phone')
     and lower(coalesce(i.identity_data->>'email', '')) <> lower(p_email);
  get diagnostics n = row_count;
  delete from auth.mfa_factors where user_id = p_user;
  if p_encerrar_sessoes then
    delete from auth.sessions where user_id = p_user;
    delete from auth.refresh_tokens where user_id = p_user::text;
  end if;
  return n;
end $$;

revoke execute on function public.proteger_conta_dono(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.proteger_conta_dono(uuid, text, boolean) to service_role;

-- 6. Troca de e-mail só pelo app ----------------------------------------------------------------------------------
create table if not exists public.troca_email_autorizada (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email_novo text not null check (length(email_novo) <= 320),
  expira_em timestamptz not null
);

alter table public.troca_email_autorizada enable row level security;
revoke all on public.troca_email_autorizada from public, anon, authenticated;
grant select, insert, update, delete on public.troca_email_autorizada to service_role;

-- O Supabase Auth grava auth.users com a role supabase_auth_admin (API pública e admin). Edições direto no SQL
-- (postgres) passam. Troca recusada = a API devolve erro e o e-mail não muda.
create or replace function public.gate_troca_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.email is distinct from old.email and old.email is not null and new.email is not null
     and session_user = 'supabase_auth_admin' then
    delete from public.troca_email_autorizada
     where user_id = new.id and lower(email_novo) = lower(new.email) and expira_em > now();
    if not found then
      raise exception 'troca de e-mail nao autorizada pelo app' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

revoke execute on function public.gate_troca_email() from public, anon, authenticated;

drop trigger if exists on_auth_user_email_gate on auth.users;
create trigger on_auth_user_email_gate before update of email on auth.users
  for each row execute function public.gate_troca_email();
