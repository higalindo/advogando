-- =====================================================================
-- COLAR NO SUPABASE (SQL Editor) — Lote 2 (dezembro/2026)
--
-- Junta, NESTA ORDEM, as três migrações novas do lote:
--   1) 20261214000100_1_fila_ia_presas.sql                 (fila de IA: publicações presas em 'processing')
--   2) 20261214000200_1_resumo_email.sql                   (resumo da manhã por e-mail)
--   3) 20261214000400_1_financeiro_encargos_reajuste_divisao.sql (financeiro: encargos, reajuste e divisão)
--
-- Como usar: Dashboard › SQL Editor › New query, cole o arquivo inteiro e clique em Run.
-- É idempotente (IF NOT EXISTS / CREATE OR REPLACE / DROP POLICY IF EXISTS): pode rodar de novo sem problema.
-- Depende das migrações já aplicadas antes (em especial as do financeiro: 20261206000001_financeiro.sql,
-- 20261207000001_seguranca.sql, 20261210000700_1_paridade_financeiro.sql e 20261211000200_1_auditoria_financeiro.sql).
-- Se já colou supabase/colar-financeiro.sql, pode colar este mesmo assim (repete sem efeito colateral e
-- tira a escrita direta de fin_payment_shares do usuário, corrigida na revisão).
-- Atenção: ao aplicar, todo escritório passa a ter multa de 2% e juros de 1% a.m. como padrão no Financeiro.
-- =====================================================================


-- >>>>>>>>>>>>>>>>>>>> 20261214000100_1_fila_ia_presas.sql >>>>>>>>>>>>>>>>>>>>
-- =====================================================================
-- Fila de IA: publicações presas em 'processing' voltam para a fila
--
-- publications.ai_processing_at: quando a leitura por IA começou (gravado junto com ai_status='processing').
-- O cron /api/cron/ai-queue (processAiQueue em src/lib/sync.ts) devolve para 'error' as que estão em
-- 'processing' há mais de 10 minutos; ai_attempts (já existente) limita a 3 tentativas, e na 3ª a publicação
-- sai da fila para "Leia e decida". Sem esta migração a fila funciona, mas não retoma as presas.
--
-- Só coluna e índice numa tabela que já tem RLS (as políticas por escritório continuam valendo; a coluna
-- é gravada só pela service role). Idempotente: pode rodar de novo.
-- =====================================================================

alter table public.publications add column if not exists ai_processing_at timestamptz;

create index if not exists publications_ai_processing_idx
  on public.publications (ai_processing_at) where ai_status = 'processing';

-- Garantia (já habilitada em 20261204000001_init.sql)
alter table public.publications enable row level security;

-- PostgREST: recarrega o cache do esquema
notify pgrst, 'reload schema';


-- >>>>>>>>>>>>>>>>>>>> 20261214000200_1_resumo_email.sql >>>>>>>>>>>>>>>>>>>>
-- =====================================================================
-- Resumo da manhã por e-mail (cron /api/cron/lembretes, src/app/api/cron/lembretes/resumo-email.ts)
--  - resumo_email_envios: no máximo 1 e-mail de resumo por pessoa por dia (idempotência, junto com a
--    Idempotency-Key do Resend). sent_at marca o "desde o último resumo" das publicações novas.
--  - profile_prefs_merge_admin: grava uma chave em profiles.prefs de forma atômica pelo servidor
--    (link "deixar de receber" do e-mail, que funciona sem login).
-- A preferência fica em profiles.prefs.resumo_email (true/false; sem a chave: ligado para quem não tem push).
-- Tabela de controle: RLS ligado e SEM políticas => só a service role acessa (mesmo padrão de reminder_digests).
-- Idempotente: pode rodar de novo.
-- =====================================================================

create table if not exists public.resumo_email_envios (
  user_id uuid not null references auth.users(id) on delete cascade,
  sent_on date not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, sent_on)
);
create index if not exists resumo_email_envios_sent_on_idx on public.resumo_email_envios (sent_on);

alter table public.resumo_email_envios enable row level security;
revoke all on public.resumo_email_envios from anon, authenticated;
grant all on public.resumo_email_envios to service_role;

comment on table public.resumo_email_envios is
  'Resumo da manhã por e-mail: 1 linha por pessoa e dia enviado (idempotência). Só a service role acessa.';

-- Limpeza: o cron só lê os últimos 7 dias; guarda 60 para conferência.
create or replace function public.resumo_email_envios_cleanup()
returns void language sql security invoker set search_path = '' as $$
  delete from public.resumo_email_envios where sent_on < (now() at time zone 'America/Sao_Paulo')::date - 60;
$$;
revoke all on function public.resumo_email_envios_cleanup() from public, anon, authenticated;
grant execute on function public.resumo_email_envios_cleanup() to service_role;

create or replace function public.profile_prefs_merge_admin(p_user uuid, p_patch jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'prefs inválidas' using errcode = '22023';
  end if;
  update public.profiles p set prefs = coalesce(p.prefs, '{}'::jsonb) || p_patch where p.id = p_user;
end $$;
revoke all on function public.profile_prefs_merge_admin(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.profile_prefs_merge_admin(uuid, jsonb) to service_role;


-- >>>>>>>>>>>>>>>>>>>> 20261214000400_1_financeiro_encargos_reajuste_divisao.sql >>>>>>>>>>>>>>>>>>>>
-- =====================================================================
-- Financeiro: juros e multa por atraso, reajuste anual e divisão de honorários entre sócios
--  1. Encargos por atraso: padrão do escritório (fin_settings.late_fee_pct / late_interest_pct) e, por contrato,
--     fin_contracts.late_fee_pct / late_interest_pct (null = segue o escritório). Multa % única e juros de mora
--     % ao mês pro rata die, a partir do dia seguinte ao vencimento (cálculo no app: financeiro/_lib/encargos.ts).
--  2. Baixa com composição: fin_payments.amount_cents continua sendo o que ABATE do título (valor original pago);
--     multa, juros e desconto ficam em colunas próprias e received_cents = amount + multa + juros − desconto
--     (o que de fato entrou no caixa). O saldo do título e a trava fin_payments_saldo_guard não mudam.
--  3. Reajuste anual por contrato: índice (IPCA, INPC, IGP-M ou percentual fixo) e mês de aniversário.
--     O cron do financeiro grava um "reajuste pendente" em fin_adjustments (antes/depois/índice) e o usuário
--     confirma com um clique. Parcela paga (ou com pagamento parcial) nunca é reajustada.
--  4. Divisão de honorários: regra em JSON (fin_settings.split_rules = padrão; fin_contracts.split_rules = do
--     contrato) e a parte de cada pessoa em cada recebimento em fin_payment_shares (apagada junto com o
--     pagamento, ao desfazer a baixa). Quem não é sócio só lê a própria parte, a menos que tenha "fin.contratos".
--  5. fin_resumo / fin_serie: recebido do mês e entradas passam a contar o total recebido (com encargos).
-- Idempotente: pode rodar de novo. O app funciona sem esta migração (esconde os recursos novos e avisa o admin).
-- =====================================================================

-- ---------- 1. Encargos: padrão do escritório e por contrato ----------
alter table public.fin_settings
  add column if not exists late_fee_pct numeric(5,2) not null default 2,
  add column if not exists late_interest_pct numeric(5,2) not null default 1,
  add column if not exists split_rules jsonb;

alter table public.fin_contracts
  add column if not exists late_fee_pct numeric(5,2),
  add column if not exists late_interest_pct numeric(5,2),
  add column if not exists adjust_index text,
  add column if not exists adjust_fixed_pct numeric(7,4),
  add column if not exists adjust_month smallint,
  add column if not exists split_rules jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'fin_settings_late_fee_range' and conrelid = 'public.fin_settings'::regclass) then
    alter table public.fin_settings add constraint fin_settings_late_fee_range check (late_fee_pct between 0 and 20);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fin_settings_late_interest_range' and conrelid = 'public.fin_settings'::regclass) then
    alter table public.fin_settings add constraint fin_settings_late_interest_range check (late_interest_pct between 0 and 10);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fin_settings_split_rules_obj' and conrelid = 'public.fin_settings'::regclass) then
    alter table public.fin_settings add constraint fin_settings_split_rules_obj
      check (split_rules is null or (jsonb_typeof(split_rules) = 'object' and pg_column_size(split_rules) <= 8192));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fin_contracts_late_fee_range' and conrelid = 'public.fin_contracts'::regclass) then
    alter table public.fin_contracts add constraint fin_contracts_late_fee_range
      check (late_fee_pct is null or late_fee_pct between 0 and 20);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fin_contracts_late_interest_range' and conrelid = 'public.fin_contracts'::regclass) then
    alter table public.fin_contracts add constraint fin_contracts_late_interest_range
      check (late_interest_pct is null or late_interest_pct between 0 and 10);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fin_contracts_adjust_index_check' and conrelid = 'public.fin_contracts'::regclass) then
    alter table public.fin_contracts add constraint fin_contracts_adjust_index_check
      check (adjust_index is null or adjust_index in ('ipca','inpc','igpm','fixo'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fin_contracts_adjust_month_range' and conrelid = 'public.fin_contracts'::regclass) then
    alter table public.fin_contracts add constraint fin_contracts_adjust_month_range
      check (adjust_month is null or adjust_month between 1 and 12);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fin_contracts_adjust_fixed_range' and conrelid = 'public.fin_contracts'::regclass) then
    alter table public.fin_contracts add constraint fin_contracts_adjust_fixed_range
      check (adjust_fixed_pct is null or adjust_fixed_pct between 0 and 100);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fin_contracts_split_rules_obj' and conrelid = 'public.fin_contracts'::regclass) then
    alter table public.fin_contracts add constraint fin_contracts_split_rules_obj
      check (split_rules is null or (jsonb_typeof(split_rules) = 'object' and pg_column_size(split_rules) <= 8192));
  end if;
end $$;

comment on column public.fin_settings.late_fee_pct is 'Multa por atraso (%) sugerida na baixa de parcela vencida. 0 = sem multa.';
comment on column public.fin_settings.late_interest_pct is 'Juros de mora (% ao mês, pro rata die) sugeridos na baixa de parcela vencida. 0 = sem juros.';
comment on column public.fin_settings.split_rules is 'Divisão de honorários padrão: {escritorio_pct, membros:[{user_id,pct}], desde}.';
comment on column public.fin_contracts.split_rules is 'Divisão de honorários do contrato (null = padrão do escritório; membros vazio = não dividir).';
comment on column public.fin_contracts.adjust_index is 'Reajuste anual: ipca, inpc, igpm ou fixo (adjust_fixed_pct). Null = sem reajuste.';
comment on column public.fin_contracts.adjust_month is 'Mês do aniversário do reajuste (1–12).';

-- ---------- 2. Baixa com composição (valor original, multa, juros, desconto) ----------
alter table public.fin_payments
  add column if not exists fine_cents bigint not null default 0,
  add column if not exists interest_cents bigint not null default 0,
  add column if not exists discount_cents bigint not null default 0,
  add column if not exists late_days integer,
  add column if not exists charges_detail jsonb;

alter table public.fin_payments
  add column if not exists received_cents bigint generated always as (amount_cents + fine_cents + interest_cents - discount_cents) stored;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'fin_payments_charges_nonneg' and conrelid = 'public.fin_payments'::regclass) then
    alter table public.fin_payments add constraint fin_payments_charges_nonneg
      check (fine_cents >= 0 and interest_cents >= 0 and discount_cents >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fin_payments_discount_max' and conrelid = 'public.fin_payments'::regclass) then
    alter table public.fin_payments add constraint fin_payments_discount_max
      check (discount_cents <= amount_cents + fine_cents + interest_cents);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fin_payments_late_days_range' and conrelid = 'public.fin_payments'::regclass) then
    alter table public.fin_payments add constraint fin_payments_late_days_range check (late_days is null or late_days >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fin_payments_charges_detail_obj' and conrelid = 'public.fin_payments'::regclass) then
    alter table public.fin_payments add constraint fin_payments_charges_detail_obj
      check (charges_detail is null or (jsonb_typeof(charges_detail) = 'object' and pg_column_size(charges_detail) <= 4096));
  end if;
end $$;

comment on column public.fin_payments.amount_cents is 'Valor que abate do título (valor original pago).';
comment on column public.fin_payments.received_cents is 'Total recebido: valor original + multa + juros − desconto.';
comment on column public.fin_payments.charges_detail is 'Memória do cálculo sugerido (percentuais, dias, valores sugeridos e se foram editados ou dispensados).';

-- ---------- 3. Reajuste anual ----------
create table if not exists public.fin_adjustments (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  contract_id uuid not null references public.fin_contracts(id) on delete cascade,
  ref_month text not null check (ref_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  index_key text not null check (index_key in ('ipca','inpc','igpm','fixo')),
  index_period text check (index_period is null or char_length(index_period) <= 60),
  pct numeric(9,4) not null,
  status text not null default 'pendente' check (status in ('pendente','aplicado','descartado')),
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  total_before bigint not null default 0,
  total_after bigint not null default 0,
  monthly_before bigint,
  monthly_after bigint,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null
);
create unique index if not exists fin_adjustments_contract_ref_uq on public.fin_adjustments (contract_id, ref_month);
create index if not exists fin_adjustments_pendentes_idx on public.fin_adjustments (office_id) where status = 'pendente';

create or replace function public.fin_adjustments_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.office_id := old.office_id;
    new.contract_id := old.contract_id;
  end if;
  if not exists (select 1 from public.fin_contracts c where c.id = new.contract_id and c.office_id = new.office_id) then
    raise exception 'Contrato não pertence ao escritório.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.fin_adjustments_check() from public, anon, authenticated;
drop trigger if exists fin_adjustments_check on public.fin_adjustments;
create trigger fin_adjustments_check before insert or update on public.fin_adjustments
  for each row execute function public.fin_adjustments_check();

-- ---------- 4. Divisão: parte de cada pessoa em cada recebimento ----------
create table if not exists public.fin_payment_shares (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  payment_id uuid not null references public.fin_payments(id) on delete cascade,
  entry_id uuid not null references public.financial_entries(id) on delete cascade,
  contract_id uuid references public.fin_contracts(id) on delete set null,
  user_id uuid references auth.users(id) on delete set null,
  kind text not null check (kind in ('escritorio','membro')),
  pct numeric(6,2) not null check (pct >= 0 and pct <= 100),
  amount_cents bigint not null check (amount_cents >= 0),
  paid_on date not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  -- taxa do escritório não tem pessoa; a parte de um membro pode ficar sem pessoa se a conta for apagada
  constraint fin_payment_shares_kind_user check (kind = 'membro' or user_id is null)
);
create unique index if not exists fin_payment_shares_uq
  on public.fin_payment_shares (payment_id, kind, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists fin_payment_shares_office_paid_idx on public.fin_payment_shares (office_id, paid_on);
create index if not exists fin_payment_shares_user_idx on public.fin_payment_shares (office_id, user_id, paid_on);

-- Pagamento e título do MESMO escritório; data e título vêm do pagamento (não do usuário).
create or replace function public.fin_payment_shares_check()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_entry uuid; v_paid date;
begin
  select p.entry_id, p.paid_on into v_entry, v_paid from public.fin_payments p
   where p.id = new.payment_id and p.office_id = new.office_id;
  if not found then
    raise exception 'Pagamento não pertence ao escritório.' using errcode = '42501';
  end if;
  new.entry_id := v_entry;
  new.paid_on := v_paid;
  if new.contract_id is not null and not exists (
    select 1 from public.fin_contracts c where c.id = new.contract_id and c.office_id = new.office_id) then
    raise exception 'Contrato não pertence ao escritório.' using errcode = '42501';
  end if;
  if new.user_id is not null and not exists (
    select 1 from public.office_members m where m.user_id = new.user_id and m.office_id = new.office_id) then
    -- Pessoa que já saiu do escritório: a parte fica registrada só se vier do servidor (service role).
    if coalesce(auth.role(), '') <> 'service_role' then
      raise exception 'Pessoa não pertence ao escritório.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.fin_payment_shares_check() from public, anon, authenticated;
drop trigger if exists fin_payment_shares_check on public.fin_payment_shares;
create trigger fin_payment_shares_check before insert or update on public.fin_payment_shares
  for each row execute function public.fin_payment_shares_check();

-- ---------- RLS ----------
alter table public.fin_adjustments enable row level security;
alter table public.fin_payment_shares enable row level security;
revoke all on public.fin_adjustments, public.fin_payment_shares from anon;
grant select, insert, update, delete on public.fin_adjustments to authenticated;
-- Partes da divisão: o usuário só lê. Quem grava é o servidor (service role), calculando pela regra do
-- escritório/contrato; assim ninguém forja a própria parte pela API. Ao desfazer a baixa, somem pelo cascade.
revoke insert, update, delete on public.fin_payment_shares from authenticated;
grant select on public.fin_payment_shares to authenticated;
grant all on public.fin_adjustments, public.fin_payment_shares to service_role;

-- fin_adjustments: lê quem vê o financeiro; confirma/descarta quem cuida de contratos; exclui quem pode excluir.
drop policy if exists "fin_adjustments: financeiro lê" on public.fin_adjustments;
create policy "fin_adjustments: financeiro lê" on public.fin_adjustments for select to authenticated
  using ((public.can_finance(office_id) and public.has_perm(office_id, 'fin.ver')) or public.is_platform_admin());
drop policy if exists "fin_adjustments: contratos insere" on public.fin_adjustments;
create policy "fin_adjustments: contratos insere" on public.fin_adjustments for insert to authenticated
  with check (public.can_finance(office_id) and public.has_perm(office_id, 'fin.contratos') and public.office_has_access(office_id));
drop policy if exists "fin_adjustments: contratos edita" on public.fin_adjustments;
create policy "fin_adjustments: contratos edita" on public.fin_adjustments for update to authenticated
  using (public.can_finance(office_id) and public.has_perm(office_id, 'fin.contratos'))
  with check (public.can_finance(office_id) and public.has_perm(office_id, 'fin.contratos'));
drop policy if exists "fin_adjustments: financeiro exclui" on public.fin_adjustments;
create policy "fin_adjustments: financeiro exclui" on public.fin_adjustments for delete to authenticated
  using (public.can_finance(office_id) and public.has_perm(office_id, 'fin.excluir'));

-- fin_payment_shares: sócio ou quem cuida de contratos lê tudo; os demais membros leem só a própria parte.
drop policy if exists "fin_payment_shares: lê" on public.fin_payment_shares;
create policy "fin_payment_shares: lê" on public.fin_payment_shares for select to authenticated
  using (public.is_office_admin(office_id)
         or (public.can_finance(office_id) and public.has_perm(office_id, 'fin.contratos'))
         or (user_id = auth.uid() and public.is_member(office_id))
         or public.is_platform_admin());
drop policy if exists "fin_payment_shares: baixa grava" on public.fin_payment_shares;
drop policy if exists "fin_payment_shares: baixa apaga" on public.fin_payment_shares;
-- Sem INSERT/UPDATE/DELETE para o usuário: só a service role grava (sincronizarDivisao).

-- ---------- 5. Resumo e série: total recebido (com encargos, menos desconto) ----------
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
    'recebido_mes', (select coalesce(sum(p.received_cents), 0) from public.fin_payments p
                   join public.financial_entries e on e.id = p.entry_id
                   where p.office_id = p_office and e.kind = 'receita' and p.paid_on between p_ini and p_fim),
    'pago_mes', (select coalesce(sum(p.received_cents), 0) from public.fin_payments p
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
           case when e.kind = 'receita' then p.received_cents else 0 end as ent,
           case when e.kind = 'despesa' then p.received_cents else 0 end as sai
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

notify pgrst, 'reload schema';

