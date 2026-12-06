-- =====================================================================
-- Agenda: compromisso que se repete todo ano (aniversário de contrato, renovação, perícia anual).
-- Idempotente: recria a constraint de events.recurrence aceitando 'anual'.
-- Nenhuma tabela nova (RLS e grants de events continuam os das migrações anteriores).
-- =====================================================================

do $$
begin
  if exists (select 1 from pg_constraint where conname = 'events_recurrence_check' and conrelid = 'public.events'::regclass) then
    alter table public.events drop constraint events_recurrence_check;
  end if;
  alter table public.events add constraint events_recurrence_check
    check (recurrence is null or recurrence in ('semanal','quinzenal','mensal','anual'));
end $$;

comment on column public.events.recurrence is 'semanal | quinzenal | mensal | anual (null = não repete). As ocorrências são criadas de uma vez, ligadas por series_id.';

notify pgrst, 'reload schema';
