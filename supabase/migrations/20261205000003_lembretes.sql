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
