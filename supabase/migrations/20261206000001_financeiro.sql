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
