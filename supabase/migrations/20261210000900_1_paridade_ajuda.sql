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
