-- =====================================================================
-- Processos e clientes (grupo processos-clientes)
--  1. Área "imobiliario" (11ª área) no check de processes.area
--  2. Clientes: pessoa física/jurídica e qualificação (RG, estado civil, profissão,
--     nacionalidade, endereço, razão social, nome fantasia, representante)
--  3. Eventos ligados a um cliente (events.client_id), para atendimentos
-- Idempotente: pode rodar mais de uma vez. As tabelas já têm RLS por escritório
-- (clients, events, processes); as colunas novas herdam essas políticas.
-- =====================================================================

-- ---------- 1. Área imobiliário ----------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'processes_area_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_area_check;
  end if;
  alter table public.processes add constraint processes_area_check
    check (area is null or area in ('civel','trabalhista','previdenciario','familia','consumidor','tributario','criminal','empresarial','administrativo','imobiliario','outra'));
end $$;

-- ---------- 2. Clientes: PF/PJ e qualificação ----------
alter table public.clients add column if not exists tipo_pessoa text;
alter table public.clients add column if not exists rg text;
alter table public.clients add column if not exists estado_civil text;
alter table public.clients add column if not exists profissao text;
alter table public.clients add column if not exists nacionalidade text;
alter table public.clients add column if not exists cep text;
alter table public.clients add column if not exists logradouro text;
alter table public.clients add column if not exists endereco_numero text;
alter table public.clients add column if not exists complemento text;
alter table public.clients add column if not exists bairro text;
alter table public.clients add column if not exists cidade text;
alter table public.clients add column if not exists uf text;
alter table public.clients add column if not exists razao_social text;
alter table public.clients add column if not exists nome_fantasia text;
alter table public.clients add column if not exists representante_nome text;
alter table public.clients add column if not exists representante_cpf text;
alter table public.clients add column if not exists representante_cargo text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_tipo_pessoa_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_tipo_pessoa_check check (tipo_pessoa is null or tipo_pessoa in ('pf','pj'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_uf_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_uf_check check (uf is null or uf ~ '^[A-Z]{2}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_cep_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_cep_check check (cep is null or cep ~ '^[0-9]{8}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_qualificacao_len_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_qualificacao_len_check check (
      coalesce(length(rg), 0) <= 30 and coalesce(length(estado_civil), 0) <= 40 and coalesce(length(profissao), 0) <= 120
      and coalesce(length(nacionalidade), 0) <= 60 and coalesce(length(logradouro), 0) <= 200 and coalesce(length(endereco_numero), 0) <= 20
      and coalesce(length(complemento), 0) <= 120 and coalesce(length(bairro), 0) <= 120 and coalesce(length(cidade), 0) <= 120
      and coalesce(length(razao_social), 0) <= 200 and coalesce(length(nome_fantasia), 0) <= 200 and coalesce(length(representante_nome), 0) <= 160
      and coalesce(length(representante_cpf), 0) <= 14 and coalesce(length(representante_cargo), 0) <= 80
    );
  end if;
end $$;

-- Clientes antigos: tipo pelo documento (11 dígitos = PF, 14 caracteres = PJ)
update public.clients set tipo_pessoa = case when length(regexp_replace(document, '[^0-9A-Za-z]', '', 'g')) = 14 then 'pj' else 'pf' end
where tipo_pessoa is null and document is not null and length(regexp_replace(document, '[^0-9A-Za-z]', '', 'g')) in (11, 14);

-- ---------- 3. Eventos ligados a um cliente ----------
alter table public.events add column if not exists client_id uuid references public.clients(id) on delete set null;
create index if not exists events_client_idx on public.events (client_id, starts_at desc) where client_id is not null;

-- O cliente do evento precisa ser do mesmo escritório do evento.
create or replace function public.events_client_same_office()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.client_id is not null and not exists (
    select 1 from public.clients c where c.id = new.client_id and c.office_id = new.office_id
  ) then
    raise exception 'cliente de outro escritório' using errcode = '23503';
  end if;
  return new;
end $$;
revoke all on function public.events_client_same_office() from public, anon, authenticated;

drop trigger if exists events_client_same_office on public.events;
create trigger events_client_same_office before insert or update of client_id, office_id on public.events
  for each row execute function public.events_client_same_office();

-- PostgREST: recarrega o cache do esquema (colunas novas)
notify pgrst, 'reload schema';
