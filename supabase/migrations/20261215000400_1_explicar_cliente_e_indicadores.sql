-- =====================================================================
-- Features 5.1 e 6.1
--  1. client_explanations: "Explicar ao cliente". A IA sugere um texto simples; uma pessoa edita e APROVA.
--     Cada linha é o registro do que foi aprovado (quem, quando, texto final) e por onde saiu (WhatsApp,
--     e-mail ou copiado). O texto aprovado não muda depois (gatilho); só as marcas de envio.
--     Acesso pela sessão: ler com cliente.ver; aprovar/registrar envio com cliente.whatsapp
--     (a mesma permissão do "Avisar o cliente"). Titular e sócios sempre passam (has_perm).
--  2. indicadores_prazos(): agregação no banco para /app/indicadores (SECURITY INVOKER: a RLS das
--     publicações e prazos continua valendo). Visão da equipe exige a permissão "indicadores.ver"
--     (padrão: só sócios); cada pessoa sempre pode ver os próprios números (p_pessoa = ela mesma).
-- Idempotente: pode rodar de novo. O app funciona sem esta migração (o histórico fica indisponível e
-- os indicadores são calculados no servidor, com limite de linhas).
-- =====================================================================

-- ---------- 1. Explicações aprovadas para o cliente ----------
create table if not exists public.client_explanations (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  -- cliente apagado: o histórico dele sai junto (LGPD); processo/publicação apagados: o registro fica
  client_id uuid references public.clients(id) on delete cascade,
  process_id uuid references public.processes(id) on delete set null,
  publication_id uuid references public.publications(id) on delete set null,
  origem text not null default 'ia' check (origem in ('ia', 'modelo')),
  texto_sugerido text check (texto_sugerido is null or char_length(texto_sugerido) <= 4000),
  texto_final text not null check (char_length(btrim(texto_final)) between 1 and 2000),
  editado boolean not null default false,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz not null default now(),
  enviado_whatsapp_em timestamptz,
  enviado_email_em timestamptz,
  copiado_em timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists client_explanations_client_idx on public.client_explanations (client_id, approved_at desc) where client_id is not null;
create index if not exists client_explanations_process_idx on public.client_explanations (process_id, approved_at desc) where process_id is not null;
create index if not exists client_explanations_office_idx on public.client_explanations (office_id, approved_at desc);

-- Cliente, processo e publicação precisam ser do mesmo escritório da linha.
create or replace function public.client_explanations_same_office()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.client_id is not null and not exists (select 1 from public.clients c where c.id = new.client_id and c.office_id = new.office_id) then
    raise exception 'cliente de outro escritório' using errcode = '23503';
  end if;
  if new.process_id is not null and not exists (select 1 from public.processes p where p.id = new.process_id and p.office_id = new.office_id) then
    raise exception 'processo de outro escritório' using errcode = '23503';
  end if;
  if new.publication_id is not null and not exists (select 1 from public.publications p where p.id = new.publication_id and p.office_id = new.office_id) then
    raise exception 'publicação de outro escritório' using errcode = '23503';
  end if;
  return new;
end $$;
revoke all on function public.client_explanations_same_office() from public, anon, authenticated;

drop trigger if exists client_explanations_same_office on public.client_explanations;
create trigger client_explanations_same_office before insert on public.client_explanations
  for each row execute function public.client_explanations_same_office();

-- O que foi aprovado não muda: na atualização só as marcas de envio podem mudar (e só de nulo para preenchido).
-- Processo, publicação e autor podem virar nulo (on delete set null das chaves estrangeiras).
-- A trava vale para quem usa o app (authenticated/anon). Funções do banco que rodam como dono
-- (merge_clients, que muda o client_id ao juntar cadastros) e o servidor (service_role) passam.
create or replace function public.client_explanations_imutavel()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if new.id is distinct from old.id or new.office_id is distinct from old.office_id
     or new.client_id is distinct from old.client_id or new.origem is distinct from old.origem
     or new.texto_sugerido is distinct from old.texto_sugerido or new.texto_final is distinct from old.texto_final
     or new.editado is distinct from old.editado or new.approved_at is distinct from old.approved_at
     or new.created_at is distinct from old.created_at
     or (new.process_id is distinct from old.process_id and new.process_id is not null)
     or (new.publication_id is distinct from old.publication_id and new.publication_id is not null)
     or (new.approved_by is distinct from old.approved_by and new.approved_by is not null) then
    raise exception 'explicação aprovada não pode ser alterada' using errcode = '42501';
  end if;
  if (old.enviado_whatsapp_em is not null and new.enviado_whatsapp_em is distinct from old.enviado_whatsapp_em)
     or (old.enviado_email_em is not null and new.enviado_email_em is distinct from old.enviado_email_em)
     or (old.copiado_em is not null and new.copiado_em is distinct from old.copiado_em) then
    raise exception 'envio já registrado' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.client_explanations_imutavel() from public, anon, authenticated;

drop trigger if exists client_explanations_imutavel on public.client_explanations;
create trigger client_explanations_imutavel before update on public.client_explanations
  for each row execute function public.client_explanations_imutavel();

-- LGPD: ao anonimizar o cliente (anonymize_client grava anonymized_at), as explicações dele saem.
-- O texto aprovado traz o nome do cliente e detalhes do processo; o histórico não pode sobreviver à anonimização.
create or replace function public.client_explanations_ao_anonimizar()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.client_explanations e where e.client_id = new.id and e.office_id = new.office_id;
  return new;
end $$;
revoke all on function public.client_explanations_ao_anonimizar() from public, anon, authenticated;

drop trigger if exists clients_anonimizado_explicacoes on public.clients;
create trigger clients_anonimizado_explicacoes after update of anonymized_at on public.clients
  for each row when (new.anonymized_at is not null and old.anonymized_at is null)
  execute function public.client_explanations_ao_anonimizar();

alter table public.client_explanations enable row level security;

drop policy if exists "client_explanations: função permite ler" on public.client_explanations;
drop policy if exists "client_explanations: função permite aprovar" on public.client_explanations;
drop policy if exists "client_explanations: função permite registrar envio" on public.client_explanations;
create policy "client_explanations: função permite ler" on public.client_explanations for select to authenticated
  using ((public.is_member(office_id) and public.has_perm(office_id, 'cliente.ver')) or public.is_platform_admin());
create policy "client_explanations: função permite aprovar" on public.client_explanations for insert to authenticated
  with check (public.is_member(office_id) and public.has_perm(office_id, 'cliente.whatsapp')
              and public.office_has_access(office_id) and approved_by = auth.uid());
create policy "client_explanations: função permite registrar envio" on public.client_explanations for update to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'cliente.whatsapp'))
  with check (public.is_member(office_id) and public.has_perm(office_id, 'cliente.whatsapp'));
-- sem política de delete: o histórico só sai junto com o cliente ou o escritório

revoke all on public.client_explanations from anon;
grant select, insert, update on public.client_explanations to authenticated;
grant all on public.client_explanations to service_role;

comment on table public.client_explanations is
  'Explicações em linguagem simples aprovadas por uma pessoa do escritório antes de ir para o cliente (feature 5.1).';

-- ---------- 2. Indicadores de prazos e da caixa ----------
-- Índice para "chegadas no período" (created_at = quando a publicação entrou no Advogando).
create index if not exists publications_office_created_idx on public.publications (office_id, created_at);

-- Publicações que chegaram no período, com a primeira triagem (lida/sem providência ou descartada).
-- Só conta triagem feita por uma pessoa: o que uma regra da caixa arquivou sozinha (read_by vazio) não entra.
-- SECURITY INVOKER: a RLS das publicações vale para quem chama.
create or replace function public.indicadores_pubs_periodo(p_office uuid, p_ini timestamptz, p_fim timestamptz)
returns table (id uuid, tribunal text, oab_id uuid, created_at timestamptz, status text, triado_em timestamptz, triado_por uuid)
language sql stable security invoker set search_path = '' as $$
  select t.id, t.tribunal, t.oab_id, t.created_at, t.status,
         case when t.por is null then null else t.em end, t.por
    from (select pb.id, coalesce(pb.tribunal, '') as tribunal, pb.oab_id, pb.created_at, pb.status::text as status,
                 least(pb.read_at, pb.discarded_at) as em,
                 case when pb.read_at is not null and (pb.discarded_at is null or pb.read_at <= pb.discarded_at) then pb.read_by else pb.discarded_by end as por
            from public.publications pb
           where pb.office_id = p_office and pb.created_at >= p_ini and pb.created_at < p_fim and coalesce(pb.ativo, true)) t;
$$;
revoke all on function public.indicadores_pubs_periodo(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.indicadores_pubs_periodo(uuid, timestamptz, timestamptz) to authenticated, service_role;

/*
 * Devolve um jsonb com:
 *  triagem / triagem_grupos      tempo da chegada até a primeira triagem (lida, sem providência ou descartada)
 *  chegadas_tribunal             chegadas e pendentes por tribunal
 *  confirmacao / confirmacao_grupos  tempo da chegada até a confirmação do prazo (+ a_confirmar)
 *  prazos_linhas                 contagem por (pessoa, tribunal, faixa) dos prazos com data fatal no período
 *  caixa                         publicações para ler (todas, não só do período) por idade
 *  por_oab                       chegadas e pendentes por OAB no período
 *  serie                         chegadas e triagens por dia
 * As faixas seguem src/lib/indicadores.ts (classificarPrazo): folga, limite, atrasado, vencido,
 * nao_confirmado, em_aberto, sem_data.
 */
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
  with x as (
    select d.confirmed_by, coalesce(pb.tribunal, '') as tribunal,
           greatest(0, extract(epoch from (d.confirmed_at - pb.created_at)) / 3600.0)::float8 as h
      from public.deadlines d join public.publications pb on pb.id = d.publication_id
     where d.office_id = p_office and pb.office_id = p_office
       and pb.created_at >= v_ini and pb.created_at < v_fim and d.confirmed_at is not null
       and (p_pessoa is null or d.confirmed_by = p_pessoa)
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
    'versao', 1, 'desde', p_desde, 'ate', p_ate, 'hoje', v_hoje,
    'triagem', r_triagem, 'triagem_grupos', r_triagem_g, 'chegadas_tribunal', r_cheg,
    'confirmacao', r_conf, 'confirmacao_grupos', r_conf_g, 'a_confirmar', r_a_conf,
    'prazos_linhas', r_prazos, 'caixa', r_caixa, 'por_oab', r_oab, 'serie', r_serie
  );
end $$;

revoke all on function public.indicadores_prazos(uuid, date, date, uuid) from public, anon;
grant execute on function public.indicadores_prazos(uuid, date, date, uuid) to authenticated, service_role;

comment on function public.indicadores_prazos(uuid, date, date, uuid) is
  'Indicadores de prazos e da caixa (feature 6.1). SECURITY INVOKER; equipe exige indicadores.ver; p_pessoa = auth.uid() vê só os próprios números.';
