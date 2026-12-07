-- =====================================================================
-- Fluxos de trabalho por tipo de ato (item 3.2)
--  1. fluxo_modelos: modelos do escritório (gatilho = tipo do ato do prazo confirmado; passos em jsonb).
--     Escrita só com a permissão "fluxos.editar" (sócio por padrão; o sócio/titular sempre tem).
--  2. fluxo_execucoes: um fluxo aplicado a um prazo (no máximo um por prazo: idempotência da confirmação).
--     "pendente" marca quando o prazo mudou depois (reajuste da data ou dispensa) e alguém precisa decidir
--     o que fazer com as tarefas ainda abertas (Board › aviso no topo).
--  3. fluxo_tarefas: liga cada tarefa criada ao prazo e ao passo (dias úteis em relação à âncora).
--     A ligação fica aqui, e não em tasks.deadline_id: o gatilho tasks_sem_duplicar_prazo (20261206000005)
--     descarta tarefa nova com deadline_id, e o Board esconde as tarefas com deadline_id.
--  4. Gatilho em deadlines: data fatal/meta mudou ou prazo dispensado/cancelado → marca a execução como
--     pendente e avisa no sino quem cuida do prazo e quem confirmou.
-- A permissão nova não muda perm_preset(): só sócio tem por padrão, e has_perm() já libera tudo para
-- titular e sócio (role owner/admin). Funções de membro ganham pela tela de Funções, se o escritório quiser.
-- Idempotente: pode rodar de novo. Sem esta migração o app segue igual (nada é criado ao confirmar).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Modelos
-- ---------------------------------------------------------------------
create table if not exists public.fluxo_modelos (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  nome text not null check (char_length(nome) between 2 and 80),
  ativo boolean not null default false,
  gatilho_ato text not null default 'qualquer' check (char_length(gatilho_ato) between 1 and 40),
  gatilho_categoria text check (gatilho_categoria is null or char_length(gatilho_categoria) between 1 and 40),
  ancora text not null default 'fim' check (ancora in ('fim','meta')),
  passos jsonb not null default '[]'::jsonb
    check (jsonb_typeof(passos) = 'array' and jsonb_array_length(passos) between 1 and 12),
  sugestao_key text check (sugestao_key is null or char_length(sugestao_key) between 1 and 40),
  excluido_em timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fluxo_modelos_office_idx on public.fluxo_modelos (office_id, created_at);
-- Um modelo por sugestão em cada escritório (ligar duas vezes a mesma sugestão não duplica)
create unique index if not exists fluxo_modelos_sugestao_uidx on public.fluxo_modelos (office_id, sugestao_key)
  where sugestao_key is not null;

comment on table public.fluxo_modelos is
  'Fluxos de trabalho: ao confirmar um prazo do tipo do gatilho, cria as tarefas dos passos no Board. Escrita com fluxos.editar.';
comment on column public.fluxo_modelos.passos is
  'Lista de passos: {titulo, dias (úteis, negativo = antes da âncora), responsavel (prazo|confirmou|pessoa), pessoa, coluna, checklist[], prioridade}.';
comment on column public.fluxo_modelos.excluido_em is
  'Exclusão lógica: o modelo some da tela, as execuções antigas seguem com o nome gravado.';

-- ---------------------------------------------------------------------
-- 2. Execuções (fluxo aplicado a um prazo)
-- ---------------------------------------------------------------------
create table if not exists public.fluxo_execucoes (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  deadline_id uuid not null references public.deadlines(id) on delete cascade,
  modelo_id uuid references public.fluxo_modelos(id) on delete set null,
  modelo_nome text not null check (char_length(modelo_nome) between 1 and 80),
  ancora text not null default 'fim' check (ancora in ('fim','meta')),
  base_data date not null,
  criado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  pendente text check (pendente is null or pendente in ('reajuste','dispensa')),
  pendente_desde timestamptz,
  decidido_por uuid references auth.users(id) on delete set null,
  decidido_em timestamptz,
  decisao text check (decisao is null or decisao in ('ajustar','manter','arquivar'))
);
create unique index if not exists fluxo_execucoes_deadline_uidx on public.fluxo_execucoes (deadline_id);
create index if not exists fluxo_execucoes_pendentes_idx on public.fluxo_execucoes (office_id, pendente_desde)
  where pendente is not null;

comment on table public.fluxo_execucoes is
  'Fluxo aplicado a um prazo confirmado (um por prazo). pendente: o prazo mudou e falta decidir o que fazer com as tarefas abertas.';
comment on column public.fluxo_execucoes.base_data is
  'Data da âncora (vencimento ou meta interna) usada nas datas das tarefas. Diferente da atual → reajuste pendente.';

-- ---------------------------------------------------------------------
-- 3. Tarefas criadas pelo fluxo
-- ---------------------------------------------------------------------
create table if not exists public.fluxo_tarefas (
  task_id uuid primary key references public.tasks(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete cascade,
  execucao_id uuid not null references public.fluxo_execucoes(id) on delete cascade,
  deadline_id uuid not null references public.deadlines(id) on delete cascade,
  passo int not null check (passo between 0 and 50),
  dias int not null check (dias between -60 and 30),
  created_at timestamptz not null default now()
);
create index if not exists fluxo_tarefas_execucao_idx on public.fluxo_tarefas (execucao_id);
create index if not exists fluxo_tarefas_office_deadline_idx on public.fluxo_tarefas (office_id, deadline_id);

comment on table public.fluxo_tarefas is
  'Liga a tarefa do Board ao prazo e ao passo do fluxo que a criou (dias úteis em relação à âncora).';

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.fluxo_modelos enable row level security;
alter table public.fluxo_execucoes enable row level security;
alter table public.fluxo_tarefas enable row level security;
revoke all on public.fluxo_modelos, public.fluxo_execucoes, public.fluxo_tarefas from anon;
grant select, insert, update, delete on public.fluxo_modelos to authenticated;
grant select, insert, update, delete on public.fluxo_execucoes to authenticated;
grant select, insert, delete on public.fluxo_tarefas to authenticated;
grant all on public.fluxo_modelos, public.fluxo_execucoes, public.fluxo_tarefas to service_role;

-- Modelos: a equipe lê (para saber o que é automático); só quem tem fluxos.editar grava.
drop policy if exists "fluxo_modelos: membros leem" on public.fluxo_modelos;
create policy "fluxo_modelos: membros leem" on public.fluxo_modelos for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
drop policy if exists "fluxo_modelos: função permite criar" on public.fluxo_modelos;
create policy "fluxo_modelos: função permite criar" on public.fluxo_modelos for insert to authenticated
  with check (public.is_member(office_id) and public.office_has_access(office_id) and public.has_perm(office_id, 'fluxos.editar'));
drop policy if exists "fluxo_modelos: função permite editar" on public.fluxo_modelos;
create policy "fluxo_modelos: função permite editar" on public.fluxo_modelos for update to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'fluxos.editar'))
  with check (public.is_member(office_id) and public.has_perm(office_id, 'fluxos.editar'));
drop policy if exists "fluxo_modelos: função permite excluir" on public.fluxo_modelos;
create policy "fluxo_modelos: função permite excluir" on public.fluxo_modelos for delete to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'fluxos.editar'));

-- Execuções: nascem na confirmação do prazo (quem confirma pode não editar fluxos). Só quem pode confirmar
-- prazo cria, em nome próprio, e só para prazo já confirmado do escritório (sem isso, alguém sem permissão
-- poderia "reservar" o fluxo de um prazo sugerido e bloquear as tarefas dele).
drop policy if exists "fluxo_execucoes: membros leem" on public.fluxo_execucoes;
create policy "fluxo_execucoes: membros leem" on public.fluxo_execucoes for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
drop policy if exists "fluxo_execucoes: membros criam" on public.fluxo_execucoes;
create policy "fluxo_execucoes: membros criam" on public.fluxo_execucoes for insert to authenticated
  with check (public.is_member(office_id) and public.office_has_access(office_id)
              and criado_por = auth.uid() and public.has_perm(office_id, 'prazo.confirmar')
              and exists (select 1 from public.deadlines d where d.id = fluxo_execucoes.deadline_id and d.office_id = fluxo_execucoes.office_id
                            and d.status::text = 'confirmado'));
drop policy if exists "fluxo_execucoes: quem mexe em tarefas decide" on public.fluxo_execucoes;
create policy "fluxo_execucoes: quem mexe em tarefas decide" on public.fluxo_execucoes for update to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'tarefa.editar'))
  with check (public.is_member(office_id) and public.has_perm(office_id, 'tarefa.editar'));
-- Desfazer: quem acabou de criar a execução a apaga se as tarefas não puderam ser gravadas.
drop policy if exists "fluxo_execucoes: quem criou desfaz" on public.fluxo_execucoes;
create policy "fluxo_execucoes: quem criou desfaz" on public.fluxo_execucoes for delete to authenticated
  using (public.is_member(office_id) and criado_por = auth.uid()
         and not exists (select 1 from public.fluxo_tarefas ft where ft.execucao_id = fluxo_execucoes.id));

-- Ligações: tarefa e prazo do mesmo escritório; removidas junto com a tarefa (cascade).
drop policy if exists "fluxo_tarefas: membros leem" on public.fluxo_tarefas;
create policy "fluxo_tarefas: membros leem" on public.fluxo_tarefas for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
drop policy if exists "fluxo_tarefas: membros criam" on public.fluxo_tarefas;
create policy "fluxo_tarefas: membros criam" on public.fluxo_tarefas for insert to authenticated
  with check (public.is_member(office_id) and public.office_has_access(office_id)
              and exists (select 1 from public.tasks t where t.id = fluxo_tarefas.task_id and t.office_id = fluxo_tarefas.office_id)
              and exists (select 1 from public.fluxo_execucoes e where e.id = execucao_id and e.office_id = fluxo_tarefas.office_id
                            and e.deadline_id = fluxo_tarefas.deadline_id));
drop policy if exists "fluxo_tarefas: membros removem" on public.fluxo_tarefas;
create policy "fluxo_tarefas: membros removem" on public.fluxo_tarefas for delete to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'tarefa.editar'));

-- updated_at dos modelos
create or replace function public.fluxo_modelos_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.fluxo_modelos_touch() from public, anon, authenticated;
drop trigger if exists fluxo_modelos_touch on public.fluxo_modelos;
create trigger fluxo_modelos_touch before update on public.fluxo_modelos
  for each row execute function public.fluxo_modelos_touch();

-- ---------------------------------------------------------------------
-- 4. Prazo mudou depois do fluxo: marca a decisão pendente e avisa no sino
-- ---------------------------------------------------------------------
create or replace function public.fluxo_prazo_mudou()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_exec public.fluxo_execucoes%rowtype;
  v_abertas int;
  v_ancora date;
  v_novo text;
  v_quem uuid[];
begin
  select * into v_exec from public.fluxo_execucoes e where e.deadline_id = new.id;
  if not found then return null; end if;

  v_ancora := case when v_exec.ancora = 'meta' then coalesce(new.meta_interna, new.data_fim) else new.data_fim end;

  if new.status::text in ('descartado', 'cancelado') then
    v_novo := 'dispensa';
  elsif new.status::text in ('sugerido', 'confirmado') and v_ancora is distinct from v_exec.base_data then
    v_novo := 'reajuste';
  else
    -- voltou para a data de antes, foi cumprido ou reaberto na mesma data: nada a decidir
    v_novo := null;
  end if;

  if v_novo is not distinct from v_exec.pendente then return null; end if;

  if v_novo is not null then
    select count(*) into v_abertas
      from public.fluxo_tarefas ft join public.tasks t on t.id = ft.task_id
     where ft.execucao_id = v_exec.id and t.col::text <> 'feito' and t.archived_at is null;
    if v_abertas = 0 then
      v_novo := null;
      if v_exec.pendente is null then return null; end if;
    end if;
  end if;

  update public.fluxo_execucoes
     set pendente = v_novo, pendente_desde = case when v_novo is null then null else now() end
   where id = v_exec.id;

  -- Aviso só quando passa a existir uma decisão a tomar (não a cada ajuste seguido)
  if v_novo is not null and v_exec.pendente is null then
    select array_agg(distinct u) into v_quem
      from unnest(array[new.assigned_to, new.confirmed_by]) as u
     where u is not null
       and exists (select 1 from public.office_members m where m.office_id = new.office_id and m.user_id = u);
    if v_quem is not null then
      insert into public.notifications (user_id, office_id, title, body, link)
      select u, new.office_id,
             case when v_novo = 'dispensa' then 'Prazo dispensado: e as tarefas do fluxo?'
                  else 'O prazo mudou: ajustar as tarefas do fluxo?' end,
             left(format('%s · %s tarefa(s) ainda aberta(s) do fluxo "%s". Decida no Board.',
                         new.title, v_abertas, v_exec.modelo_nome), 300),
             '/app/board?tab=tarefas'
        from unnest(v_quem) as u;
    end if;
  end if;
  return null;
end $$;
revoke all on function public.fluxo_prazo_mudou() from public, anon, authenticated;

drop trigger if exists fluxo_prazo_mudou on public.deadlines;
create trigger fluxo_prazo_mudou after update of data_fim, meta_interna, status on public.deadlines
  for each row
  when (old.data_fim is distinct from new.data_fim
        or old.meta_interna is distinct from new.meta_interna
        or old.status is distinct from new.status)
  execute function public.fluxo_prazo_mudou();
