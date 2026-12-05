-- =====================================================================
-- Processos: valor da causa, origem dos campos, partes do processo,
-- busca por partes e cliente, visão com prazos e novidades.
-- Itens 43, 46, 72, 73, 74 do backlog. Idempotente.
--
-- Área (processes.area) e fase (processes.etapa) já existem desde 20261206000005_board.sql;
-- aqui só garantimos as colunas (se o Board ainda não rodou) com a MESMA lista de valores.
-- A "fase" da tela de Processos é a própria etapa do Board: uma coluna só para os dois módulos.
-- =====================================================================

-- ---------- Colunas novas em processes (itens 72 e 73) ----------
alter table public.processes add column if not exists area text;
alter table public.processes add column if not exists etapa text not null default 'conhecimento';
alter table public.processes add column if not exists valor_causa_cents bigint;
-- De onde veio cada campo: {"classe":"djen","area":"ia","orgao":"manual","fase":"ia", ...}
alter table public.processes add column if not exists campos_origem jsonb not null default '{}'::jsonb;
-- Texto de busca (número, classe, vara, tribunal, cliente e partes), mantido por gatilho (item 74)
alter table public.processes add column if not exists search_text text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'processes_area_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_area_check
      check (area is null or area in ('civel','trabalhista','previdenciario','familia','consumidor','tributario','criminal','empresarial','administrativo','outra'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'processes_etapa_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_etapa_check
      check (etapa in ('conhecimento','recursal','cumprimento','encerrado'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'processes_valor_causa_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_valor_causa_check check (valor_causa_cents is null or valor_causa_cents >= 0);
  end if;
end $$;

comment on column public.processes.valor_causa_cents is 'Valor da causa em centavos.';
comment on column public.processes.campos_origem is 'Origem por campo (tribunal, classe, orgao, area, fase, valor_causa): manual | djen | ia.';

create index if not exists processes_office_area_idx on public.processes (office_id, area) where area is not null;
create index if not exists processes_office_resp_idx on public.processes (office_id, responsible_id);

-- Apoio à visão process_overview
create index if not exists publications_process_idx on public.publications (process_id, data_disponibilizacao desc) where process_id is not null;
create index if not exists deadlines_process_idx on public.deadlines (process_id, data_fim) where process_id is not null;

-- ---------- Partes do processo (item 46) ----------
create table if not exists public.process_parties (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid not null references public.processes(id) on delete cascade,
  nome text not null check (char_length(btrim(nome)) between 2 and 200),
  nome_norm text generated always as (btrim(regexp_replace(public.norm_busca(nome), '\s+', ' ', 'g'))) stored,
  polo text not null default 'outro' check (polo in ('ativo','passivo','terceiro','outro')),
  documento text check (documento is null or char_length(documento) <= 20),
  client_id uuid references public.clients(id) on delete set null,
  origem text not null default 'manual' check (origem in ('manual','djen','ia')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create unique index if not exists process_parties_uniq on public.process_parties (process_id, polo, nome_norm);
create index if not exists process_parties_office_idx on public.process_parties (office_id, process_id);
create index if not exists process_parties_client_idx on public.process_parties (client_id) where client_id is not null;

-- office_id sempre o do processo (nunca o que veio do cliente)
create or replace function public.process_parties_set_office()
returns trigger language plpgsql set search_path = '' as $$
begin
  select p.office_id into new.office_id from public.processes p where p.id = new.process_id;
  if new.office_id is null then
    raise exception 'processo não encontrado' using errcode = '23503';
  end if;
  return new;
end $$;
drop trigger if exists process_parties_office on public.process_parties;
create trigger process_parties_office before insert or update of process_id, office_id on public.process_parties
  for each row execute function public.process_parties_set_office();

alter table public.process_parties enable row level security;
drop policy if exists "process_parties: membros leem" on public.process_parties;
drop policy if exists "process_parties: membros inserem" on public.process_parties;
drop policy if exists "process_parties: membros editam" on public.process_parties;
drop policy if exists "process_parties: membros excluem" on public.process_parties;
create policy "process_parties: membros leem" on public.process_parties for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
create policy "process_parties: membros inserem" on public.process_parties for insert to authenticated
  with check (public.is_member(office_id) and public.office_has_access(office_id));
create policy "process_parties: membros editam" on public.process_parties for update to authenticated
  using (public.is_member(office_id)) with check (public.is_member(office_id));
create policy "process_parties: membros excluem" on public.process_parties for delete to authenticated
  using (public.is_member(office_id));
revoke all on public.process_parties from anon;
grant select, insert, update, delete on public.process_parties to authenticated;

-- ---------- Busca por partes e cliente (item 74) ----------
-- Sem security definer: quem grava só enxerga (pelo RLS) clientes e partes do próprio escritório.
create or replace function public.processes_search_trg()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.search_text := btrim(regexp_replace(
    coalesce(new.numero, '') || ' ' ||
    public.norm_busca(concat_ws(' ',
      new.numero_mask, new.tribunal, new.classe, new.orgao,
      (select c.name from public.clients c where c.id = new.client_id),
      (select string_agg(pp.nome, ' ') from public.process_parties pp where pp.process_id = new.id))),
    '\s+', ' ', 'g'));
  return new;
end $$;
revoke all on function public.processes_search_trg() from public, anon, authenticated;
drop trigger if exists processes_search on public.processes;
-- Só nas colunas que entram na busca (o sync do DataJud grava processes com frequência).
-- search_text está na lista: os gatilhos abaixo pedem o recálculo gravando search_text = null.
create trigger processes_search before insert or update of numero, numero_mask, tribunal, classe, orgao, client_id, search_text
  on public.processes
  for each row execute function public.processes_search_trg();

-- Parte incluída/alterada/excluída: recalcula a busca do processo (o gatilho acima refaz o texto)
create or replace function public.process_parties_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('INSERT', 'UPDATE') then
    update public.processes set search_text = null where id = new.process_id;
  end if;
  if tg_op = 'DELETE' then
    update public.processes set search_text = null where id = old.process_id;
  elsif tg_op = 'UPDATE' and old.process_id is distinct from new.process_id then
    update public.processes set search_text = null where id = old.process_id;
  end if;
  return null;
end $$;
revoke all on function public.process_parties_touch() from public, anon, authenticated;
drop trigger if exists process_parties_touch on public.process_parties;
create trigger process_parties_touch after insert or update of nome, process_id or delete on public.process_parties
  for each row execute function public.process_parties_touch();

-- Cliente renomeado: atualiza a busca dos processos dele
create or replace function public.clients_name_touch_processes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.name is distinct from old.name then
    update public.processes set search_text = null where client_id = new.id;
  end if;
  return null;
end $$;
revoke all on function public.clients_name_touch_processes() from public, anon, authenticated;
drop trigger if exists clients_name_processes on public.clients;
create trigger clients_name_processes after update of name on public.clients
  for each row execute function public.clients_name_touch_processes();

-- Publicação ligada a processo: as partes do DJEN (destinatários com polo) entram no processo
create or replace function public.publications_to_parties()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.process_id is null then return null; end if;
  if tg_op = 'UPDATE' and old.process_id is not distinct from new.process_id then return null; end if;
  if jsonb_typeof(new.destinatarios) is distinct from 'array' then return null; end if;
  -- roda como definer: só liga partes a processo do MESMO escritório da publicação
  if not exists (select 1 from public.processes pr where pr.id = new.process_id and pr.office_id = new.office_id) then
    return null;
  end if;
  insert into public.process_parties (office_id, process_id, nome, polo, origem)
  select new.office_id, new.process_id, x.nome_t, x.polo_n, 'djen'
  from (
    select left(btrim(regexp_replace(d->>'nome', '\s+', ' ', 'g')), 200) as nome_t,
           case upper(left(coalesce(d->>'polo', ''), 1))
             when 'A' then 'ativo' when 'P' then 'passivo' when 'T' then 'terceiro' else 'outro' end as polo_n
    from jsonb_array_elements(new.destinatarios) d
    where jsonb_typeof(d) = 'object' and char_length(btrim(coalesce(d->>'nome', ''))) >= 2
  ) x
  on conflict (process_id, polo, nome_norm) do nothing;
  return null;
exception when others then
  -- parte é complemento: nunca impede gravar/vincular a publicação
  return null;
end $$;
revoke all on function public.publications_to_parties() from public, anon, authenticated;
drop trigger if exists publications_parties on public.publications;
create trigger publications_parties after insert or update of process_id on public.publications
  for each row execute function public.publications_to_parties();

-- Carga inicial: partes das publicações já ligadas
insert into public.process_parties (office_id, process_id, nome, polo, origem)
select p.office_id, p.process_id,
       left(btrim(regexp_replace(d->>'nome', '\s+', ' ', 'g')), 200),
       case upper(left(coalesce(d->>'polo', ''), 1))
         when 'A' then 'ativo' when 'P' then 'passivo' when 'T' then 'terceiro' else 'outro' end,
       'djen'
from public.publications p
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(p.destinatarios) = 'array' then p.destinatarios else '[]'::jsonb end) d
where p.process_id is not null
  and jsonb_typeof(d) = 'object'
  and char_length(btrim(coalesce(d->>'nome', ''))) >= 2
on conflict (process_id, polo, nome_norm) do nothing;

-- Carga inicial do texto de busca (o gatilho calcula)
update public.processes set search_text = null where search_text is null;

-- Opclass qualificado com o schema real do pg_trgm (public ou extensions; ver 20261205000002_app.sql)
do $$
declare s text;
begin
  select n.nspname into s from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm';
  if s is null then raise exception 'pg_trgm não está instalada'; end if;
  if not exists (select 1 from pg_class where relname = 'processes_search_trgm' and relnamespace = 'public'::regnamespace) then
    execute format('create index processes_search_trgm on public.processes using gin (search_text %I.gin_trgm_ops)', s);
  end if;
end $$;

-- ---------- Visão de processos com prazo, novidades e prioridade (item 43) ----------
-- security_invoker: respeita o RLS de quem consulta. Recriada (drop) para poder mudar colunas.
drop view if exists public.process_overview;
create view public.process_overview with (security_invoker = true) as
select
  p.id, p.office_id, p.numero, p.numero_mask, p.tribunal, p.classe, p.orgao, p.area, p.etapa, p.status, p.polo,
  p.valor_causa_cents, p.client_id, c.name as client_name, p.responsible_id, p.created_at, p.search_text,
  d.data_fim as prox_fim,
  d.meta_interna as prox_meta,
  d.status::text as prox_status,
  coalesce(s.sugeridos, 0)::int as sugeridos,
  coalesce(n.novas, 0)::int as novas,
  u.ultima as ultima_mov,
  coalesce(u.ultima, (p.created_at at time zone 'America/Sao_Paulo')::date) as parado_desde,
  (p.status <> 'arquivado' and (
     coalesce(s.sugeridos, 0) > 0
     or (d.data_fim is not null and d.data_fim <= (now() at time zone 'America/Sao_Paulo')::date + 7)
     or (d.meta_interna is not null and d.meta_interna <= (now() at time zone 'America/Sao_Paulo')::date)
  )) as precisa,
  (coalesce(n.novas, 0) > 0) as novidade
from public.processes p
left join public.clients c on c.id = p.client_id
left join lateral (
  select dl.data_fim, dl.meta_interna, dl.status
  from public.deadlines dl
  where dl.process_id = p.id and dl.office_id = p.office_id
    and dl.status in ('sugerido', 'confirmado') and dl.done_at is null
  order by dl.data_fim asc nulls last
  limit 1
) d on true
left join lateral (
  select count(*) as sugeridos from public.deadlines dl
  where dl.process_id = p.id and dl.office_id = p.office_id and dl.status = 'sugerido' and dl.done_at is null
) s on true
left join lateral (
  select count(*) as novas from public.publications pu
  where pu.process_id = p.id and pu.office_id = p.office_id and pu.status = 'nova' and pu.ativo
) n on true
left join lateral (
  select max(pu.data_disponibilizacao) as ultima from public.publications pu
  where pu.process_id = p.id and pu.office_id = p.office_id
) u on true;

revoke all on public.process_overview from anon;
grant select on public.process_overview to authenticated;

-- Contadores das abas numa consulta só
create or replace function public.process_counts(p_office uuid)
returns table (precisam bigint, novidade bigint, ativos bigint, encerrados bigint, total bigint)
language sql stable security invoker set search_path = '' as $$
  select
    count(*) filter (where o.precisa),
    count(*) filter (where o.novidade),
    count(*) filter (where o.status <> 'arquivado'),
    count(*) filter (where o.status = 'arquivado'),
    count(*)
  from public.process_overview o
  where o.office_id = p_office;
$$;
revoke all on function public.process_counts(uuid) from public, anon;
grant execute on function public.process_counts(uuid) to authenticated, service_role;

-- PostgREST: recarrega o cache do esquema (view e função novas)
notify pgrst, 'reload schema';
