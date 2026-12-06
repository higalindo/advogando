-- =====================================================================
-- Board: paridade de funções
--  1. Etapas do processo: + "instrucao" e "sentenca" (6 etapas no quadro de Processos).
--     Vale para processes.etapa, etapa_ignorada e etapa_sugerida.
--  2. Área "bancario" no check de processes.area (lista atual + bancario).
--  3. Tipos de tarefa: + "cliente" e "documento" (os antigos continuam valendo).
--  4. Apoio com até 5 pessoas: tasks.apoio_ids uuid[] (apoio_id continua = primeiro apoio,
--     mantido por gatilho para o código antigo e para revokeMember).
-- Idempotente: pode rodar de novo sem efeito colateral.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Etapas do processo
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'processes_etapa_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_etapa_check;
  end if;
  alter table public.processes add constraint processes_etapa_check
    check (etapa in ('conhecimento','instrucao','sentenca','recursal','cumprimento','encerrado'));

  if exists (select 1 from pg_constraint where conname = 'processes_etapa_ignorada_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_etapa_ignorada_check;
  end if;
  alter table public.processes add constraint processes_etapa_ignorada_check
    check (etapa_ignorada is null or etapa_ignorada in ('conhecimento','instrucao','sentenca','recursal','cumprimento','encerrado'));

  if exists (select 1 from pg_constraint where conname = 'processes_etapa_sugerida_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_etapa_sugerida_check;
  end if;
  alter table public.processes add constraint processes_etapa_sugerida_check
    check ((etapa_sugerida is null or etapa_sugerida in ('conhecimento','instrucao','sentenca','recursal','cumprimento','encerrado'))
           and char_length(coalesce(etapa_sugerida_motivo, '')) <= 300
           and char_length(coalesce(etapa_sugerida_trecho, '')) <= 400);
end $$;

-- ---------------------------------------------------------------------
-- 2. Área "bancario"
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'processes_area_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_area_check;
  end if;
  alter table public.processes add constraint processes_area_check
    check (area is null or area in ('bancario','civel','trabalhista','previdenciario','familia','consumidor','tributario','criminal','empresarial','administrativo','imobiliario','outra'));
end $$;

-- ---------------------------------------------------------------------
-- 3. Tipos de tarefa
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'tasks_tipo_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks drop constraint tasks_tipo_check;
  end if;
  alter table public.tasks add constraint tasks_tipo_check
    check (tipo is null or tipo in ('peca','diligencia','cliente','documento','administrativo','audiencia','reuniao','ligacao','outro'));
end $$;

-- ---------------------------------------------------------------------
-- 4. Apoio (até 5 pessoas)
-- ---------------------------------------------------------------------
alter table public.tasks add column if not exists apoio_ids uuid[] not null default '{}';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tasks_apoio_ids_max_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_apoio_ids_max_check check (cardinality(apoio_ids) <= 5);
  end if;
end $$;

-- quem já tinha um apoio passa a tê-lo na lista (só onde a lista ainda está vazia)
update public.tasks set apoio_ids = array[apoio_id]
 where apoio_id is not null and cardinality(apoio_ids) = 0;

create index if not exists tasks_apoio_ids_idx on public.tasks using gin (apoio_ids);

-- Mantém apoio_id (primeiro da lista) e apoio_ids em sintonia, venha a escrita de onde vier:
--  - quem grava apoio_ids (código novo): apoio_id = primeiro da lista;
--  - quem grava só apoio_id (código antigo, transferência ao remover membro): troca na lista.
create or replace function public.tasks_sync_apoios()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.apoio_ids := coalesce(new.apoio_ids, '{}');
  if tg_op = 'INSERT' then
    if cardinality(new.apoio_ids) = 0 and new.apoio_id is not null then
      new.apoio_ids := array[new.apoio_id];
    end if;
  elsif new.apoio_ids is distinct from old.apoio_ids then
    null; -- a lista manda
  elsif new.apoio_id is distinct from old.apoio_id then
    if new.apoio_id is null then
      new.apoio_ids := array_remove(new.apoio_ids, old.apoio_id);
    elsif old.apoio_id is not null and old.apoio_id = any(new.apoio_ids) then
      new.apoio_ids := array_replace(new.apoio_ids, old.apoio_id, new.apoio_id);
    elsif not (new.apoio_id = any(new.apoio_ids)) then
      new.apoio_ids := array_prepend(new.apoio_id, new.apoio_ids);
    end if;
  end if;
  -- sem repetidos, mantendo a ordem
  select coalesce(array_agg(u order by o), '{}') into new.apoio_ids
    from (select u, min(o) as o from unnest(new.apoio_ids) with ordinality as t(u, o) where u is not null group by u) s;
  new.apoio_ids := new.apoio_ids[1:5];
  new.apoio_id := new.apoio_ids[1];
  return new;
end $$;

drop trigger if exists tasks_sync_apoios on public.tasks;
create trigger tasks_sync_apoios before insert or update of apoio_id, apoio_ids on public.tasks
  for each row execute function public.tasks_sync_apoios();

revoke all on function public.tasks_sync_apoios() from public, anon, authenticated;

-- Quem sai da equipe sai também do apoio das tarefas do escritório (revokeMember só troca o apoio_id,
-- que é o primeiro da lista; sem isto, o 2º ao 5º apoio ficariam na lista e a tarefa não salvaria mais).
create or replace function public.tasks_tirar_apoio_de_ex_membro()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.tasks
     set apoio_ids = array_remove(apoio_ids, old.user_id)
   where office_id = old.office_id and old.user_id = any(apoio_ids);
  return old;
end $$;

drop trigger if exists office_members_tirar_apoio on public.office_members;
create trigger office_members_tirar_apoio after delete on public.office_members
  for each row execute function public.tasks_tirar_apoio_de_ex_membro();

revoke all on function public.tasks_tirar_apoio_de_ex_membro() from public, anon, authenticated;
