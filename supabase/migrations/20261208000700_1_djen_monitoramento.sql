-- =====================================================================
-- DJEN: monitoramento além da OAB (rodada 2026-12-08, grupo djen)
--  1. publications.id_orgao / orgao (garantia) + índice para filtrar por vara
--  2. processes.polo_origem: de onde veio o polo representado (djen | manual)
--  3. processes.djen_monitor_checked_at: rodízio do cron que consulta por número
--     os processos cadastrados à mão (sem publicação vinda de OAB do escritório)
--  4. possible_publications: "possíveis publicações" achadas por nome do advogado
--     ou do cliente (pendente / aceita / descartada), por escritório, com RLS
--  5. clients.vigiar_nome: vigiar o nome do cliente no DJEN mesmo com processo
--  6. djen_name_watch: rodízio semanal das buscas por nome (só servidor)
--  7. djen_tribunais: cache diário de /comunicacao/tribunal (último envio por tribunal)
--  8. djen_cadernos: versão do caderno por tribunal/dia (detecção de reprocessamento)
-- Idempotente. Escrita das tabelas de apoio só pela service role; nada para anon.
-- =====================================================================

-- ---------- 1. Órgão (vara) na publicação ----------
alter table public.publications add column if not exists id_orgao bigint;
alter table public.publications add column if not exists orgao text;
create index if not exists publications_office_id_orgao_idx
  on public.publications (office_id, id_orgao) where id_orgao is not null;

-- ---------- 2 e 3. Processo: origem do polo e rodízio do monitor por número ----------
alter table public.processes add column if not exists polo_origem text;
alter table public.processes add column if not exists djen_monitor_checked_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'processes_polo_origem_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_polo_origem_check
      check (polo_origem is null or polo_origem in ('djen', 'manual', 'ia'));
  end if;
end $$;
create index if not exists processes_djen_monitor_idx
  on public.processes (djen_monitor_checked_at nulls first);

-- ---------- 5. Vigiar nome do cliente ----------
alter table public.clients add column if not exists vigiar_nome boolean not null default false;
comment on column public.clients.vigiar_nome is
  'Busca semanal do nome exato do cliente no DJEN (nomeParte), mesmo que ele já tenha processo.';

-- ---------- 4. Possíveis publicações ----------
create table if not exists public.possible_publications (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  origem text not null check (origem in ('advogado', 'cliente')),
  status text not null default 'pendente' check (status in ('pendente', 'aceita', 'descartada')),
  nome_buscado text not null check (char_length(nome_buscado) between 2 and 200),
  client_id uuid references public.clients(id) on delete set null,
  oab_id uuid references public.oabs(id) on delete set null,
  hash text not null,
  djen_id bigint,
  tribunal text,
  orgao text,
  id_orgao bigint,
  tipo_comunicacao text,
  numero_processo text,
  numero_processo_mask text,
  data_disponibilizacao date,
  trecho text,
  item jsonb not null default '{}'::jsonb,       -- comunicação do DJEN como veio (para importar ao aceitar)
  publication_id uuid references public.publications(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (office_id, hash)
);
create index if not exists possible_publications_office_idx
  on public.possible_publications (office_id, status, data_disponibilizacao desc);

alter table public.possible_publications enable row level security;
revoke all on public.possible_publications from anon;
revoke insert, update, delete on public.possible_publications from authenticated;
grant select on public.possible_publications to authenticated;
-- Usuário só muda a decisão: o conteúdo (item, hash, oab_id, publication_id...) é só do servidor.
grant update (status, decided_by, decided_at) on public.possible_publications to authenticated;
grant all on public.possible_publications to service_role;

-- Usuário final: só pendente <-> descartada, e a decisão fica em nome de quem decidiu.
-- "aceita" só pela service role (que importa a publicação ao mesmo tempo).
create or replace function public.possible_publications_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_end_user() then
    return new;
  end if;
  if new.office_id is distinct from old.office_id or new.hash is distinct from old.hash
     or new.item is distinct from old.item or new.oab_id is distinct from old.oab_id
     or new.client_id is distinct from old.client_id or new.publication_id is distinct from old.publication_id then
    raise exception 'Somente a decisão pode ser alterada.' using errcode = '42501';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'pendente' and new.status = 'descartada') or
       (old.status = 'descartada' and new.status = 'pendente')) then
    raise exception 'Mudança de situação não permitida.' using errcode = '42501';
  end if;
  -- Quem e quando decidiu vêm do servidor: o usuário não escolhe a data nem o autor da decisão.
  if new.status is distinct from old.status then
    new.decided_at := case when new.status = 'descartada' then now() else null end;
    new.decided_by := case when new.status = 'descartada' then auth.uid() else null end;
  else
    new.decided_at := old.decided_at;
    new.decided_by := old.decided_by;
  end if;
  return new;
end $$;
drop trigger if exists possible_publications_guard on public.possible_publications;
create trigger possible_publications_guard before update on public.possible_publications
  for each row execute function public.possible_publications_guard();

drop policy if exists "possible_publications: membros leem" on public.possible_publications;
create policy "possible_publications: membros leem" on public.possible_publications for select to authenticated
  using ((public.is_member(office_id) and public.has_perm(office_id, 'pub.ver')) or public.is_platform_admin());
drop policy if exists "possible_publications: triagem" on public.possible_publications;
create policy "possible_publications: triagem" on public.possible_publications for update to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'pub.triar'))
  with check (public.is_member(office_id) and public.has_perm(office_id, 'pub.triar') and public.office_has_access(office_id));

-- ---------- 6. Rodízio das buscas por nome (só servidor) ----------
create table if not exists public.djen_name_watch (
  tipo text not null check (tipo in ('advogado', 'cliente')),
  nome_norm text not null,
  last_checked_at timestamptz,
  last_found int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (tipo, nome_norm)
);
alter table public.djen_name_watch enable row level security;
revoke all on public.djen_name_watch from anon, authenticated;
grant all on public.djen_name_watch to service_role;

-- ---------- 7. Último envio por tribunal (cache diário de /comunicacao/tribunal) ----------
create table if not exists public.djen_tribunais (
  sigla text primary key,
  nome text,
  uf text,
  data_ultimo_envio date,
  ativo boolean,
  updated_at timestamptz not null default now()
);
alter table public.djen_tribunais enable row level security;
revoke all on public.djen_tribunais from anon;
revoke insert, update, delete on public.djen_tribunais from authenticated;
grant select on public.djen_tribunais to authenticated;
grant all on public.djen_tribunais to service_role;
drop policy if exists "djen_tribunais: usuários leem" on public.djen_tribunais;
create policy "djen_tribunais: usuários leem" on public.djen_tribunais for select to authenticated
  using (auth.uid() is not null);

-- ---------- 8. Versão do caderno por tribunal/dia ----------
create table if not exists public.djen_cadernos (
  sigla text not null,
  dia date not null,
  meio text not null default 'D',
  versao text,
  status text,
  total int,
  hash text,
  reprocessado_em timestamptz,
  checked_at timestamptz not null default now(),
  primary key (sigla, dia, meio)
);
alter table public.djen_cadernos enable row level security;
revoke all on public.djen_cadernos from anon, authenticated;
grant all on public.djen_cadernos to service_role;
-- Reprocessamento detectado e reconsulta do dia ainda não concluída (fica marcado até terminar).
alter table public.djen_cadernos add column if not exists pendente_reconsulta boolean not null default false;
create index if not exists djen_cadernos_pendente_idx on public.djen_cadernos (dia) where pendente_reconsulta;
