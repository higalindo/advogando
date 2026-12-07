-- Indicadores: o "tempo até confirmar" do banco passa a contar só confirmação humana.
-- Prazo agendado automaticamente (auto_agendado, migração 20261217000100_1) nasce com confirmed_at no instante da
-- leitura e sem pessoa; agora ele só entra quando alguém revisa (revisado_em/revisado_por). Mesma regra de
-- confirmacaoHumana (src/lib/indicadores.ts). O resto da função é igual à versão de 20261215000400_1.
-- Idempotente. As colunas são criadas aqui também (if not exists) para a função compilar mesmo fora de ordem.

alter table public.deadlines
  add column if not exists auto_agendado boolean not null default false,
  add column if not exists revisado_em timestamptz,
  add column if not exists revisado_por uuid references auth.users(id) on delete set null;

create or replace function public.indicadores_prazos(p_office uuid, p_desde date, p_ate date, p_pessoa uuid default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_ini timestamptz;
  v_fim timestamptz;
  v_oabs uuid[];
  r_triagem jsonb; r_triagem_g jsonb; r_cheg jsonb; r_conf jsonb; r_conf_g jsonb; r_a_conf int;
  r_prazos jsonb; r_caixa jsonb; r_oab jsonb; r_serie jsonb;
begin
  if v_uid is null or p_office is null or not public.is_member(p_office) then
    raise exception 'sem acesso ao escritório' using errcode = '42501';
  end if;
  if (p_pessoa is null or p_pessoa <> v_uid) and not public.has_perm(p_office, 'indicadores.ver') then
    raise exception 'sem permissão para ver os indicadores da equipe' using errcode = '42501';
  end if;
  if p_desde is null or p_ate is null or p_ate < p_desde or p_ate - p_desde > 400 then
    raise exception 'período inválido' using errcode = '22023';
  end if;
  v_ini := p_desde::timestamp at time zone 'America/Sao_Paulo';
  v_fim := (p_ate + 1)::timestamp at time zone 'America/Sao_Paulo';
  -- Visão "só eu": caixa e chegadas das OABs que a pessoa acompanha
  if p_pessoa is not null then
    select coalesce(array_agg(o.id), '{}'::uuid[]) into v_oabs from public.oabs o where o.office_id = p_office and o.owner_id = p_pessoa;
  end if;

  -- Tempo até a triagem: geral, por pessoa e por tribunal (horas)
  with x as (
    select triado_por, tribunal, greatest(0, extract(epoch from (triado_em - created_at)) / 3600.0)::float8 as h
      from public.indicadores_pubs_periodo(p_office, v_ini, v_fim) as p where triado_em is not null and (p_pessoa is null or triado_por = p_pessoa)
  ), g as (
    select grouping(triado_por) as gp, grouping(tribunal) as gt, triado_por, tribunal,
           count(*)::int as qtd, avg(h) as media_h, percentile_cont(0.5) within group (order by h) as mediana_h
      from x group by grouping sets ((), (triado_por), (tribunal))
  )
  select
    coalesce((select jsonb_build_object('qtd', qtd, 'media_h', media_h, 'mediana_h', mediana_h) from g where gp = 1 and gt = 1),
             jsonb_build_object('qtd', 0, 'media_h', null, 'mediana_h', null)),
    coalesce((select jsonb_agg(jsonb_build_object('tipo', case when gp = 0 then 'pessoa' else 'tribunal' end,
                                                  'user_id', triado_por, 'tribunal', tribunal,
                                                  'qtd', qtd, 'media_h', media_h, 'mediana_h', mediana_h))
                from g where gp + gt = 1), '[]'::jsonb)
    into r_triagem, r_triagem_g;

  -- Chegadas e pendentes por tribunal (na visão "só eu": das OABs da pessoa)
  select coalesce(jsonb_agg(jsonb_build_object('tribunal', tribunal, 'chegaram', n, 'pendentes', pend) order by n desc), '[]'::jsonb)
    into r_cheg
    from (select tribunal, count(*)::int as n, count(*) filter (where status = 'nova')::int as pend
            from public.indicadores_pubs_periodo(p_office, v_ini, v_fim) as p where p_pessoa is null or oab_id = any(v_oabs) group by tribunal) t;

  -- Tempo da chegada da publicação até a confirmação do prazo
  -- Só confirmação humana: prazo agendado automaticamente conta quando alguém revisou (Manter), com
  -- revisado_em/revisado_por; enquanto ninguém revisou, fica fora (igual a confirmacaoHumana em src/lib/indicadores.ts).
  with c as (
    select case when d.auto_agendado then d.revisado_por else d.confirmed_by end as confirmed_by,
           case when d.auto_agendado then d.revisado_em else d.confirmed_at end as em,
           coalesce(pb.tribunal, '') as tribunal, pb.created_at as chegada
      from public.deadlines d join public.publications pb on pb.id = d.publication_id
     where d.office_id = p_office and pb.office_id = p_office
       and pb.created_at >= v_ini and pb.created_at < v_fim and d.confirmed_at is not null
  ), x as (
    select confirmed_by, tribunal, greatest(0, extract(epoch from (em - chegada)) / 3600.0)::float8 as h
      from c where em is not null and (p_pessoa is null or confirmed_by = p_pessoa)
  ), g as (
    select grouping(confirmed_by) as gp, grouping(tribunal) as gt, confirmed_by, tribunal,
           count(*)::int as qtd, avg(h) as media_h, percentile_cont(0.5) within group (order by h) as mediana_h
      from x group by grouping sets ((), (confirmed_by), (tribunal))
  )
  select
    coalesce((select jsonb_build_object('qtd', qtd, 'media_h', media_h, 'mediana_h', mediana_h) from g where gp = 1 and gt = 1),
             jsonb_build_object('qtd', 0, 'media_h', null, 'mediana_h', null)),
    coalesce((select jsonb_agg(jsonb_build_object('tipo', case when gp = 0 then 'pessoa' else 'tribunal' end,
                                                  'user_id', confirmed_by, 'tribunal', tribunal,
                                                  'qtd', qtd, 'media_h', media_h, 'mediana_h', mediana_h))
                from g where gp + gt = 1), '[]'::jsonb)
    into r_conf, r_conf_g;

  select count(*)::int into r_a_conf
    from public.deadlines d join public.publications pb on pb.id = d.publication_id
   where d.office_id = p_office and pb.created_at >= v_ini and pb.created_at < v_fim and d.status::text = 'sugerido'
     and (p_pessoa is null or d.assigned_to = p_pessoa);

  -- Prazos com data fatal no período, por faixa de cumprimento
  with x as (
    select coalesce(d.assigned_to, d.confirmed_by) as pessoa, coalesce(pb.tribunal, pr.tribunal, '') as tribunal,
           case
             when d.status::text = 'cumprido' then
               case when d.done_at is null then 'sem_data'
                    when (d.done_at at time zone 'America/Sao_Paulo')::date > d.data_fim then 'atrasado'
                    when (d.done_at at time zone 'America/Sao_Paulo')::date < d.data_fim
                     and (d.done_at at time zone 'America/Sao_Paulo')::date <= coalesce(d.meta_interna, d.data_fim - 2) then 'folga'
                    else 'limite' end
             when d.status::text = 'confirmado' then case when d.data_fim < v_hoje then 'vencido' else 'em_aberto' end
             when d.status::text = 'sugerido' and d.data_fim < v_hoje then 'nao_confirmado'
             else null
           end as faixa
      from public.deadlines d
      left join public.publications pb on pb.id = d.publication_id
      left join public.processes pr on pr.id = d.process_id
     where d.office_id = p_office and d.data_fim between p_desde and p_ate
  )
  select coalesce(jsonb_agg(jsonb_build_object('user_id', pessoa, 'tribunal', tribunal, 'faixa', faixa, 'qtd', n)), '[]'::jsonb)
    into r_prazos
    from (select pessoa, tribunal, faixa, count(*)::int as n from x
           where faixa is not null and (p_pessoa is null or pessoa = p_pessoa)
           group by pessoa, tribunal, faixa) t;

  -- Caixa para ler (todas as pendentes, não só as do período), por idade em dias
  select jsonb_build_object(
           'total', count(*)::int,
           'ate1', count(*) filter (where idade <= 1)::int,
           'de2a3', count(*) filter (where idade between 2 and 3)::int,
           'de4a7', count(*) filter (where idade between 4 and 7)::int,
           'mais7', count(*) filter (where idade > 7)::int,
           'mais_antiga', min(created_at))
    into r_caixa
    from (select pb.created_at, v_hoje - (pb.created_at at time zone 'America/Sao_Paulo')::date as idade
            from public.publications pb
           where pb.office_id = p_office and pb.status::text = 'nova' and coalesce(pb.ativo, true)
             and (p_pessoa is null or pb.oab_id = any(v_oabs))) t;

  -- Publicações por OAB no período
  select coalesce(jsonb_agg(jsonb_build_object('oab_id', t.oab_id, 'uf', o.uf, 'numero', o.number, 'titular', o.holder_name,
                                               'chegaram', t.n, 'pendentes', t.pend) order by t.n desc), '[]'::jsonb)
    into r_oab
    from (select oab_id, count(*)::int as n, count(*) filter (where status = 'nova')::int as pend
            from public.indicadores_pubs_periodo(p_office, v_ini, v_fim) as p where p_pessoa is null or oab_id = any(v_oabs) group by oab_id order by n desc limit 50) t
    left join public.oabs o on o.id = t.oab_id and o.office_id = p_office;

  -- Série diária: chegadas e triagens
  select coalesce(jsonb_agg(jsonb_build_object('dia', to_char(s.dia, 'YYYY-MM-DD'), 'chegaram', coalesce(c.n, 0), 'triadas', coalesce(t.n, 0)) order by s.dia), '[]'::jsonb)
    into r_serie
    from generate_series(p_desde::timestamp, p_ate::timestamp, interval '1 day') as s(dia)
    left join (select (created_at at time zone 'America/Sao_Paulo')::date as dia, count(*)::int as n
                 from public.indicadores_pubs_periodo(p_office, v_ini, v_fim) as p where p_pessoa is null or oab_id = any(v_oabs) group by 1) c on c.dia = s.dia::date
    left join (select (triado_em at time zone 'America/Sao_Paulo')::date as dia, count(*)::int as n
                 from public.indicadores_pubs_periodo(p_office, v_ini, v_fim) as p where triado_em is not null and (p_pessoa is null or triado_por = p_pessoa) group by 1) t on t.dia = s.dia::date;

  return jsonb_build_object(
    -- versao 2: confirmação só humana (o app deixa de refazer a conta)
    'versao', 2, 'desde', p_desde, 'ate', p_ate, 'hoje', v_hoje,
    'triagem', r_triagem, 'triagem_grupos', r_triagem_g, 'chegadas_tribunal', r_cheg,
    'confirmacao', r_conf, 'confirmacao_grupos', r_conf_g, 'a_confirmar', r_a_conf,
    'prazos_linhas', r_prazos, 'caixa', r_caixa, 'por_oab', r_oab, 'serie', r_serie
  );
end $$;

revoke all on function public.indicadores_prazos(uuid, date, date, uuid) from public, anon;
grant execute on function public.indicadores_prazos(uuid, date, date, uuid) to authenticated, service_role;
