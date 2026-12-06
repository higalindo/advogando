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
