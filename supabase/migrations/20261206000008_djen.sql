-- =====================================================================
-- DJEN e andamentos (rodada 2026-12-06)
--  - Item 38:  publications.categoria (leia_decida | prazo | so_ciencia | pauta | outros)
--  - Item 103: publication_oabs (todas as OABs do escritório que aparecem na comunicação) + oab_volume()
--  - Item 116: process_movements (andamentos do DataJud), colunas datajud_* em processes, tribunal_reads
--  - Item 132: bucket privado "certidoes" (cópia do PDF da certidão por hash)
--  - Rechecagem diária de cancelamentos: djen_recheck_numeros()
--  - Escape de OAB presa num dia gigante: oabs.djen_stuck_* e djen_dias_pulados
-- Idempotente. Tabelas novas com RLS; escrita só pela service role; nada para anon.
-- =====================================================================

-- ---------- Item 38: categoria da publicação ----------
alter table public.publications add column if not exists categoria text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'publications_categoria_check' and conrelid = 'public.publications'::regclass) then
    alter table public.publications add constraint publications_categoria_check
      check (categoria is null or categoria in ('leia_decida','prazo','so_ciencia','pauta','outros'));
  end if;
end $$;

comment on column public.publications.categoria is
  'Triagem: leia_decida (exige leitura/decisão, sem prazo), prazo (gerou prazo), so_ciencia, pauta (pauta de julgamento), outros. Nulo = aguardando leitura.';

-- (20261206000003 já criou publications_office_categoria_idx só com (office_id, categoria); este cobre a lista ordenada)
create index if not exists publications_office_cat_data_idx
  on public.publications (office_id, categoria, data_disponibilizacao desc);

-- Preenche as linhas antigas (só onde ainda está nulo)
update public.publications p set categoria = 'prazo'
 where p.categoria is null
   and exists (select 1 from public.deadlines d where d.publication_id = p.id and d.status::text in ('sugerido','confirmado','cumprido'));

update public.publications p set categoria = 'pauta'
 where p.categoria is null
   and (p.tipo_comunicacao ilike '%pauta%' or p.tipo_documento ilike '%pauta%');

update public.publications p set categoria = 'so_ciencia'
 where p.categoria is null
   and (p.tipo_comunicacao ilike 'lista de distribui%'
        or (p.ai_status = 'done' and p.ai_json ? 'exige_providencia' and (p.ai_json->>'exige_providencia') = 'false'));

update public.publications p set categoria = 'leia_decida'
 where p.categoria is null
   and (p.ai_status in ('done','skipped') or (p.ai_status = 'error' and p.ai_attempts >= 3));

-- ---------- Item 103: publicação x OABs do escritório ----------
create table if not exists public.publication_oabs (
  publication_id uuid not null references public.publications(id) on delete cascade,
  oab_id uuid not null references public.oabs(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (publication_id, oab_id)
);
create index if not exists publication_oabs_oab_idx on public.publication_oabs (oab_id);
create index if not exists publication_oabs_office_idx on public.publication_oabs (office_id);

alter table public.publication_oabs enable row level security;
revoke all on public.publication_oabs from anon;
revoke insert, update, delete on public.publication_oabs from authenticated;
grant select on public.publication_oabs to authenticated;
grant all on public.publication_oabs to service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'publication_oabs' and policyname = 'publication_oabs: membros leem') then
    create policy "publication_oabs: membros leem" on public.publication_oabs for select to authenticated
      using (public.is_member(office_id) or public.is_platform_admin());
  end if;
end $$;

-- Preenche a partir do que já existe: a OAB gravada na publicação...
insert into public.publication_oabs (publication_id, oab_id, office_id)
select p.id, p.oab_id, p.office_id
  from public.publications p
  join public.oabs o on o.id = p.oab_id and o.office_id = p.office_id
 where p.oab_id is not null
on conflict do nothing;

-- ...e as demais OABs do escritório que aparecem entre os advogados intimados
insert into public.publication_oabs (publication_id, oab_id, office_id)
select distinct p.id, o.id, p.office_id
  from public.publications p
  cross join lateral jsonb_array_elements(case when jsonb_typeof(p.advogados) = 'array' then p.advogados else '[]'::jsonb end) a
  join public.oabs o
    on o.office_id = p.office_id
   and upper(o.uf) = upper(coalesce(a->>'uf_oab', ''))
   and ltrim(regexp_replace(o.number, '\D', '', 'g'), '0') = ltrim(regexp_replace(coalesce(a->>'numero_oab', ''), '\D', '', 'g'), '0')
   and ltrim(regexp_replace(o.number, '\D', '', 'g'), '0') <> ''
on conflict do nothing;

-- Volume de publicações por OAB do escritório (para a tela de Captura)
create or replace function public.oab_volume(p_office uuid, p_desde date default null)
returns table (oab_id uuid, total bigint, recentes bigint, ultima date)
language sql stable security definer set search_path = '' as $$
  select po.oab_id,
         count(*)::bigint,
         count(*) filter (where p.data_disponibilizacao >= coalesce(p_desde, ((now() at time zone 'America/Sao_Paulo')::date - 30)))::bigint,
         max(p.data_disponibilizacao)
    from public.publication_oabs po
    join public.publications p on p.id = po.publication_id
   where po.office_id = p_office
     and (public.is_member(p_office) or public.is_platform_admin() or auth.role() = 'service_role')
   group by po.oab_id;
$$;
revoke all on function public.oab_volume(uuid, date) from public, anon;
grant execute on function public.oab_volume(uuid, date) to authenticated, service_role;

-- ---------- Escape de OAB presa num dia gigante ----------
alter table public.oabs add column if not exists djen_stuck_day date;              -- dia em que a leitura parou
alter table public.oabs add column if not exists djen_stuck_runs smallint not null default 0;
alter table public.oabs add column if not exists djen_stuck_page int;              -- página para retomar
alter table public.oabs add column if not exists djen_dias_pulados date[] not null default '{}'::date[];

-- ---------- Rechecagem diária de cancelamentos ----------
create index if not exists publications_recheck_idx
  on public.publications (numero_processo, data_disponibilizacao)
  where ativo and numero_processo is not null;

create or replace function public.djen_recheck_numeros(p_desde date, p_depois text, p_limite int)
returns table (numero text)
language sql stable security definer set search_path = '' as $$
  -- só escritórios com acesso (ativos, inadimplentes ou em teste válido)
  select distinct p.numero_processo
    from public.publications p
    join public.offices f on f.id = p.office_id
   where p.ativo
     and p.numero_processo is not null
     and p.data_disponibilizacao >= p_desde
     and p.numero_processo > coalesce(p_depois, '')
     and (f.status in ('active','past_due') or (f.status = 'trialing' and f.trial_ends_at > now()))
   order by 1
   limit least(greatest(coalesce(p_limite, 200), 1), 1000);
$$;
revoke all on function public.djen_recheck_numeros(date, text, int) from public, anon, authenticated;
grant execute on function public.djen_recheck_numeros(date, text, int) to service_role;

-- ---------- Item 116: andamentos (DataJud) ----------
alter table public.processes add column if not exists datajud_checked_at timestamptz;
alter table public.processes add column if not exists datajud_atualizado_em timestamptz;   -- dataHoraUltimaAtualizacao do DataJud
alter table public.processes add column if not exists ultimo_andamento_at timestamptz;     -- data do andamento mais recente
alter table public.processes add column if not exists ultimo_andamento text;               -- nome do andamento mais recente
alter table public.processes add column if not exists datajud_erro text;

create index if not exists processes_datajud_fila_idx
  on public.processes (datajud_checked_at nulls first);

create table if not exists public.process_movements (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid not null references public.processes(id) on delete cascade,
  fonte text not null default 'datajud',
  chave text not null,                 -- identidade do andamento na fonte (grau|código|data|nome)
  codigo int,                          -- código da Tabela Processual Unificada (TPU) do CNJ
  nome text not null,
  descricao text,                      -- nome + complementos, pronto para exibir
  data_hora timestamptz not null,
  grau text,
  orgao text,
  complementos jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (process_id, chave)
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'process_movements_fonte_check' and conrelid = 'public.process_movements'::regclass) then
    alter table public.process_movements add constraint process_movements_fonte_check check (fonte in ('datajud'));
  end if;
end $$;

create index if not exists process_movements_process_idx on public.process_movements (process_id, data_hora desc);
create index if not exists process_movements_office_idx on public.process_movements (office_id, data_hora desc);

alter table public.process_movements enable row level security;
revoke all on public.process_movements from anon;
revoke insert, update, delete on public.process_movements from authenticated;
grant select on public.process_movements to authenticated;
grant all on public.process_movements to service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'process_movements' and policyname = 'process_movements: membros leem') then
    create policy "process_movements: membros leem" on public.process_movements for select to authenticated
      using (public.is_member(office_id) or public.is_platform_admin());
  end if;
end $$;

-- Situação da leitura por tribunal (DataJud e outras fontes). Sem dado de escritório.
create table if not exists public.tribunal_reads (
  fonte text not null,
  tribunal text not null,
  last_ok_at timestamptz,
  last_error_at timestamptz,
  last_error text,
  lidos_ultima_rodada int not null default 0,
  erros_ultima_rodada int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (fonte, tribunal)
);

alter table public.tribunal_reads enable row level security;
revoke all on public.tribunal_reads from anon;
revoke insert, update, delete on public.tribunal_reads from authenticated;
grant select on public.tribunal_reads to authenticated;
grant all on public.tribunal_reads to service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'tribunal_reads' and policyname = 'tribunal_reads: usuários leem') then
    create policy "tribunal_reads: usuários leem" on public.tribunal_reads for select to authenticated
      using (auth.uid() is not null);
  end if;
end $$;

-- ---------- Item 132: cópia das certidões (bucket privado; acesso só pela rota do servidor) ----------
insert into storage.buckets (id, name, public)
values ('certidoes', 'certidoes', false)
on conflict (id) do nothing;
