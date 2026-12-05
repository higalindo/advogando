-- =====================================================================
-- Agenda: campos do compromisso, novos tipos, repetição e assinatura ICS
-- Itens 96 (processo, término, local, link, responsável, repetição),
--       98 (assinatura de calendário com alarmes) e 121 (tipos no "Novo").
-- Idempotente. Nada para anon.
-- =====================================================================

-- ---------- Eventos: campos extras ----------
alter table public.events add column if not exists location text;
alter table public.events add column if not exists link text;
alter table public.events add column if not exists recurrence text;      -- semanal | quinzenal | mensal (null = não repete)
alter table public.events add column if not exists series_id uuid;       -- ocorrências da mesma repetição
alter table public.events add column if not exists updated_at timestamptz;

comment on column public.events.location is 'Local do compromisso (fórum, sala, endereço).';
comment on column public.events.link is 'Link da sala virtual ou do processo (só http/https).';
comment on column public.events.series_id is 'Mesmo valor em todas as ocorrências de um compromisso que se repete.';

-- Tipos: + atendimento e diligência (o CHECK antigo é trocado pelo novo, mesmo nome)
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'events_kind_check' and conrelid = 'public.events'::regclass) then
    alter table public.events drop constraint events_kind_check;
  end if;
  alter table public.events add constraint events_kind_check
    check (kind in ('prazo','audiencia','reuniao','pericia','atendimento','diligencia','outro'));
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'events_recurrence_check' and conrelid = 'public.events'::regclass) then
    alter table public.events add constraint events_recurrence_check
      check (recurrence is null or recurrence in ('semanal','quinzenal','mensal'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'events_link_check' and conrelid = 'public.events'::regclass) then
    alter table public.events add constraint events_link_check
      check (link is null or (link ~* '^https?://' and length(link) <= 500));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'events_location_len_check' and conrelid = 'public.events'::regclass) then
    alter table public.events add constraint events_location_len_check
      check (location is null or length(location) <= 300);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'events_ends_after_start_check' and conrelid = 'public.events'::regclass) then
    -- not valid: vale para o que for gravado daqui em diante, sem travar a migração por dado antigo
    alter table public.events add constraint events_ends_after_start_check
      check (ends_at is null or ends_at >= starts_at) not valid;
  end if;
end $$;

create index if not exists events_office_assigned_idx on public.events (office_id, assigned_to, starts_at);
create index if not exists events_office_process_idx on public.events (office_id, process_id) where process_id is not null;
create index if not exists events_series_idx on public.events (series_id) where series_id is not null;

-- Apoio a "Mostrar tarefas" na Agenda e ao "Seu dia" no Hoje
create index if not exists tasks_office_due_idx on public.tasks (office_id, due_date) where due_date is not null;

-- ---------- Assinatura de calendário (ICS de mão única) ----------
-- Guardamos só o hash do token: o link aparece uma vez, na criação.
create table if not exists public.calendar_feeds (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  scope text not null default 'meus',
  token_hash text not null,
  token_hint text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'calendar_feeds_scope_check' and conrelid = 'public.calendar_feeds'::regclass) then
    alter table public.calendar_feeds add constraint calendar_feeds_scope_check check (scope in ('meus','escritorio'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'calendar_feeds_token_hash_key' and conrelid = 'public.calendar_feeds'::regclass) then
    alter table public.calendar_feeds add constraint calendar_feeds_token_hash_key unique (token_hash);
  end if;
end $$;

create index if not exists calendar_feeds_owner_idx on public.calendar_feeds (office_id, user_id) where revoked_at is null;

alter table public.calendar_feeds enable row level security;
revoke all on public.calendar_feeds from anon;
grant select, insert, update on public.calendar_feeds to authenticated;
grant all on public.calendar_feeds to service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'calendar_feeds' and policyname = 'calendário: dono ou sócio lê') then
    create policy "calendário: dono ou sócio lê" on public.calendar_feeds for select to authenticated
      using ((user_id = auth.uid() and public.is_member(office_id)) or public.is_office_admin(office_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'calendar_feeds' and policyname = 'calendário: membro cria o próprio') then
    create policy "calendário: membro cria o próprio" on public.calendar_feeds for insert to authenticated
      with check (user_id = auth.uid() and public.is_member(office_id)
                  and (scope = 'meus' or public.is_office_admin(office_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'calendar_feeds' and policyname = 'calendário: dono ou sócio revoga') then
    create policy "calendário: dono ou sócio revoga" on public.calendar_feeds for update to authenticated
      using ((user_id = auth.uid() and public.is_member(office_id)) or public.is_office_admin(office_id))
      with check (((user_id = auth.uid() and public.is_member(office_id)) or public.is_office_admin(office_id))
                  and (scope = 'meus' or public.is_office_admin(office_id)));
  end if;
end $$;
-- Sem política de delete: revogar = preencher revoked_at (fica o histórico).
-- A rota /api/ics/[token] usa a service role e confere o hash, a revogação e se a pessoa ainda é do escritório.

-- ---------- Hoje ao vivo (Supabase Realtime) ----------
-- O Hoje se atualiza quando um prazo ou compromisso do escritório muda. O Realtime respeita o RLS
-- (só membros do escritório recebem). Publicações ficam de fora de propósito (texto grande);
-- o Hoje as busca de novo quando a aba volta a ficar visível.
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['deadlines', 'events'] loop
      if not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
