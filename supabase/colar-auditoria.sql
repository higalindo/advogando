-- =====================================================================
-- Advogando: migrações da auditoria de 06/12/2026, em ordem.
-- ANTES DE PUBLICAR (deploy) a versão nova do app: cole este arquivo INTEIRO no SQL Editor do Supabase
-- (Dashboard › SQL Editor › New query) e clique em Run.
-- Todas são idempotentes: pode rodar de novo sem problema. Já estão também no fim de supabase/tudo.sql.
-- Conteúdo: 20261211000200_1_auditoria_financeiro.sql, 20261211000300_1_auditoria_admin.sql.
-- Depende das migrações anteriores (20261210001100_1_revisao_board.sql e antes).
--
-- DEPOIS DE RODAR (obrigatório para o acesso de admin da plataforma pelo banco continuar valendo):
--   cadastre os mesmos e-mails de PLATFORM_ADMIN_EMAILS, em minúsculas, por exemplo:
--   insert into public.platform_admin_emails (email) values ('admin@exemplo.com') on conflict do nothing;
--   Enquanto a tabela estiver vazia, public.is_platform_admin() devolve false para todos
--   (o painel /admin continua funcionando, porque usa a service role).
-- =====================================================================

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
