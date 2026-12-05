-- =====================================================================
-- Board: prazos por etapa com conferência por outra pessoa, tarefas completas
-- (tipo, cliente, apoio, quem pediu, etiquetas, checklist, repetição, arquivar),
-- processos por etapa e área, configuração do quadro, etiquetas e modelos de checklist.
-- Idempotente. RLS ligado em tudo que é novo; nada para anon.
-- Itens do backlog: 40, 41, 71, 99, 100, 101 (histórico na gaveta), 108, 112, 122, 135.
-- Também: histórico do quadro legível por membros e tarefas/prazos/processos no Realtime.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Configuração do quadro (uma linha por escritório)
-- ---------------------------------------------------------------------
create table if not exists public.board_settings (
  office_id uuid primary key references public.offices(id) on delete cascade,
  config jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.board_settings enable row level security;
revoke all on public.board_settings from anon;

drop policy if exists "board_settings: membros leem" on public.board_settings;
create policy "board_settings: membros leem" on public.board_settings for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
drop policy if exists "board_settings: sócios inserem" on public.board_settings;
create policy "board_settings: sócios inserem" on public.board_settings for insert to authenticated
  with check (public.is_office_admin(office_id) and public.office_has_access(office_id));
drop policy if exists "board_settings: sócios editam" on public.board_settings;
create policy "board_settings: sócios editam" on public.board_settings for update to authenticated
  using (public.is_office_admin(office_id)) with check (public.is_office_admin(office_id));

-- ---------------------------------------------------------------------
-- Etiquetas de tarefa (8 cores; aposentar em vez de apagar)
-- ---------------------------------------------------------------------
create table if not exists public.task_labels (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 30),
  color text not null default 'slate' check (color in ('slate','red','amber','green','teal','blue','violet','pink')),
  archived_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists task_labels_office_name_uq on public.task_labels (office_id, lower(name));
alter table public.task_labels enable row level security;
revoke all on public.task_labels from anon;

drop policy if exists "task_labels: membros leem" on public.task_labels;
create policy "task_labels: membros leem" on public.task_labels for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
-- qualquer membro cria etiqueta na hora, ao lançar a tarefa
drop policy if exists "task_labels: membros inserem" on public.task_labels;
create policy "task_labels: membros inserem" on public.task_labels for insert to authenticated
  with check (public.is_member(office_id) and public.office_has_access(office_id));
-- renomear, trocar cor e aposentar: sócios
drop policy if exists "task_labels: sócios editam" on public.task_labels;
create policy "task_labels: sócios editam" on public.task_labels for update to authenticated
  using (public.is_office_admin(office_id)) with check (public.is_office_admin(office_id));
drop policy if exists "task_labels: sócios excluem" on public.task_labels;
create policy "task_labels: sócios excluem" on public.task_labels for delete to authenticated
  using (public.is_office_admin(office_id));

-- ---------------------------------------------------------------------
-- Modelos de checklist (passos + palavras que sugerem o modelo)
-- ---------------------------------------------------------------------
create table if not exists public.checklist_templates (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 60),
  steps text[] not null default '{}' check (cardinality(steps) between 1 and 30),
  keywords text[] not null default '{}' check (cardinality(keywords) <= 10),
  archived_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists checklist_templates_office_idx on public.checklist_templates (office_id);
alter table public.checklist_templates enable row level security;
revoke all on public.checklist_templates from anon;

drop policy if exists "checklist_templates: membros leem" on public.checklist_templates;
create policy "checklist_templates: membros leem" on public.checklist_templates for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
drop policy if exists "checklist_templates: sócios inserem" on public.checklist_templates;
create policy "checklist_templates: sócios inserem" on public.checklist_templates for insert to authenticated
  with check (public.is_office_admin(office_id) and public.office_has_access(office_id));
drop policy if exists "checklist_templates: sócios editam" on public.checklist_templates;
create policy "checklist_templates: sócios editam" on public.checklist_templates for update to authenticated
  using (public.is_office_admin(office_id)) with check (public.is_office_admin(office_id));
drop policy if exists "checklist_templates: sócios excluem" on public.checklist_templates;
create policy "checklist_templates: sócios excluem" on public.checklist_templates for delete to authenticated
  using (public.is_office_admin(office_id));

-- ---------------------------------------------------------------------
-- Tarefas: campos do formulário completo, arquivar, concluída em, parada desde
-- ---------------------------------------------------------------------
alter table public.tasks add column if not exists tipo text;
alter table public.tasks add column if not exists client_id uuid references public.clients(id) on delete set null;
alter table public.tasks add column if not exists apoio_id uuid references auth.users(id) on delete set null;
alter table public.tasks add column if not exists requested_by uuid references auth.users(id) on delete set null;
alter table public.tasks add column if not exists labels uuid[] not null default '{}';
alter table public.tasks add column if not exists checklist jsonb not null default '[]'::jsonb;
alter table public.tasks add column if not exists recorrencia text;
alter table public.tasks add column if not exists recorrencia_de uuid references public.tasks(id) on delete set null;
alter table public.tasks add column if not exists archived_at timestamptz;
alter table public.tasks add column if not exists archived_by uuid references auth.users(id) on delete set null;
alter table public.tasks add column if not exists done_at timestamptz;
alter table public.tasks add column if not exists col_desde timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tasks_tipo_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_tipo_check
      check (tipo is null or tipo in ('peca','audiencia','diligencia','reuniao','ligacao','administrativo','outro'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'tasks_recorrencia_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_recorrencia_check
      check (recorrencia is null or recorrencia in ('semanal','quinzenal','mensal'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'tasks_labels_max_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_labels_max_check check (cardinality(labels) <= 5);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'tasks_checklist_array_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_checklist_array_check check (jsonb_typeof(checklist) = 'array');
  end if;
end $$;

-- "Dias no quadro" passa a contar de quando foi concluída (antes: position = Date.now() do último movimento)
update public.tasks
   set done_at = case when position > 1000000000000 then to_timestamp(position / 1000.0) else created_at end
 where col = 'feito' and done_at is null;
update public.tasks
   set col_desde = case when position > 1000000000000 then to_timestamp(position / 1000.0) else created_at end
 where col_desde is null;
alter table public.tasks alter column col_desde set default now();

create index if not exists tasks_office_ativas_idx on public.tasks (office_id, col) where archived_at is null;
create index if not exists tasks_office_arquivadas_idx on public.tasks (office_id, archived_at) where archived_at is not null;
create index if not exists tasks_recorrencia_de_idx on public.tasks (recorrencia_de) where recorrencia_de is not null;

-- Mantém done_at e col_desde coerentes com a coluna, qualquer que seja o caminho da escrita
create or replace function public.tasks_col_sync()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.col_desde := coalesce(new.col_desde, now());
    if new.col = 'feito' then new.done_at := coalesce(new.done_at, now()); else new.done_at := null; end if;
  elsif new.col is distinct from old.col then
    new.col_desde := now();
    if new.col = 'feito' then new.done_at := coalesce(new.done_at, now()); else new.done_at := null; end if;
  end if;
  return new;
end $$;
drop trigger if exists tasks_col_sync on public.tasks;
create trigger tasks_col_sync before insert or update on public.tasks
  for each row execute function public.tasks_col_sync();

-- Item 40: prazo não vira mais tarefa duplicada. O prazo anda na aba Prazos do Board.
-- Qualquer caminho antigo que ainda tente criar tarefa com deadline_id (confirmar prazo,
-- prazo manual) é ignorado aqui, sem erro: a linha simplesmente não é gravada.
-- As tarefas antigas ligadas a prazo continuam como estão (escondidas do quadro de tarefas).
create or replace function public.tasks_sem_duplicar_prazo()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.deadline_id is not null then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists tasks_sem_duplicar_prazo on public.tasks;
create trigger tasks_sem_duplicar_prazo before insert on public.tasks
  for each row execute function public.tasks_sem_duplicar_prazo();

-- ---------------------------------------------------------------------
-- Prazos: etapa de trabalho e conferência por outra pessoa
-- ---------------------------------------------------------------------
alter table public.deadlines add column if not exists etapa text not null default 'a_fazer';
alter table public.deadlines add column if not exists etapa_desde timestamptz;
alter table public.deadlines add column if not exists enviado_conferencia_por uuid references auth.users(id) on delete set null;
alter table public.deadlines add column if not exists conferido_por uuid references auth.users(id) on delete set null;
alter table public.deadlines add column if not exists conferido_em timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'deadlines_etapa_check' and conrelid = 'public.deadlines'::regclass) then
    alter table public.deadlines add constraint deadlines_etapa_check
      check (etapa in ('a_fazer','fazendo','conferir','esperando','avisar_cliente','concluido'));
  end if;
end $$;

-- Etapa inicial: cumpridos em "concluido"; confirmados seguem a coluna da tarefa antiga (que duplicava o prazo).
-- Só na primeira aplicação (etapa_desde ainda vazia): rodar de novo não desfaz o que a equipe já moveu.
update public.deadlines set etapa = 'concluido' where status = 'cumprido' and etapa <> 'concluido';
update public.deadlines d
   set etapa = case t.col when 'fazendo' then 'fazendo' when 'revisao' then 'conferir' else d.etapa end
  from public.tasks t
 where t.deadline_id = d.id and t.office_id = d.office_id
   and d.status = 'confirmado' and d.etapa = 'a_fazer' and d.etapa_desde is null
   and t.col in ('fazendo','revisao');
update public.deadlines set etapa_desde = coalesce(done_at, confirmed_at, created_at) where etapa_desde is null;
alter table public.deadlines alter column etapa_desde set default now();

create index if not exists deadlines_office_etapa_idx on public.deadlines (office_id, etapa) where status in ('sugerido','confirmado');
create index if not exists deadlines_office_done_idx on public.deadlines (office_id, done_at) where status = 'cumprido';

/*
 * Regras do prazo, valendo para qualquer caminho de escrita do usuário (a service role fica de fora):
 *  - quem conferiu / quem enviou para conferência é sempre o usuário logado (não dá para "assinar" por outro);
 *  - status cumprido ⇄ etapa concluido andam juntos; reabrir limpa a conferência;
 *  - cumprir exige conferência por outra pessoa, salvo exceção de sócio, equipe de uma pessoa
 *    ou regra desligada (aí só sócio cumpre, como antes).
 */
create or replace function public.deadlines_regras()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_cfg jsonb;
  v_exigir boolean;
  v_dispensa boolean;
  v_socio boolean;
  v_membros int;
  v_user uuid := auth.uid();
  v_service boolean := coalesce(auth.role(), '') = 'service_role' or v_user is null;
begin
  -- assinatura da conferência
  if not v_service then
    if new.conferido_por is distinct from old.conferido_por and new.conferido_por is not null then
      -- só se confere um prazo que está (ou estava) na coluna de conferência
      if old.etapa is distinct from 'conferir' and new.etapa is distinct from 'conferir' then
        raise exception 'Só dá para conferir um prazo que está na conferência.' using errcode = 'P0001';
      end if;
      new.conferido_por := v_user;
      new.conferido_em := now();
    end if;
    if new.enviado_conferencia_por is distinct from old.enviado_conferencia_por then
      if new.enviado_conferencia_por is not null then
        new.enviado_conferencia_por := v_user;
      elsif new.etapa not in ('a_fazer','fazendo') then
        -- quem enviou para conferência não some sem o prazo voltar para o começo
        new.enviado_conferencia_por := old.enviado_conferencia_por;
      end if;
    end if;
  end if;
  if new.conferido_por is null then new.conferido_em := null; end if;

  -- status e etapa juntos
  if new.status = 'cumprido' and old.status is distinct from 'cumprido' then
    new.etapa := 'concluido';
    new.done_at := coalesce(new.done_at, now());
  elsif old.status = 'cumprido' and new.status is distinct from 'cumprido' then
    if new.etapa = 'concluido' then new.etapa := 'fazendo'; end if;
    new.done_at := null;
  elsif new.etapa = 'concluido' and new.status = 'confirmado' then
    new.status := 'cumprido';
    new.done_at := coalesce(new.done_at, now());
  end if;

  -- voltar para o começo invalida a conferência
  if new.etapa in ('a_fazer','fazendo') and old.etapa is distinct from new.etapa then
    new.conferido_por := null;
    new.conferido_em := null;
    new.enviado_conferencia_por := null;
  end if;

  if new.etapa is distinct from old.etapa then
    new.etapa_desde := now();
  end if;

  -- regra de conferência ao cumprir
  if new.status = 'cumprido' and old.status is distinct from 'cumprido' and not v_service then
    select config into v_cfg from public.board_settings where office_id = new.office_id;
    v_exigir := coalesce((v_cfg->>'exigirConferencia')::boolean, true);
    v_dispensa := coalesce((v_cfg->>'sociosDispensam')::boolean, true);
    v_socio := exists (select 1 from public.office_members m where m.office_id = new.office_id and m.user_id = v_user and m.role in ('owner','admin'));
    select count(*) into v_membros from public.office_members m where m.office_id = new.office_id;
    if not v_exigir then
      if not v_socio then
        raise exception 'Só sócios marcam prazo como cumprido.' using errcode = 'P0001';
      end if;
    elsif not ((v_socio and v_dispensa) or v_membros <= 1
               or (new.conferido_por is not null
                   and new.conferido_por is distinct from new.enviado_conferencia_por
                   and new.conferido_por is distinct from new.assigned_to)) then
      raise exception 'Prazo sem conferência por outra pessoa.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.deadlines_regras() from public, anon;
drop trigger if exists deadlines_regras on public.deadlines;
create trigger deadlines_regras before update on public.deadlines
  for each row execute function public.deadlines_regras();

-- ---------------------------------------------------------------------
-- Processos: etapa processual, área e sugestão dispensada
-- ---------------------------------------------------------------------
alter table public.processes add column if not exists etapa text not null default 'conhecimento';
alter table public.processes add column if not exists etapa_desde timestamptz;
alter table public.processes add column if not exists area text;
alter table public.processes add column if not exists etapa_ignorada text;
-- Sugestão de etapa lida com IA (item 135): só sugestão, quem move é o advogado
alter table public.processes add column if not exists etapa_sugerida text;
alter table public.processes add column if not exists etapa_sugerida_motivo text;
alter table public.processes add column if not exists etapa_sugerida_trecho text;
alter table public.processes add column if not exists etapa_ia_em timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'processes_etapa_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_etapa_check
      check (etapa in ('conhecimento','recursal','cumprimento','encerrado'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'processes_etapa_ignorada_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_etapa_ignorada_check
      check (etapa_ignorada is null or etapa_ignorada in ('conhecimento','recursal','cumprimento','encerrado'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'processes_etapa_sugerida_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_etapa_sugerida_check
      check ((etapa_sugerida is null or etapa_sugerida in ('conhecimento','recursal','cumprimento','encerrado'))
             and char_length(coalesce(etapa_sugerida_motivo, '')) <= 300
             and char_length(coalesce(etapa_sugerida_trecho, '')) <= 400);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'processes_area_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_area_check
      check (area is null or area in ('civel','trabalhista','previdenciario','familia','consumidor','tributario','criminal','empresarial','administrativo','outra'));
  end if;
end $$;

-- arquivados começam em "encerrado" (só na primeira vez: depois a etapa_desde já existe)
update public.processes set etapa = 'encerrado' where status = 'arquivado' and etapa = 'conhecimento' and etapa_desde is null;
update public.processes set etapa_desde = created_at where etapa_desde is null;
alter table public.processes alter column etapa_desde set default now();
create index if not exists processes_office_etapa_idx on public.processes (office_id, etapa);

create or replace function public.processes_etapa_sync()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.etapa is distinct from old.etapa then
    new.etapa_desde := now();
    new.etapa_ignorada := null;
    -- a sugestão foi aceita ou ficou velha
    new.etapa_sugerida := null;
    new.etapa_sugerida_motivo := null;
    new.etapa_sugerida_trecho := null;
  end if;
  if new.etapa_sugerida is null then
    new.etapa_sugerida_motivo := null;
    new.etapa_sugerida_trecho := null;
  end if;
  return new;
end $$;
drop trigger if exists processes_etapa_sync on public.processes;
create trigger processes_etapa_sync before update on public.processes
  for each row execute function public.processes_etapa_sync();

-- ---------------------------------------------------------------------
-- Histórico de movimentação na gaveta do Board: membros leem só os eventos do quadro
-- (a auditoria completa continua só para sócios, pela política "atividade: leitura").
-- ---------------------------------------------------------------------
drop policy if exists "atividade: membros leem o histórico do board" on public.activity_log;
create policy "atividade: membros leem o histórico do board" on public.activity_log for select to authenticated
  using (
    public.is_member(office_id)
    and entity in ('task','deadline','process')
    and action in (
      'task.created','task.updated','task.moved','task.archived','task.restored',
      'deadline.manual','deadline.confirmed','deadline.etapa','deadline.done','deadline.assigned',
      'deadline.conferencia_ok','deadline.conferencia_devolvida','deadline.conferido','deadline.conferido_desfeito','deadline.recalculated',
      'process.etapa','process.area'
    )
  );

-- ---------------------------------------------------------------------
-- Atualização em tempo real entre membros (o Realtime respeita o RLS de leitura)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['tasks','deadlines','processes'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
