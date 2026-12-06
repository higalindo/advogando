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
