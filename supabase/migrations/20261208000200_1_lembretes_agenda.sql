-- =====================================================================
-- Lembretes de compromissos da agenda (cron /api/cron/lembretes)
--  - event_reminders: registro de cada aviso de compromisso enviado (idempotência).
--    A chave inclui starts_at: se o compromisso mudar de horário, avisa de novo para o novo horário.
--  - Preferências ficam em profiles.prefs (sem coluna nova):
--      lembrete_agenda        boolean  (padrão true)   liga/desliga os avisos de compromissos
--      lembrete_agenda_min    int      (padrão 60)     antecedência em minutos (15, 30, 60, 120, 1440)
--      lembrete_dia_inteiro   boolean  (padrão true)   avisa de manhã os compromissos de dia inteiro
--      resumo_hora_propria    boolean  (sem valor = regra antiga) true: usa profiles.digest_hour;
--                                      false: segue offices.settings.avisos.resumo_hora
-- Tabela de controle: RLS ligado e SEM políticas => só a service role acessa (mesmo padrão de deadline_reminders).
-- Idempotente: pode rodar de novo.
-- =====================================================================

create table if not exists public.event_reminders (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('antes', 'dia_inteiro')),
  starts_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id, kind, starts_at)
);
create index if not exists event_reminders_created_idx on public.event_reminders (created_at);

alter table public.event_reminders enable row level security;
revoke all on public.event_reminders from anon, authenticated;
grant all on public.event_reminders to service_role;

comment on table public.event_reminders is
  'Avisos de compromisso já enviados pelo cron de lembretes (um por compromisso, pessoa, tipo e horário). Só a service role acessa.';

-- Apoio à consulta do cron (compromissos das próximas horas, fora os de prazo)
create index if not exists events_upcoming_idx on public.events (starts_at)
  where deadline_id is null and kind <> 'prazo';

-- Limpeza: registros com mais de 60 dias não servem mais para a idempotência
create or replace function public.event_reminders_cleanup()
returns void language sql security definer set search_path = '' as $$
  delete from public.event_reminders where created_at < now() - interval '60 days';
$$;
revoke all on function public.event_reminders_cleanup() from public, anon, authenticated;
grant execute on function public.event_reminders_cleanup() to service_role;

-- Tribunais distintos dos processos de cada escritório (frase do próximo feriado no resumo da manhã).
-- Evita o cron ler todos os processos só para achar os tribunais. Só a service role chama.
create or replace function public.office_tribunais(p_offices uuid[])
returns table (office_id uuid, tribunal text) language sql stable security invoker set search_path = '' as $$
  select distinct p.office_id, upper(p.tribunal)
  from public.processes p
  where p.office_id = any(p_offices) and p.tribunal is not null and p.tribunal <> '';
$$;
revoke all on function public.office_tribunais(uuid[]) from public, anon, authenticated;
grant execute on function public.office_tribunais(uuid[]) to service_role;
