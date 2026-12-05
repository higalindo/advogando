-- =====================================================================
-- Publicações: categoria, descarte, prazo em dobro por "para quem corre",
-- conferência no tribunal com autor/hora, área do processo e contadores da caixa.
-- Idempotente. Tabelas já têm RLS (is_member); as funções novas são SECURITY INVOKER
-- (respeitam RLS) e ainda conferem is_member. Nada é liberado para anon.
-- =====================================================================

-- ---------- Item 93: publicação descartada ----------
-- ADD VALUE não pode ser USADO na mesma transação: abaixo só comparamos status::text = 'descartada'.
alter type public.pub_status add value if not exists 'descartada';

-- ---------- Item 38: categoria ----------
alter table public.publications add column if not exists categoria text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'publications_categoria_check' and conrelid = 'public.publications'::regclass) then
    alter table public.publications add constraint publications_categoria_check
      check (categoria is null or categoria in ('leia_decida','prazo','so_ciencia','pauta','outros'));
  end if;
end $$;

comment on column public.publications.categoria is
  'leia_decida | prazo | so_ciencia | pauta | outros. Pré-classificador do sync ou leitura da IA; o usuário pode mudar.';

create index if not exists publications_office_categoria_idx on public.publications (office_id, categoria);
create index if not exists publications_office_oab_idx on public.publications (office_id, oab_id);
create index if not exists publications_office_status_idx on public.publications (office_id, status, data_disponibilizacao desc);
create index if not exists deadlines_publication_idx on public.deadlines (publication_id);
create index if not exists deadlines_sugeridos_idx on public.deadlines (office_id, data_fim) where status = 'sugerido';

-- Categoria a partir da leitura da IA (ai_json), só quando ainda não houver uma.
create or replace function public.pub_categoria_from_ai(j jsonb)
returns text language sql immutable parallel safe set search_path = '' as $$
  select case
    when j is null or jsonb_typeof(j) <> 'object' then null
    when j->>'categoria' in ('leia_decida','prazo','so_ciencia','pauta','outros') then j->>'categoria'
    when j->>'exige_providencia' = 'false' then 'so_ciencia'
    when coalesce(j->>'prazo_dias', '') ~ '^[0-9]+$' then 'prazo'
    else 'leia_decida'
  end;
$$;
revoke all on function public.pub_categoria_from_ai(jsonb) from public, anon;
grant execute on function public.pub_categoria_from_ai(jsonb) to authenticated, service_role;

create or replace function public.pub_set_categoria()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.categoria is null and new.ai_json is not null then
    new.categoria := public.pub_categoria_from_ai(new.ai_json);
  end if;
  return new;
end $$;

drop trigger if exists publications_set_categoria on public.publications;
create trigger publications_set_categoria
  before insert or update of ai_json on public.publications
  for each row execute function public.pub_set_categoria();

-- Preenche as já lidas pela IA (prazo existente manda mais que a leitura)
update public.publications p set categoria = case
    when exists (select 1 from public.deadlines d where d.publication_id = p.id and d.status::text in ('sugerido','confirmado','cumprido')) then 'prazo'
    else public.pub_categoria_from_ai(p.ai_json)
  end
where p.categoria is null and p.ai_json is not null;

-- ---------- Item 35: prazo em dobro por "para quem corre" ----------
alter table public.deadlines add column if not exists dobro_motivo text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'deadlines_dobro_motivo_check' and conrelid = 'public.deadlines'::regclass) then
    alter table public.deadlines add constraint deadlines_dobro_motivo_check
      check (dobro_motivo is null or dobro_motivo in ('comum','fazenda','inss','mp','defensoria','litisconsortes'));
  end if;
end $$;

comment on column public.deadlines.dobro_motivo is
  'Para quem o prazo corre: comum (simples) | fazenda | inss | mp | defensoria | litisconsortes. Nulo com em_dobro = motivo não informado.';

-- Prazo criado pelo sync com em_dobro: herda o motivo lido pela IA, se houver
create or replace function public.deadline_set_dobro_motivo()
returns trigger language plpgsql set search_path = '' as $$
declare m text;
begin
  if new.dobro_motivo is null and new.publication_id is not null then
    select p.ai_json->>'dobro_motivo' into m from public.publications p where p.id = new.publication_id;
    if new.em_dobro and m in ('fazenda','inss','mp','defensoria','litisconsortes') then
      new.dobro_motivo := m;
    elsif not new.em_dobro then
      new.dobro_motivo := 'comum';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists deadlines_set_dobro_motivo on public.deadlines;
create trigger deadlines_set_dobro_motivo
  before insert on public.deadlines
  for each row execute function public.deadline_set_dobro_motivo();

-- ---------- "Conferi no sistema do tribunal" com autor e hora ----------
-- Colunas próprias: conferido_por/conferido_em (migração do Board) são a conferência do trabalho por outra pessoa.
alter table public.deadlines add column if not exists conferido_tribunal_por uuid references auth.users(id) on delete set null;
alter table public.deadlines add column if not exists conferido_tribunal_em timestamptz;

-- Quem marcou é sempre o usuário logado (não dá para "assinar" por outro); desmarcar limpa autor e hora.
create or replace function public.deadline_conferido_tribunal()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not new.conferido_tribunal then
    new.conferido_tribunal_por := null;
    new.conferido_tribunal_em := null;
  elsif (tg_op = 'INSERT' or not coalesce(old.conferido_tribunal, false)) and auth.uid() is not null then
    new.conferido_tribunal_por := auth.uid();
    new.conferido_tribunal_em := now();
  elsif tg_op = 'UPDATE' then
    new.conferido_tribunal_por := old.conferido_tribunal_por;
    new.conferido_tribunal_em := old.conferido_tribunal_em;
  end if;
  return new;
end $$;
revoke all on function public.deadline_conferido_tribunal() from public, anon;

drop trigger if exists deadlines_conferido_tribunal on public.deadlines;
create trigger deadlines_conferido_tribunal
  before insert or update of conferido_tribunal, conferido_tribunal_por, conferido_tribunal_em on public.deadlines
  for each row execute function public.deadline_conferido_tribunal();

-- ---------- Item 94: área do direito no processo (mesma coluna do item 72; idempotente) ----------
alter table public.processes add column if not exists area text;

-- ---------- Item 37: contadores da caixa (respeitam os mesmos filtros da lista) ----------
-- p_q: termo já sem % _ \ (o servidor limpa; aqui escapamos de novo por segurança)
-- p_digits: busca por número do processo (só dígitos)
-- p_oab: OAB que capturou (publications.oab_id) ou qualquer OAB do escritório citada na comunicação
--        (publication_oabs, criada na 20261206000008; plpgsql só resolve a tabela ao executar,
--        então a função é criada antes dela sem erro).
create or replace function public.pub_counts(
  p_office uuid,
  p_q text default null,
  p_digits text default null,
  p_trib text default null,
  p_cat text default null,
  p_oab uuid default null
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  r jsonb;
  pat text := case when nullif(trim(p_q), '') is null then null
                   else '%' || replace(replace(replace(trim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  dig text := nullif(regexp_replace(coalesce(p_digits, ''), '\D', '', 'g'), '');
begin
  if p_office is null or not public.is_member(p_office) then
    return null;
  end if;

  with base as (
    select p.status::text as st,
           coalesce(p.ativo, true) as ativo,
           p.categoria,
           exists (select 1 from public.deadlines d
                    where d.publication_id = p.id and d.office_id = p_office and d.status::text = 'sugerido') as sug,
           exists (select 1 from public.deadlines d
                    where d.publication_id = p.id and d.office_id = p_office and d.status::text in ('confirmado','cumprido')) as conf
      from public.publications p
     where p.office_id = p_office
       and (p_trib is null or p.tribunal = p_trib)
       and (p_cat is null or p.categoria = p_cat)
       and (p_oab is null or p.oab_id = p_oab
            or exists (select 1 from public.publication_oabs po
                        where po.publication_id = p.id and po.oab_id = p_oab))
       and (dig is null or p.numero_processo like '%' || dig || '%')
       and (pat is null
            or p.ai_title ilike pat or p.ai_ato ilike pat or p.tipo_comunicacao ilike pat
            or p.orgao ilike pat or p.numero_processo_mask ilike pat or p.texto ilike pat)
  )
  select jsonb_build_object(
    'novas',       count(*) filter (where ativo and st = 'nova'),
    'prazo',       count(*) filter (where ativo and sug),
    'decidir',     count(*) filter (where ativo and st = 'nova' and categoria = 'leia_decida'),
    'lidas',       count(*) filter (where ativo and st = 'lida'),
    'ciencia',     count(*) filter (where ativo and categoria = 'so_ciencia' and st <> 'descartada'),
    'confirmadas', count(*) filter (where ativo and conf),
    'arquivadas',  count(*) filter (where ativo and st = 'arquivada'),
    'descartadas', count(*) filter (where ativo and st = 'descartada'),
    'canceladas',  count(*) filter (where not ativo),
    'todas',       count(*)
  ) into r
  from base;

  return r;
end $$;

revoke all on function public.pub_counts(uuid, text, text, text, text, uuid) from public, anon;
grant execute on function public.pub_counts(uuid, text, text, text, text, uuid) to authenticated;

-- Tribunais presentes na caixa (filtro dinâmico)
create or replace function public.pub_tribunais(p_office uuid)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('tribunal', t.tribunal, 'n', t.n) order by t.n desc, t.tribunal), '[]'::jsonb)
    from (
      select p.tribunal, count(*) as n
        from public.publications p
       where p.office_id = p_office and public.is_member(p_office) and p.tribunal is not null
       group by p.tribunal
    ) t;
$$;

revoke all on function public.pub_tribunais(uuid) from public, anon;
grant execute on function public.pub_tribunais(uuid) to authenticated;
