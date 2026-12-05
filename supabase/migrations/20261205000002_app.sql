-- =====================================================================
-- App: meta interna por escritório, marca de busca manual e busca de clientes
-- Idempotente. RLS das tabelas continua o mesmo (is_member / is_office_admin).
-- =====================================================================

-- ---------- Item 13: meta interna configurável (dias úteis antes do fatal; 0 = sem meta) ----------
alter table public.offices
  add column if not exists meta_dias smallint not null default 2;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'offices_meta_dias_check' and conrelid = 'public.offices'::regclass) then
    alter table public.offices add constraint offices_meta_dias_check check (meta_dias between 0 and 10);
  end if;
end $$;

comment on column public.offices.meta_dias is 'Meta interna: quantos dias úteis antes do vencimento (0 a 10; 0 = meta no próprio dia fatal).';

-- ---------- Item 15: marca da última busca manual ("Buscar agora") ----------
alter table public.oabs
  add column if not exists last_manual_sync_at timestamptz;

-- ---------- Item 24: busca de clientes por nome sem acento, CPF/CNPJ e telefone parciais ----------
-- unaccent() é STABLE e não pode ser usado em coluna gerada; usamos translate(), que é IMMUTABLE.
-- A mesma regra existe no código em normalizeBusca() (src/lib/doc.ts).
-- pg_trgm: no Supabase as extensões ficam no schema "extensions". Se o init já instalou em "public",
-- este comando não faz nada (if not exists) e o índice abaixo usa o schema onde ela estiver.
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

create or replace function public.norm_busca(t text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select lower(translate(coalesce(t, ''),
    'ÁÀÂÃÄÅáàâãäåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñÝýÿ',
    'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNnYyy'));
$$;
revoke all on function public.norm_busca(text) from public, anon;
grant execute on function public.norm_busca(text) to authenticated, service_role;

alter table public.clients
  add column if not exists search_text text generated always as (
    public.norm_busca(name)
    || ' ' || lower(regexp_replace(coalesce(document, ''), '[^0-9A-Za-z]', '', 'g'))
    || ' ' || regexp_replace(coalesce(phone, ''), '\D', '', 'g')
    || ' ' || lower(coalesce(email, ''))
  ) stored;

-- Opclass qualificado com o schema real da extensão (o search_path da migração pode não incluir "extensions").
do $$
declare s text;
begin
  select n.nspname into s from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm';
  if s is null then raise exception 'pg_trgm não está instalada'; end if;
  if not exists (select 1 from pg_class where relname = 'clients_search_trgm' and relnamespace = 'public'::regnamespace) then
    execute format('create index clients_search_trgm on public.clients using gin (search_text %I.gin_trgm_ops)', s);
  end if;
end $$;
create index if not exists clients_office_name_idx on public.clients (office_id, name);

-- Apoio a "excluir cliente" (contagem de vínculos) e filtros por cliente
create index if not exists processes_client_idx on public.processes (client_id) where client_id is not null;
create index if not exists financial_entries_client_idx on public.financial_entries (client_id) where client_id is not null;

-- Apoio a "apagar eventos do prazo descartado" e reabrir prazo pela tarefa
create index if not exists events_deadline_idx on public.events (deadline_id) where deadline_id is not null;
create index if not exists tasks_deadline_idx on public.tasks (deadline_id) where deadline_id is not null;
